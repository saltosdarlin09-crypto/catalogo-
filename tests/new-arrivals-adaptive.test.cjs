const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const home = require('../public/home-enhancements.js');

const publicDir = path.join(__dirname, '../public');
const readPublic = name => fs.readFileSync(path.join(publicDir, name), 'utf8').replace(/\r\n/g, '\n');

test('Nuevos ingresos usa estructura Premium Minimalista, iconos Lucide y centrado adaptativo sin espacios vacíos', () => {
  const html = readPublic('index.html');
  const css = readPublic('home-enhancements.css');
  const js = readPublic('storefront-app.js');

  assert.match(html, /<section id="newArrivalsSection"[^>]*data-arrivals-overflow="false"/);
  assert.match(html, /id="homeViewAllNew"[^>]*>Ver todos →<\/button>/);
  assert.match(html, /id="newArrivalsPrevious"[^>]*hidden[^>]*>[\s\S]*?<svg class="cris-lucide"/);
  assert.match(html, /id="newArrivalsNext"[^>]*hidden[^>]*>[\s\S]*?<svg class="cris-lucide"/);

  assert.match(css, /#newArrivalsSection\[data-arrivals-overflow="false"\] #newArrivalsTrack\s*\{\s*justify-content:\s*center;/);
  assert.match(css, /#newArrivalsSection\[data-arrivals-overflow="true"\] #newArrivalsTrack\s*\{\s*justify-content:\s*flex-start;/);
  assert.match(css, /#newArrivalsSection\[data-arrivals-count="1"\] #newArrivalsTrack \.cris-home-card/);
  assert.match(css, /#newArrivalsSection #newArrivalsTrack \.cris-home-card \.home-fav\.is-favorite \.cris-lucide\s*\{[\s\S]*?fill:\s*#d81b67;/);
  assert.match(css, /#newArrivalsSection #newArrivalsTrack \.cris-home-card \.home-action\.is-in-cart/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?#newArrivalsSection #newArrivalsTrack \.cris-home-card/);

  assert.match(js, /function syncNewArrivalsAdaptiveLayout\(\)/);
  assert.match(js, /function ensureNewArrivalsResizeObserver\(track\)/);
  assert.match(js, /fav\.onclick=event=>\{event\.stopPropagation\(\);toggleFavorite\(p\.id\);\};/);
  assert.match(js, /action\.innerHTML=`\$\{lucideIconMarkup\('shopping-bag'\)\}<span>\$\{actionLabel\}<\/span>`;/);
  assert.ok(home.settings().arrivalsLimit >= 20, 'no debe existir un límite fijo de 6 productos nuevos');
});

test('syncNewArrivalsAdaptiveLayout adapta 0, 1, 2, 3, 4, 6, 10 y 20 productos en 320, 390, 768, 1024 y 1440 px', () => {
  const js = readPublic('storefront-app.js');
  const start = js.indexOf('let arrivalsRenderSignature = null;');
  const end = js.indexOf('function renderHomeOffers()', start);
  const snippet = js.slice(start, end) + '\nglobalThis.__arrivals = { renderNewArrivals, syncNewArrivalsAdaptiveLayout };';

  const makeEl = (id, width = 1200) => ({
    id,
    hidden: false,
    dataset: {},
    children: [],
    scrollLeft: 0,
    clientWidth: width,
    scrollWidth: width,
    classList: {
      set: new Set(),
      toggle(cls, force) { if (force) this.set.add(cls); else this.set.delete(cls); },
      contains(cls) { return this.set.has(cls); }
    },
    getBoundingClientRect() { return { width: this.clientWidth }; },
    replaceChildren(...nodes) { this.children = nodes; }
  });

  const section = makeEl('newArrivalsSection', 1200);
  const track = makeEl('newArrivalsTrack', 1200);
  const prev = makeEl('newArrivalsPrevious', 38);
  const next = makeEl('newArrivalsNext', 38);
  prev.hidden = true;
  next.hidden = true;

  let currentCardWidth = 226;
  let currentGap = 16;

  const sandbox = {
    window: {
      AppState: { products: [], homeDesign: { arrivals: true, arrivalsArrows: true, arrivalsAuto: false } },
      isProductNew: () => true,
      productNewnessDate: p => p.ts || 0,
      isPubliclyEligibleRelatedProduct: () => true,
      getComputedStyle: () => ({ columnGap: `${currentGap}px` }),
      requestAnimationFrame: cb => { cb(); return 1; },
      addEventListener: () => {}
    },
    document: {
      getElementById(id) {
        return ({
          newArrivalsSection: section,
          newArrivalsTrack: track,
          newArrivalsPrevious: prev,
          newArrivalsNext: next
        })[id] || null;
      }
    },
    CrisHome: {
      settings: home.settings,
      carousel: (_t, pBtn, nBtn, opts) => {
        if (pBtn) pBtn.hidden = !opts.arrows;
        if (nBtn) nBtn.hidden = !opts.arrows;
      }
    },
    homeEligible: p => Number(p.stock) > 0,
    homeCard: p => ({
      id: p.id,
      getBoundingClientRect: () => ({ width: currentCardWidth }),
      offsetWidth: currentCardWidth
    }),
    syncProductCardStates: () => {}
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(snippet, sandbox);

  const setProducts = count => {
    sandbox.window.AppState.products = Array.from({ length: count }, (_, i) => ({
      id: `n-${i + 1}`,
      name: `Producto nuevo ${i + 1}`,
      price: 9.99,
      stock: 5,
      ts: 1000 - i
    }));
  };

  const checkLayout = (count, trackWidth, cardWidth, gap, expectedOverflow, expectedMode) => {
    currentCardWidth = cardWidth;
    currentGap = gap;
    track.clientWidth = trackWidth;
    track.scrollWidth = Math.max(trackWidth, count * cardWidth + Math.max(0, count - 1) * gap);
    setProducts(count);
    sandbox.__arrivals.renderNewArrivals();
    if (count === 0) {
      assert.equal(section.classList.contains('hidden'), true);
      assert.equal(prev.hidden, true);
      assert.equal(next.hidden, true);
      return;
    }
    assert.equal(section.classList.contains('hidden'), false);
    assert.equal(track.children.length, count);
    assert.equal(section.dataset.arrivalsCount, String(count));
    assert.equal(section.dataset.arrivalsMode, expectedMode);
    assert.equal(section.dataset.arrivalsOverflow, expectedOverflow ? 'true' : 'false');
    assert.equal(prev.hidden, !expectedOverflow);
    assert.equal(next.hidden, !expectedOverflow);
  };

  // 0 productos -> sección oculta sin flechas
  checkLayout(0, 1200, 226, 16, false, 'single');
  // 1 producto en escritorio y celular -> centrado y sin flechas
  checkLayout(1, 1200, 226, 16, false, 'single');
  checkLayout(1, 320, 240, 12, false, 'single');
  // 2 y 3 productos en escritorio -> centrados y sin flechas
  checkLayout(2, 1200, 226, 16, false, 'group');
  checkLayout(3, 1200, 226, 16, false, 'group');
  // 3 productos en celular 390px -> desborda con carrusel táctil
  checkLayout(3, 350, 180, 12, true, 'group');
  // 4 productos en 1440px (caben) vs 768px (desborda)
  checkLayout(4, 1200, 226, 16, false, 'carousel');
  checkLayout(4, 700, 206, 16, true, 'carousel');
  // 6, 10 y 20 productos en 1440px -> carrusel con flechas y todos incluidos
  checkLayout(6, 1200, 226, 16, true, 'carousel');
  checkLayout(10, 1200, 226, 16, true, 'carousel');
  checkLayout(20, 1200, 226, 16, true, 'carousel');
});
