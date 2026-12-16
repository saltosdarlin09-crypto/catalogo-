const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, 'public', rel), 'utf8');

const appJs = read('storefront-app.js');
const detailCss = read('product-detail.css');
const variantsJs = read('product-variants.js');

function loadGalleryBuilder() {
  const variantsWindow = {};
  vm.runInNewContext(variantsJs, { window: variantsWindow });
  const start = appJs.indexOf('function normalizeGalleryUrlKey(');
  const end = appJs.indexOf('function scrollThumbnailIntoHorizontalView(');
  const fnCode = appJs.slice(start, end);
  const ctx = {
    window: variantsWindow,
    DEFAULT_PRODUCT_IMAGE: './product-placeholder.svg',
    isValidImageUrl: url => typeof url === 'string' && url.startsWith('https://'),
    optimizeCloudinaryImageUrl: url => url.replace('/upload/v', '/upload/f_auto,q_auto/v'),
    getProductImages: product => Array.isArray(product?.images) ? product.images : (product?.image ? [product.image] : [])
  };
  vm.runInNewContext(fnCode, ctx);
  return {
    buildUnifiedProductGallery: ctx.buildUnifiedProductGallery,
    normalizeProductVariants: variantsWindow.normalizeProductVariants
  };
}

test('buildUnifiedProductGallery unifica foto general + 16 tonos (17 imágenes) y conserva el orden', () => {
  const { buildUnifiedProductGallery, normalizeProductVariants } = loadGalleryBuilder();
  const variants = normalizeProductVariants(
    Array.from({ length: 16 }, (_, i) => ({
      name: `${String(i + 1).padStart(2, '0')} Tono ${i + 1}`,
      hex: '#D81B67',
      sku: `SKU-${i + 1}`,
      images: [`https://example.com/tone-${i + 1}.jpg`]
    }))
  );
  const product = {
    images: ['https://example.com/main.jpg'],
    variants
  };
  const gallery = buildUnifiedProductGallery(product);
  assert.equal(gallery.entries.length, 17);
  assert.equal(gallery.entries[0].type, 'general');
  assert.equal(gallery.entries[0].originalUrl, 'https://example.com/main.jpg');
  assert.equal(gallery.entries[1].toneName, '01 Tono 1');
  assert.equal(gallery.entries[16].toneName, '16 Tono 16');
  assert.equal(gallery.variantFirstIndex.get('02 Tono 2'), 2);
  assert.equal(gallery.variantFirstIndex.get('08 Tono 8'), 8);
});

test('deduplica imágenes repetidas conservando asociaciones múltiples y omite muestras solo color sin foto real', () => {
  const { buildUnifiedProductGallery, normalizeProductVariants } = loadGalleryBuilder();
  const sharedUrl = 'https://res.cloudinary.com/demo/image/upload/v1/shared.jpg';
  const sharedOptimized = 'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto/v1/shared.jpg';
  const variants = normalizeProductVariants([
    { name: '01 Nude', hex: '#D4A38E', images: [sharedOptimized, 'https://example.com/nude-2.jpg'] },
    { name: '02 Rose', hex: '#C2185B', images: [sharedUrl] },
    { name: '03 Solo Color', hex: '#9D174D' }
  ]);
  const product = {
    images: ['https://example.com/general.jpg', sharedUrl],
    variants
  };
  const gallery = buildUnifiedProductGallery(product);
  // general.jpg + shared.jpg (1 sola vez) + nude-2.jpg = 3 imágenes (no agrega swatch solo color)
  assert.equal(gallery.entries.length, 3);
  assert.equal(gallery.entries[1].hasGeneral, true);
  assert.deepEqual(Array.from(gallery.entries[1].variants, v => v.toneName), ['01 Nude', '02 Rose']);
  assert.equal(gallery.variantFirstIndex.get('01 Nude'), 1);
  assert.equal(gallery.variantFirstIndex.get('02 Rose'), 1);
  assert.equal(gallery.variantFirstIndex.has('03 Solo Color'), false);
  assert.equal(gallery.variantPhotoCounts.get('01 Nude'), 2);
  assert.equal(gallery.entries[2].variantPhotoIndex, 1);
});

test('producto sin variantes, una sola foto o sin fotos devuelve estructura consistente', () => {
  const { buildUnifiedProductGallery } = loadGalleryBuilder();
  const one = buildUnifiedProductGallery({ images: ['https://example.com/only.jpg'], variants: [] });
  assert.equal(one.entries.length, 1);
  assert.equal(one.entries[0].type, 'general');

  const empty = buildUnifiedProductGallery({ images: [], variants: [] });
  assert.equal(empty.entries.length, 1);
  assert.equal(empty.entries[0].originalUrl, './product-placeholder.svg');
});

