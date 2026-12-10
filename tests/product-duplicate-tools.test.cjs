const { readAdminSource } = require('./_helpers/page-source.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

global.window = global;
require('../public/product-duplicate-tools.js');
const tools = global.ProductDuplicateTools;

test('diagnostica códigos repetidos sin perder ceros iniciales y agrupa nombres iguales', () => {
  const groups = tools.findDuplicateGroups([
    { id: 'a', code: '02508', name: 'PEGA ARDEL TRANSPARENTE' },
    { id: 'b', code: '02508', name: ' pega   ardel transparente ' },
    { id: 'legacy', code: '', productCode: '02508', name: 'PEGA ARDEL TRANSPARENTE' },
    { id: 'c', code: '2508', name: 'Otro producto' }
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].key, '02508');
  assert.equal(groups[0].sameNameGroups[0].length, 3);
  assert.equal(groups[0].hasDifferentNames, false);
});

test('agrupa por código pero advierte cuando hay nombres diferentes', () => {
  const [group] = tools.findDuplicateGroups([
    { id: 'a', code: 'ACC-1', name: 'Cartera' },
    { id: 'b', code: 'ACC-1', name: 'Billetera' }
  ]);
  assert.equal(group.products.length, 2);
  assert.equal(group.hasDifferentNames, true);
  assert.equal(group.sameNameGroups.length, 0);
});

test('identifica fusiones exactas conservando ceros, un único stock y elige según referencias', () => {
  const photoA = 'https://res.cloudinary.com/demo/image/upload/v1/products/a.jpg';
  const photoB = 'https://res.cloudinary.com/demo/image/upload/v1/products/b.jpg';
  const products = [
    {
      id: 'a', code: '03 59', name: ' Producto  Rosa ', brand: 'Marca', family: 'Accesorios',
      subfamily: 'Hogar', price: '12.00', stock: '7', description: 'Producto',
      variants: [{ name: 'Rosa', price: 12, stock: 7, image: photoA }], images: [photoA]
    },
    {
      id: 'b', code: '0359', name: 'producto rosa', brand: ' MARCA ', family: 'accesorios',
      subfamily: 'HOGAR', price: 12, stock: 7, description: 'Producto rosa para uso diario',
      variants: [{ name: ' rosa ', price: '12', stock: '7', image: photoB }], images: [photoB]
    },
    {
      id: 'c', code: '0359', name: 'Producto Rosa', brand: 'Marca', family: 'Accesorios',
      subfamily: 'Hogar', price: 12, stock: 8, variants: [{ name: 'Rosa', price: 12, stock: 8 }]
    },
    {
      id: 'd', code: '359', name: 'Producto Rosa', brand: 'Marca', family: 'Accesorios',
      subfamily: 'Hogar', price: 12, stock: 7, variants: [{ name: 'Rosa', price: 12, stock: 7 }]
    }
  ];
  const orders = [
    { items: [{ id: 'b' }, { id: 'b' }] }
  ];
  const plan = tools.analyzeAutomaticMerges(
    products,
    orders,
    url => /^https:\/\//.test(url),
    url => url,
    () => null
  );
  assert.equal(plan.automaticGroups.length, 1);
  assert.equal(plan.automaticGroups[0].primary.id, 'b');
  assert.deepEqual(plan.automaticGroups[0].duplicates.map(item => item.id), ['a']);
  assert.equal(plan.automaticGroups[0].stock, 7);
  assert.equal(plan.automaticGroups[0].fields.description, 'Producto rosa para uso diario');
  assert.equal(plan.reviewGroups.length, 1);
  assert.equal(tools.normalizeAutomaticCode(' 03 59 '), '0359');
  assert.notEqual(tools.normalizeAutomaticCode('0359'), tools.normalizeAutomaticCode('359'));
});

test('no fusiona automáticamente precios, marcas, descripciones ni campos conflictivos', () => {
  const base = {
    code: 'B-10', name: 'Producto', brand: 'Marca', family: 'Accesorios',
    subfamily: 'Hogar', price: 10, stock: 2, description: 'Descripción base', variants: []
  };
  for (const change of [
    { price: 11 },
    { stock: 3 },
    { brand: 'Otra marca' },
    { name: 'Otro nombre' },
    { description: 'Información independiente' },
    { variants: [{ name: 'Rojo', stock: 2 }] }
  ]) {
    const result = tools.analyzeAutomaticMerges(
      [{ ...base, id: 'a' }, { ...base, ...change, id: 'b' }],
      [],
      () => false,
      url => url,
      () => null
    );
    assert.equal(result.automaticGroups.length, 0);
    assert.equal(result.reviewGroups.length, 1);
  }
});

test('completa campos opcionales vacíos con datos no conflictivos', () => {
  const first = {
    id: 'a', code: 'C-1', name: 'Producto', brand: 'Marca', family: 'Accesorios',
    subfamily: 'Hogar', price: 10, stock: 2, variants: []
  };
  const second = { ...first, id: 'b', barcode: '750000000001' };
  const [group] = tools.analyzeAutomaticMerges(
    [first, second],
    [],
    () => false,
    url => url,
    () => null
  ).automaticGroups;
  assert.ok(group);
  assert.equal(group.fields.barcode, '750000000001');
});

test('recopila fotos antiguas y actuales y deduplica por public_id', () => {
  const photos = tools.collectPhotoUrls({
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/a.jpg'],
    imageAssets: [{ url: 'https://res.cloudinary.com/demo/image/upload/w_300/v1/products/a.jpg' }],
    variants: [{ image: 'https://example.com/variant.png' }]
  }, url => /^https:\/\//.test(url));
  const unique = tools.uniquePhotoUrls(
    photos,
    url => url.replace(/w_300\//, ''),
    url => url.includes('cloudinary') ? 'products/a' : null
  );
  assert.equal(photos.length, 3);
  assert.equal(unique.length, 2);
  assert.ok(unique.includes('https://example.com/variant.png'));
});

test('fusiona metadata de fotos preservando URL, public_id, hash y otros metadatos', () => {
  const url = 'https://res.cloudinary.com/demo/image/upload/v1/products/shared.jpg';
  const merged = tools.mergeImageAssetMetadata(
    [url],
    [
      { imageAssets: [{ url, public_id: 'products/shared', content_hash: '', alt: 'Producto' }] },
      { variants: [{ imageAssets: [{ url, public_id: 'products/shared', content_hash: 'sha256-hash' }] }] }
    ],
    () => true,
    value => value,
    () => null
  );
  assert.equal(merged.length, 1);
  assert.equal(merged[0].url, url);
  assert.equal(merged[0].public_id, 'products/shared');
  assert.equal(merged[0].content_hash, 'sha256-hash');
  assert.equal(merged[0].alt, 'Producto');
});

test('combina fotos de variantes equivalentes sin perder sus hashes', () => {
  const firstUrl = 'https://res.cloudinary.com/demo/image/upload/v1/products/rosa-a.jpg';
  const secondUrl = 'https://res.cloudinary.com/demo/image/upload/v1/products/rosa-b.jpg';
  const primary = {
    variants: [{
      name: 'Rosa', price: 4, stock: 3, image: firstUrl,
      imageAssets: [{ url: firstUrl, public_id: 'products/rosa-a', content_hash: 'hash-a' }]
    }]
  };
  const duplicate = {
    variants: [{
      name: ' rosa ', price: '4', stock: '3', image: secondUrl,
      imageAssets: [{ url: secondUrl, public_id: 'products/rosa-b', content_hash: 'hash-b' }]
    }]
  };
  const [variant] = tools.mergeVariantPhotos(
    primary,
    [primary, duplicate],
    () => true,
    url => url,
    () => null
  );
  assert.deepEqual(variant.images, [firstUrl, secondUrl]);
  assert.deepEqual(variant.imageAssets.map(asset => asset.content_hash), ['hash-a', 'hash-b']);
});

test('reasigna referencias de pedido preservando snapshots del producto', () => {
  const order = {
    items: [
      { id: 'duplicate', name: 'Nombre histórico', code: '02508', price: 4.5, quantity: 3, selectedTone: 'Rosa' },
      { productId: 'other', name: 'Otro' }
    ]
  };
  const mapped = tools.remapOrderItems(order, new Set(['duplicate']), 'primary');
  assert.equal(mapped[0].id, 'primary');
  assert.equal(mapped[0].name, 'Nombre histórico');
  assert.equal(mapped[0].code, '02508');
  assert.equal(mapped[0].price, 4.5);
  assert.equal(mapped[0].quantity, 3);
  assert.equal(order.items[0].id, 'duplicate');
  assert.equal(mapped[1].productId, 'other');
});

test('detecta referencias pendientes antes de permitir eliminar documentos', () => {
  const snapshot = (id, items) => ({ id, data: () => ({ items }) });
  const remaining = tools.getRemainingReferenceIds({
    orders: [snapshot('o1', [{ id: 'duplicate' }, { id: 'primary' }])],
    requests: [snapshot('r1', [{ product_id: 'duplicate' }])],
    storefront: { dayBannerSelection: ['duplicate', 'primary'] }
  }, new Set(['duplicate']));
  assert.deepEqual([...remaining], ['duplicate']);
});

test('bloquea referencias cuya variante no existe o cuya solicitud pendiente tiene otro precio', () => {
  const snapshot = data => ({ id: 'pedido-1', data: () => data });
  const primary = { variants: [{ name: 'Azul', price: 5 }] };
  const orders = [snapshot({ items: [{ id: 'duplicate', selectedTone: 'Rojo' }] })];
  const requests = [snapshot({
    status: 'Pendiente',
    items: [{ id: 'duplicate', selectedTone: 'azul', price: 8 }]
  })];
  const issues = tools.findReferenceIssues(primary, new Set(['duplicate']), orders, requests);
  assert.equal(issues.length, 2);
  assert.match(issues[0], /variante «Rojo» no existe/);
  assert.match(issues[1], /precio pendiente no coincide/);
});

test('la interfaz exige respaldo y confirmación y mantiene el Worker existente intacto', () => {
  const admin = readAdminSource();
  const manager = fs.readFileSync(path.join(__dirname, '../public/product-duplicate-tools.js'), 'utf8');
  const worker = fs.readFileSync(path.join(__dirname, '../cloudflare-worker/src/index.js'), 'utf8');
  assert.match(admin, /id="inventory-product-duplicates"/);
  assert.match(admin, /id="productDuplicatesAnalyze"/);
  assert.match(admin, /id="productDuplicatesAutoMerge"[^>]*>[\s\S]*?Fusionar todas las coincidencias exactas/);
  assert.match(admin, /id="productDuplicatesAutoProgressTrack"[^>]*role="progressbar"/);
  assert.match(manager, /Confirmo que descargué y guardé el respaldo/);
  assert.match(manager, /duplicateIds: new Set\(\)/);
  assert.match(manager, /makeAutomaticBackup/);
  assert.match(manager, /Finalizado: \$\{completedGroups\} de \$\{transferredGroups\.length\}/);
  assert.match(manager, /global\.confirm\(/);
  assert.match(manager, /getRemainingReferenceIds/);
  assert.doesNotMatch(manager, /deleteImagePermanently/);
  assert.match(admin, /initializeProductDuplicateManager\?\.\(/);
  assert.match(admin, /downloadJson: downloadLocalJson/);
  assert.match(admin, /CLOUDINARY_DELETE_WORKER_URL/);
  assert.match(worker, /invalidate: 'true'/);
});

test('la importación omite coincidencias ambiguas y conserva la selección por nombre en Accesorios', () => {
  const admin = readAdminSource();
  const start = admin.indexOf('window.processExcelUpload = async function()');
  const end = admin.indexOf('window.processStockBulkUpdate = async function()', start);
  const handler = admin.slice(start, end);
  assert.match(handler, /existingCodeCounts\.get\(key\) \|\| 0\) > 1/);
  assert.match(handler, /sameNameCandidates\.length > 1/);
  assert.match(handler, /importedNameKeys\.has/);
  assert.match(handler, /Se omitieron \$\{ambiguousImportCount\} filas/);
});

test('los posibles duplicados por nombre se informan sin fusionarse', () => {
  const groups = tools.findNameDuplicateGroups([
    { id: 'a', code: '0101', name: 'Labial Mate Rojo', brand: 'Vogue' },
    { id: 'b', code: '0202', name: 'LABIAL  mate rojo!', brand: 'vogue' },
    { id: 'c', code: '0101', name: 'Labial mate rojo', brand: 'Vogue' },
    { id: 'd', code: '0303', name: 'Labial mate rojo', brand: 'Ruby Rose' },
    { id: 'e', code: '0404', name: 'Rímel', brand: '' },
    { id: 'f', code: '0405', name: 'rimel', brand: '' }
  ]);
  assert.deepEqual(groups.map(group => group.products.map(p => p.id)), [['a', 'b', 'c'], ['e', 'f']]);
  const source = fs.readFileSync(path.join(__dirname, '../public/product-duplicate-tools.js'), 'utf8');
  const renderer = source.slice(source.indexOf('function renderNameDuplicates('), source.indexOf('async function mergeAllAutomatic('));
  assert.ok(renderer.length > 100);
  assert.doesNotMatch(renderer, /runTransaction|updateDoc|deleteDoc|writeBatch|innerHTML/);
});