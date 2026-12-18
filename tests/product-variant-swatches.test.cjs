const { readStorefrontSource, readAdminSource } = require('./_helpers/page-source.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const variantsPath = path.join(__dirname, '../public/product-variants.js');
const variantsSource = fs.readFileSync(variantsPath, 'utf8');
const index = readStorefrontSource();
const admin = readAdminSource();
const variantsWindow = {};
vm.runInNewContext(variantsSource, { window: variantsWindow });
const relatedSource = fs.readFileSync(path.join(__dirname, '../public/product-related.js'), 'utf8');
const relatedWindow = {};
vm.runInNewContext(relatedSource, { window: relatedWindow });

test('normaliza los campos de color alternativos sin perder datos de variante', () => {
  const [variant] = variantsWindow.normalizeProductVariants([{
    name: '42 Hot Cocoa',
    colorHex: '#8B4513',
    price: 12.5,
    stock: 7,
    image: 'https://example.com/variant.jpg'
  }]);

  assert.equal(variant.name, '42 Hot Cocoa');
  assert.equal(variant.hex, '#8B4513');
  assert.equal(variant.price, 12.5);
  assert.equal(variant.stock, 7);
  assert.equal(variant.image, 'https://example.com/variant.jpg');
  assert.equal(variantsWindow.normalizeProductVariants([{ name: 'Nude', swatchColor: 'D8A38E' }])[0].hex, '#D8A38E');
});

test('admite galerías de una, dos y cinco fotos y adapta campos antiguos sin duplicar', () => {
  const cloudinaryUrl = 'https://res.cloudinary.com/demo/image/upload/q_auto,f_auto/v42/catalog/legacy.jpg';
  const [one] = variantsWindow.normalizeProductVariants([{name:'Uno', image:'https://example.com/one.jpg'}]);
  const [two] = variantsWindow.normalizeProductVariants([{name:'Dos', images:['https://example.com/a.jpg','https://example.com/b.jpg']}]);
  const [five] = variantsWindow.normalizeProductVariants([{name:'Cinco', gallery:[
    'https://example.com/1.jpg','https://example.com/2.jpg','https://example.com/3.jpg',
    'https://example.com/4.jpg','https://example.com/5.jpg'
  ]}]);
  const [legacy] = variantsWindow.normalizeProductVariants([{
    name:'Antiguo',
    image:'https://example.com/old-main.jpg',
    gallery:['https://example.com/old-main.jpg','https://example.com/old-extra.jpg',cloudinaryUrl],
    photos:[{url:'https://example.com/old-meta.jpg',public_id:'catalog/old',content_hash:'sha256-old'}]
  }]);

  assert.equal(one.images.length, 1);
  assert.equal(two.images.length, 2);
  assert.equal(five.images.length, 5);
  assert.deepEqual(Array.from(variantsWindow.getProductVariantImageUrls(legacy)), [
    'https://example.com/old-main.jpg',
    'https://example.com/old-extra.jpg',
    cloudinaryUrl,
    'https://example.com/old-meta.jpg'
  ]);
  assert.equal(legacy.images[3].public_id, 'catalog/old');
  assert.equal(legacy.images[3].content_hash, 'sha256-old');
});

test('agrega imágenes nuevas sin perder ni duplicar las existentes', () => {
  const existing = {name:'03 Marilyn', images:['https://example.com/one.jpg','https://example.com/two.jpg']};
  const result = variantsWindow.appendProductVariantImages(existing, [
    'https://example.com/two.jpg','https://example.com/three.jpg'
  ]);
  assert.deepEqual(Array.from(result, item => typeof item === 'string' ? item : item.url), [
    'https://example.com/one.jpg','https://example.com/two.jpg','https://example.com/three.jpg'
  ]);
  assert.equal(existing.images.length, 2);
});

test('respeta la nueva foto principal y conserva las fotos anteriores al guardar', () => {
  const previous = [{
    name:'03 Marilyn',
    images:['https://example.com/old-main.jpg','https://example.com/old-2.jpg']
  }];
  const edited = [{
    name:'03 Marilyn',
    image:'https://example.com/new-main.jpg',
    images:['https://example.com/new-main.jpg','https://example.com/old-main.jpg','https://example.com/old-2.jpg'],
    _galleryOrderChanged:true
  }];
  const [saved] = variantsWindow.preserveProductVariantPhotos(previous, edited);

  assert.equal(saved.image, 'https://example.com/new-main.jpg');
  assert.deepEqual(Array.from(variantsWindow.getProductVariantImageUrls(saved)), [
    'https://example.com/new-main.jpg',
    'https://example.com/old-main.jpg',
    'https://example.com/old-2.jpg'
  ]);
});

test('prioriza la imagen personalizada del círculo y mantiene separado el color', () => {
  const [variant] = variantsWindow.normalizeProductVariants([{
    name:'03 Marilyn',
    swatchImage:{url:'https://example.com/circle.jpg',public_id:'circle/03'},
    hex:'#A52A2A',
    images:['https://example.com/product-03.jpg']
  }]);
  assert.equal(variant.swatchImage, 'https://example.com/circle.jpg');
  assert.equal(variant.swatchImageReference.public_id, 'circle/03');
  assert.equal(variant.hex, '#A52A2A');
  assert.deepEqual(Array.from(variantsWindow.getProductVariantImageUrls(variant)), ['https://example.com/product-03.jpg']);
});

test('recupera imágenes de swatch con alias y conserva la prioridad sobre el hexadecimal', () => {
  const [variant] = variantsWindow.normalizeProductVariants([{
    name:'42 Hot Cocoa',
    swatch_image:{secureUrl:'https://example.com/hot-cocoa-circle.jpg',public_id:'swatches/hot-cocoa'},
    hexColor:'#8B4513',
    images:['https://example.com/hot-cocoa-product.jpg']
  }]);

  assert.equal(variant.swatchImage, 'https://example.com/hot-cocoa-circle.jpg');
  assert.equal(variant.swatchImageReference.public_id, 'swatches/hot-cocoa');
  assert.equal(variant.hex, '#8B4513');
  assert.deepEqual(Array.from(variantsWindow.getProductVariantImageUrls(variant)), [
    'https://example.com/hot-cocoa-product.jpg'
  ]);
});

test('al cambiar de tono la galería queda aislada y usa galería general solo si no hay propia', () => {
  const [first, second, empty] = variantsWindow.normalizeProductVariants([
    {name:'03 Marilyn',images:['https://example.com/m-1.jpg','https://example.com/m-2.jpg']},
    {name:'04 Stiletto Red',images:['https://example.com/r-1.jpg','https://example.com/r-2.jpg','https://example.com/r-3.jpg']},
    {name:'06 Terra Cotta'}
  ]);
  const baseGallery = ['https://example.com/general-1.jpg','https://example.com/general-2.jpg'];
  assert.deepEqual(Array.from(variantsWindow.getProductVariantImageUrls(first)), ['https://example.com/m-1.jpg','https://example.com/m-2.jpg']);
  assert.deepEqual(Array.from(variantsWindow.getProductVariantImageUrls(second)), ['https://example.com/r-1.jpg','https://example.com/r-2.jpg','https://example.com/r-3.jpg']);
  assert.deepEqual(Array.from(variantsWindow.getProductVariantImageUrls(empty)).length ? variantsWindow.getProductVariantImageUrls(empty) : baseGallery, baseGallery);
});

test('conserva todas las fotos y metadatos al editar y agrega fotos sin reemplazarlas', () => {
  const oldVariants = [{
    name:'03 Marilyn', image:'https://example.com/old-main.jpg',
    images:['https://example.com/old-main.jpg','https://example.com/old-extra.jpg'],
    imageAssets:[{url:'https://example.com/old-main.jpg',public_id:'catalog/main',content_hash:'hash-main'}],
    swatchImage:'https://example.com/old-swatch.jpg', price:15, stock:8, sku:'MAR-03'
  }, {
    name:'04 Stiletto Red', images:['https://example.com/red.jpg']
  }];
  const edited = [{
    name:'03 Marilyn', images:['https://example.com/new.jpg'], price:16, stock:8, sku:'MAR-03'
  }];
  const [marilyn, red] = variantsWindow.preserveProductVariantPhotos(oldVariants, edited);

  assert.deepEqual(Array.from(variantsWindow.getProductVariantImageUrls(marilyn)), [
    'https://example.com/old-main.jpg','https://example.com/old-extra.jpg','https://example.com/new.jpg'
  ]);
  assert.equal(marilyn.imageAssets[0].public_id, 'catalog/main');
  assert.equal(marilyn.imageAssets[0].content_hash, 'hash-main');
  assert.equal(marilyn.swatchImage, 'https://example.com/old-swatch.jpg');
  assert.equal(marilyn.price, 16);
  assert.deepEqual(Array.from(variantsWindow.getProductVariantImageUrls(red)), ['https://example.com/red.jpg']);
});

test('preserva tonos con fotos al desactivar variantes y permite renombrar sin duplicarlas', () => {
  const previous = [{
    name:'03 Marilyn', images:['https://example.com/marilyn.jpg'], stock:4, sku:'MAR-03'
  }];
  const disabled = variantsWindow.preserveProductVariantPhotos(previous, []);
  const renamed = variantsWindow.preserveProductVariantPhotos(previous, [{
    _sourceVariantName:'03 Marilyn', name:'03 Marilyn Rose', images:['https://example.com/marilyn.jpg'], stock:4, sku:'MAR-03'
  }]);

  assert.equal(disabled.length, 1);
  assert.equal(disabled[0].name, '03 Marilyn');
  assert.equal(renamed.length, 1);
  assert.equal(renamed[0].name, '03 Marilyn Rose');
  assert.equal('_sourceVariantName' in renamed[0], false);
  assert.deepEqual(Array.from(variantsWindow.getProductVariantImageUrls(renamed[0])), ['https://example.com/marilyn.jpg']);
});

test('mantiene tres fotografías tras guardar, cerrar y volver a editar sin Firebase', () => {
  const original = [{
    name:'03 Marilyn',
    image:'https://example.com/marilyn-main.jpg',
    images:[
      {url:'https://example.com/marilyn-main.jpg',public_id:'catalog/marilyn-main',content_hash:'hash-main'},
      {url:'https://example.com/marilyn-2.jpg',public_id:'catalog/marilyn-2',content_id:'meta-2'},
      {url:'https://example.com/marilyn-3.jpg',public_id:'catalog/marilyn-3',content_hash:'hash-3'}
    ],
    imageAssets:[{url:'https://example.com/marilyn-main.jpg',public_id:'catalog/marilyn-main',content_hash:'hash-main'}],
    swatchImage:'https://example.com/marilyn-swatch.jpg'
  }];
  const editorCollection = variantsWindow.normalizeProductVariants(original);
  editorCollection[0].images = [
    original[0].images[2],
    original[0].images[0],
    original[0].images[1]
  ];
  editorCollection[0].image = original[0].images[2].url;
  editorCollection[0]._galleryOrderChanged = true;
  const savedDocument = variantsWindow.preserveProductVariantPhotos(original, editorCollection);
  const reopenedEditor = variantsWindow.normalizeProductVariants(savedDocument);
  const savedAgain = variantsWindow.preserveProductVariantPhotos(savedDocument, reopenedEditor);

  assert.equal(variantsWindow.getProductVariantImageUrls(reopenedEditor[0]).length, 3);
  assert.equal(variantsWindow.getProductVariantImageUrls(savedAgain[0]).length, 3);
  assert.deepEqual(Array.from(variantsWindow.getProductVariantImageUrls(savedAgain[0])), [
    'https://example.com/marilyn-3.jpg',
    'https://example.com/marilyn-main.jpg',
    'https://example.com/marilyn-2.jpg'
  ]);
  assert.equal(savedAgain[0].images[0].public_id, 'catalog/marilyn-3');
  assert.equal(savedAgain[0].images[1].content_hash, 'hash-main');
  assert.equal(savedAgain[0].images[2].content_id, 'meta-2');
  assert.equal(savedAgain[0].image, 'https://example.com/marilyn-3.jpg');
  assert.equal(savedAgain[0].swatchImage, 'https://example.com/marilyn-swatch.jpg');
  assert.equal(original[0].images.length, 3);
});

test('pinta swatches accesibles con nombre, estado activo y stock de la variante', () => {
  assert.match(index, /id="productDetailSelectedTone"/);
  assert.match(index, /class="product-variant-swatches" role="radiogroup"/);
  assert.match(index, /className='product-variant-swatch has-name'/);
  assert.match(index, /swatchName\.textContent=variant\.name/);
  assert.match(index, /setAttribute\('aria-checked',String\(b===btn\)\)/);
  assert.match(index, /selectedToneLabel\.textContent=variant\.name/);
  assert.match(index, /stockLabel\.textContent = availableStock > 0/);
  assert.match(index, /getProductVariantImageUrls\?\.\(variant\)/);
  assert.match(index, /productDetailImageCounter/);
  assert.match(index, /touchend/);
  assert.match(index, /productDetailVariantPhotoCount/);
  assert.match(index, /\.product-variant-swatch\[aria-checked="true"\]/);
  assert.match(index, /@media\(max-width:639px\)\{\.product-variant-swatch/);
  assert.match(index, /width:28px;height:28px/);
  assert.match(index, /width:24px;height:24px/);
});

test('ajusta el modal a desktop y móvil y evita controles redundantes para una foto', () => {
  assert.match(index, /grid-template-columns: minmax\(0, \.45fr\) minmax\(0, \.55fr\)/);
  assert.match(index, /@media \(max-width: 767px\)/);
  assert.match(index, /height: min\(250px, 34dvh\)/);
  assert.match(index, /flex: 0 1 auto;\s+min-height: 0;\s+max-height: calc\(100dvh - 100px - env\(safe-area-inset-top\)/);
  assert.match(index, /max-height: calc\(100dvh - env\(safe-area-inset-top\)/);
  assert.match(index, /padding-bottom: max\(12px, env\(safe-area-inset-bottom\)\)/);
  assert.match(index, /align-items: center;\s+padding: max\(0px, env\(safe-area-inset-top\)\)/);
  assert.match(index, /overflow-y: auto/);
  assert.match(index, /productDetailPrevBtn'\)\.hidden = !multipleImages/);
  assert.match(index, /productDetailNextBtn'\)\.hidden = !multipleImages/);
  assert.match(index, /productDetailImageCounter'\);[\s\S]*counter\.hidden = !multipleImages/);
  assert.match(index, /gallery\.hidden = !multipleImages/);
  // La descripción vive en su propia sección; se oculta completa cuando no hay texto.
  assert.match(index, /description\.textContent = product\.description \|\| ''/);
  assert.match(index, /description\.closest\('\.cris-detail-description'\)\.hidden = !product\.description/);
  assert.match(index, /document\.documentElement\.style\.overflow = 'hidden'/);
  assert.match(index, /document\.body\.style\.position = 'fixed'/);
  assert.match(index, /window\.scrollTo\(0, scrollY\)/);
});

test('mantiene acciones accesibles en tarjetas, diálogos y selección de tonos', () => {
  assert.match(index, /data-choose-variant="true"/);
  assert.match(index, /Elegir tono de \$\{escapeHtml\(p\.name\)\}/);
  assert.match(index, /if\(\(variants\.length && !selectedVariant\) \|\| \(sizes\.length && !selectedSize\)\)\{[\s\S]*window\.openProductModal\(id\)/);
  assert.match(index, /id="productDetailCloseBtn"[^>]+aria-label="Cerrar detalle del producto"/);
  assert.match(index, /id="productImageViewerCloseBtn"[^>]+aria-label="Cerrar imagen ampliada"/);
  assert.match(index, /event\.key === 'Escape'/);
  assert.match(index, /event\.key !== 'Tab' \|\| !activeDialog/);
  assert.match(index, /event\.currentTarget\.querySelectorAll\('button:not\(\[disabled\]\)'\)/);
  assert.match(index, /buttons\[nextIndex\]\.click\(\)/);
  assert.match(index, /productModalReturnFocus\.focus\(\{ preventScroll: true \}\)/);
  assert.match(index, /imageViewerReturnFocus\.focus\(\{ preventScroll: true \}\)/);
  assert.match(index, /brandSectionToggle\.setAttribute\('aria-expanded'/);
  assert.match(index, /brandShowcaseContent'\)\?\.setAttribute\('aria-hidden'/);
  assert.match(index, /image\.alt = `\$\{modalProduct\?\.name \|\| 'Producto'\}/);
  assert.match(index, /Mira este producto de Cris Cosmétics y Accesorios/);
  assert.match(index, /`Tono: \$\{selectedTone\}`/);
  assert.match(index, /`Disponibilidad: \$\{shareStock > 0/);
});

test('ordena productos relacionados por categoría, subfamilia, marca, familia y nombre', () => {
  const current = {
    id: 'current', category: 'Maquillaje', subfamily: 'Labiales', brand: 'Cris',
    family: 'Cosméticos', name: 'Labial Mate Rosado'
  };
  const products = [
    { id: 'family', family: 'Cosméticos', name: 'Crema corporal' },
    { id: 'brand', brand: 'Cris', name: 'Sombra de ojos' },
    { id: 'name', name: 'Labial Rosado' },
    { id: 'subfamily', subfamily: 'Labiales', name: 'Brillo labial' },
    { id: 'category', category: 'Maquillaje', name: 'Base líquida' }
  ];

  assert.deepEqual(Array.from(relatedWindow.getRelatedProducts(current, products, 8), product => product.id), [
    'category', 'subfamily', 'brand', 'family', 'name'
  ]);
});

test('completa hasta ocho resultados, excluye el actual y elimina IDs duplicados', () => {
  const current = { id: 'current', family: 'Cosméticos', name: 'Labial' };
  const products = [
    current,
    ...Array.from({ length: 10 }, (_, index) => ({
      id: `product-${index}`,
      family: 'Cosméticos',
      name: `Labial ${index}`
    })),
    { id: 'product-0', family: 'Cosméticos', name: 'Duplicado' }
  ];
  const related = relatedWindow.getRelatedProducts(current, products);

  assert.equal(related.length, 8);
  assert.equal(related.some(product => product.id === current.id), false);
  assert.equal(related.filter(product => product.id === 'product-0').length, 1);
});

test('tolera pocos resultados y productos sin marca, categoría o coincidencias', () => {
  const current = { id: 'current', name: 'Producto', family: '' };
  const products = [
    { id: 'same-name', name: 'Producto similar' },
    { id: 'no-brand', name: 'Accesorio', brand: '' }
  ];
  assert.deepEqual(Array.from(relatedWindow.getRelatedProducts(current, products), product => product.id), [
    'same-name', 'no-brand'
  ]);
  assert.deepEqual(Array.from(relatedWindow.getRelatedProducts(null, products)), []);
});

test('excluye explícitamente productos inactivos, ocultos, archivados, fusionados o deshabilitados', () => {
  const current = { id: 'current', family: 'Cosméticos' };
  const products = [
    { id: 'active', family: 'Cosméticos' },
    { id: 'inactive', family: 'Cosméticos', active: false },
    { id: 'hidden', family: 'Cosméticos', status: 'hidden' },
    { id: 'archived', family: 'Cosméticos', archived: true },
    { id: 'archivado', family: 'Cosméticos', status: 'archivado' },
    { id: 'merged', family: 'Cosméticos', mergedIntoId: 'active' },
    { id: 'duplicate-disabled', family: 'Cosméticos', isDuplicateDisabled: true }
  ];
  assert.deepEqual(Array.from(relatedWindow.getRelatedProducts(current, products), product => product.id), ['active']);
});

test('las tarjetas relacionadas respetan variantes, placeholder y carrusel responsive', () => {
  assert.match(index, /window\.getRelatedProducts\?\.\(product, window\.AppState\.products, (?:8|12)\)/);
  assert.match(index, /applyResponsivePhoto\(image, images\[0\] \|\| DEFAULT_PRODUCT_IMAGE, 'related'\)/);
  assert.match(index, /image\.loading = 'lazy';/);
  assert.match(index, /hasVariants \? 'Elegir tono' : 'Agregar al carrito'/);
  assert.match(index, /if \(hasVariants\) window\.openProductModal\(relatedProduct\.id\)/);
  assert.match(index, /id="productDetailRelated"[^>]+aria-labelledby="productDetailRelatedTitle"/);
  assert.match(index, /grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/);
  assert.match(index, /scroll-snap-type: x mandatory/);
  assert.match(index, /<script src="\.\/product-related\.js" defer><\/script>/);
});

test('mantiene sintaxis válida en los scripts clásicos de la página', () => {
  for (const match of index.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attributes = match[1];
    if (/\bsrc\s*=|\btype\s*=\s*["'](?:module|application\/ld\+json)["']/i.test(attributes)) continue;
    new vm.Script(match[2], { filename: 'public/index.html:inline-script' });
  }
});

test('el administrador permite asignar color y conserva su editor de variantes', () => {
  assert.match(variantsSource, /Círculo del tono \(opcional\)/);
  assert.match(variantsSource, /data-variant-url type="url"/);
  assert.match(variantsSource, /data-variant-hex type="color"/);
  assert.match(variantsSource, /variant-gallery-preview/);
  assert.match(variantsSource, /multiple class="variant-file-input"/);
  assert.match(variantsSource, /addFiles\(e\.target\.files \|\| \[\]\)/);
  assert.match(variantsSource, /card\.draggable = true/);
  assert.match(variantsSource, /primary\.disabled = position === 0/);
  assert.match(variantsSource, /galleryItems\.map\(async item =>/);
  assert.match(variantsSource, /item\.uploadedUrl = await uploadFile\(item\.file, 'variant-products'(?:, \{ variantName \})?\)/);
  assert.match(variantsSource, /data-variant-gallery-count/);
  assert.match(variantsSource, /variant-gallery-order/);
  assert.match(variantsSource, /Mover fotografía hacia arriba/);
  assert.match(variantsSource, /Usar como principal/);
  assert.match(variantsSource, /setData\('text\/plain'/);
  assert.match(variantsSource, /uploadFile\(item\.file, 'variant-products'(?:, \{ variantName \})?\)/);
  assert.doesNotMatch(variantsSource, /deleteProductImagePermanently|deleteCloudinaryProductImage/);
  assert.match(admin, /createProductVariantEditor/);
  const saveHandler = admin.slice(admin.indexOf('window.handleProductSubmit'), admin.indexOf('function normalizeImportRow'));
  assert.doesNotMatch(saveHandler, /deleteCloudinaryProductImage/);
  assert.match(saveHandler, /preserveProductVariantPhotos/);
  assert.match(saveHandler, /previousImageUrls/);
});
