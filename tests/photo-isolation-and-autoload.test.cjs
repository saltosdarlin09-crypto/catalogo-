const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');
const { readStorefrontSource, readAdminSource } = require('./_helpers/page-source.cjs');

const publicDir = path.join(__dirname, '../public');
const readPublic = name => fs.readFileSync(path.join(publicDir, name), 'utf8').replace(/\r\n/g, '\n');

async function importPublicModule(name) {
  return import(pathToFileURL(path.join(publicDir, name)).href);
}

test('buildUniqueProductImageFilename genera nombres únicos por producto, variante y archivo sin colisiones', async () => {
  const { buildUniqueProductImageFilename } = await importPublicModule('cloudinary-image-storage.js');

  const nameA = buildUniqueProductImageFilename('imagen1.jpg', { productCode: 'AC55', uniqueToken: 'a81f2c' });
  assert.equal(nameA, 'AC55_imagen1_a81f2c.jpg');

  const auto1 = buildUniqueProductImageFilename('foto repetida (1).png', { productCode: 'AC55', mimeType: 'image/png' });
  const auto2 = buildUniqueProductImageFilename('foto repetida (1).png', { productCode: 'AC56', mimeType: 'image/png' });
  assert.match(auto1, /^AC55_foto_repetida_1_[a-f0-9]{6}\.png$/);
  assert.match(auto2, /^AC56_foto_repetida_1_[a-f0-9]{6}\.png$/);
  assert.notEqual(auto1, auto2);

  const tone1 = buildUniqueProductImageFilename('swatch.webp', { productCode: '02326', variantName: '01 Rojo Pasion', mimeType: 'image/webp' });
  const tone2 = buildUniqueProductImageFilename('swatch.webp', { productCode: '02326', variantName: '02 Rosa Nude', mimeType: 'image/webp' });
  assert.match(tone1, /^02326_01_rojo_pasion_swatch_[a-f0-9]{6}\.webp$/);
  assert.match(tone2, /^02326_02_rosa_nude_swatch_[a-f0-9]{6}\.webp$/);
  assert.notEqual(tone1, tone2);
});

test('createImageUploader envía nombres únicos en FormData sin parámetros prohibidos en unsigned upload', async () => {
  const { createImageUploader } = await importPublicModule('cloudinary-image-storage.js');
  const uploadedForms = [];
  const originalFetch = global.fetch;
  global.fetch = async (_url, options) => {
    const fileField = options.body.get('file');
    uploadedForms.push({
      filename: fileField?.name || '',
      hasPublicIdParam: options.body.has('public_id'),
      hasApiSecret: options.body.has('api_secret'),
      folder: options.body.get('folder'),
      preset: options.body.get('upload_preset')
    });
    const cleanStem = (fileField?.name || 'img.jpg').replace(/\.[^.]+$/, '');
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          secure_url: `https://res.cloudinary.com/c0jrtlzu/image/upload/v1/${options.body.get('folder')}/${cleanStem}.jpg`,
          public_id: `${options.body.get('folder')}/${cleanStem}`,
          bytes: 1200,
          format: 'jpg'
        };
      }
    };
  };

  try {
    const uploader = createImageUploader({ includeMetadata: true, preserveOriginal: true });
    const sameBytes = new Uint8Array([1, 2, 3, 4]);
    const fileA = new File([sameBytes], 'imagen1.jpg', { type: 'image/jpeg' });
    const fileB = new File([sameBytes], 'imagen1.jpg', { type: 'image/jpeg' });

    const resA = await uploader(fileA, 'products', { productCode: 'AC55' });
    const resB = await uploader(fileB, 'products', { productCode: 'AC56' });

    assert.equal(uploadedForms.length, 2);
    assert.match(uploadedForms[0].filename, /^AC55_imagen1_[a-f0-9]{6}\.jpg$/);
    assert.match(uploadedForms[1].filename, /^AC56_imagen1_[a-f0-9]{6}\.jpg$/);
    assert.equal(uploadedForms[0].hasPublicIdParam, false);
    assert.equal(uploadedForms[0].hasApiSecret, false);
    assert.notEqual(resA.public_id, resB.public_id);
    assert.notEqual(resA.url, resB.url);
  } finally {
    global.fetch = originalFetch;
  }
});

