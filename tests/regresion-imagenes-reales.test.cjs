const {test}=require('node:test');
const assert=require('node:assert/strict');
test('la galería nueva tiene prioridad si tiene HTTPS válido',async()=>{
 const {getCatalogImageUrls}=await import('../public/catalog-images.js');
 const {isValidImageUrl}=await import('../public/cloudinary-image-storage.js');
 const result=getCatalogImageUrls({images:['https://example.org/nueva.jpg'],image:'https://example.org/vieja.jpg'},isValidImageUrl,x=>x);
 assert.deepEqual(result,['https://example.org/nueva.jpg']);
});
test('una galería inválida no oculta una portada correcta',async()=>{
 const {getCatalogImageUrls}=await import('../public/catalog-images.js');
 const {isValidImageUrl}=await import('../public/cloudinary-image-storage.js');
 const result=getCatalogImageUrls({images:['javascript:alert(1)','http://insegura.test/foto.jpg'],image:'https://example.org/buena.jpg'},isValidImageUrl,x=>x);
 assert.deepEqual(result,['https://example.org/buena.jpg']);
});
test('fotografías Cloudinary con y sin transformación no se duplican',async()=>{
 const {getCatalogImageUrls}=await import('../public/catalog-images.js');
 const {isValidImageUrl,optimizeCloudinaryImageUrl}=await import('../public/cloudinary-image-storage.js');
 const a='https://res.cloudinary.com/demo/image/upload/v123/catalogo/misma.jpg';
 const b='https://res.cloudinary.com/demo/image/upload/f_auto,q_auto/v123/catalogo/misma.jpg';
 const list=getCatalogImageUrls({images:[a,b]},isValidImageUrl,optimizeCloudinaryImageUrl);
 assert.equal(list.length,1);
 assert.match(list[0],/f_auto,q_auto/);
});
test('no se aceptan enlaces no seguros en la galería',async()=>{
 const {getCatalogImageUrls}=await import('../public/catalog-images.js');
 const {isValidImageUrl}=await import('../public/cloudinary-image-storage.js');
 const list=getCatalogImageUrls({images:['data:image/png;base64,aGVsbG8=','javascript:1','http://ejemplo.com/foto.jpg']},isValidImageUrl,x=>x);
 assert.deepEqual(list,[]);
});
