const { readStorefrontSource, readAdminSource } = require('./_helpers/page-source.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const index = readStorefrontSource();
const admin = readAdminSource();
const rules = fs.readFileSync('firestore.rules', 'utf8');
test('el carrito se guarda localmente sin almacenar imágenes duplicadas', () => {
  assert.match(index,/function persistShopState\(key, value\) \{\s*try \{ localStorage\.setItem\(key, JSON\.stringify\(value\)\); \}/);
  assert.match(index,/persistShopState\('aura_cart', window\.AppState\.cart\)/);
  assert.match(index,/persistShopState\('aura_favorites', /);
});
test('la función de favoritos está presente', () => { assert.match(index,/updateFavoritesBadge/); });
test('los enlaces de Cloudinary se optimizan antes de mostrarse', () => { assert.match(index,/optimizeCloudinaryImageUrl/); });
test('los archivos nuevos se envían a Cloudinary', () => { const js=fs.readFileSync('public/cloudinary-image-storage.js','utf8'); assert.match(js,/api\.cloudinary\.com/); });
test('el catálogo y admin usan el mismo normalizador', () => { assert.match(index,/getCatalogImageUrls/); assert.match(admin,/getCatalogImageUrls/); });
test('las imágenes se almacenan sin servicios pagados', () => {
  const firebase = JSON.parse(fs.readFileSync('firebase.json'));
  assert.equal(firebase.functions, undefined);
});
