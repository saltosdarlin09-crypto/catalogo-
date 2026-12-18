const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '..');
const rbac = require('../public/admin-rbac.js');

function readRel(relPath) {
  return fs.readFileSync(path.join(root, relPath), 'utf8');
}

function base64Url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function generateRsaTestKeypair() {
  const { publicKey, privateKey } = await crypto.webcrypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify']
  );
  const pkcs8 = await crypto.webcrypto.subtle.exportKey('pkcs8', privateKey);
  const pemBody = Buffer.from(pkcs8).toString('base64').match(/.{1,64}/g).join('\n');
  const privatePem = `-----BEGIN PRIVATE KEY-----\n${pemBody}\n-----END PRIVATE KEY-----`;
  return { publicKey, privateKey, privatePem };
}

async function signTestIdToken(claims, privateKey, kid = 'test-kid') {
  const header = { alg: 'RS256', kid, typ: 'JWT' };
  const body = `${base64Url(JSON.stringify(header))}.${base64Url(JSON.stringify(claims))}`;
  const sig = await crypto.webcrypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    privateKey,
    new TextEncoder().encode(body)
  );
  return `${body}.${base64Url(sig)}`;
}

// ==================== 1. MODELO RBAC Y VALIDACIONES ====================
test('1. Propietario tiene control total y nunca se bloquea por permisos', () => {
  const ownerCtx = { authenticated: true, isOwner: true, role: 'owner', active: true };
  for (const mod of rbac.ADMIN_MODULES) {
    for (const act of mod.actions) {
      assert.equal(rbac.canPerformAction(ownerCtx, mod.key, act), true, `Propietario debe poder ${mod.key}.${act}`);
    }
  }
  assert.equal(rbac.canAccessRoute(ownerCtx, 'users', 'users-list'), true);
  assert.equal(rbac.isStockOnlyEditor(ownerCtx), false);
});

test('2. Validación de nombres de usuario bloquea nombres reservados, @ y formatos inseguros', () => {
  assert.equal(rbac.validateEmployeeUsername('ventas01').valid, true);
  assert.equal(rbac.validateEmployeeUsername('maria.stock_2').valid, true);

  for (const reserved of ['root', 'system', 'admin', 'owner', 'propietario', 'ADMIN', 'cris']) {
    const res = rbac.validateEmployeeUsername(reserved);
    assert.equal(res.valid, false, `Debe rechazar usuario reservado: ${reserved}`);
  }
  assert.equal(rbac.validateEmployeeUsername('correo@ejemplo.com').valid, false);
  assert.equal(rbac.validateEmployeeUsername('ab').valid, false);
  assert.equal(rbac.validateEmployeeUsername('bad..name').valid, false);
});

test('3. Política de contraseñas exige fortaleza mínima y rechaza el nombre de usuario', () => {
  assert.equal(rbac.validatePasswordStrength('1234567').valid, false);
  assert.equal(rbac.validatePasswordStrength('sololetras').valid, false);
  assert.equal(rbac.validatePasswordStrength('ventas0199', 'ventas01').valid, false);
  assert.equal(rbac.validatePasswordStrength('CrisSegura2026!', 'ventas01').valid, true);
});

test('4. Rol Inventario solo puede editar stock y nunca precios, configuración ni usuarios', () => {
  const perms = rbac.normalizePermissions(null, 'inventory');
  const invCtx = { authenticated: true, isOwner: false, role: 'inventory', active: true, permissions: perms };

  assert.equal(rbac.canPerformAction(invCtx, 'inventory', 'edit'), true);
  assert.equal(rbac.canPerformAction(invCtx, 'products', 'view'), true);
  assert.equal(rbac.canPerformAction(invCtx, 'products', 'edit'), false);
  assert.equal(rbac.canPerformAction(invCtx, 'products', 'create'), false);
  assert.equal(rbac.canPerformAction(invCtx, 'products', 'delete'), false);
  assert.equal(rbac.canPerformAction(invCtx, 'orders', 'view'), false);
  assert.equal(rbac.canPerformAction(invCtx, 'users', 'view'), false);
  assert.equal(rbac.isStockOnlyEditor(invCtx), true);

  // Acceso directo por ruta bloqueado
  assert.equal(rbac.canAccessRoute(invCtx, 'users', 'users-list'), false);
  assert.equal(rbac.canAccessRoute(invCtx, 'orders', ''), false);
  assert.equal(rbac.canAccessRoute(invCtx, 'settings', 'settings-brand'), false);
  // Acceso seguro propio sí permitido para cambiar su contraseña
  assert.equal(rbac.canAccessRoute(invCtx, 'settings', 'settings-security'), true);
});

