const { readAdminSource } = require('./_helpers/page-source.cjs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const moduleFile=path.join(__dirname,'../public/catalog-images.js');
const source=fs.readFileSync(moduleFile,'utf8');
async function load(){return import('data:text/javascript,'+encodeURIComponent(source));}
test('Oculta una foto compartida sin alterar los datos originales',async()=>{
  const {suppressSharedProductPhotos}=await load();
  const photo='https://res.cloudinary.com/demo/image/upload/v123/products/foto.jpg';
  const products=[{id:'b',images:[photo],image:photo},{id:'a',images:[photo],image:photo}];
  const result=suppressSharedProductPhotos(products,'SIN_FOTO');
  assert.equal(result[0].id,'a');
  assert.equal(result[0].images.length,1);
  assert.equal(result[1].image,'SIN_FOTO');
  assert.equal(result[1].imagesSharedRemoved,1);
  assert.equal(products[0].image,photo);
});
test('Reconoce variantes transformadas de la misma foto Cloudinary',async()=>{
 const {suppressSharedProductPhotos}=await load();
 const products=[{id:'a',images:['https://res.cloudinary.com/demo/image/upload/q_auto/v12/products/item.webp']},{id:'b',images:['https://res.cloudinary.com/demo/image/upload/w_300/v12/products/item.webp']}];
 const result=suppressSharedProductPhotos(products,'SIN_FOTO');
 assert.deepEqual(result.map(p=>p.images.length),[1,0]);
});
test('Guardar producto conserva las referencias antiguas y no limpia automáticamente imágenes',()=>{
 const admin=readAdminSource();
 const saveHandler=admin.slice(admin.indexOf('window.handleProductSubmit'),admin.indexOf('function normalizeImportRow'));
 assert.doesNotMatch(saveHandler,/imageUrl: '', imageURL: '', photos: \[\], gallery: \[\]/);
 assert.doesNotMatch(saveHandler,/deleteCloudinaryProductImage/);
 assert.match(saveHandler,/previousImageUrls/);
});
