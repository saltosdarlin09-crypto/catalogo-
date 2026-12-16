const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, 'public', rel), 'utf8');

const appJs = read('storefront-app.js');
const sharedJs = read('catalog-shared.js');
const detailCss = read('product-detail.css');

function createMockElement(tag, dataset = {}) {
  const attrs = new Map();
  const classes = new Set();
  return {
    tagName: tag.toUpperCase(),
    dataset: { ...dataset },
    disabled: false,
    title: '',
    innerHTML: '',
    textContent: '',
    classList: {
      add: (...names) => names.forEach(n => classes.add(n)),
      remove: (...names) => names.forEach(n => classes.delete(n)),
      toggle: (name, force) => {
        const shouldHave = force === undefined ? !classes.has(name) : Boolean(force);
        if (shouldHave) classes.add(name);
        else classes.delete(name);
        return shouldHave;
      },
      contains: name => classes.has(name)
    },
    setAttribute(name, value) { attrs.set(name, String(value)); },
    getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
    removeAttribute(name) { attrs.delete(name); },
    querySelector(sel) {
      if (sel === 'svg.cris-lucide') return this.innerHTML.includes('class="cris-lucide') ? {} : null;
      return null;
    }
  };
}

function createSyncHarness(products, initialFavorites = [], initialCart = []) {
  const iconSlice = sharedJs.slice(
    sharedJs.indexOf('const LUCIDE_ICON_PATHS = {'),
    sharedJs.indexOf('function getFamilyLucideIconName(')
  );
  const syncSlice = appJs.slice(
    appJs.indexOf('function getEffectiveProductStock('),
    appJs.indexOf('function normalizeSubfamilyMap(')
  );
  const toggleSlice = appJs.slice(
    appJs.indexOf('function toggleFavorite(id){'),
    appJs.indexOf("document.addEventListener('DOMContentLoaded'")
  );

  const favButtons = [];
  const cartButtons = [];
  const storage = {};
  let badgeUpdated = 0;
  let cartDrawerOpened = 0;
  const addToCartCalls = [];

  const windowObj = {
    AppState: {
      products,
      favorites: [...initialFavorites],
      cart: [...initialCart]
    },
    matchMedia: () => ({ matches: false }),
    setTimeout: () => 0,
    toggleCartDrawer(open) { if (open) cartDrawerOpened++; },
    addToCart(id, tone, btn) {
      addToCartCalls.push({ id, tone, btn });
      const prod = windowObj.AppState.products.find(p => String(p.id) === String(id));
      if (!prod || prod.stock <= 0) return;
      if ((prod.variants?.length && !tone) || prod.sizes?.length) return;
      windowObj.AppState.cart.push({ id: prod.id, name: prod.name, price: prod.price, quantity: 1, selectedTone: tone || '', selectedSize: '' });
      windowObj.syncProductCardStates(id, { animateCart: true });
    }
  };

  const documentObj = {
    getElementById: () => null,
    querySelectorAll(selector) {
      if (selector === '[data-favorite-product]') return favButtons;
      if (selector === '[data-cart-product]') return cartButtons;
      return [];
    }
  };

  const ctx = {
    window: windowObj,
    document: documentObj,
    modalProduct: null,
    escapeHtml: v => String(v ?? ''),
    persistShopState(key, value) { storage[key] = JSON.parse(JSON.stringify(value)); },
    updateFavoritesBadge() { badgeUpdated++; },
    requestAnimationFrame: fn => fn()
  };

  vm.runInNewContext(`${iconSlice}\n${syncSlice}\n${toggleSlice}`, ctx);
  return { ctx, windowObj, favButtons, cartButtons, storage, getBadgeUpdates: () => badgeUpdated, getCartDrawerOpened: () => cartDrawerOpened, addToCartCalls };
}

