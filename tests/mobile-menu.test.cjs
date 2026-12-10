const { readStorefrontSource } = require('./_helpers/page-source.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup() {
  class Element {
    constructor(tag = 'div') {
      this.tag = tag;
      this.children = [];
      this.events = {};
      this.attributes = {};
      this.classes = new Set();
      this.classList = {
        add: (...names) => names.forEach(name => this.classes.add(name)),
        contains: name => this.classes.has(name),
        toggle: (name, force) => force ? this.classes.add(name) : this.classes.delete(name)
      };
    }
    set open(value) { this.isOpen = value; this.events.toggle?.(); }
    get open() { return this.isOpen; }
    setAttribute(key, value) { this.attributes[key] = value; }
    appendChild(child) { this.children.push(child); }
    replaceChildren() { this.children = []; }
    addEventListener(type, handler) { this.events[type] = handler; }
    querySelectorAll(tag) { return this.children.flatMap(child => [...(child.tag === tag ? [child] : []), ...child.querySelectorAll(tag)]); }
    click() { this.events.click?.(); }
    scrollIntoView() {}
  }
  const elements = new Map();
  const get = id => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  };
  const state = {
    currentFamily: 'all', currentSubfamily: 'all', catalogMode: 'all',
    searchQuery: 'anterior', subfamilies: { 'Cosméticos': ['Bases', 'Labiales'], Accesorios: ['Collares'], Tecnología: ['Audífonos'] },
    products: [{ family: 'Accesorios', subfamily: 'Pulseras' }]
  };
  const context = vm.createContext({
    document: { getElementById: get, createElement: tag => new Element(tag) },
    AppState: state, normalizeSubfamilyValue: value => String(value ?? '').trim(),
    getDefaultSubfamilies: () => ({}), renderCatalog() {}, scrollTo() {}, getDiscountedProducts: () => [],
    // La tienda carga CrisHome globalmente desde home-enhancements.js antes de este código.
    CrisHome: require('../public/home-enhancements.js')
  });
  context.window = context;
  context.renderSubfamilyPills = () => context.renderMobileCategoryMenu();
  context.setMainFamily = family => { state.currentFamily = family; state.currentSubfamily = 'all'; context.renderMobileCategoryMenu(); };
  const source = readStorefrontSource();
  // Usa la misma normalización de familias que la tienda (sin acentos ni mayúsculas).
  vm.runInContext(source.match(/function normalizeBrandKey\(value\) \{[\s\S]*?\r?\n\s*\}/)[0], context);
  vm.runInContext(source.slice(source.indexOf('function closeMobileMenu()'), source.indexOf('window.toggleHamburgerMenu =')), context);
  context.renderMobileCategoryMenu();
  return { state, get, context, menu: get('mobileCategoryMenu') };
}

test('mobile menu lists shortcuts first and expands families without changing catalog filters', () => {
  const { menu, state } = setup();
  assert.deepEqual(menu.children.slice(0, 3).map(node => node.textContent), ['Inicio', 'Ofertas del día', 'Lo más vendido']);
  const families = menu.querySelectorAll('details');
  assert.deepEqual(families.map(node => node.children[0].textContent), ['Cosméticos', 'Accesorios', 'Tecnología']);
  families[0].open = true;
  assert.equal(families[0].open, true);
  assert.equal(state.currentFamily, 'all');
  families[1].open = true;
  assert.equal(families[0].open, false);
  assert.equal(families[1].open, true);
});

test('subcategory selection uses the correct family, clears prior filters and closes menu', () => {
  const { menu, state, get } = setup();
  state.catalogMode = 'offers';
  menu.querySelectorAll('button').find(button => button.textContent === 'Pulseras').click();
  assert.equal(state.currentFamily, 'Accesorios');
  assert.equal(state.currentSubfamily, 'Pulseras');
  assert.equal(state.catalogMode, 'all');
  assert.equal(state.searchQuery, '');
  assert.equal(get('hamburgerMenuPanel').classList.contains('hidden'), true);
});

test('shortcuts select offers, popular and home independently of previous category', () => {
  const { menu, state } = setup();
  for (const [label, mode] of [['Ofertas del día', 'offers'], ['Lo más vendido', 'popular'], ['Inicio', 'all']]) {
    state.currentFamily = 'Accesorios';
    state.currentSubfamily = 'Collares';
    menu.children.find(button => button.textContent === label).click();
    assert.equal(state.catalogMode, mode);
    assert.equal(state.currentFamily, 'all');
    assert.equal(state.currentSubfamily, 'all');
  }
});
