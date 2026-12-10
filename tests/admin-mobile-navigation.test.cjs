const { readStorefrontSource, readAdminSource } = require('./_helpers/page-source.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const index = readStorefrontSource();
const admin = readAdminSource();
const rules = fs.readFileSync('firestore.rules', 'utf8');
test('el menú móvil tiene controles accesibles', () => { assert.match(index, /id="hamburgerMenuBtn"[^>]*aria-controls="hamburgerMenuPanel"/); });
test('el catálogo permite navegar por familias', () => { assert.match(index, /function renderFamilyNavigation\(\)/); assert.match(index,/data-catalog-family/); });
test('el administrador permite navegar a inventario', () => { assert.match(admin,/showAdminTab\('inventory'\)/); });
test('los productos destacados usan un contenedor de imágenes', () => {
  // El carrusel vive en la tienda; el administrador ya no ejecuta su copia sin contenedor.
  assert.match(index, /async function renderFeaturedProductsCarousel\(\)/);
  assert.match(index, /id="featuredProductsTrack"/);
  assert.match(index, /id="banner/);
  assert.doesNotMatch(admin, /renderFeaturedProductsCarousel|renderDailyDeals|getRecentSalesProductImages/);
});
