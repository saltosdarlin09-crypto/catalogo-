const { readStorefrontSource } = require('./_helpers/page-source.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const indexHtml = readStorefrontSource();

test('store header and footer retain their brand colors without Tailwind utilities', () => {
  assert.match(indexHtml, /#storeTopbar\s*\{[^}]*background-color:\s*#131921/i);
  assert.match(indexHtml, /id="storeTopbar"/);
  assert.match(indexHtml, /#storeHeader\s*\{[^}]*background-color:\s*#ffffff/i);
  assert.match(indexHtml, /#storeFooter\s*\{[^}]*background-color:\s*#fce7f3[^}]*background-image:\s*none[^}]*color:\s*#831843/i);
});
