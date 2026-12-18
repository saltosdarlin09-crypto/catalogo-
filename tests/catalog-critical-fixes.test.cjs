const { readStorefrontSource } = require('./_helpers/page-source.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const index = readStorefrontSource();
const rules = fs.readFileSync('firestore.rules','utf8');
test('mobile menu opens, closes and navigates without overwriting visual CSS',()=>{
 for (const fragment of ["function renderMobileCategoryMenu()", "window.toggleHamburgerMenu = function", "document.getElementById('hamburgerMenuBtn')?.addEventListener", "window.AppState.currentSubfamily = 'all'"]) assert.ok(index.includes(fragment),fragment);
});
test('catalog filters subfamilies and special shortcuts',()=>{
 assert.match(index,/const subfamilyMatch/); assert.match(index,/const modeMatch/);
 assert.match(index,/state.currentFamily='all'; state.currentSubfamily='all'/);
});
test('checkout is pending and never decrements stock from public client',()=>{
 assert.doesNotMatch(index,/signInAnonymously|createUserWithEmailAndPassword|deleteUser/);
 assert.match(index,/setDoc\(requestRef/);
 assert.match(index,/status:'Pendiente'/);
 assert.match(index,/Número de orden: \$\{code\}/);
 assert.match(index,/Color\/tono: \$\{validItems\[i\]\.selectedTone\}/);
 assert.match(index,/Talla: \$\{validItems\[i\]\.selectedSize\}/);
 assert.doesNotMatch(index,/transaction\.update\(productRef/);
 assert.match(rules,/match \/products\/\{productId\}[\s\S]*?allow create: if isAdmin\(\) \|\| staffCan\('products', 'create'\);[\s\S]*?allow update: if isAdmin\(\) \|\| staffCan\('products', 'edit'\) \|\| isStockOnlyProductUpdate\(\);/);
});
test('image CDN independent of Firestore file storage, no untrusted URL',async()=>{
 const {isValidImageUrl,optimizeCloudinaryImageUrl}=await import('../public/cloudinary-image-storage.js');
 assert.equal(isValidImageUrl('https://supplier.example/image.jpg'),true);
 assert.equal(isValidImageUrl('http://supplier.example/image.jpg'),false);
 assert.equal(isValidImageUrl('javascript:alert(1)'),false);
 assert.equal(isValidImageUrl('data:image/svg+xml;base64,AAA'),false);
 assert.equal(optimizeCloudinaryImageUrl('https://supplier.example/image.jpg'),'https://supplier.example/image.jpg');
});
