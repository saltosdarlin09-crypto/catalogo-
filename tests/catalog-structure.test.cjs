const { readStorefrontSource } = require('./_helpers/page-source.cjs');
// Migrado desde test_catalog.py para ejecutarse con `npm test` (lectura UTF-8 explícita).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const publicDir = path.join(__dirname, '..', 'public');
const index = readStorefrontSource();

function publicFiles(dir = publicDir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return publicFiles(full);
    return /\.(html|css|js)$/.test(entry.name) ? [full] : [];
  });
}

test('la franja promocional retirada no deja referencias en archivos publicados', () => {
  for (const file of publicFiles()) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /crisPromo|cris-promo|--promo-duration|CrisHome\s*\.\s*promo/i, path.relative(publicDir, file));
  }
});

test('se conservan las secciones y funciones de la portada', () => {
  for (const id of ['storeHeader', 'storeHeaderSpacer', 'dailyProductsSection', 'featuredProductsTrack', 'subfamilyBar', 'brandMarqueeTrack', 'newArrivalsSection', 'homeOffers', 'homeCategories', 'brandLogoImg', 'footerLogoImg', 'catalogSection']) {
    assert.ok(index.includes(`id="${id}"`), id);
  }
  for (const fn of ['renderBrandMarquee', 'renderNewArrivals', 'renderHomeOffers', 'renderHomeCategories', 'renderFeaturedProductsCarousel', 'syncHeaderSpace']) {
    assert.ok(index.includes(`function ${fn}`), fn);
  }
});

test('no queda un elemento reservado entre la cabecera y su espaciador', () => {
  assert.match(index, /<\/header>\s*<div id="storeHeaderSpacer"/);
});
