const { readStorefrontSource, readAdminSource } = require('./_helpers/page-source.cjs');
// Regresión de las optimizaciones v3 de la tienda (fotografías, Firestore Spark, CLS y carga).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = name => fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8');
const index = readStorefrontSource();
const admin = readAdminSource();
const bulk = read('bulk-photo-import.js');
const ORIGINAL = 'https://res.cloudinary.com/c0jrtlzu/image/upload/v1796105411/catalog/products/02508.jpg';
const NORMALIZED = 'https://res.cloudinary.com/c0jrtlzu/image/upload/f_auto,q_auto/v1796105411/catalog/products/02508.jpg';

test('las fotos de Cloudinary se piden al ancho necesario, también si ya tenían f_auto,q_auto', async () => {
  const { cloudinarySizedUrl, snapCloudinaryWidth, CLOUDINARY_RESPONSIVE_WIDTHS } = await import('../public/cloudinary-image-storage.js');
  assert.deepEqual([...CLOUDINARY_RESPONSIVE_WIDTHS], [160, 320, 480, 640, 960, 1280]);
  assert.equal(snapCloudinaryWidth(210), 320);
  assert.equal(snapCloudinaryWidth(5000), 1280);
  const expected = 'https://res.cloudinary.com/c0jrtlzu/image/upload/c_limit,w_480,q_auto,f_auto/v1796105411/catalog/products/02508.jpg';
  assert.equal(cloudinarySizedUrl(ORIGINAL, 480), expected);
  assert.equal(cloudinarySizedUrl(NORMALIZED, 480), expected, 'antes se devolvía la original a resolución completa');
  assert.equal(cloudinarySizedUrl('https://res.cloudinary.com/c0jrtlzu/image/upload/c_limit,w_1280,h_1280,q_auto:good,f_auto/v1/a.jpg', 640),
    'https://res.cloudinary.com/c0jrtlzu/image/upload/c_limit,w_640,q_auto,f_auto/v1/a.jpg');
});

test('se conservan recortes propios, URLs firmadas y servidores externos', async () => {
  const { cloudinarySizedUrl, cloudinarySrcset } = await import('../public/cloudinary-image-storage.js');
  assert.equal(cloudinarySizedUrl('https://res.cloudinary.com/c/image/upload/c_crop,x_10,y_20,w_300,h_300/v1/a.jpg', 320),
    'https://res.cloudinary.com/c/image/upload/c_crop,x_10,y_20,w_300,h_300/c_limit,w_320,q_auto,f_auto/v1/a.jpg');
  assert.equal(cloudinarySizedUrl('https://res.cloudinary.com/c/image/upload/f_auto,q_auto,e_trim/v1/logo.png', 160),
    'https://res.cloudinary.com/c/image/upload/f_auto,q_auto,e_trim/c_limit,w_160,q_auto,f_auto/v1/logo.png');
  const signed = 'https://res.cloudinary.com/c/image/upload/s--abc123--/v1/a.jpg';
  assert.equal(cloudinarySizedUrl(signed, 320), signed);
  assert.equal(cloudinarySizedUrl('https://images.example.com/a.jpg', 320), 'https://images.example.com/a.jpg');
  assert.equal(cloudinarySrcset('https://images.example.com/a.jpg'), '');
  assert.equal(cloudinarySrcset(ORIGINAL, [320, 480]).split(', ').length, 2);
  assert.match(cloudinarySrcset(ORIGINAL, [320, 480]), /w_320,q_auto,f_auto\/v1796105411\/catalog\/products\/02508\.jpg 320w/);
});

