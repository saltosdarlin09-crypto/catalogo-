const { readStorefrontSource, readAdminSource } = require('./_helpers/page-source.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const index = readStorefrontSource();
const admin = readAdminSource();
const rules = fs.readFileSync('firestore.rules', 'utf8');
test('las tarjetas del catálogo incluyen dimensiones y carga diferida para imágenes', () => {
  // Las 4 primeras tarjetas (visibles al cargar) se piden de inmediato; el resto se difiere.
  assert.match(index, /<img \$\{responsivePhotoAttributes\(primaryImage, 'card'\)\}[^>]*\bwidth="640"[^>]*\bheight="640"[^>]*\bloading="\$\{index < 4 \? 'eager' : 'lazy'\}"[^>]*\bdecoding="async"/);
  // srcset/sizes: cada pantalla descarga solo el ancho que muestra (320/480/640 px).
  assert.match(index, /card: \{ widths: \[320, 480, 640\], sizes: '\(max-width: 359px\) 290px, \(max-width: 767px\) 46vw, 210px' \}/);
  // Carga automática progresiva: lotes incrementales de 24 productos sin botón "Mostrar más".
  assert.match(index, /catalogFilteredProducts\.slice\(startIndex, endIndex\)/);
  assert.match(index, /let catalogPageSize = 24;/);
  assert.match(index, /id="crisCatalogSentinel"/);
  assert.doesNotMatch(index, /id="crisCatalogMore"|Mostrar más productos/);
});
test('se muestran los botones reales del carrito', () => { assert.match(index,/data-cart-product/); assert.match(index,/function renderCatalog\(\)/); });
test('el inventario administrativo evita renderizarse cuando está oculto', () => { assert.match(admin,/function renderAdminInventoryIfVisible\(\)/); assert.match(admin,/inventoryTab\.classList\.contains\('hidden'\)/); });
test('la página muestra estructura antes de cargar Firestore', () => { assert.match(index,/id="mainProductsGrid"/); assert.match(index,/id="catalogLoadingSkeleton"|aria-hidden="true"/); });