test('carga masiva de fotos aísla deduplicación por producto y nunca reutiliza activos de otro artículo', () => {
  const bulkJs = readPublic('bulk-photo-import.js');
  const adminJs = readPublic('admin-app.js');
  const variantsJs = readPublic('product-variants.js');

  assert.match(bulkJs, /function buildProductScopedHashKey\(productId, hash\)/);
  assert.match(bulkJs, /const scopedKey = buildProductScopedHashKey\(product\.id, asset\?\.content_hash\)/);
  assert.match(bulkJs, /const scopedKey = buildProductScopedHashKey\(record\.product\?\.id, record\.hash\)/);
  assert.match(bulkJs, /deps\.uploadOriginalImageToCloudinary\(task\.file, 'products', \{\s*productCode: task\.productCode\s*\}\)/);
  assert.match(adminJs, /uploadImageToCloudinary\(file, folder, \{ \.\.\.meta, productCode: code \}\)/);
  assert.match(variantsJs, /uploadFile\(item\.file, 'variant-products', \{ variantName \}\)/);
  assert.match(variantsJs, /uploadFile\(swatchFile, 'variant-swatches', \{ variantName \}\)/);
});

test('limpieza controlada de imagen incorrecta detecta variaciones de enlace Drive, SHA-256, limpia campos antiguos y preserva fotos válidas', async () => {
  const cleanup = await importPublicModule('photo-reference-cleanup.js');
  const targetId = cleanup.INCORRECT_PHOTO_DRIVE_ID;
  const targetSha = cleanup.INCORRECT_PHOTO_SHA256;

  // Detecta variaciones equivalentes del enlace por su identificador Google Drive.
  assert.equal(cleanup.extractGoogleDriveFileId(`https://lh3.googleusercontent.com/d/${targetId}`), targetId);
  assert.equal(cleanup.extractGoogleDriveFileId(`https://lh3.googleusercontent.com/d/${targetId}=w1000`), targetId);
  assert.equal(cleanup.extractGoogleDriveFileId(`https://drive.google.com/file/d/${targetId}/view?usp=sharing`), targetId);
  assert.equal(cleanup.extractGoogleDriveFileId(`https://drive.google.com/uc?export=view&id=${targetId}`), targetId);
  assert.equal(cleanup.extractGoogleDriveFileId(`https://drive.google.com/thumbnail?id=${targetId}&sz=w800`), targetId);

  // Caso 1: Portada incorrecta con otra foto válida restante -> promueve la primera foto válida.
  const prodWithFallback = {
    id: 'prod-1',
    code: 'TEST1',
    name: 'Producto con respaldo',
    image: `https://lh3.googleusercontent.com/d/${targetId}`,
    images: [
      `https://lh3.googleusercontent.com/d/${targetId}`,
      'https://res.cloudinary.com/c0jrtlzu/image/upload/v1/catalog/products/TEST1_ok_a1b2c3.webp'
    ],
    imageAssets: [
      { url: `https://lh3.googleusercontent.com/d/${targetId}`, public_id: '', content_hash: targetSha },
      { url: 'https://res.cloudinary.com/c0jrtlzu/image/upload/v1/catalog/products/TEST1_ok_a1b2c3.webp', public_id: 'catalog/products/TEST1_ok_a1b2c3', content_hash: 'aaaa' }
    ],
    imageUrl: `https://drive.google.com/file/d/${targetId}/view`,
    photos: [`https://drive.google.com/uc?id=${targetId}`, 'https://res.cloudinary.com/c0jrtlzu/image/upload/v1/catalog/products/TEST1_ok_a1b2c3.webp'],
    variants: [
      {
        name: 'Tono 01',
        image: `https://lh3.googleusercontent.com/d/${targetId}=w800`,
        images: [`https://lh3.googleusercontent.com/d/${targetId}=w800`, 'https://res.cloudinary.com/c0jrtlzu/image/upload/v1/catalog/variant-products/TEST1_t1.webp'],
        swatchImage: `https://lh3.googleusercontent.com/d/${targetId}`,
        swatchImageHistory: [`https://lh3.googleusercontent.com/d/${targetId}`]
      }
    ]
  };
  const res1 = cleanup.buildCleanedProductPhotoPatch(prodWithFallback, { targetSha256: targetSha });
  assert.equal(res1.changed, true);
  assert.equal(res1.patch.image, 'https://res.cloudinary.com/c0jrtlzu/image/upload/v1/catalog/products/TEST1_ok_a1b2c3.webp');
  assert.deepEqual(res1.patch.images, ['https://res.cloudinary.com/c0jrtlzu/image/upload/v1/catalog/products/TEST1_ok_a1b2c3.webp']);
  assert.equal(res1.patch.imageAssets.length, 1);
  assert.equal(res1.patch.imageUrl, '');
  assert.deepEqual(res1.patch.photos, ['https://res.cloudinary.com/c0jrtlzu/image/upload/v1/catalog/products/TEST1_ok_a1b2c3.webp']);
  assert.equal(res1.patch.variants[0].image, 'https://res.cloudinary.com/c0jrtlzu/image/upload/v1/catalog/variant-products/TEST1_t1.webp');
  assert.equal(res1.patch.variants[0].swatchImage, '');
  assert.deepEqual(res1.patch.variants[0].swatchImageHistory, []);

  // Caso 2: Única foto incorrecta (como AC55) -> queda sin fotografía.
  const prodOnlyBad = {
    id: '7c2JBfbPUb5GJnlb4Iyd',
    code: 'AC55',
    name: 'SANDALIAS 22000',
    image: `https://lh3.googleusercontent.com/d/${targetId}`,
    images: [`https://lh3.googleusercontent.com/d/${targetId}`],
    imageAssets: [{ url: `https://lh3.googleusercontent.com/d/${targetId}`, public_id: '', content_hash: '' }]
  };
  const res2 = cleanup.buildCleanedProductPhotoPatch(prodOnlyBad, { targetSha256: targetSha });
  assert.equal(res2.changed, true);
  assert.equal(res2.patch.image, '');
  assert.deepEqual(res2.patch.images, []);
  assert.deepEqual(res2.patch.imageAssets, []);

  // Caso 3: Producto limpio (o logotipo oficial) no se modifica.
  const prodClean = {
    id: 'clean-1',
    code: 'OK01',
    image: 'https://res.cloudinary.com/c0jrtlzu/image/upload/v1/catalog/products/OK01_foto_11aa22.webp',
    images: ['https://res.cloudinary.com/c0jrtlzu/image/upload/v1/catalog/products/OK01_foto_11aa22.webp']
  };
  const res3 = cleanup.buildCleanedProductPhotoPatch(prodClean, { targetSha256: targetSha });
  assert.equal(res3.changed, false);
  assert.equal(res3.patch, null);
});

