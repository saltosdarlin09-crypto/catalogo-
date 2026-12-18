const { readAdminSource } = require('./_helpers/page-source.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const html = readAdminSource();
const stockUpdateStart = html.indexOf('window.processStockBulkUpdate = async function()');
const stockUpdateEnd = html.indexOf('function buildWhatsAppUrl(', stockUpdateStart);
const stockUpdate = html.slice(stockUpdateStart, stockUpdateEnd);

function createStockBulkHarness({ products = [], sheetMatrix = [], sheets = null, fileName = 'stock.xlsx', csvBytes = null } = {}) {
  const adminJs = fs.readFileSync(path.join(__dirname, '../public/admin-app.js'), 'utf8').replace(/\r\n/g, '\n');
  const normCodeStart = adminJs.indexOf('function normalizeProductCode(value)');
  const normCodeEnd = adminJs.indexOf('function uniqueProductCodeKey(', normCodeStart);
  const helpersStart = adminJs.indexOf('function isSpreadsheetSummaryRow(');
  const helpersEnd = adminJs.indexOf('function savePendingStockItems(', helpersStart);
  const stockStart = adminJs.indexOf('const STOCK_CODE_HEADER_KEYS =');
  const stockEnd = adminJs.indexOf('function buildWhatsAppUrl(', stockStart);

  const snippet = [
    adminJs.slice(normCodeStart, normCodeEnd),
    adminJs.slice(helpersStart, helpersEnd),
    adminJs.slice(stockStart, stockEnd),
    'globalThis.__exports = { parseStockBulkQuantity, parseStockBulkPrice, parseStockUpdateSheetRows, readStockWorkbookFromBytes, normalizeSpreadsheetHeaderCell, processStockBulkUpdate: window.processStockBulkUpdate };'
  ].join('\n\n');

  const toasts = [];
  const savedPending = [];
  const batchUpdates = [];
  const openedSections = [];
  let loadProductsCalls = 0;

  const fileInput = { files: [{ name: fileName }], value: fileName };
  class FakeFileReader {
    readAsArrayBuffer() {
      const buffer = csvBytes ? csvBytes.buffer.slice(csvBytes.byteOffset, csvBytes.byteOffset + csvBytes.byteLength) : new Uint8Array([1, 2, 3]).buffer;
      Promise.resolve().then(() => this.onload?.({ target: { result: buffer } }));
    }
  }

  const workbookSheets = sheets || { Hoja1: sheetMatrix };
  const fakeXlsx = {
    read(input, opts) {
      if (opts?.type === 'string') {
        const sep = opts.FS || ',';
        const lines = String(input).split(/\r?\n/).filter(Boolean);
        const rows = lines.map(line => line.split(sep));
        return { SheetNames: ['CSV'], Sheets: { CSV: rows } };
      }
      return { SheetNames: Object.keys(workbookSheets), Sheets: workbookSheets };
    },
    utils: {
      sheet_to_json(sheet) {
        return sheet;
      }
    }
  };

  const sandbox = {
    window: {
      adminAccess: { require: () => true },
      AppState: { products: products.slice(), pendingStockItems: [] }
    },
    document: {
      getElementById(id) {
        if (id === 'stockBulkFileInput') return fileInput;
        return null;
      }
    },
    FileReader: FakeFileReader,
    Uint8Array,
    TextDecoder,
    XLSX: fakeXlsx,
    db: {},
    console: { log() {}, info() {}, warn() {}, error() {} },
    loadXlsx: async () => fakeXlsx,
    loadProducts: async () => { loadProductsCalls++; },
    isAccessoryFamily: family => String(family || '').toLowerCase().includes('accesor'),
    doc: (_db, _col, id) => ({ id }),
    writeBatch: () => ({
      update: (ref, data) => batchUpdates.push({ id: ref.id, data: JSON.parse(JSON.stringify(data)) }),
      commit: async () => {}
    }),
    savePendingStockItems: items => savedPending.push(JSON.parse(JSON.stringify(items))),
    openAdminSection: (tab, section) => openedSections.push({ tab, section }),
    showAdminToast: (message, type) => toasts.push({ message, type })
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(snippet, sandbox);

  return {
    exports: sandbox.__exports,
    toasts,
    savedPending,
    batchUpdates,
    openedSections,
    fileInput,
    getLoadProductsCalls: () => loadProductsCalls
  };
}

test('unknown stock codes are retained with code, name, price and stock and redirected to pending items', () => {
  assert.match(stockUpdate, /missingItems\.set\(code, pendingItem\)/);
  assert.match(stockUpdate, /No se actualizaron \$\{ambiguousCodes\.size\} filas con código ambiguo/);
  assert.match(stockUpdate, /savePendingStockItems\(\[\.\.\.missingItems\.values\(\)\]\)/);
  assert.match(stockUpdate, /openAdminSection\('inventory', 'inventory-pending'\)/);
  assert.match(html, /id="inventory-pending"[\s\S]*?id="pendingStockList"/);
  assert.match(html, /Codigo, Nombre, Precio, Stock/);
});

test('pending item action preloads product code, name, price and stock into the creation form', () => {
  assert.match(html, /id="pendingStockList"/);
  assert.match(html, /createButton\.addEventListener\('click', \(\) => window\.openPendingStockProduct\(item\)\)/);
  assert.match(html, /document\.getElementById\('formProdCode'\)\.value = item\.code/);
  assert.match(html, /document\.getElementById\('formProdStock'\)\.value = item\.stock/);
  assert.match(html, /nameInput\.value = item\.name/);
  assert.match(html, /priceInput\.value = Number\(item\.price\)\.toFixed\(2\)/);
});

test('pending items are persisted locally and removed only after a successful Firestore save', () => {
  assert.match(html, /localStorage\.getItem\('aura_pending_stock_items'\)/);
  assert.match(html, /localStorage\.setItem\('aura_pending_stock_items'/);
  const saveStart = html.indexOf('window.handleProductSubmit = async function(e)');
  const saveEnd = html.indexOf('function normalizeImportRow(', saveStart);
  const saveHandler = html.slice(saveStart, saveEnd);
  assert.ok(saveHandler.indexOf('await addDoc(collection(db, "products"), productData)') < saveHandler.indexOf('removePendingStockItem(code)'));
});

test('processStockBulkUpdate processes CODIGO,NOMBRE,PRECIO,STOCK for existing updates and pending new items', async () => {
  const harness = createStockBulkHarness({
    products: [{ id: 'p1', code: '02508', name: 'Labial Mate', family: 'Cosméticos', price: 3.00, stock: 3 }],
    sheetMatrix: [
      ['REPORTE DE INVENTARIO CRIS COSMÉTICS', '', '', ''],
      ['', '', '', ''],
      ['\uFEFFCODIGO', 'NOMBRE', 'PRECIO', 'STOCK'],
      ['02508', 'Labial Mate', '$4,50', '12,00'],
      ['NUEVO-001', 'Rubor Líquido Rosa', '6.25', '7.00'],
      ['NUEVO-001', 'Rubor Líquido Rosa', '6.25', '3'],
      ['NUEVO-CERO', 'Delineador Negro', '2,50', '0'],
      ['TOTAL', '', '', '22']
    ]
  });

  await harness.exports.processStockBulkUpdate();
  await new Promise(resolve => setImmediate(resolve));

  assert.deepEqual(
    harness.batchUpdates.map(u => ({ id: u.id, stock: u.data.stock, price: u.data.price })),
    [{ id: 'p1', stock: 12, price: 4.5 }]
  );
  assert.equal(harness.savedPending.length, 1);
  assert.deepEqual(harness.savedPending[0], [
    { code: 'NUEVO-001', name: 'Rubor Líquido Rosa', price: 6.25, stock: 10 },
    { code: 'NUEVO-CERO', name: 'Delineador Negro', price: 2.5, stock: 0 }
  ]);
  assert.deepEqual(harness.openedSections, [{ tab: 'inventory', section: 'inventory-pending' }]);
  assert.match(harness.toasts[0].message, /2 códigos no encontrados se agregaron a Artículos pendientes/);
});

test('processStockBulkUpdate parses Spanish semicolon Windows-1252 CSVs in CODIGO;NOMBRE;PRECIO;STOCK format', async () => {
  // "Código;Nombre;Precio;Stock\r\nEXIST-1;Rubor;5,75;4\r\nCOD-NUEVO;Brillo Labial;3,20;9\r\n" en Windows-1252 (0xF3 = ó)
  const latin1 = Uint8Array.from([
    0x43, 0xF3, 0x64, 0x69, 0x67, 0x6F, 0x3B,
    ...Buffer.from('Nombre;Precio;Stock\r\nEXIST-1;Rubor;5,75;4\r\nCOD-NUEVO;Brillo Labial;3,20;9\r\n', 'ascii')
  ]);
  const harness = createStockBulkHarness({
    products: [{ id: 'p2', code: 'EXIST-1', name: 'Rubor', family: 'Cosméticos', price: 4, stock: 1 }],
    fileName: 'stock-diario.csv',
    csvBytes: latin1
  });

  await harness.exports.processStockBulkUpdate();
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(harness.batchUpdates.length, 1);
  assert.equal(harness.batchUpdates[0].data.stock, 4);
  assert.equal(harness.batchUpdates[0].data.price, 5.75);
  assert.deepEqual(harness.savedPending[0], [{ code: 'COD-NUEVO', name: 'Brillo Labial', price: 3.2, stock: 9 }]);
  assert.deepEqual(harness.openedSections, [{ tab: 'inventory', section: 'inventory-pending' }]);
});

test('processStockBulkUpdate supports headerless 4-column [CODIGO,NOMBRE,PRECIO,STOCK] multi-sheet files and skips bad rows without aborting new codes', async () => {
  const harness = createStockBulkHarness({
    products: [{ id: 'p3', code: 'A1', name: 'Base', family: 'Cosméticos', price: 8, stock: 2 }],
    sheets: {
      Portada: [['Resumen general']],
      Stock: [
        ['A1', 'Base Fluida', '9.50', '5'],
        ['MAL-ROW', 'Error', '4.00', '-3'],
        ['NUEVO-OK', 'Polvo Compacto', '$7,99', '8']
      ]
    }
  });

  await harness.exports.processStockBulkUpdate();
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(harness.batchUpdates.length, 1);
  assert.equal(harness.batchUpdates[0].data.stock, 5);
  assert.equal(harness.batchUpdates[0].data.price, 9.5);
  assert.deepEqual(harness.savedPending[0], [{ code: 'NUEVO-OK', name: 'Polvo Compacto', price: 7.99, stock: 8 }]);
  assert.match(harness.toasts[0].message, /1 códigos no encontrados se agregaron a Artículos pendientes/);
  assert.match(harness.toasts[0].message, /1 filas con cantidad inválida \(MAL-ROW: "-3"\)/);
});

test('processStockBulkUpdate ignores UNIDAD/PRECIO UNIDAD columns and accepts thousands+decimals, unit suffixes and accounting zero', async () => {
  const harness = createStockBulkHarness({
    products: [{ id: 'p5', code: '0440', name: 'Crema Facial', family: 'Cosméticos', price: 2.00, stock: 1 }],
    sheetMatrix: [
      ['CODIGO', 'NOMBRE', 'UNIDAD', 'PRECIO UNIDAD', 'STOCK FINAL'],
      ['0440', 'Crema Facial', 'UND', '$3,50', '1,200.00'],
      ['01886', 'Labial Nuevo', 'UND', '4.25', '15 und'],
      ['01811', 'Polvo Nuevo', 'PZA', '5.00', '-']
    ]
  });

  await harness.exports.processStockBulkUpdate();
  await new Promise(resolve => setImmediate(resolve));

  assert.deepEqual(
    harness.batchUpdates.map(u => ({ id: u.id, stock: u.data.stock, price: u.data.price })),
    [{ id: 'p5', stock: 1200, price: 3.5 }]
  );
  assert.deepEqual(harness.savedPending[0], [
    { code: '01886', name: 'Labial Nuevo', price: 4.25, stock: 15 },
    { code: '01811', name: 'Polvo Nuevo', price: 5, stock: 0 }
  ]);
});

test('processStockBulkUpdate handles currency-formatted Stock Total ($7.0) and preserves retail price when column is Precio Costo', async () => {
  const harness = createStockBulkHarness({
    products: [{ id: 'p6', code: '0440', name: 'Labial Existente', family: 'Cosméticos', price: 5.50, stock: 1 }],
    sheetMatrix: [
      ['Código', 'Articulo', 'Precio Costo', 'Stock Total'],
      ['0440', 'Labial Existente', '$2.10', '$7.0'],
      ['01886', 'Producto Nuevo 1', '$1.50', '$1.0'],
      ['01811', 'Producto Nuevo 2', '$3.00', '$4.0'],
      ['01810', 'Producto Nuevo 3', '$0.80', '$2.0']
    ]
  });

  await harness.exports.processStockBulkUpdate();
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(harness.batchUpdates.length, 1);
  assert.equal(harness.batchUpdates[0].id, 'p6');
  assert.equal(harness.batchUpdates[0].data.stock, 7);
  assert.equal(harness.batchUpdates[0].data.price, undefined);
  assert.deepEqual(harness.savedPending[0], [
    { code: '01886', name: 'Producto Nuevo 1', price: 1.5, stock: 1 },
    { code: '01811', name: 'Producto Nuevo 2', price: 3, stock: 4 },
    { code: '01810', name: 'Producto Nuevo 3', price: 0.8, stock: 2 }
  ]);
  assert.deepEqual(harness.openedSections, [{ tab: 'inventory', section: 'inventory-pending' }]);
});

test('processStockBulkUpdate warns with detected headers when no valid code/stock columns match', async () => {
  const harness = createStockBulkHarness({
    products: [{ id: 'p4', code: 'X1', name: 'Polvo', family: 'Cosméticos', stock: 1 }],
    sheetMatrix: [
      ['ColumnaRara', 'OtraColumna'],
      ['abc', 'def']
    ]
  });

  await harness.exports.processStockBulkUpdate();
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(harness.batchUpdates.length, 0);
  assert.equal(harness.savedPending.length, 0);
  assert.equal(harness.toasts[0].type, 'warning');
  assert.match(harness.toasts[0].message, /No se detectaron filas válidas de Codigo, Nombre, Precio y Stock/);
  assert.match(harness.toasts[0].message, /ColumnaRara, OtraColumna/);
});
