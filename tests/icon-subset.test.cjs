// Las páginas públicas usan un subconjunto propio de Font Awesome (≈5 KB en lugar de ≈380 KB).
// Si se añade un icono nuevo, regenerar con: python scripts/build-icon-subset.py <carpeta FA 6.4.0>
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const pub = path.join(__dirname, '..', 'public');
const read = name => fs.readFileSync(path.join(pub, name), 'utf8');
const PUBLIC_PAGES = ['index.html', 'contacto.html', 'nosotros.html', 'politicas.html', 'locales.html'];
const PUBLIC_SCRIPTS = ['storefront-app.js', 'storefront-media-fit.js', 'product-variants.js', 'product-related.js', 'product-newness.js', 'store-contact.js',
  'home-enhancements.js', 'store-logo.js', 'informational-page.js', 'locales.js'];
const MODIFIERS = new Set(['solid', 'regular', 'brands', 'fw', 'spin', 'pulse', 'lg', 'xs', 'sm', 'xl', '2x', '3x']);
const css = read('fontawesome-store.css');

test('cada icono usado por las páginas públicas existe en el subconjunto', () => {
  const source = [...PUBLIC_PAGES, ...PUBLIC_SCRIPTS].map(read).join('\n');
  // Solo nombres de clase (no rutas como fonts/fa-store-solid.woff2).
  const icons = [...new Set([...source.matchAll(/(?<![\w/.-])fa-([a-z0-9]+(?:-[a-z0-9]+)*)(?![\w.])/g)].map(m => m[1]))].filter(name => !MODIFIERS.has(name));
  assert.ok(icons.length > 20);
  const missing = icons.filter(name => !css.includes(`.fa-${name}:before{content:`));
  assert.deepEqual(missing, [], 'regenerar con scripts/build-icon-subset.py');
});

test('las fuentes del subconjunto existen y son ligeras', () => {
  for (const name of ['fa-store-solid.woff2', 'fa-store-regular.woff2', 'fa-store-brands.woff2']) {
    const file = path.join(pub, 'fonts', name);
    const bytes = fs.readFileSync(file);
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'wOF2', name);
    assert.ok(bytes.length < 20000, `${name}: ${bytes.length} bytes`);
    assert.match(css, new RegExp(`url\\(fonts/${name.replace('.', '\\.')}\\) format\\("woff2"\\)`));
  }
  assert.match(css, /Font Awesome Free 6\.4\.0[\s\S]*CC BY 4\.0[\s\S]*SIL OFL 1\.1/, 'se conserva la atribución de licencia');
});

test('las páginas públicas no descargan Font Awesome completo; el administrador sí lo conserva', () => {
  for (const page of PUBLIC_PAGES) assert.doesNotMatch(read(page), /cdnjs\.cloudflare\.com\/ajax\/libs\/font-awesome/, page);
  for (const page of ['index.html', 'contacto.html', 'nosotros.html', 'politicas.html']) assert.match(read(page), /<link rel="stylesheet" href="\.\/fontawesome-store\.css">/, page);
  assert.match(read('admin.html'), /font-awesome\/6\.4\.0\/css\/all\.min\.css/);
});
