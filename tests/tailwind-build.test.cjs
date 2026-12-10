const { readStorefrontSource, readAdminSource } = require('./_helpers/page-source.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const compiledCss = fs.readFileSync(path.join(root, 'public', 'tailwind.css'), 'utf8');

test('public and admin pages load the compiled Tailwind stylesheet without the CDN runtime', () => {
  for (const file of ['public/index.html', 'public/admin.html']) {
    const html = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(html, /href="\.\/tailwind\.css"/);
    assert.doesNotMatch(html, /cdn\.tailwindcss\.com/);
  }

  assert.match(compiledCss, /\.bg-brand-600/);
  assert.match(compiledCss, /\.min-h-screen/);
});

test('realtime Firestore listeners are released on pagehide and resumed after bfcache restores', () => {
  for (const html of [readStorefrontSource(), readAdminSource()]) {
    assert.match(html, /window\.addEventListener\('pagehide', unsubscribeRealtimeListeners\)/);
    assert.match(html, /window\.addEventListener\('pageshow', event => \{\s*if \(!event\.persisted\) return;/);
    assert.match(html, /function subscribeRealtimeListener\(key, reference, onUpdate, onError\)/);
  }
});
