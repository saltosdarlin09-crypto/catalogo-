// Pruebas de reglas en el EMULADOR (proyecto demo-, datos ficticios; nunca producción).
// Ejecutar: firebase emulators:exec --only firestore --project demo-cris-catalog "npm run test:rules"
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');

const rules = fs.readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8');
const emulatorAvailable = /^(?:localhost|127\.0\.0\.1|\[::1\]):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '');
const ADMIN_EMAIL = 'saltosdarlin09@gmail.com';

const requestId = () => `SOL-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
const orderRequest = (id, overrides = {}, item = {}) => ({
  code: id, customerName: 'Ana Sofía Pérez', customerPhone: '+593 99 024 4939',
  createdAt: new Date().toISOString(), total: 15, status: 'Pendiente', source: 'whatsapp',
  stockDeducted: false, stockRestored: false,
  items: [{ id: 'p1', code: '0123', name: 'Labial de prueba', quantity: 1, price: 15, selectedTone: '03 Rojo', image: '', ...item }],
  ...overrides
});

test('reglas de Firestore en el emulador: catálogo, inventario, administración y solicitudes', { skip: !emulatorAvailable }, async t => {
  const env = await initializeTestEnvironment({ projectId: 'demo-cris-catalog', firestore: { rules } });
  t.after(() => env.cleanup());
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await db.collection('products').doc('p1').set({ name: 'Labial de prueba', code: '0123', price: 15, stock: 4, images: ['https://res.cloudinary.com/demo/image/upload/v1/a.jpg'], image: 'https://res.cloudinary.com/demo/image/upload/v1/a.jpg' });
    await db.collection('products').doc('p2').set({ name: 'Sin foto', code: '0456', price: 9, stock: 2, images: [], image: '' });
    await db.collection('catalogConfig').doc('storefront').set({ storeName: 'CRIS', logoUrl: '' });
    await db.collection('configuracion').doc('tienda').set({ telefono: '0990000000' });
    await db.collection('orders').doc('o1').set({ code: 'ORD-1' });
    await db.collection('orderSequences').doc('orders').set({ value: 1 });
  });

  const anon = env.unauthenticatedContext().firestore();
  const customer = env.authenticatedContext('cliente', { email: 'cliente@example.com', email_verified: true, firebase: { sign_in_provider: 'google.com' } }).firestore();
  const adminByEmail = env.authenticatedContext('admin-google', { email: ADMIN_EMAIL, email_verified: true, firebase: { sign_in_provider: 'google.com' } }).firestore();
  const adminByClaim = env.authenticatedContext('admin-claim', { admin: true }).firestore();
  const unverified = env.authenticatedContext('sin-verificar', { email: ADMIN_EMAIL, email_verified: false, firebase: { sign_in_provider: 'google.com' } }).firestore();
  const unverifiedPassword = env.authenticatedContext('clave-sin-verificar', { email: ADMIN_EMAIL, email_verified: false, firebase: { sign_in_provider: 'password' } }).firestore();
  const customerPassword = env.authenticatedContext('cliente-clave', { email: 'cliente@example.com', email_verified: true, firebase: { sign_in_provider: 'password' } }).firestore();
  const passwordLogin = env.authenticatedContext('con-clave', { email: ADMIN_EMAIL, email_verified: true, firebase: { sign_in_provider: 'password' } }).firestore();

  // 1. Lectura pública del catálogo, incluida la consulta optimizada de la tienda.
  await assertSucceeds(anon.collection('products').doc('p1').get());
  await assertSucceeds(anon.collection('products').where('images', '!=', []).get());
  await assertSucceeds(anon.collection('catalogConfig').doc('storefront').get());
  await assertSucceeds(anon.collection('configuracion').doc('tienda').get());

  // 2. Nadie sin permisos administrativos modifica precios, inventario, productos ni configuración.
  for (const db of [anon, customer, unverified, unverifiedPassword, customerPassword]) {
    await assertFails(db.collection('products').doc('p1').update({ price: 0 }));
    await assertFails(db.collection('products').doc('p1').update({ stock: 999 }));
    await assertFails(db.collection('products').doc('p1').update({ images: [] }));
    await assertFails(db.collection('products').doc('p1').delete());
    await assertFails(db.collection('products').doc('nuevo').set({ name: 'Intruso', price: 1 }));
    await assertFails(db.collection('catalogConfig').doc('storefront').set({ logoUrl: 'https://example.com/x.png' }, { merge: true }));
    await assertFails(db.collection('configuracion').doc('tienda').update({ telefono: '0' }));
    await assertFails(db.collection('orders').doc('o1').get());
    await assertFails(db.collection('orders').doc('o2').set({ code: 'ORD-2' }));
    await assertFails(db.collection('orderSequences').doc('orders').update({ value: 2 }));
    await assertFails(db.collection('orderRequests').get());
  }

  // 3. Autorización administrativa real: claim admin o correo autorizado verificado (Google o correo/contraseña).
  for (const db of [adminByEmail, passwordLogin, adminByClaim]) {
    await assertSucceeds(db.collection('products').doc('p1').update({ stock: 3 }));
    await assertSucceeds(db.collection('catalogConfig').doc('storefront').set({ storeName: 'CRIS' }, { merge: true }));
    await assertSucceeds(db.collection('orders').doc('o1').get());
    await assertSucceeds(db.collection('orderRequests').get());
  }

  // 4. Solicitudes públicas por WhatsApp sin registro: válidas se aceptan, manipuladas se rechazan.
  const valid = requestId();
  await assertSucceeds(anon.collection('orderRequests').doc(valid).set(orderRequest(valid)));
  await assertFails(anon.collection('orderRequests').doc(valid).get(), 'el cliente no puede leer solicitudes');
  await assertFails(anon.collection('orderRequests').doc(valid).update({ status: 'Confirmado' }));
  await assertFails(anon.collection('orderRequests').doc(valid).delete());
  const rejected = [
    [{ status: 'Confirmado' }, {}], [{ stockDeducted: true }, {}], [{ source: 'web' }, {}], [{ total: 0 }, {}], [{ total: -5 }, {}],
    [{ extra: 'campo inesperado' }, {}], [{ items: [] }, {}],
    [{ customerName: '' }, {}], [{ customerName: '   ' }, {}], [{ customerName: '987654' }, {}], [{ customerName: '@@@###' }, {}],
    [{ customerPhone: '' }, {}], [{ customerPhone: '12345' }, {}], [{ customerPhone: '() () ()' }, {}],
    [{}, { quantity: 0 }], [{}, { quantity: -1 }], [{}, { quantity: 1001 }], [{}, { quantity: '2' }], [{}, { price: -1 }],
    [{}, { image: 'http://inseguro.example.com/a.jpg' }], [{}, { name: '' }], [{}, { selectedTone: 'x'.repeat(121) }]
  ];
  for (const [overrides, item] of rejected) {
    const id = requestId();
    await assertFails(anon.collection('orderRequests').doc(id).set(orderRequest(id, overrides, item)), JSON.stringify([overrides, item]));
  }
  const mismatched = requestId();
  await assertFails(anon.collection('orderRequests').doc('SOL-1-ABC').set(orderRequest('SOL-1-ABC')), 'formato de código inválido');
  await assertFails(anon.collection('orderRequests').doc(mismatched).set(orderRequest(requestId())), 'código distinto al documento');
  const fromCustomer = requestId();
  await assertFails(customer.collection('orderRequests').doc(fromCustomer).set(orderRequest(fromCustomer)), 'sesiones no administrativas no crean solicitudes');
});
