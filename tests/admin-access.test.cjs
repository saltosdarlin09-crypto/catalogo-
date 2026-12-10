const { readAdminSource } = require('./_helpers/page-source.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup(options = {}) {
  const elements = new Map();
  const el = id => {
    if (!elements.has(id)) {
      const classes = new Set();
      elements.set(id, {
        value: '', textContent: '', open: false, disabled: false, events: {},
        classList: { add: value => classes.add(value), remove: value => classes.delete(value), contains: value => classes.has(value) },
        addEventListener(name, fn) { this.events[name] = fn; }, focus() {},
        showModal() { this.open = true; }, close() { this.open = false; },
        reset() {}
      });
    }
    return elements.get(id);
  };
  const auth = { currentUser: null };
  let onChange = () => {};
  const calls = [];
  const providerParameters = [];
  const adminUser = {
    uid: 'admin',
    email: options.email || 'saltosdarlin09@gmail.com',
    emailVerified: options.emailVerified !== false,
    getIdTokenResult: async () => ({claims:{admin: options.isAdmin !== false, firebase:{sign_in_provider:options.signInProvider || 'google.com'}}, signInProvider:options.signInProvider || 'google.com'})
  };
  const windowEvents = {};
  const persistence = [];
  let signOutCalls = 0;
  const context = vm.createContext({
    document: { getElementById: el, body: { dataset: { adminPage: 'true' }, setAttribute() {}, removeAttribute() {} } },
    window: { showAdminTab: tab => calls.push(tab), location: { assign() {}, pathname:'/admin.html', href:'' },
      addEventListener(name, fn) { windowEvents[name] = fn; } },
    getAuth: () => auth, setPersistence: async (_, value) => { persistence.push(value); }, inMemoryPersistence: 'memory',
    onAuthStateChanged: (_, fn) => {
      onChange = fn;
      // Simula una sesión recordada por el navegador de una visita anterior.
      if (options.restoredSession) { auth.currentUser = adminUser; fn(adminUser); } else fn(null);
    },
    GoogleAuthProvider: class {
      setCustomParameters(parameters) { providerParameters.push(parameters); }
    },
    signInWithPopup: async () => {
      if (options.popupError) throw { code: options.popupError };
      auth.currentUser = adminUser;
      onChange(auth.currentUser);
      return { user: adminUser };
    },
    reauthenticateWithPopup: async user => ({ user }),
    getIdTokenResult: async () => ({
      claims: {
        admin: options.isAdmin !== false,
        firebase: { sign_in_provider: options.signInProvider || 'google.com' }
      }
    }),
    signOut: async () => { signOutCalls++; auth.currentUser = null; onChange(null); },
    console: { error() {} },
  });
  let source = fs.readFileSync('public/admin-access.js', 'utf8');
  source = source
    .replace(/import\s*\{[\s\S]*?\}\s*from\s*['"][^'"]+['"];?/, '')
    .replace('export function', 'function');
  vm.runInContext(source, context);
  const access = context.initializeAdminAccess({});
  const submit = id => el(id).events.submit({ preventDefault() {} });
  const login = async () => { await submit('adminLoginForm'); await new Promise(resolve=>setImmediate(resolve)); };
  return { access, el, login, submit, calls, providerParameters, windowEvents, persistence, auth, signOuts: () => signOutCalls };
}

test('la sesión vive solo en memoria y una sesión recordada pide iniciar sesión otra vez', async () => {
  const { access, el, persistence, auth, signOuts, login } = setup({ restoredSession: true });
  assert.deepEqual(persistence, ['memory']);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(access.authenticated, false);
  assert.equal(el('adminLoginDialog').open, true);
  assert.equal(el('adminView').inert, true);
  assert.equal(signOuts(), 1);
  assert.equal(auth.currentUser, null);
  await login();
  assert.equal(access.authenticated, true);
});

