const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, 'public', name), 'utf8');
const NOW = Date.parse('2026-12-10T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

test('Regla 1: productos con foto válida siempre van primero; sin foto, placeholder o foto rota van al final', async () => {
  const { sortCatalogProductsStrategically } = await import('../public/catalog-shared.js');
  const items = [
    { id: 'sin-foto', name: 'Sin Foto', family: 'Cosméticos', subfamily: 'Labiales', stock: 10, destacado: true, prioridad: 1, images: [], image: '' },
    { id: 'placeholder', name: 'Placeholder', family: 'Cosméticos', subfamily: 'Cejas', stock: 10, images: ['product-placeholder.svg'], image: 'product-placeholder.svg' },
    { id: 'rota', name: 'Foto Rota', family: 'Accesorios', subfamily: 'Collares', stock: 10, images: ['https://res.cloudinary.com/demo/image/upload/broken.jpg'] },
    { id: 'valida-1', name: 'Válida 1', family: 'Cosméticos', subfamily: 'Labiales', stock: 5, images: ['https://res.cloudinary.com/demo/image/upload/a.jpg'] },
    { id: 'valida-2', name: 'Válida 2', family: 'Accesorios', subfamily: 'Aretes', stock: 5, images: ['https://res.cloudinary.com/demo/image/upload/b.jpg'] }
  ];
  const sorted = sortCatalogProductsStrategically(items, { brokenImageIds: new Set(['rota']), now: NOW });
  assert.deepEqual(sorted.slice(0, 2).map(p => p.id), ['valida-1', 'valida-2']);
  assert.deepEqual(sorted.slice(2).map(p => p.id).sort(), ['placeholder', 'rota', 'sin-foto']);
});

test('Regla 2: destacados con prioridad fija van arriba (1, 2, 3), luego destacados flexibles, luego nuevos (<15 días) y resto', async () => {
  const { sortCatalogProductsStrategically } = await import('../public/catalog-shared.js');
  const photo = n => [`https://res.cloudinary.com/demo/image/upload/${n}.jpg`];
  const items = [
    { id: 'viejo', name: 'Antiguo', family: 'Cosméticos', subfamily: 'Polvos', stock: 5, createdAt: new Date(NOW - 40 * DAY).toISOString(), images: photo('v') },
    { id: 'nuevo-5d', name: 'Nuevo 5d', family: 'Cosméticos', subfamily: 'Labiales', stock: 5, createdAt: new Date(NOW - 5 * DAY).toISOString(), images: photo('n5') },
    { id: 'nuevo-1d', name: 'Nuevo 1d', family: 'Accesorios', subfamily: 'Collares', stock: 5, createdAt: new Date(NOW - 1 * DAY).toISOString(), images: photo('n1') },
    { id: 'dest-p2', name: 'Estrella 2', family: 'Cosméticos', subfamily: 'Sombras', stock: 5, destacado: true, prioridad: 2, images: photo('p2') },
    { id: 'dest-p1', name: 'Estrella 1', family: 'Tecnología', subfamily: 'Audífonos', stock: 5, destacado: true, prioridad: 1, images: photo('p1') },
    { id: 'dest-flex', name: 'Destacado sin num', family: 'Accesorios', subfamily: 'Aretes', stock: 5, destacado: true, images: photo('df') }
  ];
  const sorted = sortCatalogProductsStrategically(items, { now: NOW });
  assert.deepEqual(sorted.map(p => p.id), ['dest-p1', 'dest-p2', 'dest-flex', 'nuevo-1d', 'nuevo-5d', 'viejo']);
});

test('Regla 3: distribuye intercalado por familia y subfamilia sin juntar bloques repetidos', async () => {
  const { sortCatalogProductsStrategically } = await import('../public/catalog-shared.js');
  const photo = n => [`https://res.cloudinary.com/demo/image/upload/${n}.jpg`];
  const old = new Date(NOW - 30 * DAY).toISOString();
  const items = [
    // 6 labiales y 3 pestañas en Cosméticos, 3 en Accesorios, 2 en Tecnología
    ...Array.from({ length: 6 }, (_, i) => ({ id: `lab-${i}`, name: `Labial ${i}`, family: 'Cosméticos', subfamily: 'Labiales', stock: 5, createdAt: old, images: photo(`l${i}`) })),
    ...Array.from({ length: 3 }, (_, i) => ({ id: `pes-${i}`, name: `Pestaña ${i}`, family: 'Cosméticos', subfamily: 'Pestañas', stock: 5, createdAt: old, images: photo(`p${i}`) })),
    ...Array.from({ length: 3 }, (_, i) => ({ id: `acc-${i}`, name: `Collar ${i}`, family: 'Accesorios', subfamily: 'Collares', stock: 5, createdAt: old, images: photo(`a${i}`) })),
    ...Array.from({ length: 2 }, (_, i) => ({ id: `tec-${i}`, name: `Audífono ${i}`, family: 'Tecnología', subfamily: 'Audífonos', stock: 5, createdAt: old, images: photo(`t${i}`) }))
  ];
  const sorted = sortCatalogProductsStrategically(items, { now: NOW, interleave: true });

  // Las 3 familias deben aparecer ya en los primeros 3 lugares (variedad inmediata desde fila 1).
  const firstThreeFamilies = new Set(sorted.slice(0, 3).map(p => p.family));
  assert.deepEqual(firstThreeFamilies, new Set(['Cosméticos', 'Accesorios', 'Tecnología']));

  // Nunca deben aparecer 3 productos seguidos de la misma subfamilia (Labiales no salen 6 juntos).
  for (let i = 0; i < sorted.length - 2; i++) {
    const trioSameSub = sorted[i].subfamily === sorted[i + 1].subfamily && sorted[i + 1].subfamily === sorted[i + 2].subfamily;
    assert.equal(trioSameSub, false, `3 seguidos de ${sorted[i].subfamily} en posición ${i}`);
  }
});

test('Regla 4: ordenamiento corre 100% en memoria sin consultas Firestore extra y Admin gestiona destacado/prioridad', () => {
  const shared = read('catalog-shared.js');
  const storefront = read('storefront-app.js');
  const indexHtml = read('index.html');
  const adminHtml = read('admin.html');
  const adminJs = read('admin-app.js');

  assert.doesNotMatch(shared, /getDocs|getDoc|onSnapshot|query\(|collection\(/);
  assert.match(storefront, /sortCatalogProductsStrategically\(filtered,/);
  assert.match(indexHtml, /__crisBrokenProductImages/);
  assert.match(indexHtml, /cris:product-image-failed/);
  assert.match(adminHtml, /id="formProdFeatured"/);
  assert.match(adminHtml, /id="formProdPriority"/);
  assert.match(adminJs, /window\.toggleProductFeatured = async function/);
  assert.match(adminJs, /destacado,\s*featured: destacado,\s*prioridad,/);
});