test('tarjetas, ficha, banner, relacionados y categorías usan srcset; el visor ampliado conserva la original', () => {
  assert.match(index, /function fastPhotoUrl\(value, size\) \{\s*return typeof value === 'string' \? cloudinarySizedUrl\(value, size\) : value;/);
  for (const kind of ['card', 'detail', 'hero', 'related', 'icon']) assert.match(index, new RegExp(`'${kind}'\\)`), kind);
  assert.match(index, /applyResponsivePhoto\(image, modalImages\[modalImageIndex\], 'detail'\)/);
  assert.match(index, /image\.src=modalImages\[modalImageIndex\]\|\|DEFAULT_PRODUCT_IMAGE;/, 'zoom a resolución original');
  assert.doesNotMatch(index, /matchMedia\('\(max-width: 640px\)'\)\.matches \? 400 : 640/);
});

test('recuperación de fotos: un reintento, luego la original y luego respaldo sin red (sin bucles)', () => {
  const handler = index.slice(index.indexOf('window.handleProductImageError = function'), index.indexOf('})();', index.indexOf('window.handleProductImageError = function')));
  assert.match(handler, /imageElement\.dataset\.crisRetried !== failedUrl/);
  assert.match(handler, /imageElement\.dataset\.crisFullTried !== 'true'/);
  assert.match(handler, /imageElement\.removeAttribute\('srcset'\);\s*imageElement\.src = INLINE_PRODUCT_FALLBACK;/);
  assert.match(handler, /imageElement\.onerror = null;/);
});

test('Spark: la tienda lee solo productos con foto y todas las escrituras guardan "images"', () => {
  assert.match(index, /query\(collection\(db, 'products'\), where\('images', '!=', \[\]\)\)/);
  assert.doesNotMatch(index, /subscribeRealtimeListener\('products', collection\(db, 'products'\)/);
  assert.match(index, /window\.crisStorefrontReadStats = \{ documents: 0/);
  // Si una escritura omitiera "images", el producto no aparecería en la tienda.
  assert.match(admin, /image: images\[0\] \|\| '',\s*images,/);
  assert.match(admin, /image: cleanImages\[0\] \|\| '',\s*images: cleanImages/);
  assert.equal((bulk.match(/transaction\.update\(reference, \{\s*images/g) || []).length, 3);
});

test('caché persistente solo en la tienda pública y pedidos confirmados contra el servidor', () => {
  assert.match(index, /initializeFirestore\(app, \{ localCache: persistentLocalCache\(\{ tabManager: persistentMultipleTabManager\(\) \}\) \}\)/);
  assert.match(index, /catch \(error\) \{[\s\S]{0,160}db = getFirestore\(app\);/);
  assert.doesNotMatch(admin, /persistentLocalCache/, 'el administrador no guarda pedidos ni datos privados en IndexedDB');
  assert.match(index, /getDocFromServer\(doc\(db, 'products', item\.id\)\)/);
  assert.match(index, /No hay conexión para confirmar precios y existencias/);
});

test('CLS: banner y categorías reservan su espacio antes de que llegue Firestore', () => {
  assert.match(index, /\.premium-featured-frame:has\(> #featuredProductsTrack:empty\) \{ aspect-ratio: var\(--cris-hero-aspect, 1\.88\); \}/);
  assert.match(index, /localStorage\.getItem\('cris_hero_aspect'\)/);
  assert.match(index, /#homeCategoryTrack:empty \{ min-height: 100px; \}/);
  assert.match(index, /<section id="homeCategories" class="cris-home-section">/);
  assert.match(index, /section\.hidden=window\.AppState\.inventoryLoaded\?!map\.size:false;/);
});

test('la tienda no descarga estilos ni scripts exclusivos del administrador', () => {
  assert.doesNotMatch(index, /admin-settings\.css/);
  assert.doesNotMatch(index, /product-image-editor\.js/);
  assert.match(read('product-image-editor.js'), /const urlInput = document\.getElementById\('formProdImageUrl'\);\s*if \(!urlInput\) return;/);
  assert.match(admin, /product-image-editor\.js/);
});

test('el recorte del logotipo analiza cada dirección una sola vez', () => {
  assert.match(index, /const logoBoundsCache = new Map\(\);\s*function setup\(img\)/);
  assert.match(index, /if \(logoBoundsCache\.has\(key\)\) \{ bounds=logoBoundsCache\.get\(key\); apply\(\); return; \}/);
  assert.match(index, /probe\.onload=\(\)=>\{ if \(inspect\(probe,token\)\) logoBoundsCache\.set\(key,bounds\); \};/);
});