test('al salir de la página o volver con Atrás se cierra la sesión y se bloquea el panel', async () => {
  const { access, el, login, windowEvents, auth } = setup();
  await login();
  assert.equal(access.authenticated, true);
  windowEvents.pagehide();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(access.authenticated, false);
  assert.equal(auth.currentUser, null);
  assert.equal(el('adminView').inert, true);
  assert.equal(el('adminLoginDialog').open, true);
  await login();
  assert.equal(access.authenticated, true);
  windowEvents.pageshow({ persisted: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(access.authenticated, false);
  assert.equal(el('adminView').inert, true);
});

test('requires authorized Google sign-in on entry', async () => {
  const { access, el, login, calls } = setup();
  assert.equal(el('adminLoginDialog').open, true);
  assert.equal(el('adminView').inert, true);
  assert.equal(access.require(), false);
  await login();
  assert.equal(access.authenticated, true);
  assert.equal(el('adminLoginDialog').open, false);
  assert.equal(el('adminView').inert, false);
  assert.deepEqual(calls, []);
  assert.equal(el('adminLoginDialog').open, false);
});

test('Google provider is preselected for the configured administrator email', () => {
  const { providerParameters } = setup();
  assert.equal(providerParameters.length, 1);
  assert.equal(providerParameters[0].prompt, 'select_account');
  assert.equal(providerParameters[0].login_hint, 'saltosdarlin09@gmail.com');
});

test('rejects Google accounts other than the configured administrator', async () => {
  const { access, el, login } = setup({ email: 'someone@example.com', isAdmin: false });
  await login();
  assert.equal(access.authenticated, false);
  assert.equal(el('adminView').inert, true);
  assert.match(el('adminLoginError').textContent, /no tiene permisos de administrador/);
});

test('rejects the configured Google account without the Firebase admin claim', async () => {
  const { access, el, login } = setup({ isAdmin: false, emailVerified: false, signInProvider: 'password' });
  await login();
  assert.equal(access.authenticated, false);
  assert.equal(el('adminView').inert, true);
  assert.match(el('adminLoginError').textContent, /no tiene permisos de administrador/);
});

test('allows the verified configured Google account without a custom claim', async () => {
  const { access, el, login } = setup({ isAdmin: false });
  await login();
  assert.equal(access.authenticated, true);
  assert.equal(el('adminView').inert, false);
});

test('shows a clear setup error when Google sign-in is unavailable', async () => {
  const { el, login } = setup({ popupError: 'auth/operation-not-allowed' });
  await login();
  assert.match(el('adminLoginError').textContent, /todavía no está habilitado/);
});

test('sign out locks the panel after Google authentication', async () => {
  const { access, el, login } = setup();
  await login();
  await el('adminLogoutBtn').events.click();
  assert.equal(access.authenticated, false);
  assert.equal(el('adminLoginDialog').open, true);
});

test('requires a fresh Google confirmation for sensitive actions', async () => {
  const { access, login } = setup();
  await login();
  const result = await access.reauthenticate();
  assert.equal(result.user.email, 'saltosdarlin09@gmail.com');
});

test('admin page keeps its login and does not expose passwords', () => {
  const html = readAdminSource();
  assert.match(html, /<body data-admin-locked/);
  assert.match(html, /<form id="adminLoginForm">/);
  assert.match(html, /Continuar con Google/);
  assert.doesNotMatch(html, /adminPasswordForm|adminCurrentPassword|adminNewPassword/);
  assert.match(html, /initializeAdminAccess\(app\)/);
});

test('legacy password scripts cannot provision or authenticate Firebase accounts', () => {
  const provision = fs.readFileSync('scripts/provision-admin.cjs', 'utf8');
  const verify = fs.readFileSync('scripts/verify-admin-access.cjs', 'utf8');
  assert.match(provision, /está deshabilitada/);
  assert.doesNotMatch(provision, /fetch\(|INITIAL_ADMIN_PASSWORD|password\s*:/i);
  assert.match(verify, /--test/);
  assert.doesNotMatch(verify, /fetch\(|signInWithPassword|identitytoolkit\.googleapis/i);
});
