const { readAdminSource } = require('./_helpers/page-source.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const js = fs.readFileSync(path.join(__dirname, '../public/product-variants.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../public/admin-settings.css'), 'utf8');
const admin = readAdminSource();
test('permite arrastrar, seleccionar y previsualizar foto por tono', () => {
  assert.match(js, /data-variant-drop/);
  assert.match(js, /data-variant-product-preview/);
  assert.match(js, /addEventListener\('drop'/);
  assert.match(js, /URL\.createObjectURL/);
  assert.match(js, /URL\.revokeObjectURL/);
});
test('mantiene todas las opciones previas y subida a Cloudinary', () => {
  for (const key of ['data-variant-hex', 'data-variant-swatch-file', 'data-variant-product-file', 'data-variant-image', 'data-variant-price', 'data-variant-sku', 'data-variant-stock']) assert.ok(js.includes(key), key);
  assert.match(js, /collectAsync\(uploadFile\)/);
  assert.match(js, /uploadFile\(item\.file, 'variant-products'(?:, \{ variantName \})?\)/);
  assert.match(js, /multiple class="variant-file-input"/);
  assert.match(admin, /createProductVariantEditor/);
  assert.doesNotMatch(js, /deleteProductImagePermanently|deleteCloudinaryProductImage/);
});
test('usa contain para mostrar fotografias completas incluso en móvil', () => {
  assert.match(css, /\.variant-photo-thumb img/);
  assert.match(css, /object-fit:contain!important/);
  assert.match(css, /max-width:760px/);
});