test('CP-16 Caso A/B/C: conserva portada válida intacta, protege AC55 con tonos, detecta SHA-256 binario y es idempotente', async () => {
  const cleanup = await importPublicModule('photo-reference-cleanup.js');
  const targetId = cleanup.INCORRECT_PHOTO_DRIVE_ID;
  const targetSha = cleanup.INCORRECT_PHOTO_SHA256;
  const coverB = 'https://res.cloudinary.com/c0jrtlzu/image/upload/v1/catalog/products/02326_portada_b.webp';
  const photoA = 'https://res.cloudinary.com/c0jrtlzu/image/upload/v1/catalog/products/02326_extra_a.webp';
  const photoC = 'https://res.cloudinary.com/c0jrtlzu/image/upload/v1/catalog/products/02326_extra_c.webp';
  const altBinaryDup = 'https://res.cloudinary.com/c0jrtlzu/image/upload/v1/catalog/products/copia_binaria_verificada.jpg';
  const sameNameNotDup = 'https://res.cloudinary.com/c0jrtlzu/image/upload/v1/catalog/products/imagen1.jpg';

  // Caso A: La portada actual es válida (coverB, aunque images[0] sea photoA) -> NO debe cambiar la portada.
  const prodCaseA = {
    id: 'p-case-a',
    code: '02326',
    name: 'Labial',
    price: 9.5,
    stock: 14,
    image: coverB,
    images: [photoA, `https://lh3.googleusercontent.com/d/${targetId}`, coverB, altBinaryDup, sameNameNotDup, photoC],
    imageAssets: [
      { url: photoA, public_id: 'pA', content_hash: '1111' },
      { url: `https://lh3.googleusercontent.com/d/${targetId}`, public_id: '', content_hash: '' },
      { url: coverB, public_id: 'cB', content_hash: '2222' },
      { url: altBinaryDup, public_id: 'dup', content_hash: '' },
      { url: sameNameNotDup, public_id: 'sn', content_hash: '3333' },
      { url: photoC, public_id: 'pC', content_hash: '4444' }
    ],
    photos: [photoA, `https://drive.google.com/uc?id=${targetId}`, photoC],
    imageUrl: photoA
  };

  const resA = cleanup.buildCleanedProductPhotoPatch(prodCaseA, {
    targetSha256: targetSha,
    targetMatchedUrls: [altBinaryDup]
  });
  assert.equal(resA.changed, true);
  assert.equal(resA.summary.coverPreserved, true);
  assert.equal(resA.summary.coverChanged, false);
  assert.equal(resA.summary.nextCover, coverB);
  assert.equal(resA.patch.image, undefined, 'no debe sobrescribir una portada válida');
  assert.deepEqual(resA.patch.images, [photoA, coverB, sameNameNotDup, photoC], 'debe conservar el orden exacto de fotos válidas');
  assert.deepEqual(resA.patch.photos, [photoA, photoC], 'debe limpiar solo la referencia mala en campo heredado');
  assert.equal(resA.patch.imageUrl, undefined, 'no debe borrar un campo heredado válido');
  assert.equal(resA.patch.price, undefined);
  assert.equal(resA.patch.stock, undefined);

  // Idempotencia: aplicar el parche y re-ejecutar no debe producir cambios.
  const afterA = { ...prodCaseA, ...resA.patch };
  const secondRunA = cleanup.buildCleanedProductPhotoPatch(afterA, {
    targetSha256: targetSha,
    targetMatchedUrls: [altBinaryDup]
  });
  assert.equal(secondRunA.changed, false);
  assert.equal(secondRunA.patch, null);

  // Protección especial AC55: sin foto general válida pero con fotos válidas de tonos -> NO auto-promueve un tono.
  const prodAc55 = {
    id: '7c2JBfbPUb5GJnlb4Iyd',
    code: 'AC55',
    name: 'SANDALIAS 22000',
    image: `https://lh3.googleusercontent.com/d/${targetId}`,
    images: [`https://lh3.googleusercontent.com/d/${targetId}`],
    imageAssets: [{ url: `https://lh3.googleusercontent.com/d/${targetId}`, public_id: '', content_hash: '' }],
    variants: [
      { name: '01', image: 'https://res.cloudinary.com/c0jrtlzu/image/upload/v1/catalog/variant-products/v01.jpg', images: ['https://res.cloudinary.com/c0jrtlzu/image/upload/v1/catalog/variant-products/v01.jpg'] },
      { name: '02', image: 'https://res.cloudinary.com/c0jrtlzu/image/upload/v1/catalog/variant-products/v02.jpg', images: ['https://res.cloudinary.com/c0jrtlzu/image/upload/v1/catalog/variant-products/v02.jpg'] }
    ]
  };
  const resAc55 = cleanup.buildCleanedProductPhotoPatch(prodAc55, { targetSha256: targetSha });
  assert.equal(resAc55.changed, true);
  assert.equal(resAc55.patch.image, '');
  assert.deepEqual(resAc55.patch.images, []);
  assert.equal(resAc55.summary.pendingCorrectPhoto, true);
  assert.equal(resAc55.summary.validVariantPhotoCount, 2);
  assert.equal(resAc55.patch.variants, undefined, 'no debe alterar variantes limpias ni reasignarlas como portada');
});

