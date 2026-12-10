const { readAdminSource } = require('./_helpers/page-source.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('Cloudinary client uses only unsigned image upload endpoint, no paid management API', async () => {
  const js = fs.readFileSync('public/cloudinary-image-storage.js','utf8');
  const hosting = JSON.parse(fs.readFileSync('firebase.json','utf8'));
  assert.match(js, /api\.cloudinary\.com\/v1_1\/\$\{cloudName\}\/image\/upload/);
  assert.doesNotMatch(js, /api_secret|admin\/resources|\/destroy/);
  assert.equal(hosting.functions, undefined);
  assert.equal(hosting.storage, undefined);
});

test('Cloudinary rejects oversized image locally without issuing a request', async () => {
  const { createImageUploader, CLOUDINARY_FREE_MAX_UPLOAD_BYTES } = await import('../public/cloudinary-image-storage.js');
  let calls=0; const original=globalThis.fetch;
  globalThis.fetch=async () => {calls++; throw new Error('should not be called')};
  try {
    const upload=createImageUploader({cloudName:'example',uploadPreset:'unsigned'});
    await assert.rejects(upload({type:'image/png',size:CLOUDINARY_FREE_MAX_UPLOAD_BYTES+1},'products'),/optimizar automáticamente|8 MB/);
    await assert.rejects(upload({type:'image/svg+xml',size:100},'products'),/Formato no permitido/);
    assert.equal(calls,0);
  } finally {globalThis.fetch=original;}
});

test('Cloudinary quota failures are explained without using paid APIs', async () => {
 const {createImageUploader}=await import('../public/cloudinary-image-storage.js');
 const orig=globalThis.fetch;
 globalThis.fetch=async()=>new Response(JSON.stringify({error:{message:'Monthly quota exceeded'}}),{status:429,headers:{'Content-Type':'application/json'}});
 try {await assert.rejects(createImageUploader({cloudName:'demo',uploadPreset:'unsigned'})(new Blob(['x'],{type:'image/png'}),'products'),/plan gratuito/);} finally {globalThis.fetch=orig;}
});

test('admin guards against invalid stock on normal forms and bulk imports',()=>{
 const src=readAdminSource();
 assert.match(src,/!Number\.isSafeInteger\(stock\) \|\| stock < 0/);
});