test('openProductModal conserva la galería unificada sin sustituir modalImages y sincroniza bidireccionalmente', () => {
  const modalBlock = appJs.slice(
    appJs.indexOf('window.openProductModal = function'),
    appJs.indexOf('window.closeProductModal = function')
  );
  // Ya no sustituye modalImages al seleccionar una variante
  assert.doesNotMatch(modalBlock, /modalImages\s*=\s*variantImages\.length/);
  assert.match(modalBlock, /modalGalleryData = buildUnifiedProductGallery\(product\)/);
  assert.match(modalBlock, /const targetIndex = modalGalleryData\?\.variantFirstIndex\?\.get\(variant\.name\)/);
  assert.match(modalBlock, /activeModalSyncToneFromGallery = entry =>/);
  // Solo sincroniza automáticamente cuando la foto pertenece inequívocamente a una única variante disponible
  assert.match(modalBlock, /if \(!entry \|\| entry\.hasGeneral \|\| !Array\.isArray\(entry\.variants\) \|\| entry\.variants\.length !== 1\) return;/);
  assert.match(modalBlock, /if \(!target \|\| target\.btn\.disabled\) return;/);
  // Al cambiar de producto reinicia la firma para no conservar miniaturas del producto anterior
  assert.match(modalBlock, /modalGallerySignature\s*=\s*null;/);
  assert.match(appJs, /if \(gallery\.childElementCount\) gallery\.replaceChildren\(\);/);

  // Tira horizontal de miniaturas con desplazamiento suave y sin recorte de fotos
  assert.match(detailCss, /#productDetailModal #productDetailGallery\s*\{[^}]*flex-direction:\s*row/);
  assert.match(detailCss, /#productDetailModal #productDetailGallery\s*\{[^}]*overflow-x:\s*auto/);
});

test('galería soporta 2, 8, 16 y 24 tonos con control de versión, indicador discreto y precarga limitada', () => {
  const { buildUnifiedProductGallery, normalizeProductVariants } = loadGalleryBuilder();
  const indexHtml = read('index.html');

  for (const toneCount of [2, 8, 16, 24]) {
    const variants = normalizeProductVariants(
      Array.from({ length: toneCount }, (_, i) => ({
        name: `${String(i + 1).padStart(2, '0')} Tono ${i + 1}`,
        hex: '#D81B67',
        images: [`https://res.cloudinary.com/demo/image/upload/v1/t-${toneCount}-${i + 1}.jpg`]
      }))
    );
    const gallery = buildUnifiedProductGallery({
      images: [`https://res.cloudinary.com/demo/image/upload/v1/main-${toneCount}.jpg`],
      variants
    });
    assert.equal(gallery.entries.length, toneCount + 1, `galería completa de ${toneCount} tonos`);
    assert.equal(gallery.variantFirstIndex.get(`01 Tono 1`), 1);
    assert.equal(gallery.variantFirstIndex.get(`${String(toneCount).padStart(2, '0')} Tono ${toneCount}`), toneCount);
  }

  // Control de versión, caché decodificada, precarga acotada (solo anterior y siguiente) y recuperación sin bucles
  assert.match(appJs, /const requestId = \+\+modalMainImageRequestId;/);
  assert.match(appJs, /if \(requestId !== modalMainImageRequestId \|\| !modalProduct\) return;/);
  assert.match(appJs, /const modalDecodedImageCache = new Map\(\);/);
  assert.match(appJs, /function preloadAdjacentModalImages\(activeIndex\)/);
  assert.match(appJs, /\(activeIndex \+ 1\) % total,\s*\(activeIndex - 1 \+ total\) % total/);
  assert.match(appJs, /setModalImageLoadingState\(image, true\);/);
  assert.match(appJs, /setModalImageLoadingState\(image, false\);/);
  // Invalidación al abrir o cerrar modal
  const closeBlock = appJs.slice(appJs.indexOf('window.closeProductModal = function'), appJs.indexOf('window.openProductImageViewer = function'));
  assert.match(closeBlock, /modalMainImageRequestId\+\+;/);
  // Indicador discreto en HTML y estado oculto/spinner respetando reduced-motion en CSS
  assert.match(indexHtml, /id="productDetailImageLoader"/);
  assert.match(detailCss, /#productDetailModal #productDetailMainImage\.is-loading/);
  assert.match(detailCss, /#productDetailModal \.cris-stage-loader/);
});
