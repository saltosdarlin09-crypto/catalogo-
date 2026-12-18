const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const firebaseJson = fs.readFileSync(path.join(root, 'firebase.json'), 'utf8');
const indexHtml = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
const adminHtml = fs.readFileSync(path.join(root, 'public', 'admin.html'), 'utf8');
const storefrontJs = fs.readFileSync(path.join(root, 'public', 'storefront-app.js'), 'utf8');
const adminJs = fs.readFileSync(path.join(root, 'public', 'admin-app.js'), 'utf8');
const mediaFitJs = fs.readFileSync(path.join(root, 'public', 'storefront-media-fit.js'), 'utf8');

test('firebase.json incluye /locales en los encabezados no-cache', () => {
  assert.match(firebaseJson, /"source": "\{\/,\/admin,\/locales,\/contacto,\/nosotros,\/politicas,\*\*\/\*\.@\(html\|json\)\}"/);
});

test('index.html incluye h1 semántico, aria-label inicial, dimensiones de logo, defer y reserva CLS de marcas', () => {
  assert.match(indexHtml, /<h1 class="sr-only">Cris Cosmétics y Accesorios/);
  assert.match(indexHtml, /id="productDetailFavoriteBtn"[^>]*aria-label="Guardar en favoritos"/);
  assert.match(indexHtml, /<script src="\.\/home-enhancements\.js\?v=20261205" defer><\/script>/);
  assert.match(indexHtml, /id="brandLogoImg" width="330" height="82"/);
  assert.match(indexHtml, /id="footerLogoImg" width="228" height="84"/);
  assert.match(indexHtml, /#brandMarqueeTrack:empty \{ min-height: 56px; \}/);
  assert.match(indexHtml, /id="iosInstallBanner"[\s\S]*?loading="lazy"/);
});

test('storefront-media-fit.js deduplica sondas CORS en vuelo para evitar descargas duplicadas del logotipo', () => {
  assert.match(mediaFitJs, /const logoBoundsInflight = new Map\(\);/);
  assert.match(mediaFitJs, /logoBoundsInflight\.get\(key\)/);
  assert.match(mediaFitJs, /logoBoundsInflight\.delete\(key\)/);
});

test('storefront-app.js corrige label-content-name-mismatch, alerta agotados en carrito y previene pedidos duplicados', () => {
  assert.match(storefrontJs, /ariaLabel = `Agregar al carrito: \$\{name\}`/);
  assert.match(storefrontJs, /En el carrito: \$\{name\}\. Abrir carrito/);
  assert.match(storefrontJs, /No disponible — quítalo para continuar/);
  assert.match(storefrontJs, /lastCheckoutSubmission/);
  assert.match(storefrontJs, /width="110" height="50" loading="lazy"/);
  assert.match(storefrontJs, /width="960" height="411"/);
});

test('admin soporta contacto directo por WhatsApp, paginación de pedidos, aria-label y guardias RBAC consistentes', () => {
  assert.match(adminHtml, /id="ordersPaginationBar"/);
  assert.match(adminHtml, /id="modalOrderWhatsappLink"[^>]*target="_blank" rel="noopener noreferrer"/);
  assert.match(adminHtml, /onclick="closeBrandEditor\(\)" aria-label="Cerrar editor de marca"/);
  assert.match(adminJs, /const ORDERS_PAGE_SIZE = 25;/);
  assert.match(adminJs, /function buildCustomerOrderWhatsAppUrl\(order\)/);
  assert.match(adminJs, /window\.updateOrderStatus = async function[\s\S]*?requirePermission\('orders', 'edit'/);
  assert.match(adminJs, /window\.confirmWhatsAppRequest = async function[\s\S]*?requirePermission\('orders', 'edit'/);
  assert.match(adminJs, /window\.rejectWhatsAppRequest = async function[\s\S]*?requirePermission\('orders', 'edit'/);
  assert.match(adminJs, /window\.quickStockChange = async function[\s\S]*?requirePermission\('inventory', 'edit'/);
  assert.match(adminJs, /window\.saveDayBannerSelection = async function[\s\S]*?requirePermission\('storeDesign', 'edit'/);
});

test('productos sin foto en el administrador jamás se reemplazan por el logo de Google Drive', () => {
  assert.match(adminJs, /const DEFAULT_PRODUCT_IMAGE = '\.\/product-placeholder\.svg';/);
  assert.doesNotMatch(adminJs, /const DEFAULT_PRODUCT_IMAGE = 'https:\/\/lh3\.googleusercontent\.com\/d\/1piFMo1EvU1hvLMtDI4ROY15LBO1nZyds'/);
  assert.match(adminJs, /function isPlaceholderProductImage\(value\)/);
  assert.match(adminJs, /const primaryImage = images\[0\] \|\| '';/);
  assert.match(adminJs, /const savedImages = images\.length \? images : \(isPlaceholderProductImage\(p\.image\) \? \[\] : \[p\.image\]\);/);
});
