const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, 'public', rel), 'utf8');

const html = read('index.html');
const appJs = read('storefront-app.js');
const detailCss = read('product-detail.css');
const relatedJs = read('product-related.js');

test('getRelatedProducts conserva 8 por defecto y admite carruseles con más de diez artículos', () => {
  const ctx = { window: {} };
  vm.runInNewContext(relatedJs, ctx);
  const current = { id: 'curr', family: 'Cosméticos', subfamily: 'Labiales', name: 'Labial Base' };
  const catalog = [
    current,
    ...Array.from({ length: 15 }, (_, i) => ({
      id: `rel-${i + 1}`,
      family: 'Cosméticos',
      subfamily: 'Labiales',
      name: `Labial Similar ${i + 1}`
    }))
  ];
  assert.equal(ctx.window.getRelatedProducts(current, catalog).length, 8);
  assert.equal(ctx.window.getRelatedProducts(current, catalog, 12).length, 12);
  assert.equal(ctx.window.getRelatedProducts(current, catalog, 16).length, 15);
});

test('encabezado y controles del carrusel "Descubre productos similares" usan Lucide Icons', () => {
  assert.match(html, /id="productDetailRelatedTitle"[^>]*>Descubre productos similares</);
  assert.match(html, /Otros artículos que también pueden interesarte/);
  assert.match(html, /class="cris-related-icon"/);
  assert.match(html, /id="productDetailRelatedControls"/);
  assert.match(html, /id="productDetailRelatedPrev"/);
  assert.match(html, /id="productDetailRelatedNext"/);
  assert.match(html, /id="productDetailRelatedProgressWrap"/);
  assert.match(html, /id="productDetailRelatedProgressBar"/);
  assert.match(html, /id="productDetailRelatedPosition"/);
});

test('tarjetas relacionadas omiten disponibilidad visual y usan "En el carrito" con icono shopping-cart (sin check)', () => {
  const renderBlock = appJs.slice(
    appJs.indexOf('function renderRelatedProducts('),
    appJs.indexOf('window.openProductModal = function')
  );
  // No renderiza stock ni textos "disp." dentro de tarjetas relacionadas
  assert.doesNotMatch(renderBlock, /related-product-stock|disp\./);
  // Conserva la restricción real de stock para agotados
  assert.match(renderBlock, /const available = Number\(relatedProduct\.stock\) > 0;/);
  assert.match(renderBlock, /action\.disabled = !available;/);
  // Evita propagación accidental desde favoritos y carrito
  assert.match(renderBlock, /fav\.addEventListener\('click', event => \{\s*event\.stopPropagation\(\);/);
  assert.match(renderBlock, /action\.addEventListener\('click', event => \{\s*event\.stopPropagation\(\);/);

  // En syncProductCardStates, las tarjetas relacionadas muestran exactamente "En el carrito" con shopping-cart (nunca check)
  const syncBlock = appJs.slice(
    appJs.indexOf('function syncProductCardStates('),
    appJs.indexOf('window.syncProductCardStates = syncProductCardStates;')
  );
  assert.match(syncBlock, /const isRelatedAction = button\.classList\.contains\('related-product-action'\);/);
  assert.match(syncBlock, /lucideIconMarkup\('shopping-cart'\)\}<span>En el carrito<\/span>/);
  assert.match(appJs, /'shopping-cart':/);
});

test('carrusel horizontal nativo en todas las resoluciones sin superposición ni autoplay', () => {
  assert.match(detailCss, /#productDetailModal \.related-product-grid\s*\{[^}]*grid-auto-flow:\s*column/);
  assert.match(detailCss, /#productDetailModal \.related-product-grid\s*\{[^}]*overflow-x:\s*auto/);
  assert.match(detailCss, /#productDetailModal \.related-product-grid\s*\{[^}]*scroll-snap-type:\s*x mandatory/);
  assert.match(detailCss, /#productDetailModal \.related-product-card\s*\{[^}]*height:\s*100%/);
  assert.match(detailCss, /#productDetailModal \.related-product-name\s*\{[^}]*-webkit-line-clamp:\s*2/);
  // Sin temporizador de autoplay en el carrusel de relacionados
  const carouselBlock = appJs.slice(
    appJs.indexOf('let relatedCarouselWired = false;'),
    appJs.indexOf('window.openProductModal = function')
  );
  assert.doesNotMatch(carouselBlock, /setInterval/);
  assert.match(carouselBlock, /prefers-reduced-motion: reduce/);
  assert.match(carouselBlock, /event\.key === 'ArrowRight'/);
});
