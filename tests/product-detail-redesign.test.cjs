const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, 'public', rel), 'utf8');

const html = read('index.html');
const appJs = read('storefront-app.js');
const detailCss = read('product-detail.css');
const homeCss = read('home-enhancements.css');
const variantsSource = read('product-variants.js');

function loadAnalyzeHelper() {
  const variantsWindow = {};
  vm.runInNewContext(variantsSource, { window: variantsWindow });
  const start = appJs.indexOf('function analyzeProductDetail(');
  const end = appJs.indexOf('function syncZoomButtonState(');
  const fnCode = appJs.slice(start, end);
  const ctx = {
    window: variantsWindow,
    isValidImageUrl: url => typeof url === 'string' && url.startsWith('https://'),
    normalizeBrandKey: v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
  };
  vm.runInNewContext(fnCode, ctx);
  return { analyzeProductDetail: ctx.analyzeProductDetail, normalizeProductVariants: variantsWindow.normalizeProductVariants };
}

test('analyzeProductDetail adapta el selector automáticamente según datos reales del producto', () => {
  const { analyzeProductDetail, normalizeProductVariants } = loadAnalyzeHelper();

  // 1. Producto simple sin variantes
  const simple = analyzeProductDetail({ family: 'Accesorios', subfamily: 'Collares', variants: [], sizes: [] });
  assert.equal(simple.variantLayout, 'none');

  // 2. Producto con 2 variantes visuales (pocas) -> tarjetas compactas
  const twoVisual = analyzeProductDetail({
    family: 'Cosméticos',
    subfamily: 'Labiales',
    variants: normalizeProductVariants([
      { name: '01 Nude', hex: '#D8A38E', images: ['https://example.com/1.jpg'] },
      { name: '02 Rose', hex: '#C2185B', images: ['https://example.com/2.jpg'] }
    ])
  });
  assert.equal(twoVisual.variantLayout, 'compact-cards');
  assert.equal(twoVisual.variantLabel, 'Tono');

  // 3. Producto con muchas variantes visuales (6) -> cuadrícula flexible
  const manyVisual = analyzeProductDetail({
    family: 'Cosméticos',
    subfamily: 'Bases',
    variants: normalizeProductVariants(
      Array.from({ length: 6 }, (_, i) => ({ name: `Tono ${i + 1}`, hex: '#CC9988' }))
    )
  });
  assert.equal(manyVisual.variantLayout, 'swatch-grid');
  assert.equal(manyVisual.variantLabel, 'Tono');

  // 4. Producto de tecnología con opciones solo texto (sin hex ni foto) -> chips limpios y etiqueta Opción
  const techTextOnly = analyzeProductDetail({
    family: 'Tecnología',
    subfamily: 'Cables',
    variants: normalizeProductVariants([{ name: 'USB-C 1m' }, { name: 'Lightning 1m' }])
  });
  assert.equal(techTextOnly.variantLayout, 'pills');
  assert.equal(techTextOnly.variantLabel, 'Opción');
  assert.equal(techTextOnly.variantPlaceholder, 'Selecciona una opción');

  // 5. Producto con tallas conserva tallas detectadas
  const withSizes = analyzeProductDetail({
    family: 'Accesorios',
    subfamily: 'Anillos',
    variants: [],
    sizes: ['6', '7', '8']
  });
  assert.equal(withSizes.variantLayout, 'none');
  assert.deepEqual(withSizes.sizes, ['6', '7', '8']);
});

