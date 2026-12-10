const { readStorefrontSource } = require('./_helpers/page-source.cjs');
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const index = readStorefrontSource();
const adminAccess = fs.readFileSync('public/admin-access.js','utf8');
const store = fs.readFileSync('public/cloudinary-image-storage.js','utf8');
test('product rendering escapes subfamily text and avoids injecting product IDs into executable onclick', () => {
 // La subfamilia se normaliza con CrisHome.category y SIEMPRE se escapa antes de insertarla.
 assert.match(index, /escapeHtml\(CrisHome\.category\(p\.subfamily \|\| 'General'\)\)/);
 assert.doesNotMatch(index, /\$\{(?:CrisHome\.category\()?p\.subfamily(?: \|\| 'General')?\)?\}/);
 assert.match(index, /data-open-product=/);
 assert.match(index, /data-cart-product=/);
 assert.doesNotMatch(index, /onclick="addToCart\('\$\{p\.id\}/);
});
test('favorites are removed when products leave inventory', () => {
 assert.match(index, /const validIds = new Set\(catalogProducts\.map\(product => product\.id\)\)/);
 // Solo se depura con datos confirmados por el servidor (nunca con la caché local).
 assert.match(index, /const validFavorites = cacheState \? window\.AppState\.favorites : window\.AppState\.favorites\.filter\(id => validIds\.has\(id\)\)/);
 assert.match(index, /window\.AppState\.favorites = validFavorites/);
});
test('invalid price and stock values are normalized to nonnegative safe values', () => {
 assert.match(index, /Number\.isFinite\(Number\(raw\.price\)\)/);
 assert.match(index, /Number\.isSafeInteger\(Number\(raw\.stock\)\)/);
});
test('admin verifies Google account immediately and reauthentication returns credential', () => {
 assert.match(adminAccess, /authenticated = hasPermission\(user, token\)/);
 assert.match(adminAccess, /return credential/);
});
test('cloudinary supports branded images while keeping remote HTTPS images external', async () => {
 const {isValidImageUrl, optimizeCloudinaryImageUrl, createImageUploader} = await import('../public/cloudinary-image-storage.js');
 assert.equal(isValidImageUrl('https://images.example.com/x.jpg'),true);
 assert.equal(optimizeCloudinaryImageUrl('https://images.example.com/x.jpg'),'https://images.example.com/x.jpg');
 const originalFetch=globalThis.fetch; let folder;
 globalThis.fetch=async (_,opt)=>{folder=opt.body.get('folder');return new Response(JSON.stringify({secure_url:'https://res.cloudinary.com/demo/image/upload/item.jpg'}),{status:200,headers:{'Content-Type':'application/json'}})};
 try {await createImageUploader({cloudName:'demo', uploadPreset:'my_preset'})(new Blob(['bytes'],{type:'image/png'}),'brand-logos');assert.equal(folder,'catalog/brand-logos');}
 finally{globalThis.fetch=originalFetch;}
});
