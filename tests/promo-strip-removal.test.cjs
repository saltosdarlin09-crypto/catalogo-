const { readStorefrontSource, readAdminSource } = require('./_helpers/page-source.cjs');
// Regresión: la franja rosa animada bajo el encabezado se eliminó del proyecto activo.
// Este archivo es la única referencia permitida a sus identificadores antiguos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const publicDir = path.join(__dirname, '..', 'public');
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? walk(full) : [full];
});
const activeFiles = walk(publicDir).filter(file => /\.(html|js|css|json|webmanifest|xml|txt)$/i.test(file));
const read = name => fs.readFileSync(path.join(publicDir, name), 'utf8');
const index = readStorefrontSource();
const admin = readAdminSource();
const cssFiles = activeFiles.filter(file => file.endsWith('.css'));

const LEGACY_IDENTIFIERS = /crisPromo|crisPromoMove|cris-promo|--promo-duration|CrisHome\s*\.\s*promo|function\s+promo\s*\(|homePromoPreview|refreshHomePromoPreview|home_promo\b/;
const LEGACY_TEXTS = /Compra fácil y segura|Las mejores marcas['"]|Pedidos por WhatsApp['"]|['"]Novedades['"]/i;
const LEGACY_KEYS = ['promo', 'messages', 'speed', 'direction', 'bg', 'fg'];

test('1. no existe el contenedor HTML de la franja', () => {
  assert.doesNotMatch(index, /id=["']crisPromo["']|class=["'][^"']*cris-promo/);
  const header = index.slice(index.indexOf('<header'), index.indexOf('</header>'));
  assert.doesNotMatch(header, /role=["']region["'][^>]*aria-label=["']Información de la tienda["']/);
});

test('2 y 3. no quedan estilos, animaciones ni variables CSS de la franja (incluido tailwind.css compilado)', () => {
  assert.ok(cssFiles.some(file => file.endsWith('tailwind.css')), 'se revisa el CSS compilado');
  for (const file of cssFiles) {
    const css = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(css, /promo/i, path.relative(publicDir, file));
  }
  const inlineStyles = [...index.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n');
  assert.doesNotMatch(inlineStyles, /promo/i);
});

test('4 y 7. no existen funciones, textos predeterminados ni mecanismos que reconstruyan la franja', () => {
  for (const file of activeFiles) {
    const source = fs.readFileSync(file, 'utf8');
    const name = path.relative(publicDir, file);
    assert.doesNotMatch(source, LEGACY_IDENTIFIERS, name);
    assert.doesNotMatch(source, LEGACY_TEXTS, name);
  }
  const CrisHome = require('../public/home-enhancements.js');
  assert.equal(CrisHome.promo, undefined);
  assert.deepEqual(Object.keys(CrisHome).sort(), ['carousel', 'category', 'settings', 'uniqueCategories', 'url']);
});

test('5. el panel administrativo no ofrece controles de la franja', () => {
  for (const key of LEGACY_KEYS) assert.doesNotMatch(admin, new RegExp(`id=["']home_${key}["']`), `home_${key}`);
  const fields = admin.match(/const homeFields\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(fields, 'homeFields existe');
  for (const key of LEGACY_KEYS) assert.doesNotMatch(fields[1], new RegExp(`\\["${key}"`), key);
  assert.match(fields[1], /\["heroAuto", "check"\]/, 'el resto del diseño de inicio se conserva');
});

test('6. no quedan espacios reservados: el espaciador mide la cabecera real', () => {
  const header = index.slice(index.indexOf('<header'), index.indexOf('</header>') + 9);
  assert.match(header, /<\/aside>\s*<\/div>\s*<\/header>$/, 'la cabecera termina sin contenedores vacíos');
  assert.match(index, /const height = Math\.ceil\(header\.getBoundingClientRect\(\)\.height\);/);
  assert.match(index, /new ResizeObserver\(update\)/);
  assert.match(index, /<div id="storeHeaderSpacer" aria-hidden="true"><\/div>\s*<script>[\s\S]*?<\/script>\s*<div class="max-w-7xl w-full mx-auto px-4 cris-hero-shell">/,
    'el banner fotográfico va inmediatamente después de la cabecera');
});

test('8. una configuración antigua simulada de Firebase no puede recuperar la franja', () => {
  const CrisHome = require('../public/home-enhancements.js');
  const legacy = { promo: true, messages: ['Compra fácil y segura', 'Las mejores marcas', 'Pedidos por WhatsApp', 'Novedades'],
    speed: 45, direction: 'right', bg: '#ec0874', fg: '#ffffff', heroAuto: false, heroSeconds: 9 };
  const settings = CrisHome.settings(legacy);
  for (const key of LEGACY_KEYS) assert.equal(settings[key], undefined, key);
  assert.equal(settings.heroAuto, false, 'otras claves de homeDesign siguen funcionando');
  assert.equal(settings.heroSeconds, 9);
  const defaults = CrisHome.settings(undefined);
  for (const key of LEGACY_KEYS) assert.equal(defaults[key], undefined, `predeterminado ${key}`);
});

test('9 y 10. ni la recarga ni el cambio de tamaño vuelven a dibujar la franja', () => {
  assert.match(index, /function applyHomeDesign\(\)\{renderNewArrivals\(\);renderHomeOffers\(\);renderHomeCategories\(\);\}/);
  assert.match(index, /setTimeout\(\(\)=>\{renderBrandMarquee\(\);\},200\)/);
  assert.doesNotMatch(index, /localStorage\.[gs]etItem\(['"][^'"]*promo/i);
  assert.doesNotMatch(index, /sessionStorage/);
  if (activeFiles.some(file => /(^|[\\/])(sw|service-worker)\.js$/i.test(file))) {
    const sw = read('sw.js');
    assert.match(sw, /event\.respondWith\(\s*fetch\(request\)/, 'el Service Worker debe usar red-primero para no servir páginas antiguas');
    assert.doesNotMatch(sw, /promo/i);
  }
  assert.match(index, /home-enhancements\.css\?v=20261205/, 'versión nueva para descartar CSS en caché');
  assert.match(index, /home-enhancements\.js\?v=20261205/, 'versión nueva para descartar JS en caché');
  assert.match(admin, /home-enhancements\.js\?v=20261205/);
});

test('11 y 12. el banner fotográfico, el catálogo y el administrador se conservan', () => {
  assert.match(index, /id="featuredProductsTrack"/);
  assert.match(index, /id="brandMarqueeTrack"/);
  assert.match(index, /id="newArrivalsTrack"/);
  assert.match(index, /id="mainProductsGrid"/);
  assert.match(index, /href="\.\/locales\.html"/);
  assert.match(admin, /id="settings-home-design"/);
  assert.match(admin, /id="homeSaveDesign"/);
  assert.match(admin, /id="heroPhotoSave"/);
});
