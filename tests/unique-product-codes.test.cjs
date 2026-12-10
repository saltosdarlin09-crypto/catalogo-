const { readStorefrontSource, readAdminSource } = require('./_helpers/page-source.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const admin = readAdminSource();
const submitStart = admin.indexOf('window.handleProductSubmit = async function(e)');
const submitEnd = admin.indexOf('function normalizeImportRow(', submitStart);
const submitHandler = admin.slice(submitStart, submitEnd);
const importStart = admin.indexOf('window.processExcelUpload = async function()');
const importEnd = admin.indexOf('window.processStockBulkUpdate = async function()', importStart);
const importHandler = admin.slice(importStart, importEnd);
const stockStart = admin.indexOf('window.processStockBulkUpdate = async function()');
const stockEnd = admin.indexOf('function buildWhatsAppUrl(', stockStart);
const stockHandler = admin.slice(stockStart, stockEnd);

test('códigos protegidos normalizan tildes y cubren Cosméticos y Tecnología, no otras familias', () => {
  assert.match(admin, /function normalizeProductFamily\(value\)/);
  assert.match(admin, /return \['cosmeticos', 'tecnologia'\]\.includes\(normalizeProductFamily\(family\)\)/);
  assert.match(admin, /function normalizeProductCode\(value\)[\s\S]*?\.trim\(\)\.toUpperCase\(\)/);
});

test('crear o editar productos protegidos rechaza códigos ya usados por otra ficha', () => {
  assert.match(submitHandler, /await getDocs\(collection\(db, 'products'\)\)/);
  assert.match(submitHandler, /product\.id !== editId/);
  assert.match(submitHandler, /protectsUniqueProductCode\(product\.family\)/);
  assert.match(submitHandler, /ya está registrado en Cosméticos o Tecnología/);
});

test('la carga masiva omite y reporta códigos repetidos en las dos familias protegidas', () => {
  assert.match(importHandler, /protectedCodes\.has\(normalizedCode\) \|\| importedProtectedCodes\.has\(normalizedCode\)/);
  assert.match(importHandler, /duplicateCount\+\+/);
  assert.match(importHandler, /Se omitieron \$\{duplicateCount\} filas con códigos duplicados/);
  assert.match(importHandler, /protectedFamily \? null : existingByCode\.get\(key\)/);
});

test('los códigos generados para productos protegidos y duplicados también se revisan', () => {
  assert.match(admin, /function generateUniqueProductCode\(/);
  assert.match(submitHandler, /generateUniqueProductCode\(name, family, products\)/);
  assert.match(admin, /copy\.code = generateUniqueProductCode\(copy\.name, copy\.family/);
});

test('Accesorios agrupa códigos repetidos y suma stock general conservando stock por variante', () => {
  assert.match(admin, /function isAccessoryFamily\(family\)/);
  assert.match(importHandler, /const accessoryImportGroups = new Map\(\)/);
  assert.match(importHandler, /accessoryImportGroups\.get\(imported\.codeFromFile\)\.push\(imported\)/);
  assert.match(importHandler, /const totalStock = group\.reduce\(\(total, item\) => total \+ item\.stock, 0\)/);
  assert.match(importHandler, /const variantStocks = new Map\(\)/);
  assert.match(importHandler, /previous\.stock === null \|\| variantStock === null[\s\S]*?previous\.stock \+ variantStock/);
  assert.match(importHandler, /variants: \[\.\.\.variantStocks\.values\(\)\]/);
  assert.match(importHandler, /processedAccessoryCodes\.has\(normalizedCode\)/);
  assert.match(submitHandler, /if \(isAccessoryFamily\(family\)\)[\s\S]*?await updateDoc\(doc\(db, 'products', editId\), productData\)/);
});

test('el editor permite marcar agotada una variante sin cambiar el stock general', () => {
  const variants = fs.readFileSync(path.join(__dirname, '../public/product-variants.js'), 'utf8');
  const storefront = readStorefrontSource();
  assert.match(variants, /data-variant-sold-out/);
  assert.match(variants, /stockInput\.value = '0'/);
  // Una variante queda agotada por su propio stock o cuando el producto completo no tiene existencias.
  assert.match(storefront, /const soldOut = Number\(product\.stock\) <= 0 \|\| \(variant\.stock !== undefined && variant\.stock !== null && variant\.stock !== '' && Number\(variant\.stock\) <= 0\)[\s\S]*?btn\.disabled=soldOut/);
  assert.match(storefront, /if \(variant && variant\.stock[\s\S]*?está agotada/);
  assert.match(stockHandler, /change\.variantStocks\.set\(variant\.name, nextStock\)/);
  assert.match(stockHandler, /if \(change\.stock !== undefined\)[\s\S]*?if \(change\.variantStocks\.size\)/);
  assert.match(stockHandler, /data\.variants = \(Array\.isArray\(product\.variants\)/);
  assert.match(submitHandler, /variants\.some\(variant => variant\.stock !== null && !Number\.isSafeInteger\(variant\.stock\)\)/);
  assert.match(admin, /variant\.stock === 0 \? 'Agotado'/);
});

test('cambio rápido de stock afecta solo a la ficha seleccionada', () => {
  const quickStockStart = admin.indexOf('window.quickStockChange = async function(id, delta)');
  const quickStockEnd = admin.indexOf('window.deleteProduct = async function(id)', quickStockStart);
  const quickStockHandler = admin.slice(quickStockStart, quickStockEnd);
  assert.match(quickStockHandler, /updateDoc\(doc\(db, "products", id\)/);
  assert.doesNotMatch(quickStockHandler, /getAccessoryProductsByCode|accessoryPeers/);
});
