const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const publicDir = path.join(__dirname, '..', 'public');
const read = name => fs.readFileSync(path.join(publicDir, name), 'utf8');

test('index.html carga CSS y JS modularizados en lugar de bloques monolíticos inline', () => {
  const html = read('index.html');
  const lines = html.split(/\r?\n/).length;
  assert.ok(lines < 800, `index.html debería mantenerse liviano (actual: ${lines} líneas)`);
  assert.match(html, /<link rel="stylesheet" href="\.\/storefront\.css">/);
  assert.match(html, /<link rel="modulepreload" href="\.\/firebase-config\.js">/);
  assert.match(html, /<link rel="modulepreload" href="\.\/storefront-app\.js">/);
  assert.match(html, /<script src="\.\/storefront-media-fit\.js" defer><\/script>/);
  assert.match(html, /<script type="module" src="\.\/storefront-app\.js"><\/script>/);
  assert.doesNotMatch(html, /<script type="module">/);
});

test('admin.html carga CSS y JS modularizados en lugar de bloques monolíticos inline', () => {
  const html = read('admin.html');
  const lines = html.split(/\r?\n/).length;
  assert.ok(lines < 1200, `admin.html debería mantenerse liviano (actual: ${lines} líneas)`);
  assert.match(html, /<link rel="stylesheet" href="\.\/admin-core\.css">/);
  assert.match(html, /<script type="module" src="\.\/admin-app\.js"><\/script>/);
  assert.doesNotMatch(html, /<script type="module">/);
});

test('firebase-config.js centraliza la configuración pública de Firebase en todos los módulos', () => {
  const config = read('firebase-config.js');
  assert.match(config, /export const firebaseConfig = \{/);
  for (const file of ['storefront-app.js', 'admin-app.js', 'informational-page.js', 'locales.js']) {
    const src = read(file);
    assert.match(src, /import \{ firebaseConfig \} from ['"]\.\/firebase-config\.js['"];/, file);
    assert.doesNotMatch(src, /const firebaseConfig\s*=/, file);
  }
});

test('todos los módulos JavaScript extraídos tienen sintaxis válida', () => {
  for (const file of ['firebase-config.js', 'storefront-media-fit.js', 'storefront-app.js', 'admin-app.js']) {
    execFileSync(process.execPath, ['--check', path.join(publicDir, file)], { stdio: 'pipe' });
  }
});
