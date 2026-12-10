const { readStorefrontSource } = require('./_helpers/page-source.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const publicDirectory = path.join(__dirname, '..', 'public');
const indexHtml = readStorefrontSource();
const OFFICIAL_LOGO = 'https://cris-cosmeticos-accesorios.web.app/favicon.png';

test('storefront SEO description matches the visible default footer copy', () => {
  const footerDescription = indexHtml.match(/description:\s*'([^']+)'/)?.[1];
  const metaDescription = indexHtml.match(/<meta name="description" content="([^"]+)">/)?.[1];

  assert.ok(footerDescription, 'default footer description is present');
  assert.equal(metaDescription, footerDescription);
  assert.doesNotMatch(footerDescription, /El Coca|9 de Octubre|Miguel Gamboa/);
  assert.match(indexHtml, /if \(footer\.description === legacyDescription\) footer\.description = 'Descubre Cris Cosmetics y Cris Accesorios\./);
});

test('storefront exposes crawlable canonical, social image, robots and sitemap metadata', () => {
  const canonical = 'https://cris-cosmeticos-accesorios.web.app/';
  const image = OFFICIAL_LOGO;

  assert.match(indexHtml, new RegExp(`<link rel="canonical" href="${canonical.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}">`));
  assert.ok(indexHtml.includes(`<meta property="og:image" content="${image}">`));
  assert.ok(indexHtml.includes(`<meta name="twitter:image" content="${image}">`));
  assert.ok(indexHtml.includes('<meta name="twitter:card" content="summary_large_image">'));
  assert.doesNotMatch(indexHtml, /<meta (?:property|name)="(?:og|twitter):image" content="[^"]*Logo%20Inicial/);
  assert.ok(fs.existsSync(path.join(publicDirectory, 'favicon.png')));
  assert.ok(fs.existsSync(path.join(publicDirectory, 'favicon-48.png')));
  assert.ok(fs.existsSync(path.join(publicDirectory, 'icon-192.png')));
  const adminHtml = fs.readFileSync(path.join(publicDirectory, 'admin.html'), 'utf8');
  for (const doc of [indexHtml, adminHtml]) {
    assert.match(doc, /sizes="48x48" href="\/favicon-48\.png/);
    assert.match(doc, /sizes="192x192" href="\/icon-192\.png/);
    assert.match(doc, /sizes="512x512" href="\/favicon\.png/);
  }
  assert.match(fs.readFileSync(path.join(publicDirectory, 'robots.txt'), 'utf8'), /Allow: \//);
  assert.match(fs.readFileSync(path.join(publicDirectory, 'robots.txt'), 'utf8'), /sitemap\.xml/);
  assert.match(fs.readFileSync(path.join(publicDirectory, 'sitemap.xml'), 'utf8'), /<loc>https:\/\/cris-cosmeticos-accesorios\.web\.app\/<\/loc>/);
});

test('store structured data identifies the local business for search and AI discovery', () => {
  const structuredData = indexHtml.match(/<script type="application\/ld\+json"[^>]*>\s*([\s\S]*?)\s*<\/script>/)?.[1];
  assert.ok(structuredData, 'JSON-LD structured data is present');

  const store = JSON.parse(structuredData);
  assert.equal(store['@type'], 'Store');
  assert.equal(store.name, 'Cris Cosmétics y Accesorios');
  assert.equal(store.telephone, '+593990244939');
  assert.equal(store.address.addressLocality, 'El Coca');
  assert.equal(store.address.addressCountry, 'EC');
  assert.equal(store.image, OFFICIAL_LOGO);
  assert.equal(store.logo, OFFICIAL_LOGO);
});

test('las páginas públicas usan URL canónicas limpias y locales tiene metadatos para buscadores y WhatsApp', () => {
  const read = name => fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8');
  for (const page of ['contacto', 'nosotros', 'politicas', 'locales']) {
    const html = read(`${page}.html`);
    assert.match(html, new RegExp(`<link rel="canonical" href="https://cris-cosmeticos-accesorios\\.web\\.app/${page}">`), page);
  }
  const locales = read('locales.html');
  assert.match(locales, /<meta name="description" content="[^"]{40,}">/);
  assert.match(locales, /<meta property="og:title" content="[^"]+">/);
  assert.match(locales, /<meta property="og:image" content="https:\/\/cris-cosmeticos-accesorios\.web\.app\/favicon\.png">/);
  const sitemap = read('sitemap.xml');
  for (const page of ['locales', 'contacto', 'nosotros', 'politicas']) assert.match(sitemap, new RegExp(`<loc>https://cris-cosmeticos-accesorios\\.web\\.app/${page}</loc>`));
});