test('CP-16 script de limpieza aplica precondiciones de concurrencia, filtro individual, límites binarios y sin secretos ni borrado Cloudinary', () => {
  const script = fs.readFileSync(path.join(__dirname, '../scripts/cleanup-incorrect-photo.mjs'), 'utf8');
  assert.match(script, /currentDocument\.updateTime/);
  assert.match(script, /liveDoc\.updateTime !== doc\.updateTime/);
  assert.match(script, /--product=/);
  assert.match(script, /--products=/);
  assert.match(script, /--exclude-pending-photo/);
  assert.match(script, /MAX_BINARY_DOWNLOADS/);
  assert.match(script, /MAX_BINARY_BYTES/);
  assert.match(script, /DOWNLOAD_TIMEOUT_MS/);
  assert.match(script, /pending_verification/);
  assert.doesNotMatch(script, /cloudinary-delete|CLOUDINARY_DELETE_WORKER_URL|destroy/i);
  assert.doesNotMatch(script, /\/(?:catalogConfig|configuracion)\b/);
  assert.doesNotMatch(script, /console\.log\([^)]*authToken/);
});

test('CP-16 carga masiva sube archivos independientes para productos distintos con el mismo nombre y contenido SHA-256 idéntico', () => {
  const bulkJs = readPublic('bulk-photo-import.js');
  const sandbox = { window: {} };
  vm.runInNewContext(bulkJs, sandbox);
  const { buildProductScopedHashKey } = sandbox.window.CrisBulkPhotoTools;

  const identicalHash = '54dd1d072e5ce94d7dd0a07dd2acdc97e3bd9675c9403c4e39447985a0e1ec39';
  const keyProdA = buildProductScopedHashKey('prod-AC55', identicalHash);
  const keyProdB = buildProductScopedHashKey('prod-AC56', identicalHash);
  const keyProdAAgain = buildProductScopedHashKey('prod-AC55', identicalHash);

  assert.notEqual(keyProdA, keyProdB, 'dos productos distintos nunca deben compartir la misma clave de deduplicación');
  assert.equal(keyProdA, keyProdAAgain, 'la deduplicación se limita al mismo producto');
});

