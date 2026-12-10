const { readStorefrontSource, readAdminSource } = require('./_helpers/page-source.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const get = file => fs.readFileSync(path.join(__dirname,'../public',file),'utf8');

test('el catálogo presenta carga provisional sin simular cero productos', () => {
  const text=readStorefrontSource();
  assert.match(text,/if \(!window\.AppState\.inventoryLoaded\)/);
  assert.match(text,/Cargando productos…/);
});
test('el banner lee fotos personalizadas y selección desde Administración', () => {
  const text=readStorefrontSource();
  assert.match(text,/data\.dayBannerCustomImages/);
  assert.match(text,/data\.dayBannerSelection/);
  assert.match(text,/const bannerImages = images\.length/);
  assert.match(text,/cris-hero-image-backdrop/);
  assert.match(text,/object-fit:contain!important/);
});
test('el editor permite arrastrar, seleccionar varias imágenes y ordenar', () => {
  const text=get('product-image-editor.js');
  assert.match(text,/data-drop-zone/);
  assert.match(text,/data-thumbnails/);
  assert.match(text,/files\.addEventListener\('change'/);
  assert.match(text,/data-left/);
  assert.match(text,/data-right/);
  assert.match(text,/async upload\(uploadFile\)/);
});
test('el carrito permite controlar unidades respetando inventario', () => {
  const text=readStorefrontSource();
  assert.match(text,/data-cart-qty="minus"/);
  assert.match(text,/data-cart-qty="plus"/);
  assert.match(text,/totalInCart >= Number\(product\.stock\)/);
  // Persistencia tolerante a cuota llena o modo privado; el carrito sigue en memoria.
  assert.match(text,/function persistShopState\(key, value\) \{\s*try \{ localStorage\.setItem\(key, JSON\.stringify\(value\)\); \}/);
  assert.match(text,/persistShopState\('aura_cart', window\.AppState\.cart\)/);
  assert.match(text,/currentQty\+quantity>Number\(prod\.stock\)/);
});
test('administración ofrece diagnóstico de fotos y mensajes visibles al guardar', () => {
  const admin=readAdminSource();
  const diagnostic=get('inventory-photo-diagnostics.js');
  assert.match(admin,/inventoryReviewPhotosBtn/);
  assert.match(admin,/productSaveFeedback/);
  assert.match(admin,/window\.productImageEditor\?\.lock\(false\)/);
  assert.match(diagnostic,/window\.editProduct/);
  assert.doesNotMatch(diagnostic,/deleteDoc\(/);
});
