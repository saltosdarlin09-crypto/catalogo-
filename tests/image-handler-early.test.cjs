const { readStorefrontSource } = require('./_helpers/page-source.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = readStorefrontSource();
test('La funcion de respaldo existe antes de que se procese el HTML de productos', () => {
  const handler = html.indexOf('window.handleProductImageError = function(imageElement)');
  const image = html.indexOf('id="productImageViewerImage"');
  const module = html.indexOf('<script type="module"');
  assert.ok(handler > 0 && handler < image && handler < module);
  assert.equal(html.match(/window\.handleProductImageError = function\(imageElement\)/g).length, 1);
});