test('editar y guardar un producto en admin no reinyecta fotos eliminadas explícitamente desde campos antiguos', () => {
  const editorJs = readPublic('product-image-editor.js');
  const adminJs = readPublic('admin-app.js');
  assert.match(editorJs, /getRemovedUrls\(\)/);
  assert.match(editorJs, /if \(removed\?\.url\) removedUrls\.add\(removed\.url\)/);
  assert.match(adminJs, /explicitlyRemovedUrls/);
  assert.match(adminJs, /if \(explicitlyRemovedKeys\.has\(imageKey\)\) return;/);
  assert.match(adminJs, /legacyFieldSanitization/);
});

test('el botón Mostrar más productos fue eliminado y sustituido por carga automática incremental con centinela', () => {
  const html = readPublic('index.html');
  const storefront = readPublic('storefront-app.js');
  const css = readPublic('home-enhancements.css');

  assert.doesNotMatch(html, /id="crisCatalogMore"|Mostrar más productos|Cargar más/);
  assert.doesNotMatch(storefront, /crisCatalogMore|Mostrar más productos/);
  assert.match(html, /id="mainProductsGrid"[\s\S]*?id="crisCatalogSentinel"[\s\S]*?id="crisCatalogAutoLoader"/);
  assert.match(storefront, /IntersectionObserver/);
  assert.match(storefront, /onCatalogFallbackScroll/);
  assert.match(storefront, /function appendCatalogBatch\(grid, startIndex, endIndex\)/);
  assert.match(storefront, /grid\.appendChild\(fragment\)/);
  assert.match(storefront, /catalogRenderGeneration\+\+/);
  assert.match(storefront, /if \(catalogBatchLoading\) return false;/);
  assert.match(css, /\.cris-catalog-sentinel/);
  assert.match(css, /\.cris-catalog-auto-loader/);
});

