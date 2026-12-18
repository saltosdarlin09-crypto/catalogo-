const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');

const root = path.resolve(__dirname, '..');
const rules = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
const emulatorAvailable = /^(?:localhost|127\.0\.0\.1|\[::1\]):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '');

test('Firestore RBAC rules enforce owner isolation, stock-only edits, disabled lockout and staff privacy', { skip: !emulatorAvailable }, async t => {
  const env = await initializeTestEnvironment({
    projectId: 'demo-cris-rbac',
    firestore: { rules }
  });
  t.after(() => env.cleanup());

  // Seed inicial con reglas desactivadas (simula Worker Service Account)
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await db.collection('products').doc('prod-1').set({
      code: '0001',
      name: 'Labial Rosa',
      price: 12.5,
      stock: 10
    });
    await db.collection('staffUsernames').doc('inv01').set({
      uid: 'emp-inv',
      username: 'inv01',
      internalEmail: 'inv01@staff.criscosmetics.internal'
    });
    await db.collection('staffProfiles').doc('emp-inv').set({
      uid: 'emp-inv',
      username: 'inv01',
      role: 'inventory',
      active: true,
      permissions: {
        dashboard: { view: true },
        products: { view: true, create: false, edit: false, delete: false, export: false },
        inventory: { view: true, create: false, edit: true, delete: false, export: true },
        orders: { view: false, create: false, edit: false, delete: false, export: false }
      }
    });
    await db.collection('staffProfiles').doc('emp-disabled').set({
      uid: 'emp-disabled',
      username: 'old01',
      role: 'ops_admin',
      active: false,
      permissions: {
        products: { view: true, create: true, edit: true, delete: true, export: true }
      }
    });
    await db.collection('staffProfiles').doc('emp-sales').set({
      uid: 'emp-sales',
      username: 'ventas01',
      role: 'sales',
      active: true,
      permissions: {
        orders: { view: true, create: true, edit: true, delete: false, export: true }
      }
    });
  });

  const publicDb = env.unauthenticatedContext().firestore();
  const ownerDb = env.authenticatedContext('owner-1', { owner: true }).firestore();
  const invDb = env.authenticatedContext('emp-inv', { staff: true, role: 'inventory', active: true }).firestore();
  const disabledDb = env.authenticatedContext('emp-disabled', { staff: true, role: 'ops_admin', active: true }).firestore();
  const salesDb = env.authenticatedContext('emp-sales', { staff: true, role: 'sales', active: true }).firestore();

  // 1. Tienda pública lee catálogo pero JAMÁS lee staffProfiles ni staffUsernames
  await assertSucceeds(publicDb.collection('products').doc('prod-1').get());
  await assertFails(publicDb.collection('staffProfiles').doc('emp-inv').get());
  await assertFails(publicDb.collection('staffUsernames').doc('inv01').get());
  await assertFails(publicDb.collection('products').doc('prod-1').update({ stock: 99 }));

  // 2. Empleado de inventario puede actualizar SOLO stock, JAMÁS cambiar precio ni nombre ni crear/borrar
  await assertSucceeds(invDb.collection('products').doc('prod-1').update({ stock: 25, updatedAt: '2026-12-18T00:00:00Z' }));
  await assertFails(invDb.collection('products').doc('prod-1').update({ price: 1.0 }));
  await assertFails(invDb.collection('products').doc('prod-1').update({ stock: 30, price: 2.0 }));
  await assertFails(invDb.collection('products').doc('prod-2').set({ name: 'No permitido', price: 5, stock: 1 }));
  await assertFails(invDb.collection('products').doc('prod-1').delete());

  // 3. Empleado de inventario lee SOLO su propio perfil; nunca otros ni staffUsernames ni modifica su rol
  await assertSucceeds(invDb.collection('staffProfiles').doc('emp-inv').get());
  await assertFails(invDb.collection('staffProfiles').doc('emp-sales').get());
  await assertFails(invDb.collection('staffProfiles').get());
  await assertFails(invDb.collection('staffUsernames').doc('inv01').get());
  await assertFails(invDb.collection('staffProfiles').doc('emp-inv').update({ role: 'owner' }));

  // 4. Empleado de ventas puede leer/editar pedidos pero NO borrar pedidos ni editar precios
  await assertSucceeds(salesDb.collection('orders').doc('ord-1').set({ code: 'ORD001', status: 'Confirmado' }));
  await assertFails(salesDb.collection('orders').doc('ord-1').delete());
  await assertFails(salesDb.collection('products').doc('prod-1').update({ price: 99 }));

  // 5. Empleado desactivado bloqueado completamente
  await assertFails(disabledDb.collection('products').doc('prod-1').update({ stock: 0 }));
  await assertFails(disabledDb.collection('products').doc('prod-1').update({ price: 1 }));

  // 6. Propietario mantiene acceso completo al catálogo, pedidos y listado de staffProfiles
  await assertSucceeds(ownerDb.collection('products').doc('prod-1').update({ price: 14.0, stock: 20 }));
  await assertSucceeds(ownerDb.collection('staffProfiles').get());
  await assertFails(ownerDb.collection('staffUsernames').doc('inv01').get());
});
