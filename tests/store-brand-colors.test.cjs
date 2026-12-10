const { readStorefrontSource } = require('./_helpers/page-source.cjs');
const assert = require('node:assert/strict');
const test = require('node:test');

const indexHtml = readStorefrontSource();

test('store header and footer retain their brand colors without Tailwind utilities', () => {
  assert.doesNotMatch(indexHtml, /#storeTopbar|id="storeTopbar"/i);
  assert.match(indexHtml, /#storeHeader\s*\{[^}]*background-color:\s*#ffffff/i);
  assert.match(indexHtml, /#storeFooter\s*\{[^}]*background-color:\s*#fce7f3[^}]*background-image:\s*none[^}]*color:\s*#831843/i);
});