function createAutoLoadCatalogHarness({ useIntersectionObserver = true } = {}) {
  const storefrontJs = readPublic('storefront-app.js');
  const start = storefrontJs.indexOf('const CATALOG_BATCH_SIZE = 24;');
  const end = storefrontJs.indexOf('// Selección rápida:', start);
  const snippet = storefrontJs.slice(start, end) + '\nglobalThis.__catalogExports = { renderCatalog, loadNextCatalogBatch, teardownCatalogAutoLoad, getState: () => ({ rendered: catalogRenderedCount, total: catalogFilteredProducts.length, pageSize: catalogPageSize, loading: catalogBatchLoading }) };';

  let observerInstance = null;
  let scrollListeners = [];
  let sentinelTop = 1200;
  let syncCalls = 0;

  class FakeElement {
    constructor(tag = 'div', id = '') {
      this.tagName = tag.toUpperCase();
      this.id = id;
      this.children = [];
      this.hidden = false;
      this.innerText = '';
      this.attributes = {};
      this._innerHTML = '';
    }
    set innerHTML(val) {
      this._innerHTML = val;
      this.children = [];
    }
    get innerHTML() { return this._innerHTML; }
    replaceChildren() { this.children = []; this._innerHTML = ''; }
    appendChild(fragment) {
      if (fragment && Array.isArray(fragment.cards)) {
        this.children.push(...fragment.cards);
      }
    }
    setAttribute(k, v) { this.attributes[k] = String(v); }
    getBoundingClientRect() { return { top: sentinelTop, height: 24 }; }
  }

  const grid = new FakeElement('div', 'mainProductsGrid');
  const countEl = new FakeElement('span', 'catalogCount');
  const titleEl = new FakeElement('h2', 'catalogTitle');
  const sentinel = new FakeElement('div', 'crisCatalogSentinel');
  sentinel.hidden = true;
  const loader = new FakeElement('div', 'crisCatalogAutoLoader');
  loader.hidden = true;

  class FakeIntersectionObserver {
    constructor(cb, options) {
      this.cb = cb;
      this.options = options;
      this.observed = new Set();
      observerInstance = this;
    }
    observe(el) { this.observed.add(el); }
    unobserve(el) { this.observed.delete(el); }
    disconnect() { this.observed.clear(); }
    trigger(isIntersecting = true) {
      if (this.observed.size === 0) return;
      this.cb([{ isIntersecting, target: sentinel }]);
    }
  }

  const sandbox = {
    window: {
      AppState: {
        inventoryLoaded: true,
        products: [],
        searchQuery: '',
        currentFamily: 'all',
        currentSubfamily: 'all',
        currentBrand: 'all',
        catalogMode: 'all'
      },
      innerHeight: 900,
      isProductNew: () => false,
      isPubliclyEligibleRelatedProduct: () => true,
      productNewnessDate: () => 0,
      __crisBrokenProductImages: new Set(),
      requestAnimationFrame: cb => { cb(); return 1; },
      cancelAnimationFrame: () => {},
      addEventListener: (ev, fn) => { if (ev === 'scroll') scrollListeners.push(fn); },
      removeEventListener: (ev, fn) => { if (ev === 'scroll') scrollListeners = scrollListeners.filter(x => x !== fn); },
      ...(useIntersectionObserver ? { IntersectionObserver: FakeIntersectionObserver } : {})
    },
    document: {
      documentElement: { clientHeight: 900 },
      getElementById(id) {
        return ({
          mainProductsGrid: grid,
          catalogCount: countEl,
          catalogTitle: titleEl,
          crisCatalogSentinel: sentinel,
          crisCatalogAutoLoader: loader
        })[id] || null;
      },
      createElement(tag) {
        if (tag === 'template') {
          let html = '';
          return {
            set innerHTML(val) { html = val; },
            get content() {
              const cardIds = [...html.matchAll(/data-cart-product="([^"]+)"/g)].map(m => m[1]);
              return {
                cards: cardIds.map(id => ({ id, listeners: 0 })),
                querySelectorAll: () => []
              };
            }
          };
        }
        return new FakeElement(tag);
      }
    },
    DEFAULT_PRODUCT_IMAGE: 'placeholder.svg',
    CrisHome: { category: v => v },
    escapeHtml: v => String(v ?? ''),
    lucideIconMarkup: name => `<svg data-icon="${name}"></svg>`,
    responsivePhotoAttributes: url => `src="${url}"`,
    getEffectiveProductStock: p => Number(p.stock || 0),
    matchesProductSearch: (p, q) => String(p.name || '').toLowerCase().includes(String(q || '').toLowerCase()),
    normalizeBrandKey: v => String(v || '').toLowerCase(),
    sortCatalogProductsStrategically: list => list,
    openProductModal: () => {},
    handleExteriorCartButtonClick: () => {},
    installQuickTones: () => {},
    toggleFavorite: () => {},
    syncProductCardStates: () => { syncCalls++; }
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(snippet, sandbox);

  return {
    exports: sandbox.__catalogExports,
    state: sandbox.window.AppState,
    grid,
    countEl,
    sentinel,
    loader,
    getObserver: () => observerInstance,
    setSentinelTop: v => { sentinelTop = v; },
    triggerScroll: () => scrollListeners.forEach(fn => fn()),
    getScrollListenerCount: () => scrollListeners.length,
    getSyncCalls: () => syncCalls
  };
}

function makeFakeProducts(count, family = 'Cosméticos') {
  return Array.from({ length: count }, (_, i) => ({
    id: `${family.slice(0, 3).toUpperCase()}-${i + 1}`,
    name: `${family} Producto ${i + 1}`,
    family,
    subfamily: 'Labiales',
    brand: i % 2 === 0 ? 'Cris' : 'Italia',
    price: 5 + (i % 10),
    stock: i % 15 === 0 ? 0 : i % 7 === 0 ? 1 : 10,
    images: [`https://res.cloudinary.com/c0jrtlzu/image/upload/v1/catalog/products/p_${i + 1}.webp`],
    variants: [],
    sizes: []
  }));
}

test('carga automática maneja <24, exactamente 24, 25, 100 y 520 productos incrementalmente sin reconstruir tarjetas previas', () => {
  const h = createAutoLoadCatalogHarness({ useIntersectionObserver: true });

  // 1. Menos de 24 productos (10): no muestra centinela ni dispara observador.
  h.state.products = makeFakeProducts(10);
  h.exports.renderCatalog();
  assert.equal(h.grid.children.length, 10);
  assert.equal(h.countEl.innerText, '10 de 10 productos');
  assert.equal(h.sentinel.hidden, true);

  // 2. Exactamente 24 productos: oculta centinela y termina.
  h.state.products = makeFakeProducts(24);
  h.exports.renderCatalog();
  assert.equal(h.grid.children.length, 24);
  assert.equal(h.countEl.innerText, '24 de 24 productos');
  assert.equal(h.sentinel.hidden, true);

  // 3. 25 productos: muestra 24, luego añade solo el 25 sin reemplazar los primeros 24 nodos.
  h.state.products = makeFakeProducts(25);
  h.exports.renderCatalog();
  assert.equal(h.grid.children.length, 24);
  assert.equal(h.sentinel.hidden, false);
  const firstCardRef = h.grid.children[0];
  h.getObserver().trigger(true);
  assert.equal(h.grid.children.length, 25);
  assert.equal(h.grid.children[0], firstCardRef, 'las tarjetas previas deben conservarse sin reconstruirse');
  assert.equal(h.countEl.innerText, '25 de 25 productos');
  assert.equal(h.sentinel.hidden, true);

  // 4. 520 productos (catálogo nuevo): carga progresivamente de 24 en 24 hasta 520 sin duplicados y se detiene al final.
  const h520 = createAutoLoadCatalogHarness({ useIntersectionObserver: true });
  h520.state.products = makeFakeProducts(520);
  h520.exports.renderCatalog();
  assert.equal(h520.grid.children.length, 24);
  const initialFirstNode = h520.grid.children[0];
  let safety = 0;
  while (!h520.sentinel.hidden && safety < 30) {
    h520.getObserver().trigger(true);
    safety++;
  }
  assert.equal(h520.grid.children.length, 520);
  assert.equal(new Set(h520.grid.children.map(c => c.id)).size, 520);
  assert.equal(h520.grid.children[0], initialFirstNode);
  assert.equal(h520.sentinel.hidden, true);
  assert.equal(h520.countEl.innerText, '520 de 520 productos');
});

test('cambios rápidos de filtros/búsqueda reinician paginación sin mezclar resultados y manejan búsqueda vacía', () => {
  const h = createAutoLoadCatalogHarness({ useIntersectionObserver: true });
  h.state.products = [
    ...makeFakeProducts(60, 'Cosméticos'),
    ...makeFakeProducts(40, 'Accesorios')
  ];

  h.exports.renderCatalog();
  assert.equal(h.grid.children.length, 24);
  h.getObserver().trigger(true);
  assert.equal(h.grid.children.length, 48);

  // Cambiar a familia Accesorios reinicia a 24 y contiene solo Accesorios.
  h.state.currentFamily = 'Accesorios';
  h.exports.renderCatalog();
  assert.equal(h.grid.children.length, 24);
  assert.equal(h.countEl.innerText, '24 de 40 productos');
  assert.ok(h.grid.children.every(c => c.id.startsWith('ACC-')));

  // Cargar lote restante -> 40 de 40 Accesorios, sin mezclar Cosméticos.
  h.getObserver().trigger(true);
  assert.equal(h.grid.children.length, 40);
  assert.ok(h.grid.children.every(c => c.id.startsWith('ACC-')));
  assert.equal(h.sentinel.hidden, true);

  // Búsqueda sin resultados -> 0 de 0 y centinela oculto.
  h.state.searchQuery = 'producto-inexistente-xyz';
  h.exports.renderCatalog();
  assert.equal(h.grid.children.length, 0);
  assert.equal(h.countEl.innerText, '0 de 0 productos');
  assert.equal(h.sentinel.hidden, true);
});

test('alternativa sin IntersectionObserver carga lotes por scroll sin botones y limpia listeners al terminar', () => {
  const h = createAutoLoadCatalogHarness({ useIntersectionObserver: false });
  h.state.products = makeFakeProducts(40);
  h.setSentinelTop(2000);
  h.exports.renderCatalog();

  assert.equal(h.grid.children.length, 24);
  assert.equal(h.getScrollListenerCount(), 1);
  assert.equal(h.sentinel.hidden, false);

  // Al acercarse el centinela al viewport, carga el resto automáticamente.
  h.setSentinelTop(950);
  h.triggerScroll();
  assert.equal(h.grid.children.length, 40);
  assert.equal(h.sentinel.hidden, true);
  assert.equal(h.getScrollListenerCount(), 0);
});
