const { readStorefrontSource, readAdminSource } = require('./_helpers/page-source.cjs');
// Tallas y selector de tonos con foto: funciones puras, carrito y flujo de WhatsApp (sin Firebase real).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const index = readStorefrontSource();
const admin = readAdminSource();
const rules = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
const variantsWindow = {};
vm.runInNewContext(fs.readFileSync(path.join(root, 'public/product-variants.js'), 'utf8'), { window: variantsWindow });

test('normaliza tallas desde texto o arreglo, sin vacíos ni repetidos', () => {
  const { normalizeProductSizes } = variantsWindow;
  assert.deepEqual(Array.from(normalizeProductSizes(' S, m ,M,  L ;XL\n\n')), ['S', 'm', 'L', 'XL']);
  assert.deepEqual(Array.from(normalizeProductSizes(['36', ' 37 ', '', null, '36'])), ['36', '37']);
  assert.deepEqual(Array.from(normalizeProductSizes(undefined)), []);
  assert.deepEqual(Array.from(normalizeProductSizes({ talla: 'S' })), []);
  assert.equal(normalizeProductSizes('x'.repeat(80))[0].length, 30);
  assert.equal(normalizeProductSizes(Array.from({ length: 50 }, (_, i) => `T${i}`)).length, 30);
});

test('tono y talla viajan juntos en selectedTone y se separan al confirmar', () => {
  const { formatSelectedOption, splitSelectedOption } = variantsWindow;
  assert.equal(formatSelectedOption('Rosa nude', 'M'), 'Rosa nude · Talla: M');
  assert.equal(formatSelectedOption('', 'XL'), 'Talla: XL');
  assert.equal(formatSelectedOption('Rojo', ''), 'Rojo');
  assert.deepEqual({ ...splitSelectedOption('Rosa nude · Talla: M') }, { tone: 'Rosa nude', size: 'M' });
  assert.deepEqual({ ...splitSelectedOption('Talla: XL') }, { tone: '', size: 'XL' });
  assert.deepEqual({ ...splitSelectedOption('Rojo') }, { tone: 'Rojo', size: '' });
  // Un tono que se llama exactamente así (pedidos anteriores) nunca se separa.
  assert.deepEqual({ ...splitSelectedOption('Talla: única', [{ name: 'Talla: única' }]) }, { tone: 'Talla: única', size: '' });
  assert.deepEqual({ ...splitSelectedOption('') }, { tone: '', size: '' });
});

test('las reglas de Firestore siguen sin cambios: solo selectedTone por artículo', () => {
  assert.match(rules, /item\.keys\(\)\.hasOnly\(\['id','code','name','quantity','price','selectedTone','image'\]\)/);
  assert.doesNotMatch(rules, /selectedSize/);
  assert.match(index, /selectedTone:item\.selection,/);
  assert.match(index, /selection\.length > 120/);
});

test('el carrito separa líneas por talla y comparte el precio base y el stock', () => {
  const code = index.slice(index.indexOf('window.addToCart = function'), index.indexOf('window.updateCartBadge = function'));
  const product = { id: 'p', stock: 4, price: 12, variants: [{ name: 'Negro', stock: 3 }], sizes: ['S', 'M'] };
  const plain = { id: 'q', stock: 2, price: 7, variants: [], sizes: ['36'] };
  let opened = 0;
  let alerts = 0;
  const shown = [];
  const window = { AppState: { products: [product, plain], cart: [] }, openProductModal() { opened++; } };
  const document = { getElementById: id => ({ classList: { remove() { shown.push(id); } } }) };
  vm.runInNewContext(code, {
    window, document, alert() { alerts++; }, normalizeProduct: value => value,
    persistShopState() {}, updateCartBadge() {}, renderCartDrawerItems() {}, animateProductToCart() {}
  });
  window.addToCart('p', 'Negro');
  assert.equal(opened, 1);
  assert.ok(shown.includes('productDetailSizeMessage'));
  assert.equal(window.AppState.cart.length, 0);
  window.addToCart('p', 'Negro', null, 1, 'XXL');
  assert.equal(window.AppState.cart.length, 0);
  assert.equal(alerts, 1);
  window.addToCart('p', 'Negro', null, 2, 'S');
  window.addToCart('p', 'Negro', null, 1, 'M');
  assert.equal(window.AppState.cart.length, 2);
  assert.deepEqual(window.AppState.cart.map(item => [item.selectedTone, item.selectedSize, item.quantity, item.price]), [['Negro', 'S', 2, 12], ['Negro', 'M', 1, 12]]);
  // El stock del tono (3) se comparte entre tallas.
  window.addToCart('p', 'Negro', null, 1, 'S');
  assert.equal(window.AppState.cart[0].quantity, 2);
  // Producto con tallas pero sin tonos.
  window.addToCart('q', null, null, 1, '36');
  assert.equal(window.AppState.cart.at(-1).selectedSize, '36');
  assert.equal(window.AppState.cart.at(-1).selectedTone, '');
});

test('la ficha muestra tallas solo cuando existen y exige elegir una', () => {
  assert.match(index, /id="productDetailSizeWrap" class="mt-4 hidden"/);
  assert.match(index, /role="radiogroup" aria-label="Tallas disponibles"/);
  assert.match(index, /sizeWrap\.classList\.toggle\('hidden',!sizes\.length\)/);
  assert.match(index, /const ready = \(!variants\.length \|\| !!chosen\) && sizeReady && remaining >= 1/);
  assert.match(index, /addToCart\(productId,selectedTone,addBtn,quantity,selectedSize\)/);
  assert.match(index, /sizes: window\.normalizeProductSizes\?\.\(raw\.sizes \|\| raw\.tallas \|\| \[\]\)/);
});

test('el círculo usa la foto del tono cuando no tiene imagen propia y muestra solo el nombre', () => {
  assert.match(index, /\[variant\.swatchImage, \.\.\.\(window\.getProductVariantImageUrls\?\.\(variant\) \|\| \[\]\)\]/);
  const swatchBlock = index.slice(index.indexOf("btn.className='product-variant-swatch has-name'"), index.indexOf('swatches.append(btn)'));
  assert.doesNotMatch(swatchBlock.slice(swatchBlock.indexOf('swatchName'), swatchBlock.indexOf("btn.append(face, swatchName)")), /price|fecha|Date/);
});

test('el editor de tonos admite enlace pegado y lee el orden de la galería desde cada fila', () => {
  const source = fs.readFileSync(path.join(root, 'public/product-variants.js'), 'utf8');
  const readRow = source.slice(source.indexOf('function readRow('), source.indexOf('return {\n      add,'));
  // Regresión: readRow no puede usar variables internas de add() (fallaba al guardar con tonos).
  assert.doesNotMatch(readRow, /= galleryOrderChanged;/);
  assert.match(readRow, /row\._isGalleryOrderChanged\?\.\(\)/);
  assert.match(source, /if \(!url \|\| !url\.startsWith\('https:\/\/'\)\)/);
});

test('el panel guarda las tallas y separa la talla al confirmar o anular pedidos', () => {
  assert.match(admin, /id="formProdSizes"/);
  assert.match(admin, /const sizes = window\.normalizeProductSizes\?\.\(document\.getElementById\('formProdSizes'\)/);
  assert.match(admin, /variants,\n\s+sizes,\n\s+price,/);
  assert.match(admin, /const selected=selectedToneOf\(item,variants\);/);
  assert.match(admin, /window\.splitSelectedOption\(item\.selectedTone,variants\)\.tone/);
});
