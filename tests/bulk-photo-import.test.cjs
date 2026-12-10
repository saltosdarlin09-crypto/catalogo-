const { readStorefrontSource, readAdminSource } = require('./_helpers/page-source.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const root = path.join(__dirname, '../public');
const source = fs.readFileSync(path.join(root, 'bulk-photo-import.js'), 'utf8');
const html = readAdminSource();
const css = fs.readFileSync(path.join(root, 'admin-settings.css'), 'utf8');
const storage = fs.readFileSync(path.join(root, 'cloudinary-image-storage.js'), 'utf8');
const config = fs.readFileSync(path.join(root, 'cloudinary-config.js'), 'utf8');
const worker = fs.readFileSync(path.join(__dirname, '../cloudflare-worker/src/index.js'), 'utf8');
const storefront = readStorefrontSource();
const sandbox = { window: { crypto: webcrypto } };
vm.runInNewContext(source, sandbox);
const helpers = sandbox.window.CrisBulkPhotoTools;

const products = [
  { id: 'numeric-product', code: '0359', name: 'Producto numérico' },
  { id: 'vog-product', code: 'VOG9', name: 'Producto VOG9' }
];

test('reconoce códigos exactos, alfanuméricos y sufijos de galería', () => {
  const index = helpers.buildProductIndex(products);
  const main = helpers.parseFilename('0359.webp');
  const extra = helpers.parseFilename('0359_1.webp');
  const vog = helpers.parseFilename('VOG9_2.jpg');

  assert.equal(main.exactCode, '0359');
  assert.equal(helpers.resolveProductMatch(main, index).candidates[0].id, 'numeric-product');
  assert.equal(extra.baseCode, '0359');
  assert.equal(extra.order, 1);
  assert.equal(helpers.resolveProductMatch(extra, index).candidates[0].id, 'numeric-product');
  assert.equal(vog.exactCode, 'VOG9_2');
  assert.equal(vog.order, 2);
  assert.equal(helpers.resolveProductMatch(vog, index).candidates[0].id, 'vog-product');
  assert.equal(helpers.resolveProductMatch(helpers.parseFilename(' vog9_2.JpG '), index).candidates[0].id, 'vog-product');
  assert.equal(helpers.normalizeCode(' 0359 '), '0359');
  assert.equal(helpers.isSupportedImage({ name: '0359.JPEG', type: 'image/jpeg' }), true);
  assert.equal(helpers.isSupportedImage({ name: '0359.PNG', type: 'image/png' }), true);
});

test('prioriza el código exacto antes de retirar un sufijo numérico', () => {
  const index = helpers.buildProductIndex([
    ...products,
    { id: 'variant-code-product', code: '0359_1', name: 'Código exacto con sufijo' }
  ]);
  const match = helpers.resolveProductMatch(helpers.parseFilename('0359_1.png'), index);
  assert.equal(match.source, 'exact');
  assert.equal(match.candidates[0].id, 'variant-code-product');
});

test('devuelve coincidencias ambiguas y conserva los archivos sin código existente', () => {
  const ambiguousIndex = helpers.buildProductIndex([
    { id: 'first', code: 'VOG9' },
    { id: 'second', code: 'vog9' }
  ]);
  assert.equal(helpers.resolveProductMatch(helpers.parseFilename('VOG9.jpg'), ambiguousIndex).candidates.length, 2);
  assert.equal(helpers.resolveProductMatch(helpers.parseFilename('NO-EXISTE.webp'), ambiguousIndex).candidates.length, 0);
});

test('agrupa por producto y ordena las fotografías adicionales numéricamente', () => {
  const product = { id: 'numeric-product', code: '0359' };
  const ordered = helpers.sortPhotoRecords([
    { product, codeValue: '0359', order: 10, file: { name: '0359_10.webp' } },
    { product, codeValue: '0359', order: 2, file: { name: '0359_2.webp' } },
    { product, codeValue: '0359', order: 0, file: { name: '0359.webp' } },
    { product: products[1], codeValue: 'VOG9', order: 1, file: { name: 'VOG9_1.jpg' } }
  ]);
  assert.deepEqual([...ordered.slice(0, 3).map(record => record.order)], [0, 2, 10]);
  assert.equal(ordered.filter(record => record.product.id === 'numeric-product').length, 3);
});

test('detecta duplicados por SHA-256 del contenido y no por el nombre', async () => {
  const imageBytes = new Blob([new Uint8Array([0, 1, 2, 255])], { type: 'image/webp' });
  const sameBytesDifferentName = new Blob([new Uint8Array([0, 1, 2, 255])], { type: 'image/jpeg' });
  const otherBytes = new Blob([new Uint8Array([0, 1, 3, 255])], { type: 'image/webp' });
  assert.equal(await helpers.hashFile(imageBytes), await helpers.hashFile(sameBytesDifferentName));
  assert.notEqual(await helpers.hashFile(imageBytes), await helpers.hashFile(otherBytes));
  assert.equal(helpers.isSupportedImage({ name: '0359.webp', type: 'image/webp' }), true);
  assert.equal(helpers.isSupportedImage({ name: '0359.gif', type: 'image/gif' }), false);
});

test('la interfaz de fotografías no pide Excel y mantiene Excel para productos y stock', () => {
  const photoSection = html.match(/<section id="inventory-photo-bulk"[\s\S]*?<\/section>/)?.[0] || '';
  assert.match(photoSection, /id="bulkPhotoFolder"[^>]+webkitdirectory/);
  assert.match(photoSection, /id="bulkPhotoFiles"[^>]+multiple/);
  assert.match(photoSection, /id="bulkPhotoDropZone"/);
  assert.match(photoSection, /bulkPhotoCountDuplicates/);
  assert.match(photoSection, /bulkPhotoSelectAll/);
  assert.doesNotMatch(photoSection, /Excel|CSV|Sheets|bulkPhotoSpreadsheet/i);
  assert.doesNotMatch(source, /loadXlsx|bulkPhotoSpreadsheet|JSZip|columnFromName|\.csv/i);
  assert.doesNotMatch(source, /MAX_FILES|600/);
  assert.match(html, /id="inventory-import"/);
  assert.match(html, /onclick="processExcelUpload\(\)"/);
  assert.match(html, /id="stockBulkFileInput"/);
  assert.match(html, /id="inventory-stock-update"/);
  assert.match(html, /function loadXlsx\(\)/);
});

test('el modo original devuelve public_id y conserva el Worker desplegado', () => {
  assert.match(storage, /preserveOriginal = false/);
  assert.match(storage, /includeMetadata = false/);
  assert.match(storage, /public_id: result\.public_id/);
  assert.match(storage, /preserveOriginal \? brandLogoFile/);
  assert.match(config, /https:\/\/cris-catalog-image-delete\.saltosdarlin09\.workers\.dev/);
  assert.match(html, /uploadOriginalPhotoToCloudinary/);
  assert.match(html, /deleteImagePermanently: \(productId, imageUrl\) => deleteCloudinaryProductImage/);
  assert.match(worker, /invalidate=true/);
  assert.match(worker, /firebase|Authorization/i);
});

test('guarda hash y public_id en metadata paralela, sin sustituir el arreglo de URLs', () => {
  assert.match(source, /imageAssets: imageAssetsForUrls/);
  assert.match(source, /content_hash: source\?\.content_hash/);
  assert.match(source, /public_id: source\?\.public_id/);
  assert.match(html, /images,\s*imageAssets,/);
  assert.match(source, /deleteImagePermanently\(productId, imageUrl\)/);
});

test('el modo reemplazar persiste primero las nuevas y luego invoca el Worker para las antiguas', () => {
  const stage = source.indexOf('images: stagedImages');
  const workerDelete = source.indexOf('await deps.deleteImagePermanently(productId, imageUrl)');
  const finalize = source.indexOf('imageAssets: imageAssetsForUrls(desiredImages, desiredAssets, deps)');
  assert.ok(stage >= 0 && workerDelete > stage && finalize > workerDelete);
});

test('no introduce Firebase Functions ni dependencia del plan Blaze', () => {
  assert.doesNotMatch(html, /firebase-functions|functions\.httpsCallable|onCall\(/i);
  assert.match(html, /CLOUDINARY_DELETE_WORKER_URL/);
});

test('conserva los elementos existentes del footer', () => {
  for (const category of ['footerTechnologyLinks', 'footerAccessoriesLinks', 'footerCosmeticsLinks']) {
    assert.ok(storefront.includes(category));
  }
  assert.ok(storefront.includes('footerLogoImg'));
  assert.ok(storefront.includes('footerWhatsappLink'));
  assert.match(css, /\.bulk-photo-grid/);
});
