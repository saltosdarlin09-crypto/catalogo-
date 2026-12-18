const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, 'public', rel), 'utf8');

const indexHtml = read('index.html');
const appJs = read('storefront-app.js');
const detailCss = read('product-detail.css');
const adminHtml = read('admin.html');
const adminJs = read('admin-app.js');
const swJs = read('sw.js');

test('visor ampliado reutiliza caché y decodificación con control de versión independiente, loader discreto y gestos', () => {
  assert.match(indexHtml, /id="productImageViewerLoader"/);
  assert.match(detailCss, /#productImageViewer #productImageViewerImage\.is-loading/);
  assert.match(detailCss, /#productImageViewer \.cris-viewer-loader/);
  // Reutiliza el único mapa modalDecodedImageCache con clave viewer::
  assert.match(appJs, /if \(mode === 'viewer'\) return `viewer::\$\{src\}`;/);
  const viewerSync = appJs.slice(
    appJs.indexOf('function syncProductImageViewerUi()'),
    appJs.indexOf('const showModalImage =')
  );
  assert.match(viewerSync, /const viewerRequestId = \+\+modalViewerImageRequestId;/);
  assert.match(viewerSync, /modalDecodedImageCache\.get\(viewerCacheKey\)/);
  assert.match(viewerSync, /setViewerImageLoadingState\(image, true\);/);
  assert.match(viewerSync, /loadAndDecodeDetailImage\(targetSrc, \{[\s\S]*mode: 'viewer'/);
  assert.match(viewerSync, /if \(viewerRequestId !== modalViewerImageRequestId \|\| viewer\.classList\.contains\('hidden'\) \|\| !modalProduct\) return;/);
  assert.match(viewerSync, /preloadAdjacentModalImages\(activeIndex, 'viewer'\);/);
  // Cierre invalida solicitudes pendientes y limpia estado de carga
  const closeViewer = appJs.slice(
    appJs.indexOf('window.closeProductImageViewer = function'),
    appJs.indexOf('window.toggleProductZoom = function')
  );
  assert.match(closeViewer, /modalViewerImageRequestId\+\+;/);
  assert.match(closeViewer, /setViewerImageLoadingState\(/);
  // Gestos táctiles en pantalla completa
  assert.match(appJs, /const productViewerEl = document\.getElementById\('productImageViewer'\);/);
});

test('unificación de carrito: una sola representación "En el carrito" con shopping-cart en toda la tienda', () => {
  const syncBlock = appJs.slice(
    appJs.indexOf('function syncProductCardStates('),
    appJs.indexOf('window.syncProductCardStates = syncProductCardStates;')
  );
  assert.doesNotMatch(syncBlock, /Ya está en el carrito/);
  assert.match(syncBlock, /lucideIconMarkup\('shopping-cart'\)\}<span>En el carrito<\/span>/);
  assert.match(syncBlock, /lucideIconMarkup\('shopping-bag'\)\}<span>\$\{escapeHtml\(label\)\}<\/span>/);
  // Encabezado, drawer carrito y estado en vista detallada usan shopping-cart
  assert.match(indexHtml, /id="cartBtn"[\s\S]*?cris-header-cart[\s\S]*?M2\.05 2\.05h2/);
  assert.match(indexHtml, /id="cartDrawer"[\s\S]*?M2\.05 2\.05h2/);
  assert.match(appJs, /cartStatusBtn\.innerHTML = `\$\{lucideIconMarkup\('shopping-cart'\)\}/);
});

test('iconografía canónica y coherencia entre encabezado, menú móvil, pie de página y administrador', async () => {
  const { LUCIDE_ICON_PATHS, getFamilyLucideIconName } = await import('../public/catalog-shared.js');
  for (const key of [
    'house', 'search', 'heart', 'shopping-cart', 'shopping-bag', 'share-2', 'link-2',
    'layout-grid', 'map-pin', 'circle-help', 'settings', 'pencil', 'trash-2',
    'image', 'boxes', 'package-check', 'zoom-in', 'zoom-out', 'x', 'chevron-left', 'chevron-right',
    'sparkles', 'gem', 'laptop'
  ]) {
    assert.ok(LUCIDE_ICON_PATHS[key], `falta icono Lucide ${key}`);
  }
  assert.equal(getFamilyLucideIconName('all'), 'layout-grid');
  assert.equal(getFamilyLucideIconName('Cosméticos'), 'sparkles');
  assert.equal(getFamilyLucideIconName('Accesorios'), 'gem');
  assert.equal(getFamilyLucideIconName('Tecnología'), 'laptop');

  // Mismos símbolos en desktopFamilyNav, mobileCategoryMenu y footer
  assert.match(appJs, /lucideIconMarkup\(getFamilyLucideIconName\(family\)\)/);
  assert.match(indexHtml, /footer-title"><svg class="cris-lucide"[^>]*><path d="M20 16V7[\s\S]*?Tecnología/);
  assert.match(indexHtml, /footer-title"><svg class="cris-lucide"[^>]*><path d="M6 3h12l4 6[\s\S]*?Accesorios/);
  assert.match(indexHtml, /footer-title"><svg class="cris-lucide"[^>]*><path d="M9\.937 15\.5[\s\S]*?Cosméticos/);
  assert.match(indexHtml, /footer-title"><svg class="cris-lucide"[^>]*><circle cx="12" cy="12" r="10"[\s\S]*?Ayuda/);
  // WhatsApp oficial conservado
  assert.match(indexHtml, /fa-brands fa-whatsapp/);
  // Admin usa iconos Lucide alineados para Inicio, Productos, Inventario, Pedidos, Configuración, Editar, Eliminar
  assert.match(adminHtml, /data-admin-nav="dashboard"[\s\S]*?cris-lucide/);
  assert.match(adminJs, /lucideIconMarkup\('pencil'\)/);
  assert.match(adminJs, /lucideIconMarkup\('trash-2'\)/);
});

test('logotipos automáticos de categorías son canónicos por concepto y conservan logotipos personalizados', async () => {
  const { getCategoryAutoLogoUri, resolveCanonicalCategoryConcept } = await import('../public/catalog-shared.js');

  // Equivalentes semánticos con distinta capitalización, acentos, espacios o familia -> MISMA URI exacta
  assert.equal(
    getCategoryAutoLogoUri('Labiales', 'Cosméticos'),
    getCategoryAutoLogoUri('  labial ', 'Otros')
  );
  assert.equal(
    getCategoryAutoLogoUri('Lápices labiales', 'Cosméticos'),
    getCategoryAutoLogoUri('lapices labiales', '')
  );
  assert.equal(
    getCategoryAutoLogoUri('Cuidado capilar', 'Cosméticos'),
    getCategoryAutoLogoUri('Cabello', 'Accesorios')
  );
  assert.equal(
    getCategoryAutoLogoUri('Anillos', 'Accesorios'),
    getCategoryAutoLogoUri('ANILLOS', '')
  );

  // Conceptos distintos NO colisionan por nombre de familia
  assert.equal(resolveCanonicalCategoryConcept('Calzado / sandalias', 'Accesorios').conceptId, 'calzado');
  assert.equal(resolveCanonicalCategoryConcept('Hogar inteligente y gadgets', 'Tecnología').conceptId, 'hogar-smart');
  assert.equal(resolveCanonicalCategoryConcept('Audífonos', 'Tecnología').conceptId, 'audio');
  assert.notEqual(
    getCategoryAutoLogoUri('Calzado / sandalias', 'Accesorios'),
    getCategoryAutoLogoUri('Collares', 'Accesorios')
  );
  assert.notEqual(
    getCategoryAutoLogoUri('Hogar inteligente y gadgets', 'Tecnología'),
    getCategoryAutoLogoUri('Audífonos', 'Tecnología')
  );
  // Logotipos personalizados configurados por admin se respetan prioritariamente
  assert.match(appJs, /if \(isValidImageUrl\(customCategoryLogo\)\)/);
});

test('etiqueta discreta "Última unidad" solo cuando stock efectivo === 1 y sin tarjeta ni animaciones', () => {
  const fnCode = appJs.slice(
    appJs.indexOf('function getEffectiveProductStock('),
    appJs.indexOf('function isProductFavorite(')
  );
  const ctx = {};
  vm.runInNewContext(fnCode, ctx);
  const eff = ctx.getEffectiveProductStock;

  assert.equal(eff({ stock: 1 }), 1);
  assert.equal(eff({ stock: 5 }), 5);
  assert.equal(eff({ stock: 0 }), 0);
  assert.equal(eff({ stock: 5 }, { stock: 1 }), 1);
  assert.equal(eff({ stock: 1 }, { stock: 4 }), 1);
  assert.equal(eff({ stock: 5 }, { stock: 0 }), 0);
  assert.equal(eff({ stock: 5 }, { stock: '' }), 5);
  // Inventario inválido -> null (nunca muestra "Última unidad")
  assert.equal(eff({ stock: '' }), null);
  assert.equal(eff({ stock: null }), null);
  assert.equal(eff({ stock: 'abc' }), null);
  assert.equal(eff({ stock: -2 }), null);
  assert.equal(eff({ stock: 5 }, { stock: 'NaN' }), null);

  // HTML + CSS de etiqueta discreta junto al precio
  assert.match(indexHtml, /id="productDetailLastUnit" class="cris-last-unit" hidden>Última unidad<\/span>/);
  const lastUnitCss = detailCss.slice(
    detailCss.indexOf('.cris-last-unit {'),
    detailCss.indexOf('.cris-last-unit[hidden]')
  );
  assert.match(lastUnitCss, /color:\s*#dc2626/i);
  assert.match(lastUnitCss, /font-weight:\s*600/);
  assert.match(lastUnitCss, /text-shadow:/);
  assert.match(lastUnitCss, /background:\s*transparent/);
  assert.match(lastUnitCss, /border:\s*0/);
  assert.doesNotMatch(lastUnitCss, /animation\s*:/);

  // PWA Service Worker actualizado sin caché indiscriminado de fotos originales
  assert.match(swJs, /const CACHE_NAME = 'cris-store-shell-v6';/);
  assert.doesNotMatch(swJs, /res\.cloudinary\.com/);
});

test('menú móvil muestra un único icono Lucide por elemento sin pseudo-elementos duplicados', () => {
  const storefrontCss = fs.readFileSync(path.join(root, 'public', 'storefront.css'), 'utf8');
  assert.doesNotMatch(storefrontCss, /#mobileCategoryMenu\s*>\s*button[^\{]*::before/);
  assert.doesNotMatch(storefrontCss, /#mobileCategoryMenu\s*>\s*details\s*>\s*summary::before/);
  assert.match(storefrontCss, /#mobileCategoryMenu\s+\.cris-mobile-nav-icon\s*\{/);
});
