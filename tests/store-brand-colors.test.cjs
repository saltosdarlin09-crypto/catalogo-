const { readStorefrontSource } = require('./_helpers/page-source.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const indexHtml = readStorefrontSource();
const homeEnhancementsCss = fs.readFileSync(path.join(__dirname, '..', 'public', 'home-enhancements.css'), 'utf8');

test('store header and footer retain their brand colors without Tailwind utilities', () => {
  assert.doesNotMatch(indexHtml, /#storeTopbar|id="storeTopbar"/i);
  assert.match(indexHtml, /#storeHeader\s*\{[^}]*background-color:\s*#ffffff/i);
  assert.match(indexHtml, /#storeFooter\s*\{[^}]*background-color:\s*#fce7f3[^}]*background-image:\s*none[^}]*color:\s*#831843/i);
});

test('footer logo integrates cleanly on pink background without white card, shadow or filters', () => {
  const wrapBlocks = [...indexHtml.matchAll(/#storeFooter\s+\.footer-logo-wrap\s*\{([^}]*)\}/g)].map(m => m[1]);
  assert.ok(wrapBlocks.length >= 2, 'footer-logo-wrap rules exist');
  for (const block of wrapBlocks) {
    assert.doesNotMatch(block, /rgba\(\s*255\s*,\s*255\s*,\s*255/i, 'no white card background on footer-logo-wrap');
    assert.doesNotMatch(block, /box-shadow:(?!\s*none\b)/i, 'no shadow/relief on footer-logo-wrap');
    assert.doesNotMatch(block, /border-radius:(?!\s*0\b)/i, 'no rounded card border on footer-logo-wrap');
    assert.doesNotMatch(block, /padding:(?!\s*0\b)/i, 'no card padding on footer-logo-wrap');
  }
  const imgBlocks = [...indexHtml.matchAll(/#storeFooter\s+\.footer-logo-image\s*\{([^}]*)\}/g)].map(m => m[1]);
  assert.ok(imgBlocks.length >= 2, 'footer-logo-image rules exist');
  for (const block of imgBlocks) {
    assert.doesNotMatch(block, /mix-blend-mode|filter\s*:/i, 'no destructive CSS filters or blend modes on footer logo');
  }
});

test('barra de familias no tiene fondo blanco ni borde superior y conserva sus botones intactos', () => {
  assert.match(homeEnhancementsCss, /\.cris-family-shell\{background:transparent;/);
  assert.match(homeEnhancementsCss, /\.cris-family-shell #desktopFamilyNav\{[^}]*background:transparent;border-top:0\}/);
  assert.match(indexHtml, /#desktopFamilyNav \.family-nav-button\.is-active/);
});