test('favoritos: alterna corazón relleno, aria-pressed, aria-label y sincroniza varias tarjetas sin duplicar', () => {
  const products = [
    { id: 'p1', name: 'Labial Rose', price: 10, stock: 5, variants: [], sizes: [] }
  ];
  const h = createSyncHarness(products);
  const catalogFav = createMockElement('button', { favoriteProduct: 'p1', productName: 'Labial Rose' });
  const homeFav = createMockElement('button', { favoriteProduct: 'p1', productName: 'Labial Rose' });
  const relatedFav = createMockElement('button', { favoriteProduct: 'p1', productName: 'Labial Rose' });
  h.favButtons.push(catalogFav, homeFav, relatedFav);

  // Estado inicial inactivo
  h.ctx.syncProductCardStates();
  for (const btn of [catalogFav, homeFav, relatedFav]) {
    assert.equal(btn.getAttribute('aria-pressed'), 'false');
    assert.equal(btn.classList.contains('is-favorite'), false);
    assert.match(btn.getAttribute('aria-label'), /Guardar Labial Rose en favoritos/);
    assert.match(btn.innerHTML, /class="cris-lucide"/);
  }

  // Agregar a favoritos
  h.ctx.toggleFavorite('p1');
  assert.deepEqual(Array.from(h.storage.aura_favorites), ['p1']);
  assert.equal(h.getBadgeUpdates(), 1);
  for (const btn of [catalogFav, homeFav, relatedFav]) {
    assert.equal(btn.getAttribute('aria-pressed'), 'true');
    assert.equal(btn.classList.contains('is-favorite'), true);
    assert.match(btn.getAttribute('aria-label'), /Quitar Labial Rose de favoritos/);
  }

  // Eliminar de favoritos
  h.ctx.toggleFavorite('p1');
  assert.deepEqual(Array.from(h.storage.aura_favorites), []);
  assert.equal(h.getBadgeUpdates(), 2);
  for (const btn of [catalogFav, homeFav, relatedFav]) {
    assert.equal(btn.getAttribute('aria-pressed'), 'false');
    assert.equal(btn.classList.contains('is-favorite'), false);
  }
});

test('carrito: primer clic agrega y cambia a "En el carrito" (shopping-cart); segundo clic abre carrito sin duplicar unidades', () => {
  const products = [
    { id: 'simple', name: 'Crema Facial', price: 15, stock: 4, variants: [], sizes: [] },
    { id: 'toned', name: 'Labial Mate', price: 12, stock: 5, variants: [{ name: 'Nude', stock: 3 }], sizes: [] },
    { id: 'sized', name: 'Anillo Dorado', price: 8, stock: 3, variants: [], sizes: ['6', '7'] },
    { id: 'soldout', name: 'Rimel Agotado', price: 9, stock: 0, variants: [], sizes: [] }
  ];
  const h = createSyncHarness(products);
  const simpleCatalogBtn = createMockElement('button', { cartProduct: 'simple', productName: 'Crema Facial' });
  const simpleHomeBtn = createMockElement('button', { cartProduct: 'simple', productName: 'Crema Facial' });
  simpleHomeBtn.classList.add('home-action');
  const tonedBtn = createMockElement('button', { cartProduct: 'toned', productName: 'Labial Mate' });
  const sizedBtn = createMockElement('button', { cartProduct: 'sized', productName: 'Anillo Dorado' });
  const soldOutBtn = createMockElement('button', { cartProduct: 'soldout', productName: 'Rimel Agotado' });
  h.cartButtons.push(simpleCatalogBtn, simpleHomeBtn, tonedBtn, sizedBtn, soldOutBtn);

  // Estado inicial
  h.ctx.syncProductCardStates();
  assert.match(simpleCatalogBtn.innerHTML, /Agregar al carrito/);
  assert.equal(simpleCatalogBtn.dataset.inCart, 'false');
  assert.match(tonedBtn.innerHTML, /Elegir tono/);
  assert.match(sizedBtn.innerHTML, /Elegir talla/);
  assert.match(soldOutBtn.innerHTML, /Agotado/);
  assert.equal(soldOutBtn.disabled, true);

  // Primer clic en producto simple -> agrega 1 unidad y sincroniza ambas tarjetas
  h.ctx.handleExteriorCartButtonClick('simple', simpleCatalogBtn);
  assert.equal(h.windowObj.AppState.cart.length, 1);
  assert.equal(h.windowObj.AppState.cart[0].quantity, 1);
  assert.equal(h.getCartDrawerOpened(), 0);
  for (const btn of [simpleCatalogBtn, simpleHomeBtn]) {
    assert.equal(btn.dataset.inCart, 'true');
    assert.equal(btn.classList.contains('is-in-cart'), true);
    assert.match(btn.innerHTML, /En el carrito/);
    assert.match(btn.innerHTML, /M2\.05 2\.05h2/);
    assert.doesNotMatch(btn.innerHTML, /Ya está en el carrito/);
  }

  // Segundo clic sobre "En el carrito" -> abre carrito SIN agregar otra unidad
  h.ctx.handleExteriorCartButtonClick('simple', simpleCatalogBtn);
  assert.equal(h.windowObj.AppState.cart.length, 1);
  assert.equal(h.windowObj.AppState.cart[0].quantity, 1);
  assert.equal(h.getCartDrawerOpened(), 1);

  // Producto con variantes ya agregado (p. ej. desde vista detallada) -> tarjeta muestra "En el carrito" y clic abre carrito
  h.windowObj.AppState.cart.push({ id: 'toned', name: 'Labial Mate', price: 12, quantity: 1, selectedTone: 'Nude', selectedSize: '' });
  h.ctx.syncProductCardStates('toned');
  assert.equal(tonedBtn.dataset.inCart, 'true');
  assert.match(tonedBtn.innerHTML, /En el carrito/);
  h.ctx.handleExteriorCartButtonClick('toned', tonedBtn);
  assert.equal(h.getCartDrawerOpened(), 2);
  assert.equal(h.windowObj.AppState.cart.filter(i => i.id === 'toned').length, 1);

  // Eliminar del carrito restaura botón inicial
  h.windowObj.AppState.cart = [];
  h.ctx.syncProductCardStates();
  assert.equal(simpleCatalogBtn.dataset.inCart, 'false');
  assert.match(simpleCatalogBtn.innerHTML, /Agregar al carrito/);
  assert.equal(tonedBtn.dataset.inCart, 'false');
  assert.match(tonedBtn.innerHTML, /Elegir tono/);

  // Producto sin stock nunca abre carrito ni se agrega
  h.ctx.handleExteriorCartButtonClick('soldout', soldOutBtn);
  assert.equal(h.windowObj.AppState.cart.length, 0);
  assert.equal(h.getCartDrawerOpened(), 2);
});

