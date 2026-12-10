const { readStorefrontSource } = require('./_helpers/page-source.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const publicDir = path.join(__dirname, '..', 'public');
const html = readStorefrontSource();
const logoSource = fs.readFileSync(path.join(publicDir, 'store-logo.js'), 'utf8');

// DOM mínimo para ejecutar store-logo.js tal como lo carga la tienda.
function setup() {
  const element = attrs => ({
    attrs: { ...attrs },
    get src() { return this.attrs.src || ''; },
    set src(value) { this.attrs.src = value; },
    get content() { return this.attrs.content || ''; },
    set content(value) { this.attrs.content = value; },
    getAttribute(name) { return this.attrs[name] ?? null; },
    setAttribute(name, value) { this.attrs[name] = String(value); },
    removeAttribute(name) { delete this.attrs[name]; }
  });
  const nodes = {
    brandLogoImg: element({ 'data-logo-pending': 'true' }),
    footerLogoImg: element({ 'data-logo-pending': 'true' }),
    storeFavicon: element({ href: 'favicon.png', type: 'image/png' }),
    storeStructuredData: { textContent: JSON.stringify({ '@type': 'Store', logo: 'https://static/logo.png', image: 'https://static/logo.png' }) }
  };
  const metas = {
    'meta[property="og:image"]': element({ content: 'https://static/logo.png' }),
    'meta[name="twitter:image"]': element({ content: 'https://static/logo.png' })
  };
  const probes = [];
  class FakeImage { constructor() { probes.push(this); } }
  const window = {};
  vm.runInNewContext(logoSource, {
    window, URL, Image: FakeImage,
    location: { href: 'https://cris.example/', origin: 'https://cris.example' },
    localStorage: { removeItem() {} },
    document: {
      getElementById: id => nodes[id] || null,
      querySelector: selector => metas[selector] || null,
      createElement: () => element({}),
      head: { appendChild() {} }
    }
  });
  return { logo: window.CrisStoreLogo, nodes, metas, probes };
}

test('La configuración del logo de Firestore actualiza el encabezado y el pie', () => {
  assert.match(html, /function syncStoreLogoImages\(\)/);
  assert.match(html, /window\.CrisStoreLogo\.sync\(window\.AppState\.logoUrl, window\.AppState\.assetVersion\)/);
  assert.match(html, /if \(!snapshot\.metadata\.fromCache\) window\.AppState\.logoUrl = String\(data\.logoUrl \|\| ''\)/);
  assert.match(html, /<script src="\.\/store-logo\.js\?v=\d+" defer><\/script>/);
  assert.match(logoSource, /const ids = \['brandLogoImg', 'footerLogoImg'\]/);

  const { logo, nodes, metas, probes } = setup();
  const url = 'https://res.cloudinary.com/demo/image/upload/v1/catalog/store-logos/logo.webp';
  logo.sync(url, 5);
  assert.equal(nodes.brandLogoImg.src, '', 'no se muestra hasta confirmar que la imagen carga');
  probes.at(-1).onload();
  const expected = `${url}?v=5`;
  assert.equal(nodes.brandLogoImg.src, expected);
  assert.equal(nodes.footerLogoImg.src, expected);
  assert.equal(nodes.brandLogoImg.getAttribute('data-logo-pending'), null);
  // El favicon cuadrado oficial (CC) y los metadatos de Google Search no se sobrescriben con el logo horizontal del encabezado.
  assert.equal(nodes.storeFavicon.getAttribute('href'), 'favicon.png');
  assert.equal(metas['meta[property="og:image"]'].content, 'https://static/logo.png');
  assert.equal(JSON.parse(nodes.storeStructuredData.textContent).logo, 'https://static/logo.png');
});

test('Conserva favicon.png como icono oficial y evita bucles si falla Cloudinary', () => {
  assert.match(html, /<link rel="icon" id="storeFavicon" type="image\/png" sizes="512x512" href="\/favicon\.png/);
  assert.match(html, /<img id="loaderLogoImg" src="\.\/favicon\.png"/);
  assert.ok(fs.existsSync(path.join(publicDir, 'favicon.png')));

  const { logo, nodes, metas, probes } = setup();
  // Sin logotipo confirmado: icono provisional y metadatos estáticos intactos.
  assert.equal(nodes.storeFavicon.getAttribute('href'), 'favicon.png');
  assert.equal(nodes.brandLogoImg.src, '');
  assert.equal(metas['meta[property="og:image"]'].content, 'https://static/logo.png');
  assert.equal(JSON.parse(nodes.storeStructuredData.textContent).logo, 'https://static/logo.png');

  const url = 'https://res.cloudinary.com/demo/image/upload/v1/broken.webp';
  logo.sync(url, 1);
  const probeCount = probes.length;
  probes.at(-1).onerror();
  // Un fallo no reintenta solo (sin bucle) ni muestra un logotipo antiguo.
  assert.equal(probes.length, probeCount);
  assert.equal(nodes.brandLogoImg.src, '');
  assert.equal(nodes.storeFavicon.getAttribute('href'), 'favicon.png');
  // La siguiente sincronización desde Firestore sí puede reintentar una vez.
  logo.sync(url, 1);
  assert.equal(probes.length, probeCount + 1);
});

test('Solo acepta logotipos HTTPS sin credenciales o del mismo origen', () => {
  const { logo } = setup();
  for (const value of ['javascript:alert(1)', 'data:image/png;base64,abc', 'blob:https://cris.example/1', 'http://otro.example/logo.png', 'https://user:pass@cris.example/logo.png', '']) {
    assert.equal(logo.resolve(value, 1), '', value);
  }
  assert.equal(logo.resolve('/logo.png', 2), 'https://cris.example/logo.png?v=2');
  assert.equal(logo.resolve('https://res.cloudinary.com/demo/image/upload/v1/logo.png', 3), 'https://res.cloudinary.com/demo/image/upload/v1/logo.png?v=3');
});