test('el modal usa Lucide Icons, controles accesibles, zoom con estado y visor pantalla completa navegable', () => {
  assert.match(html, /href="\.\/product-detail\.css/);
  assert.match(html, /class="cris-detail-dialog/);
  assert.match(html, /id="productDetailNextBtn"[^>]*type="button"|type="button"[^>]*id="productDetailNextBtn"/);
  assert.match(html, /id="productZoomToggle"[^>]*aria-pressed="false"|aria-pressed="false"[^>]*id="productZoomToggle"/);
  assert.match(html, /id="productDetailMainImage"[^>]*fetchpriority="high"[^>]*decoding="async"/);
  assert.match(html, /id="productDetailCartStatus"/);
  assert.match(html, /id="productDetailStockHint"/);
  assert.match(html, /id="productImageViewerPrevBtn"/);
  assert.match(html, /id="productImageViewerNextBtn"/);
  assert.match(html, /id="productImageViewerCounter"/);
  assert.match(html, /class="cris-lucide"/);

  // Evita reconstrucción innecesaria de miniaturas al cambiar foto dentro de la misma galería
  assert.match(appJs, /if \(nextSignature !== modalGallerySignature\)/);
  assert.match(appJs, /mediaWrap\.dataset\.singleImage = String\(!multipleImages\)/);
  assert.match(appJs, /syncZoomButtonState\(Boolean\(zoomed\)\)/);
  assert.match(appJs, /window\.showProductViewerStep = function/);
  assert.match(appJs, /\['productDetailVariantSwatches', 'productDetailSizes'\]\.forEach/);
});

test('estilos del modal centralizados sin conflictos en home-enhancements.css y respetando áreas seguras y movimiento reducido', () => {
  assert.doesNotMatch(homeCss, /#productDetailModal\s+\.product-variant-swatch\s*\{/);
  assert.match(detailCss, /data-variant-layout="compact-cards"/);
  assert.match(detailCss, /data-variant-layout="swatch-grid"/);
  assert.match(detailCss, /data-variant-layout="pills"/);
  assert.match(detailCss, /data-single-image="true"/);
  assert.match(detailCss, /env\(safe-area-inset-top/);
  assert.match(detailCss, /env\(safe-area-inset-bottom/);
  assert.match(detailCss, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(detailCss, /@media \(max-width: 1023px\)/);
  assert.match(detailCss, /@media \(max-width: 767px\)/);
});

test('regresión de distribución y scroll: la galería no queda sticky ni se superpone con descripción o relacionados', () => {
  // La galería NO puede usar position: sticky dentro del grid desplazable .modal-scroll-content
  const mediaBlock = detailCss.slice(
    detailCss.indexOf('#productDetailModal .cris-detail-media {'),
    detailCss.indexOf('#productDetailModal .cris-detail-media[data-single-image="true"]')
  );
  assert.doesNotMatch(mediaBlock, /position:\s*sticky/);
  assert.match(mediaBlock, /position:\s*static/);

  // .modal-scroll-content usa un único scroll vertical y dimensiona filas según su contenido real
  const scrollBlock = detailCss.slice(
    detailCss.indexOf('#productDetailModal .modal-scroll-content {'),
    detailCss.indexOf('#productDetailModal .modal-scroll-content > .cris-detail-media')
  );
  assert.match(scrollBlock, /grid-auto-rows:\s*max-content/);
  assert.match(scrollBlock, /align-content:\s*start/);
  assert.match(scrollBlock, /min-height:\s*0/);
  assert.match(scrollBlock, /overflow-y:\s*auto/);

  // Descripción y relacionados ocupan todo el ancho debajo de las dos columnas principales
  assert.match(detailCss, /#productDetailModal \.cris-detail-description\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/);
  assert.match(detailCss, /#productDetailModal #productDetailRelated\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/);

  // El selector de muchos tonos no crea un scroll vertical anidado innecesario
  const swatchGridBlock = detailCss.slice(
    detailCss.indexOf('#productDetailModal .product-variant-swatches[data-variant-layout="swatch-grid"] {'),
    detailCss.indexOf('#productDetailModal .product-variant-swatches[data-variant-layout="swatch-grid"] .product-variant-swatch.has-name {')
  );
  assert.doesNotMatch(swatchGridBlock, /overflow-y:\s*auto/);
  assert.match(swatchGridBlock, /overflow-y:\s*visible/);
});
