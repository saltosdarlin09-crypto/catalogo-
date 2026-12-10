const { readStorefrontSource, readAdminSource } = require('./_helpers/page-source.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const index = readStorefrontSource();
const admin = readAdminSource();
const rules = fs.readFileSync('firestore.rules', 'utf8');
test('el pie contiene redes sociales y sin barra superior negra', () => { assert.match(index,/id="footerSocialLinks"/); assert.match(index,/renderSocialAnchors\(social, true\)/); assert.doesNotMatch(index,/id="storeTopbar"|id="headerSocialLinks"/); });
test('las fotos que fallan usan una imagen de respaldo', () => { assert.match(index,/window\.handleProductImageError/); assert.match(index,/DEFAULT_PRODUCT_IMAGE/); });
test('la sección nuevos ingresos tiene renderizador', () => { assert.match(index,/function renderNewArrivals\(\)/); });
test('el catálogo presenta familias accesibles', () => { assert.match(index,/aria-current=/); assert.match(index,/function renderFamilyNavigation\(\)/); });
test('los artículos agotados no aparecen en nuevos ingresos', () => { const renderer=index.split('function renderNewArrivals()')[1]?.split('function ')[0]; assert.ok(renderer); assert.match(renderer,/stock/); });
test('el catálogo público oculta productos sin foto y se actualiza con Firestore en tiempo real', () => {
  const subscription=index.split('function subscribeProductsRealtime()')[1]?.split('function renderFamilyNavigation()')[0];
  assert.ok(subscription);
  // Plan Spark: solo se leen los productos con fotografía (images distinto de lista vacía).
  assert.match(subscription,/const visibleProductsQuery = query\(collection\(db, 'products'\), where\('images', '!=', \[\]\)\);/);
  assert.match(subscription,/subscribeRealtimeListener\('products', visibleProductsQuery,/);
  assert.match(subscription,/window\.AppState\.products\s*=\s*catalogProducts\.filter\(product\s*=>\s*product\.images\.length\s*>\s*0\)/);
  assert.match(subscription,/const validIds\s*=\s*new Set\(catalogProducts\.map\(product\s*=>\s*product\.id\)\)/);
});
test('las páginas de contacto incluyen redes sociales', () => { assert.match(fs.readFileSync('public/contacto.html','utf8'),/contactSocialLinks/); });
test('la web conserva metadatos JSON-LD', () => { assert.match(index,/application\/ld\+json/); assert.match(index,/sameAs/); });
test('los productos nuevos conservan fecha de creación', () => { assert.match(admin,/createdAt:\s*new Date\(\)\.toISOString\(\)/); });
