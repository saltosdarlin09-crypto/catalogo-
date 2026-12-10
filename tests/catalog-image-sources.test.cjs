const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const source = fs.readFileSync(path.join(__dirname, '../public/catalog-images.js'), 'utf8');
const modulePromise = import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
const valid = s => { try { const u = new URL(s); return u.protocol === 'https:'; } catch { return false; } };
const identity = s => s;
test('gallery is the authoritative source; stale cover and legacy fields do not reappear', async () => {
  const {getCatalogImageUrls} = await modulePromise;
  assert.deepEqual(getCatalogImageUrls({image:'https://old.test/stale.jpg',images:['https://res.cloudinary.com/demo/image/upload/v1/new.jpg'], imageURL:'https://old.test/other.jpg'}, valid, identity),['https://res.cloudinary.com/demo/image/upload/v1/new.jpg']);
});
test('deduplicates Cloudinary transformed and original variants of the same asset', async () => {
  const {getCatalogImageUrls} = await modulePromise;
  const a='https://res.cloudinary.com/demo/image/upload/f_auto,q_auto/v1234/collar.jpg';
  const b='https://res.cloudinary.com/demo/image/upload/v1234/collar.jpg';
  assert.deepEqual(getCatalogImageUrls({images:[a,b,a]},valid,identity),[a]);
});
test('keeps distinct product images and external HTTPS sources', async () => {
  const {getCatalogImageUrls} = await modulePromise;
  assert.deepEqual(getCatalogImageUrls({images:['https://store.test/a.jpg','https://store.test/b.jpg','http://unsafe.test/z.jpg']},valid,identity), ['https://store.test/a.jpg','https://store.test/b.jpg']);
});
test('falls back to legacy fields only when current gallery and cover are absent', async () => {
  const {getCatalogImageUrls} = await modulePromise;
  assert.deepEqual(getCatalogImageUrls({image:'',images:[],imageUrl:'https://store.test/item.jpg'},valid,identity),['https://store.test/item.jpg']);
});
