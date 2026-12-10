const { readAdminSource } = require('./_helpers/page-source.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = name => fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8');
const admin = readAdminSource();
const editorUx = read('admin-product-editor-ux.js');
const accessJs = read('admin-access.js');

function slice(source, start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from, `no se encontró ${start}`);
  return source.slice(from, to);
}

function loadClassifier() {
  const code = slice(admin, 'function isSpreadsheetSummaryRow(code, name) {', 'function normalizeImportRow(')
    + slice(admin, 'function productHasPhoto(p)', 'function matchesInventoryStatus(')
    + slice(admin, 'function matchesInventoryStatus(', 'const inventoryView = ');
  const context = { window: {} };
  vm.createContext(context);
  vm.runInContext(`${code}; this.matches = matchesInventoryStatus; this.counts = productCodeCounts;`, context);
  return context;
}

test('los indicadores se calculan solo con los productos cargados y sin consultas', () => {
  const ctx = loadClassifier();
  const products = [
    { id: 'a', code: '0001', name: 'Labial', price: 5, stock: 0, images: ['https://res.cloudinary.com/x/image/upload/a.jpg'] },
    { id: 'b', code: '0002', name: 'Base', price: 9, stock: 3, images: [], variants: [{ name: 'Nude' }] },
    { id: 'c', code: '0002', name: 'Base copia', price: 9, stock: 12, images: [] },
    { id: 'd', code: 'TOTAL', name: '870 productos registrados', price: 6.41, stock: 11281, images: [] },
    { id: 'e', code: '0005', name: 'Oculto', price: 2, stock: 1, images: ['https://res.cloudinary.com/x/image/upload/e.jpg'], hidden: true }
  ];
  const summary = ctx.window.classifyAdminProducts(products);
  assert.deepEqual({ ...summary }, { total: 5, visible: 1, nophoto: 3, available: 4, out: 1, low: 2, variants: 1, review: 3, hidden: 1 });
  const codeCounts = ctx.counts(products);
  assert.deepEqual(products.filter(p => ctx.matches(p, 'review', codeCounts)).map(p => p.id), ['b', 'c', 'd']);
  assert.deepEqual(products.filter(p => ctx.matches(p, 'low', codeCounts)).map(p => p.id), ['b', 'e']);
  const classifier = slice(admin, 'window.classifyAdminProducts = function', 'function matchesInventoryStatus(');
  assert.doesNotMatch(classifier, /getDocs|getDoc\(|onSnapshot|fetch\(/);
});

test('las filas de totales de Excel se marcan y no se importan como productos', () => {
  const ctx = loadClassifier();
  const isSummary = vm.runInContext('isSpreadsheetSummaryRow', ctx);
  assert.equal(isSummary('TOTAL', ''), true);
  assert.equal(isSummary('subtotal', ''), true);
  assert.equal(isSummary('', '870 productos registrados'), true);
  assert.equal(isSummary('0359', 'Total Repair shampoo'), false, 'un producto real llamado Total no se descarta');
  assert.match(admin, /const importedRows = parsedRows\.filter\(item => !isSpreadsheetSummaryRow\(item\.codeFromFile, item\.name\)\);/);
});

test('el tablero muestra indicadores reales que abren el listado filtrado', () => {
  const dashboard = slice(admin, '<div id="adminTabDashboard"', '<!-- Tab Pedidos y Consulta -->');
  for (const [id, filter] of [['kpiTotal', 'all'], ['kpiVisible', 'visible'], ['kpiNoPhoto', 'nophoto'], ['kpiAvailable', 'available'], ['kpiOut', 'out'], ['kpiLow', 'low']]) {
    assert.match(dashboard, new RegExp(`data-admin-filter="${filter}"><small>[^<]+</small><strong id="${id}">`));
  }
  assert.match(dashboard, /data-admin-go="orders" data-admin-filter="request">/);
  assert.match(dashboard, /<details id="crisDiagnosticsDetails" class="admin-v2-collapsible">/);
  assert.match(dashboard, /Herramientas avanzadas<\/summary>/);
  // Sin pedidos cargados se muestra un guion, no una cifra inventada.
  assert.match(admin, /setText\('kpiRequests', ordersReady \? String\(allOrders\.filter\(order => order\.isRequest\)\.length\) : '—'\);/);
});

test('Plan Spark: filtrar pedidos no vuelve a leer Firestore', () => {
  assert.match(admin, /window\.applyOrderFilters = function\(\) \{\s*window\.renderOrdersTable\(\);\s*\};/);
  const render = slice(admin, 'window.renderOrdersTable = function', 'const DEFAULT_PRODUCT_IMAGE');
  assert.doesNotMatch(render, /getDocs|getDoc\(|fetchOrders\(/);
  assert.match(admin, /if \(tab === 'orders'\) window\.loadOrdersIfStale\(\);/);
  assert.match(admin, /if \(tab === 'dashboard'\) window\.loadOrdersIfStale\(\);/);
  assert.match(admin, /const directSnap = await getDoc\(doc\(db, 'orders', String\(orderId\)\)\);/);
});

test('Plan Spark: el catálogo del panel solo se lee después de verificar al administrador', () => {
  assert.match(admin, /if \(window\.adminAccess\?\.authenticated\) subscribeProductsRealtime\(\);\s*document\.addEventListener\('cris:admin-unlocked', \(\) => subscribeProductsRealtime\(\)\);/);
  assert.doesNotMatch(admin, /subscribeAdminStorefrontSettings\(\);\s*subscribeProductsRealtime\(\);/);
  assert.match(accessJs, /function unlock\(\) \{[\s\S]{0,700}try \{ document\.dispatchEvent\(new CustomEvent\('cris:admin-unlocked'\)\); \} catch/);
  // La verificación de permisos no cambia.
  assert.match(accessJs, /authenticated = hasPermission\(user, token\);\s*if \(authenticated\) unlock\(\);/);
});

test('la tabla de productos pagina, ordena y conserva los ceros iniciales del código', () => {
  assert.match(admin, /<select id="inventoryPageSize"[^>]*><option value="25">25<\/option><option value="50" selected>50<\/option><option value="100">100<\/option><\/select>/);
  for (const label of ['Foto', 'Código', 'Producto', 'Marca', 'Categoría', 'Precio', 'Stock', 'Variantes', 'Estado', 'Acciones']) assert.match(admin, new RegExp(`<th class="px-3 py-3[^"]*">${label}</th>`));
  assert.match(admin, /const pageProducts = filteredProducts\.slice\(\(inventoryView\.page - 1\) \* pageSize, inventoryView\.page \* pageSize\);/);
  assert.match(admin, /`="\$\{String\(p\.code \|\| ''\)\.replace\(\/"\/g, ''\)\}"`/);
  assert.match(admin, /code: \(raw\.code \|\| raw\.productCode \|\| ''\)\.toString\(\)\.trim\(\)\.toUpperCase\(\)/);
});

test('la ficha usa borradores locales por usuario y producto, sin escribir en Firestore', () => {
  assert.match(editorUx, /`\$\{DRAFT_PREFIX\}\$\{uid\}:\$\{productId \|\| 'nuevo'\}`/);
  assert.doesNotMatch(editorUx, /firebasejs|getFirestore|setDoc\(|updateDoc\(|addDoc\(|fetch\(/);
  assert.match(editorUx, /restore\.addEventListener\('click'/, 'restaurar es una acción manual');
  assert.match(editorUx, /window\.addEventListener\('beforeunload'/);
  assert.match(editorUx, /form\.addEventListener\('invalid'/);
  assert.match(admin, /if \(document\.getElementById\('saveProdBtn'\)\?\.disabled\) return;/);
  assert.match(admin, /document\.dispatchEvent\(new CustomEvent\('cris:product-saved'/);
  assert.match(admin, /<script src="\.\/admin-product-editor-ux\.js\?v=20261205" defer><\/script>/);
});

test('el diagnóstico no hace consultas nuevas y enlaza a las consolas oficiales', () => {
  const diag = read('system-diagnostics.js');
  assert.doesNotMatch(diag, /fetch\(|XMLHttpRequest|getDocs|getDoc\(|onSnapshot|setInterval/);
  assert.match(diag, /No disponible/);
  for (const url of ['https://console.firebase.google.com/', 'https://console.cloudinary.com/', 'https://dash.cloudflare.com/']) assert.ok(diag.includes(`'${url}'`), url);
  assert.match(diag, /link\.rel = 'noopener noreferrer';/);
  assert.match(diag, /element\.textContent = text;/, 'los textos se insertan como texto, no como HTML');
});