test('5. Anti-escalación: normalizar permisos jamás otorga módulo users ni rol owner a empleados', () => {
  const attempted = {
    users: { view: true, create: true, edit: true, delete: true },
    products: { view: true, edit: true }
  };
  const safe = rbac.normalizePermissions(attempted, 'owner', { allowOwner: false });
  assert.equal(safe.users.view, false);
  assert.equal(safe.users.create, false);
  assert.equal(safe.users.edit, false);
  assert.equal(safe.users.delete, false);
});

test('6. Empleado desactivado pierde acceso a todos los módulos y rutas inmediatamente', () => {
  const perms = rbac.normalizePermissions(null, 'ops_admin');
  const disabledCtx = { authenticated: true, isOwner: false, role: 'ops_admin', active: false, permissions: perms };
  assert.equal(rbac.canAccessModule(disabledCtx, 'dashboard'), false);
  assert.equal(rbac.canAccessModule(disabledCtx, 'products'), false);
  assert.equal(rbac.canAccessRoute(disabledCtx, 'orders', ''), false);
});

// ==================== 2. INTEGRACIÓN END-TO-END DEL WORKER SEGURO ====================
test('7. Worker seguro: creación de empleado por propietario, login usuario+contraseña, anti-enumeración, anti-escalación, desactivación y cambio de clave', async () => {
  const { createAdminUsersWorker } = await import('../cloudflare-worker-admin-users/src/index.js');
  const { publicKey, privateKey, privatePem } = await generateRsaTestKeypair();

  // Estado simulado de Firestore + Firebase Auth
  const firestoreStore = new Map();
  const authUsers = new Map(); // uid -> { email, password, disabled, validSince }
  let uidCounter = 1;

  function makeJsonResponse(data, status = 200) {
    return new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  const mockFetch = async (url, init = {}) => {
    const u = String(url);
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body && typeof init.body === 'string' && init.body.startsWith('{') ? JSON.parse(init.body) : null;

    if (u.startsWith('https://oauth2.googleapis.com/token')) {
      return makeJsonResponse({ access_token: 'mock-sa-token', expires_in: 3600 });
    }
    if (u.includes('accounts:signInWithPassword')) {
      const found = [...authUsers.values()].find(a => a.email === body.email && a.password === body.password && !a.disabled);
      return found ? makeJsonResponse({ localId: found.uid }) : makeJsonResponse({ error: { message: 'INVALID_LOGIN_CREDENTIALS' } }, 400);
    }
    if (u.endsWith('/accounts') && method === 'POST') {
      const uid = `staff-uid-${uidCounter++}`;
      authUsers.set(uid, { uid, email: body.email, password: body.password, disabled: Boolean(body.disabled), validSince: '0' });
      return makeJsonResponse({ localId: uid });
    }
    if (u.endsWith('/accounts:update') && method === 'POST') {
      const rec = authUsers.get(body.localId);
      if (!rec) return makeJsonResponse({ error: { message: 'USER_NOT_FOUND' } }, 404);
      if (body.password) rec.password = body.password;
      if (body.disableUser !== undefined) rec.disabled = Boolean(body.disableUser);
      if (body.validSince) rec.validSince = body.validSince;
      return makeJsonResponse({ localId: rec.uid });
    }
    if (u.endsWith('/accounts:delete') && method === 'POST') {
      authUsers.delete(body.localId);
      return makeJsonResponse({ ok: true });
    }
    if (u.includes('/databases/(default)/documents/')) {
      const docPath = decodeURIComponent(u.split('/databases/(default)/documents/')[1].split('?')[0]);
      if (method === 'GET' && !docPath.includes('/')) {
        const docs = [];
        for (const [k, v] of firestoreStore.entries()) {
          if (k.startsWith(`${docPath}/`)) docs.push({ name: `projects/p/databases/(default)/documents/${k}`, fields: v.fields });
        }
        return makeJsonResponse({ documents: docs });
      }
      if (method === 'GET') {
        const doc = firestoreStore.get(docPath);
        return doc ? makeJsonResponse(doc) : makeJsonResponse({ error: { message: 'NOT_FOUND' } }, 404);
      }
      if (method === 'PATCH') {
        const saved = { name: `projects/p/databases/(default)/documents/${docPath}`, fields: body.fields };
        firestoreStore.set(docPath, saved);
        return makeJsonResponse(saved);
      }
      if (method === 'DELETE') {
        firestoreStore.delete(docPath);
        return makeJsonResponse({});
      }
    }
    return makeJsonResponse({ error: 'Unhandled URL: ' + u }, 500);
  };

  const worker = createAdminUsersWorker({
    fetch: mockFetch,
    verifyKeyForKid: async () => publicKey
  });

  const env = {
    FIREBASE_PROJECT_ID: 'cris-cosmeticos-accesorios',
    OWNER_EMAIL: 'saltosdarlin09@gmail.com',
    OWNER_UID: 'owner-uid-main',
    FIREBASE_WEB_API_KEY: 'test-key-only',
    FIREBASE_SERVICE_ACCOUNT_EMAIL: 'sa@cris-cosmeticos-accesorios.iam.gserviceaccount.com',
    FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY: privatePem,
    ALLOWED_ORIGINS: 'https://cris-cosmeticos-accesorios.web.app',
    RATE_LIMIT_MAX_ATTEMPTS: 3
  };

  const nowSec = Math.floor(Date.now() / 1000);
  const ownerToken = await signTestIdToken({
    aud: env.FIREBASE_PROJECT_ID,
    iss: `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`,
    sub: 'owner-uid-main',
    email: 'saltosdarlin09@gmail.com',
    email_verified: true,
    firebase: { sign_in_provider: 'google.com' },
    iat: nowSec,
    exp: nowSec + 3600
  }, privateKey);

  const call = (pathname, method, body, token = '') => worker.fetch(
    new Request(`https://worker.test${pathname}`, {
      method,
      headers: {
        Origin: 'https://cris-cosmeticos-accesorios.web.app',
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    }),
    env
  );

  // A) Propietario crea empleado ventas01
  const createRes = await call('/staff', 'POST', {
    displayName: 'María Ventas',
    username: 'ventas01',
    role: 'sales',
    password: 'TempPassword123',
    active: true,
    permissions: rbac.getRoleTemplate('sales').permissions
  }, ownerToken);
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  assert.equal(created.user.username, 'ventas01');
  assert.equal(created.user.mustChangePassword, true);
  assert.equal(created.user.permissions.users.view, false);
  // Jamás se expone contraseña ni internalEmail en la respuesta
  assert.equal('password' in created.user, false);
  assert.equal('internalEmail' in created.user, false);

  // B) Propietario intenta crear rol owner o nombre reservado -> bloqueado
  const badRoleRes = await call('/staff', 'POST', {
    displayName: 'Falso Dueño',
    username: 'otro01',
    role: 'owner',
    password: 'TempPassword123'
  }, ownerToken);
  assert.equal(badRoleRes.status, 400);

  const reservedRes = await call('/staff', 'POST', {
    displayName: 'Sistema',
    username: 'root',
    role: 'sales',
    password: 'TempPassword123'
  }, ownerToken);
  assert.equal(reservedRes.status, 400);

  // C) Login con usuario + contraseña válida emite Custom Token oficial
  const loginRes = await call('/auth/username-login', 'POST', {
    username: 'ventas01',
    password: 'TempPassword123'
  });
  assert.equal(loginRes.status, 200);
  const loginData = await loginRes.json();
  assert.ok(loginData.customToken && loginData.customToken.split('.').length === 3);
  assert.equal(loginData.profile.username, 'ventas01');

  // D) Anti-enumeración: usuario inexistente y clave incorrecta devuelven exactamente el mismo error genérico
  const wrongUserRes = await call('/auth/username-login', 'POST', { username: 'noexiste99', password: 'TempPassword123' });
  const wrongPwdRes = await call('/auth/username-login', 'POST', { username: 'ventas01', password: 'WrongPassword99' });
  assert.equal(wrongUserRes.status, 401);
  assert.equal(wrongPwdRes.status, 401);
  assert.equal((await wrongUserRes.json()).error, (await wrongPwdRes.json()).error);

  // E) Empleado autenticado intenta administrar usuarios o modificar al propietario -> 403
  const staffToken = await signTestIdToken({
    aud: env.FIREBASE_PROJECT_ID,
    iss: `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`,
    sub: created.user.uid,
    staff: true,
    role: 'sales',
    active: true,
    iat: nowSec,
    exp: nowSec + 3600
  }, privateKey);

  assert.equal((await call('/staff', 'GET', undefined, staffToken)).status, 403);
  assert.equal((await call('/staff', 'POST', { displayName: 'Hack', username: 'hack01', role: 'sales', password: 'Password123' }, staffToken)).status, 403);
  assert.equal((await call('/staff/owner-uid-main', 'PATCH', { active: false }, staffToken)).status, 403);

  // F) Empleado cambia su propia contraseña -> limpia mustChangePassword y funciona con la nueva clave
  const chPwdRes = await call('/staff/me/password', 'POST', {
    currentPassword: 'TempPassword123',
    newPassword: 'NuevaClaveSegura2026'
  }, staffToken);
  assert.equal(chPwdRes.status, 200);

  const reloginRes = await call('/auth/username-login', 'POST', {
    username: 'ventas01',
    password: 'NuevaClaveSegura2026'
  });
  assert.equal(reloginRes.status, 200);
  assert.equal((await reloginRes.json()).profile.mustChangePassword, false);

  // G) Propietario desactiva empleado -> login bloqueado inmediatamente
  const disableRes = await call(`/staff/${created.user.uid}`, 'PATCH', { active: false }, ownerToken);
  assert.equal(disableRes.status, 200);
  assert.equal(authUsers.get(created.user.uid).disabled, true);
  const disabledLoginRes = await call('/auth/username-login', 'POST', {
    username: 'ventas01',
    password: 'NuevaClaveSegura2026'
  });
  assert.equal(disabledLoginRes.status, 401);

  // H) Nadie (ni siquiera propietario en ruta staff) puede desactivar o borrar al propietario
  assert.equal((await call('/staff/owner-uid-main', 'DELETE', undefined, ownerToken)).status, 403);
});

// ==================== 3. REDISEÑO PREMIUM MINIMALISTA, PESTAÑAS Y UI ====================
test('8. Admin Premium Minimalista incluye barra lateral reorganizada, encabezado con cuenta, Usuarios y permisos, Acceso seguro y 6 pestañas de producto', () => {
  const adminHtml = readRel('public/admin.html');
  const premiumCss = readRel('public/admin-premium.css');
  const editorUx = readRel('public/admin-product-editor-ux.js');
  const usersUi = readRel('public/admin-users-ui.js');

  assert.match(adminHtml, /<link rel="stylesheet" href="\.\/admin-premium\.css">/);
  assert.match(adminHtml, /<script src="\.\/admin-rbac\.js"><\/script>/);
  assert.match(adminHtml, /id="adminSubmenuUsers"/);
  assert.match(adminHtml, /id="adminTabUsers"/);
  assert.match(adminHtml, /id="adminAccountMenu"/);
  assert.match(adminHtml, /id="adminBreadcrumbSection"/);
  assert.match(adminHtml, /id="settingsSecurityContent"/);
  assert.match(adminHtml, /id="permMatrixTableBody"/);
  assert.match(adminHtml, /id="usersCreateForm"/);
  assert.match(adminHtml, /id="productStockOnlyNotice"/);

  // 6 pestañas en el editor de productos
  for (const label of ['Información general', 'Precios', 'Inventario', 'Fotografías', 'Variantes y tonos', 'Configuración adicional']) {
    assert.ok(editorUx.includes(label), `Falta pestaña en editor: ${label}`);
  }

  // Paleta Premium Minimalista + matriz responsive móvil
  assert.match(premiumCss, /--cris-adm-primary:\s*#d81b67/);
  assert.match(premiumCss, /#adminTabUsers \.perm-matrix-table thead \{\s*display:\s*none;/);
  // Respeta honestidad de backend (no simula guardados sin backend)
  assert.match(usersUi, /Servicio backend de empleados pendiente de activación/);
});

// ==================== 4. AUDITORÍA DE PRIVACIDAD, SECRETOS Y REGLAS ====================
test('9. Reglas de Firestore aíslan staffProfiles, bloquean staffUsernames, protegen propietario y restringen modo solo-stock', () => {
  const rules = readRel('firestore.rules');
  assert.match(rules, /function isOwner\(\)/);
  assert.match(rules, /function isActiveStaff\(\)/);
  assert.match(rules, /function staffCan\(moduleName, action\)/);
  assert.match(rules, /moduleName != 'users'/);
  assert.match(rules, /function isStockOnlyProductUpdate\(\)/);
  assert.match(rules, /hasOnly\(\['stock', 'variants', 'lastRestockedAt', 'updatedAt'\]\)/);
  assert.match(rules, /match \/staffProfiles\/\{staffUid\}[\s\S]*?allow create, update, delete: if false;/);
  assert.match(rules, /match \/staffUsernames\/\{username\}[\s\S]*?allow read, write: if false;/);
  assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
});

test('10. Auditoría de privacidad: cero claves privadas, cero contraseñas reales y cero directorios de empleados en public/', () => {
  const publicDir = path.join(root, 'public');
  const files = fs.readdirSync(publicDir).filter(f => /\.(js|html|css|json|txt)$/i.test(f));
  const forbiddenPatterns = [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
    /service_account/i,
    /staffUsernames/,
    /staff\.criscosmetics\.internal/,
    /client_secret/i
  ];
  for (const file of files) {
    const content = fs.readFileSync(path.join(publicDir, file), 'utf8');
    for (const pattern of forbiddenPatterns) {
      assert.doesNotMatch(content, pattern, `Posible fuga privada detectada en public/${file}: ${pattern}`);
    }
  }
  const gitignore = readRel('.gitignore');
  assert.match(gitignore, /\.env/);
  assert.match(gitignore, /\.dev\.vars/);
  assert.match(gitignore, /auditoria\/respaldos-locales\//);
});
