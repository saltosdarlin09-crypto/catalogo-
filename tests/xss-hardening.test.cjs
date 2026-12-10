const { readStorefrontSource, readAdminSource } = require('./_helpers/page-source.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const admin = readAdminSource();
const index = readStorefrontSource();

test('order details render public request fields as text nodes', () => {
  assert.match(admin, /name\.textContent = String\(item\.name \|\| ''\)/);
  assert.match(admin, /metadata\.textContent = `Código:/);
  assert.match(admin, /cell\.textContent = value/);
  assert.doesNotMatch(admin, /<p class="text-xs font-bold text-gray-800">\$\{item\.name\}/);
  assert.doesNotMatch(admin, /document\.write\([\s\S]{0,1500}\$\{order\./);
});

test('order actions and product cards do not embed external IDs in executable attributes', () => {
  assert.doesNotMatch(admin, /onclick=['"]openOrderDetailModal\(\$\{JSON\.stringify/);
  assert.doesNotMatch(admin, /onclick="(?:quickStockChange|duplicateProduct|deleteProduct)\('\$\{p\.id\}/);
  assert.match(index, /data-open-product="\$\{escapeHtml\(p\.id\)\}"/);
  assert.match(index, /data-cart-product="\$\{escapeHtml\(p\.id\)\}"/);
  assert.doesNotMatch(index, /onclick="addToCart\('\$\{p\.id\}/);
});

test('catalog image rendering accepts HTTPS URLs only and escapes generated attributes', () => {
  const imageRules = fs.readFileSync(path.join(root, 'public/cloudinary-image-storage.js'), 'utf8');
  const imageEditor = fs.readFileSync(path.join(root, 'public/product-image-editor.js'), 'utf8');
  const variantEditor = fs.readFileSync(path.join(root, 'public/product-variants.js'), 'utf8');
  assert.match(imageRules, /url\.protocol === 'https:' && !url\.username && !url\.password/);
  // src, srcset y la URL original se escapan antes de insertarse en el HTML.
  assert.match(index, /`src="\$\{escapeHtml\(fastPhotoUrl\(value, profile\.widths\.at\(-1\)\)\)\}"`/);
  assert.match(index, /srcset="\$\{escapeHtml\(srcset\)\}" sizes="\$\{profile\.sizes\}" data-full-src="\$\{escapeHtml\(value\)\}"/);
  assert.match(index, /<img \$\{responsivePhotoAttributes\(primaryImage, 'card'\)\}/);
  assert.match(index, /dayBannerCustomImages[\s\S]{0,150}\.filter\(url => isValidImageUrl\(url\)\)/);
  // El editor de fotos del banner (el único activo en Administración) solo acepta URL HTTPS sin credenciales.
  assert.match(admin, /heroPhotoDraft=\(Array\.isArray\(images\)\?images:\[\]\)\.map\(CrisHome\.url\)\.filter\(Boolean\)/);
  assert.match(fs.readFileSync(path.join(root, 'public/home-enhancements.js'), 'utf8'), /function url\(v\)\{try\{const u=new URL\(v\);return u\.protocol==='https:'&&!u\.username&&!u\.password\?u\.href:'';\}catch\{return '';\}\}/);
  assert.match(imageEditor, /url\.protocol === 'https:' && !url\.username && !url\.password/);
  assert.match(variantEditor, /function safeImageUrl\(value\)/);
  assert.match(variantEditor, /dot\.style\.backgroundImage = image \? `url\("/);
});
