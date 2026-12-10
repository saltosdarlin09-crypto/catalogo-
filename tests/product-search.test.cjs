const { readStorefrontSource, readAdminSource } = require('./_helpers/page-source.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const normalizeSearchValue = value => String(value ?? '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/\s+/g, ' ')
  .trim()
  .toLocaleLowerCase('es');

for (const page of ['index', 'admin']) {
  test(`${page}: product search matches partial, multiword and accent-insensitive terms`, () => {
    const source = page === 'index' ? readStorefrontSource() : readAdminSource();
    const match = source.match(/function matchesProductSearch\(product, query\) \{[\s\S]*?\n\}/);
    assert.ok(match, 'product search helper is present');

    const context = vm.createContext({
      normalizeBrandKey: normalizeSearchValue,
      normalizeSearchValue
    });
    vm.runInContext(`${match[0]}; this.matchesProductSearch = matchesProductSearch;`, context);

    const product = {
      name: 'Labial Mate Rosa',
      code: 'COS-LAB-101',
      brand: 'Línea Belleza',
      family: 'Cosméticos',
      subfamily: 'Labiales'
    };

    assert.equal(context.matchesProductSearch(product, 'lab ma'), true);
    assert.equal(context.matchesProductSearch(product, 'cosmeticos linea'), true);
    assert.equal(context.matchesProductSearch(product, 'COS-LAB'), true);
    assert.equal(context.matchesProductSearch(product, 'audifonos'), false);
    assert.equal(context.matchesProductSearch(product, '   '), true);
  });
}