test('persistencia y sincronización sin claves nuevas ni redibujado innecesario del catálogo', () => {
  // toggleFavorite no redibuja todo el catálogo
  const toggleFn = appJs.slice(appJs.indexOf('function toggleFavorite(id){'), appJs.indexOf("document.addEventListener('DOMContentLoaded'"));
  assert.doesNotMatch(toggleFn, /renderCatalog\(\)/);
  assert.match(toggleFn, /syncProductCardStates\(key/);

  // Inicialización al cargar la página restaura badge del carrito y estados visuales
  assert.match(appJs, /updateFavoritesBadge\(\);\s*updateCartBadge\(\);\s*syncProductCardStates\(\);/);
  // Sincronización entre pestañas con storage para aura_favorites y aura_cart
  assert.match(appJs, /window\.addEventListener\('storage'/);
  assert.match(appJs, /event\.key === 'aura_favorites'/);
  assert.match(appJs, /event\.key === 'aura_cart'/);
  // Sin dblclick nativo en botones del carrito
  assert.doesNotMatch(appJs, /cart-product[\s\S]{0,120}dblclick/);
  // Corazón relleno en rosa corporativo y estado "Ya está en el carrito" definidos en CSS
  assert.match(detailCss, /\[data-favorite-product\]\.is-favorite \.cris-lucide/);
  assert.match(detailCss, /fill: var\(--cris-pd-rose\)/);
  assert.match(detailCss, /\[data-in-cart="true"\]/);
});

test('carrito lateral: cierra al pulsar fondo oscuro o Escape, conserva botón X, no cierra al pulsar dentro y restaura foco', () => {
  const html = read('index.html');
  // Botón X accesible se conserva
  assert.match(html, /id="cartDrawer"[\s\S]*onclick="toggleCartDrawer\(false\)"[^>]*aria-label="Cerrar carrito"/);
  // Único listener click en #cartDrawer que solo cierra si event.target === event.currentTarget
  const backdropMatches = appJs.match(/getElementById\('cartDrawer'\)\?\.addEventListener\('click'/g) || [];
  assert.equal(backdropMatches.length, 1);
  assert.match(appJs, /getElementById\('cartDrawer'\)\?\.addEventListener\('click', event => \{\s*if \(event\.target === event\.currentTarget\) window\.toggleCartDrawer\(false\);\s*\}\);/);
  // Escape respeta otros diálogos superiores y cierra #cartDrawer con toggleCartDrawer(false)
  assert.match(appJs, /else if \(activeDialog === cartDrawer\) window\.toggleCartDrawer\(false\);/);
  // Restaura foco con preventScroll: true y desbloquea overflow sin alterar scrollY
  assert.match(appJs, /cartDrawerReturnFocus\.focus\(\{ preventScroll: true \}\)/);
});
