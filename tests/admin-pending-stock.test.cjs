const { readAdminSource } = require('./_helpers/page-source.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const html = readAdminSource();
const stockUpdateStart = html.indexOf('window.processStockBulkUpdate = async function()');
const stockUpdateEnd = html.indexOf('function buildWhatsAppUrl(', stockUpdateStart);
const stockUpdate = html.slice(stockUpdateStart, stockUpdateEnd);

test('unknown stock codes are retained with their imported quantities and redirected to pending items', () => {
  assert.match(stockUpdate, /missingItems\.set\(code, \{ code, stock: totalStock \}\)/);
  assert.match(stockUpdate, /No se actualizaron \$\{ambiguousCodes\.size\} filas con código ambiguo/);
  assert.match(stockUpdate, /savePendingStockItems\(\[\.\.\.missingItems\.values\(\)\]\)/);
  assert.match(stockUpdate, /openAdminSection\('inventory', 'inventory-pending'\)/);
  assert.match(html, /id="inventory-pending"[\s\S]*?id="pendingStockList"/);
});

test('pending item action preloads product code and stock into the creation form', () => {
  assert.match(html, /id="pendingStockList"/);
  assert.match(html, /createButton\.addEventListener\('click', \(\) => window\.openPendingStockProduct\(item\)\)/);
  assert.match(html, /document\.getElementById\('formProdCode'\)\.value = item\.code/);
  assert.match(html, /document\.getElementById\('formProdStock'\)\.value = item\.stock/);
});

test('pending items are persisted locally and removed only after a successful Firestore save', () => {
  assert.match(html, /localStorage\.getItem\('aura_pending_stock_items'\)/);
  assert.match(html, /localStorage\.setItem\('aura_pending_stock_items'/);
  const saveStart = html.indexOf('window.handleProductSubmit = async function(e)');
  const saveEnd = html.indexOf('function normalizeImportRow(', saveStart);
  const saveHandler = html.slice(saveStart, saveEnd);
  assert.ok(saveHandler.indexOf('await addDoc(collection(db, "products"), productData)') < saveHandler.indexOf('removePendingStockItem(code)'));
});
