const { readStorefrontSource, readAdminSource } = require('./_helpers/page-source.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const publicPath = path.join(__dirname, '..', 'public');
const admin = readAdminSource();
const store = readStorefrontSource();
const images = fs.readFileSync(path.join(publicPath, 'product-image-editor.js'), 'utf8');

test('administración permite recibido, confirmado, despachado y entregado', () => {
  for (const status of ['Pendiente','Confirmado','Despachado','Entregado','Anulado']) {
    assert.match(admin, new RegExp(`value="${status}"`));
  }
  assert.match(admin, /statusUpdatedAt:/);
  assert.match(admin, /previousStatus === 'Entregado'/);
  assert.match(admin, /shouldRestore = nextStatus === 'Anulado'/);
});

test('buscador detecta errores leves sin confundir palabras demasiado cortas', () => {
  for (const source of [store, admin]) {
    const norm = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
    const start = source.indexOf('function matchesProductSearch(product, query) {');
    const end = source.indexOf('\nfunction escapeHtml(', start);
    assert.ok(start >= 0 && end > start);
    const fn = source.slice(start,end);
    const context = { normalizeBrandKey: norm, normalizeSearchValue: norm };
    vm.createContext(context);
    vm.runInContext(fn + '; this.search = matchesProductSearch;',context);
    const p = {name:'Pestañina Vogue', code:'COS-001', brand:'Vogue', family:'Cosméticos', subfamily:'Pestañinas'};
    assert.equal(context.search(p,'pestanina'),true);
    assert.equal(context.search(p,'pestannina'),true);
    assert.equal(context.search(p,'vog'),true);
    assert.equal(context.search(p,'audifonos'),false);
    assert.equal(context.search(p,'xyz'),false);
  }
});

test('carga múltiple conserva enlaces, vista previa y guardado Cloudinary', () => {
  assert.match(images, /multiple class="cris-image-native-input"/);
  assert.match(images, /data-thumbnails/);
  assert.match(images, /data-add/);
  assert.match(images, /uploadFile\(entry\.file\)/);
  assert.match(images, /selected\.length \+ entries\.length > 30/);
  assert.match(images, /existingFiles/);
});
