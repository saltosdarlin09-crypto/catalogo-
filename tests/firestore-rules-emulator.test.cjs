const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');

const root = path.resolve(__dirname, '..');
const rules = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
const emulatorAvailable = /^(?:localhost|127\.0\.0\.1|\[::1\]):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '');

test('public order requests are bounded and non-admin writes stay isolated in the emulator', { skip: !emulatorAvailable }, async t => {
  const environment = await initializeTestEnvironment({
    projectId: 'demo-cris-catalog',
    firestore: { rules }
  });
  t.after(() => environment.cleanup());

  const dateToken = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const nextRequestId = () => `SOL-${dateToken}-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
  const request = (requestId, itemOverrides = {}, requestOverrides = {}) => ({
    code: requestId,
    customerName: "María José O'Connor",
    customerPhone: '0990244939',
    createdAt: new Date().toISOString(),
    total: 15,
    status: 'Pendiente',
    source: 'whatsapp',
    stockDeducted: false,
    stockRestored: false,
    items: [{
      id: 'product-1',
      code: 'SKU-1',
      name: 'Producto de prueba',
      quantity: 1,
      price: 15,
      selectedTone: '',
      image: 'https://res.cloudinary.com/demo/image/upload/test.jpg',
      ...itemOverrides
    }],
    ...requestOverrides
  });

  const publicDb = environment.unauthenticatedContext().firestore();
  const document = (db, collectionName, id) => db.collection(collectionName).doc(id);
  const xssRequestId = nextRequestId();
  await assertSucceeds(document(publicDb, 'orderRequests', xssRequestId)
    .set(request(xssRequestId, { name: '<img src=x onerror=alert(1)>' })));
  for (const [itemOverrides, requestOverrides] of [
    [{ quantity: 1.5 }, {}],
    [{ image: 'data:text/html,<script>alert(1)</script>' }, {}],
    [{ unexpected: true }, {}],
    [{}, { total: 100001 }],
    [{}, { customerName: '' }],
    [{}, { customerName: '   ' }],
    [{}, { customerName: '123456' }],
    [{}, { customerName: '!!!---' }],
    [{}, { customerPhone: '' }],
    [{}, { customerPhone: '123' }],
    [{}, { customerPhone: '--------' }],
    [{}, { customerPhone: 'abc0990244939' }]
  ]) {
    const requestId = nextRequestId();
    await assertFails(document(publicDb, 'orderRequests', requestId)
      .set(request(requestId, itemOverrides, requestOverrides)));
  }

  const tooManyItems = Array.from({ length: 41 }, (_, index) => ({
    id: `product-${index}`,
    code: `SKU-${index}`,
    name: 'Producto',
    quantity: 1,
    price: 1,
    selectedTone: '',
    image: ''
  }));
  const tooManyItemsRequestId = nextRequestId();
  await assertFails(document(publicDb, 'orderRequests', tooManyItemsRequestId)
    .set(request(tooManyItemsRequestId, {}, { items: tooManyItems })));

  const forbiddenCustomerDb = environment.authenticatedContext('customer', {}).firestore();
  const signedInRequestId = nextRequestId();
  await assertFails(document(forbiddenCustomerDb, 'orderRequests', signedInRequestId).set(request(signedInRequestId)));
  await assertFails(document(publicDb, 'products', 'public-write').set({ name: 'No permitido', price: 1 }));
  await assertFails(document(publicDb, 'orders', 'public-write').set({ code: 'NO-1' }));
  await assertFails(document(publicDb, 'orderRequests', xssRequestId).get());
  await assertFails(document(publicDb, 'orderRequests', xssRequestId).update({ status: 'Confirmado' }));

  const adminDb = environment.authenticatedContext('approved-admin', { admin: true }).firestore();
  await assertSucceeds(document(adminDb, 'products', 'admin-write').set({ name: 'Admin', price: 1 }));
  await assertSucceeds(document(adminDb, 'orderRequests', xssRequestId).get());
});
