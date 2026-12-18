const { readStorefrontSource } = require('./_helpers/page-source.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = n => fs.readFileSync(path.join(__dirname,'../public', n),'utf8');
const html = readStorefrontSource();
const variants = read('product-variants.js');
const css = read('admin-settings.css');
test('buscador escrito tiene prioridad sobre filtros de familia y marca', () => {
  assert.match(html, /const isGlobalSearch = searchTerm\.length > 0/);
  assert.match(html, /if \(isGlobalSearch\) return matchesProductSearch\(p, searchTerm\)/);
  assert.match(html, /product\.name, product\.code, product\.brand, product\.family, product\.subfamily/);
});
test('marcas buscan coincidencias por marca y nombre sin limitar por familia', () => {
  assert.match(html, /\[p\.brand, p\.name\]\.some\(value => normalizeBrandKey\(value\)\.includes\(brandQuery\)\)/);
  assert.match(html, /const familyMatch = isBrandFilter \|\|/);
  assert.match(html, /const subfamilyMatch = isBrandFilter \|\|/);
});
test('foto del circulo usa botón simple, vista previa y mismo guardado', () => {
  assert.match(variants, /data-variant-upload-swatch/);
  assert.match(variants, /Subir imagen del tono/);
  assert.match(variants, /uploadSwatch\.addEventListener\('click', \(\) => swatchInput\.click\(\)\)/);
  assert.match(variants, /data-variant-swatch-file/);
  assert.match(variants, /const swatchImage = swatchFile && uploadFile \? await uploadFile\(swatchFile, 'variant-swatches'(?:, \{ variantName \})?\)/);
  assert.doesNotMatch(variants, /data-variant-clear-swatch|deleteProductImagePermanently/);
  assert.match(variants, /swatchImageHistory/);
  assert.match(css, /variant-swatch-upload/);
});
