const { readStorefrontSource } = require('./_helpers/page-source.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = readStorefrontSource();
const text = source.match(/function renderCatalog\(\) \{[\s\S]*?\n\}\n\nfunction /)?.[0] || source.substring(source.indexOf('function renderCatalog()'), source.indexOf('function renderCatalog()') + 8500);
const condition = text.match(/const searchTerm =[\s\S]*?return familyMatch && subfamilyMatch && brandMatch && modeMatch;\n\s*\}\);/);
test('búsqueda activa consulta inventario completo aun con filtros seleccionados', () => {
  assert.ok(condition, 'filtro del catálogo encontrado');
  const context = { window: { AppState: { products: [
    { name:'Base',family:'Cosméticos',subfamily:'Bases',brand:'Maybelline' },
    { name:'Audífonos Bluetooth',family:'Tecnología',subfamily:'Audio',brand:'Genérica' },
    { name:'Collar dorado',family:'Accesorios',subfamily:'Collares',brand:'Joyas' },
  ], currentFamily:'Cosméticos', currentSubfamily:'Bases', currentBrand:'Maybelline', catalogMode:'offers', searchQuery:'audifonos' } },
    matchesProductSearch:(p,q)=>p.name.toLocaleLowerCase('es').normalize('NFD').replace(/[\u0300-\u036f]/g,'').includes(q.toLocaleLowerCase('es')),
    normalizeBrandKey:v=>String(v || '').toLowerCase() };
  const expr=condition[0].replace('const searchTerm =', 'const searchTerm =');
  vm.runInNewContext(`${expr}; this.results=filtered.map(p=>p.name); this.global=isGlobalSearch;`,context);
  assert.equal(context.global,true);
  assert.equal(context.results.join(','),'Audífonos Bluetooth');
});
test('sin consulta se mantiene el filtro de familia',()=>{
  assert.ok(condition);
  assert.match(condition[0], /if \(isGlobalSearch\) return matchesProductSearch\(p, searchTerm\)/);
  assert.match(condition[0], /return familyMatch && subfamilyMatch && brandMatch && modeMatch/);
});
