const { readStorefrontSource } = require('./_helpers/page-source.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = readStorefrontSource();

test('El logo del encabezado y del pie toman la misma configuración de Firestore', () => {
  const logoModule = fs.readFileSync(path.join(__dirname, '..', 'public', 'store-logo.js'), 'utf8');
  assert.match(html, /function syncStoreLogoImages\(\)/);
  assert.match(html, /window\.CrisStoreLogo\.sync\(window\.AppState\.logoUrl/);
  assert.match(logoModule, /const ids = \['brandLogoImg', 'footerLogoImg'\]/);
  // Firestore es la única fuente: no se recupera un logotipo antiguo guardado en el navegador.
  assert.match(logoModule, /localStorage\.removeItem\('aura_brand_logo'\)/);
  assert.doesNotMatch(html, /localStorage\.getItem\('aura_brand_logo'\)/);
});
test('Si falla una fotografía, muestra respaldo integrado sin segunda solicitud HTTP', () => {
  assert.match(html, /const INLINE_PRODUCT_FALLBACK = 'data:image\/svg\+xml,'/);
  assert.match(html, /imageElement\.src = INLINE_PRODUCT_FALLBACK/);
  assert.doesNotMatch(html, /imageElement\.src = DEFAULT_PRODUCT_IMAGE;/);
});
test('El visor de imágenes maneja los fallos y no depende de un tercero para respaldo del logo', () => {
  assert.match(html, /id="productImageViewerImage"[^>]+onerror="window\.handleProductImageError\(this\)"/);
  assert.doesNotMatch(html, /placehold\.co/);
});
