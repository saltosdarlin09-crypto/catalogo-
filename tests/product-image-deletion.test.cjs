const { readStorefrontSource, readAdminSource } = require('./_helpers/page-source.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const index = readStorefrontSource();
const admin = readAdminSource();
const rules = fs.readFileSync('firestore.rules', 'utf8');
test('no hay endpoints de borrado de imágenes de pago', () => { const js=fs.readFileSync('public/cloudinary-image-storage.js','utf8'); assert.doesNotMatch(js,/admin\/resources|\/destroy|api_secret/); });
test('Spark usa archivos remotos sin servicios pagados de borrado', () => {
  assert.equal(JSON.parse(fs.readFileSync('firebase.json')).functions, undefined);
  assert.doesNotMatch(admin,/firebase-functions\.js|httpsCallable|getFunctions\(/);
  const worker = fs.readFileSync('cloudflare-worker/src/index.js', 'utf8');
  assert.match(worker, /verifyFirebaseAdminToken/);
  assert.match(worker, /invalidate: 'true'/);
  assert.match(worker, /MAX_FIRESTORE_RETRIES = 3/);
  assert.match(admin, /CLOUDINARY_DELETE_WORKER_URL/);
});
test('los cambios de productos requieren administrador verificado', () => { assert.match(rules,/match \/products\/\{productId\}/); assert.match(rules,/allow write: if isAdmin\(\)/); });
test('el módulo de imagen reutiliza referencias y elimina duplicadas', () => { const js=fs.readFileSync('public/catalog-images.js','utf8'); assert.match(js,/canonicalImageKey/); assert.match(js,/seen\.has\(key\)/); });
