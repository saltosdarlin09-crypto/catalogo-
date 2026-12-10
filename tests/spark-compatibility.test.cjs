const { readStorefrontSource, readAdminSource } = require('./_helpers/page-source.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root=path.resolve(__dirname,'..');
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
const index=readStorefrontSource();
const admin=readAdminSource();
const storeContact=read('public/store-contact.js');
const archivedIndex=read('archivo_no_publicado/indexantiguo.html');
const rules=read('firestore.rules');
const firebase=JSON.parse(read('firebase.json'));
test('Firebase Spark configuration does not deploy Cloud Functions',()=>{
 assert.equal(firebase.functions,undefined);
 assert.doesNotMatch(index,/firebase-functions\.js|httpsCallable|getFunctions\(/);
});
test('Public checkout only reads current prices and stock and opens WhatsApp',()=>{
 // Siempre desde el servidor: la caché persistente nunca confirma precios ni existencias.
 assert.match(index,/await getDocFromServer\(doc\(db, 'products', item\.id\)\)/);
 assert.doesNotMatch(index,/await getDoc\(doc\(db, 'products'/);
 assert.match(index,/Number\.isSafeInteger\(qty\)/);
 assert.match(index,/Number\(variant\?\.price \?\? product\.price\)/);
 assert.match(index,/buildWhatsAppUrl\(STORE_WHATSAPP_PHONE, message\)/);
 assert.match(index,/if \(!url\.startsWith\('https:\/\/wa\.me\/'\)\)/);
 assert.match(index,/window\.location\.href = url/);
 assert.doesNotMatch(index,/window\.open\([^)]*(?:whatsapp|about:blank)|whatsapp:\/\//i);
 assert.doesNotMatch(index,/id="(?:footerWhatsappLink|floatingWhatsappLink)"[^>]*target="_blank"/);
 assert.match(index,/profile\.kind === 'whatsapp' \? '' : 'target="_blank"/);
 assert.match(admin,/buildWhatsAppUrl as buildConfiguredWhatsAppUrl,\s*STORE_WHATSAPP_PHONE\s*} from "\.\/store-contact\.js"/);
 assert.doesNotMatch(admin,/whatsapp:\/\//i);
 assert.doesNotMatch(admin,/<a id="checkoutSubmitBtn"[^>]*target="_blank"/);
 assert.doesNotMatch(index,/submitOrderServer/);
});
test('WhatsApp orders use only the configured store number',()=>{
 assert.match(storeContact,/STORE_WHATSAPP_PHONE = '0990244939'/);
 assert.match(admin,/readonly aria-describedby="settings-whatsapp-help"/);
 const retiredNumbers = new RegExp([['098','0892327'].join(''), ['593','980892327'].join('')].join('|'));
 for (const source of [index,admin,storeContact,archivedIndex]) {
  assert.doesNotMatch(source,retiredNumbers);
 }
});
test('Firestore disallows public writes on orders and inventory',()=>{
 assert.match(rules,/match \/products\/\{productId\}[\s\S]*?allow write: if isAdmin\(\)/);
 assert.match(rules,/match \/orders\/\{orderId\}[\s\S]*?allow create: if isAdmin\(\)/);
 assert.match(rules,/match \/orderSequences\/\{seqId\}[\s\S]*?allow read, write: if isAdmin\(\)/);
});
test('Admin cancellation restores stock once and prevents order reactivation',()=>{
 assert.match(admin,/order\.stockDeducted === true && order\.stockRestored !== true/);
 assert.match(admin,/tx\.update\(orderRef/);
 assert.match(admin,/current\+quantities\.get\(productRefs\[i\]\.id\)/);
 assert.match(admin,/No se puede reactivar una orden anulada/);
});
test('External HTTPS images accepted and optimization limited to Cloudinary',()=>{
 const storage=read('public/cloudinary-image-storage.js');
 assert.match(storage,/export function isValidImageUrl/);
 assert.match(storage,/url\.protocol === 'https:'/);
 assert.match(storage,/if \(!isValidCloudinaryImageUrl\(url\)\) return url/);
});
