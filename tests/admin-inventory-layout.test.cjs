const { readAdminSource } = require('./_helpers/page-source.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const html = readAdminSource();
const css = fs.readFileSync(path.join(root, 'public', 'admin-settings.css'), 'utf8');

test('inventory form and product list use separate full-width panels', () => {
  assert.match(html, /class="admin-inventory-layout"/);
  assert.match(html, /id="inventory-product-create" class="admin-product-card/);
  assert.match(html, /id="inventory-list" class="admin-inventory-card/);
  assert.match(css, /\.admin-inventory-layout\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
});

test('product form uses readable paired fields and stacks them on narrow screens', () => {
  assert.match(html, /id="productForm" class="admin-product-form/);
  assert.match(html, /class="admin-form-row grid grid-cols-1 sm:grid-cols-2/);
  assert.match(css, /\.admin-product-form\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(css, /@media \(max-width: 767px\)[\s\S]*?\.admin-product-form\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
});

test('inventory actions stay visible and the table can scroll horizontally', () => {
  assert.match(css, /\.inventory-table-wrap\s*\{[^}]*overflow-x:\s*auto/);
  assert.match(css, /@media \(min-width: 768px\)[\s\S]*?\.inventory-responsive-table\s*\{[^}]*min-width:\s*1020px/);
  assert.match(html, /class="inventory-row-actions"[\s\S]*?class="inventory-action-edit">Editar[\s\S]*?class="inventory-action-duplicate">Duplicar[\s\S]*?class="inventory-action-delete">Eliminar/);
});
