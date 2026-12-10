const { readAdminSource } = require('./_helpers/page-source.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup(options = {}) {
  const elements = new Map();
  const storage = new Map();
  if (options.rememberedSession) storage.set('cris_admin_remember_session', '1');
  if (options.rememberedEmail) storage.set('cris_admin_remember_email', options.rememberedEmail);

  const el = id => {
    if (!elements.has(id)) {
      const classes = new Set();
      const attrs = {};
      elements.set(id, {
        value: '', textContent: '', type: id === 'adminLoginPassword' ? 'password' : '',
        checked: false, open: false, disabled: false, events: {}, attrs,
        classList: { add: value => classes.add(value), remove: value => classes.delete(value), contains: value => classes.has(value) },
        addEventListener(name, fn) { this.events[name] = fn; },
        setAttribute(k, v) { attrs[k] = v; },
        focus() {},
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
  const makeUser = (providerOverride) => ({
    uid: 'admin',
    email: options.email || 'saltosdarlin09@gmail.com',
    emailVerified: options.emailVerified !== false,
    getIdTokenResult: async () => ({
      claims: {
        admin: options.isAdmin !== false,
        firebase: { sign_in_provider: providerOverride || options.signInProvider || 'google.com' }
      },
      signInProvider: providerOverride || options.signInProvider || 'google.com'
    })
  });
  const adminUser = makeUser();
  const windowEvents = {};
  const persistence = [];
  let signOutCalls = 0;
  let passwordReauthCalls = 0;
  let googleReauthCalls = 0;

  const context = vm.createContext({
    document: { getElementById: el, body: { dataset: { adminPage: 'true' }, setAttribute() {}, removeAttribute() {} } },
    window: {
      showAdminTab: tab => calls.push(tab),
      location: { assign() {}, pathname: '/admin.html', href: '' },
      addEventListener(name, fn) { windowEvents[name] = fn; },
      prompt: () => options.promptPassword ?? 'secret-pass',
      localStorage: {
        getItem: k => storage.has(k) ? storage.get(k) : null,
        setItem: (k, v) => storage.set(k, String(v)),
        removeItem: k => storage.delete(k)
      }
    },
    getAuth: () => auth,
    setPersistence: async (_, value) => { persistence.push(value); },
    inMemoryPersistence: 'memory',
    browserLocalPersistence: 'local',
    onAuthStateChanged: (_, fn) => {
      onChange = fn;
      if (options.restoredSession) { auth.currentUser = adminUser; fn(adminUser); } else fn(null);
    },
    GoogleAuthProvider: class {
      setCustomParameters(parameters) { providerParameters.push(parameters); }
    },
    EmailAuthProvider: {
      credential: (email, password) => ({ email, password })
    },
    signInWithEmailAndPassword: async (_, email, password) => {
      if (options.passwordError) throw { code: options.passwordError };
      const u = makeUser(options.signInProvider || 'password');
      u.email = options.email || email;
      auth.currentUser = u;
      onChange(u);
      return { user: u, password };
    },
    signInWithPopup: async () => {
      if (options.popupError) throw { code: options.popupError };
      const u = makeUser(options.signInProvider || 'google.com');
      auth.currentUser = u;
      onChange(u);
      return { user: u };
    },
    reauthenticateWithPopup: async user => { googleReauthCalls++; return { user }; },
    reauthenticateWithCredential: async user => { passwordReauthCalls++; return { user }; },
    signOut: async () => { signOutCalls++; auth.currentUser = null; onChange(null); },
    console: { error() {} }
  });
  let source = fs.readFileSync('public/admin-access.js', 'utf8');
  source = source
    .replace(/import\s*\{[\s\S]*?\}\s*from\s*['"][^'"]+['"];?/, '')
    .replace('export function', 'function');
  vm.runInContext(source, context);
  const access = context.initializeAdminAccess({});
  const loginGoogle = async () => {
    await el('adminGoogleLoginBtn').events.click();
    await new Promise(resolve => setImmediate(resolve));
  };
  const loginPassword = async (email = 'saltosdarlin09@gmail.com', password = 'MiClaveSegura123') => {
    el('adminLoginEmail').value = email;
    el('adminLoginPassword').value = password;
    await el('adminLoginForm').events.submit({ preventDefault() {} });
    await new Promise(resolve => setImmediate(resolve));
  };
  return {
    access, el, login: loginGoogle, loginGoogle, loginPassword, calls,
    providerParameters, windowEvents, persistence, auth, storage,
    signOuts: () => signOutCalls,
    reauthCounts: () => ({ google: googleReauthCalls, password: passwordReauthCalls })
  };
}

test('sin Recordarme la sesión vive solo en memoria y una sesión anterior pide iniciar sesión otra vez', async () => {
  const { access, el, persistence, auth, signOuts, loginGoogle } = setup({ restoredSession: true });
  assert.deepEqual(persistence, ['memory']);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(access.authenticated, false);
  assert.equal(el('adminLoginDialog').open, true);
  assert.equal(el('adminView').inert, true);
  assert.equal(signOuts(), 1);
  assert.equal(auth.currentUser, null);
  await loginGoogle();
  assert.equal(access.authenticated, true);
});

test('con Recordarme marcado usa persistencia local y conserva la sesión hasta cerrar sesión', async () => {
  const { access, el, persistence, storage, loginPassword, windowEvents } = setup({ isAdmin: false, signInProvider: 'password' });
  el('adminRememberMe').checked = true;
  await loginPassword('saltosdarlin09@gmail.com', 'Clave123!');
  assert.equal(access.authenticated, true);
  assert.equal(persistence.at(-1), 'local');
  assert.equal(storage.get('cris_admin_remember_session'), '1');
  assert.equal(storage.get('cris_admin_remember_email'), 'saltosdarlin09@gmail.com');
  windowEvents.pagehide();
  assert.equal(access.authenticated, true);
  await el('adminLogoutBtn').events.click();
  assert.equal(access.authenticated, false);
  assert.equal(storage.has('cris_admin_remember_session'), false);
});

test('sin Recordarme, al salir de la página o volver con Atrás se cierra la sesión y se bloquea el panel', async () => {
  const { access, el, loginGoogle, windowEvents, auth } = setup();
  await loginGoogle();
  assert.equal(access.authenticated, true);
  windowEvents.pagehide();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(access.authenticated, false);
  assert.equal(auth.currentUser, null);
  assert.equal(el('adminView').inert, true);
  assert.equal(el('adminLoginDialog').open, true);
  await loginGoogle();
  assert.equal(access.authenticated, true);
  windowEvents.pageshow({ persisted: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(access.authenticated, false);
  assert.equal(el('adminView').inert, true);
});

test('permite iniciar sesión con correo y contraseña verificados y limpia la contraseña al entrar', async () => {
  const { access, el, loginPassword } = setup({ isAdmin: false, signInProvider: 'password' });
  await loginPassword('saltosdarlin09@gmail.com', 'Clave123!');
  assert.equal(access.authenticated, true);
  assert.equal(el('adminLoginDialog').open, false);
  assert.equal(el('adminView').inert, false);
  assert.equal(el('adminLoginPassword').value, '');
});

test('rechaza correo y contraseña sin verificar y muestra mensaje claro', async () => {
  const { access, el, loginPassword } = setup({ isAdmin: false, emailVerified: false, signInProvider: 'password' });
  await loginPassword('saltosdarlin09@gmail.com', 'Clave123!');
  assert.equal(access.authenticated, false);
  assert.equal(el('adminView').inert, true);
  assert.match(el('adminLoginError').textContent, /aún no está verificado/);
});

test('muestra error claro con credenciales inválidas o campos vacíos', async () => {
  const { el, loginPassword } = setup({ passwordError: 'auth/invalid-credential' });
  await loginPassword('', '');
  assert.match(el('adminLoginError').textContent, /Ingresa tu correo electrónico y contraseña/);
  await loginPassword('saltosdarlin09@gmail.com', 'mala');
  assert.match(el('adminLoginError').textContent, /Correo electrónico o contraseña incorrectos/);
});

test('el botón de ojo alterna visibilidad de la contraseña', () => {
  const { el } = setup();
  assert.equal(el('adminLoginPassword').type, 'password');
  el('adminTogglePassword').events.click();
  assert.equal(el('adminLoginPassword').type, 'text');
  assert.equal(el('adminTogglePassword').attrs['aria-pressed'], 'true');
  el('adminTogglePassword').events.click();
  assert.equal(el('adminLoginPassword').type, 'password');
});

test('requires authorized Google sign-in on entry', async () => {
  const { access, el, loginGoogle, calls } = setup();
  assert.equal(el('adminLoginDialog').open, true);
  assert.equal(el('adminView').inert, true);
  assert.equal(access.require(), false);
  await loginGoogle();
  assert.equal(access.authenticated, true);
  assert.equal(el('adminLoginDialog').open, false);
  assert.equal(el('adminView').inert, false);
  assert.deepEqual(calls, []);
});

test('Google provider is preselected for the configured administrator email', () => {
  const { providerParameters } = setup();
  assert.equal(providerParameters.length, 1);
  assert.equal(providerParameters[0].prompt, 'select_account');
  assert.equal(providerParameters[0].login_hint, 'saltosdarlin09@gmail.com');
});

test('rejects accounts other than the configured administrator', async () => {
  const { access, el, loginGoogle } = setup({ email: 'someone@example.com', isAdmin: false });
  await loginGoogle();
  assert.equal(access.authenticated, false);
  assert.equal(el('adminView').inert, true);
  assert.match(el('adminLoginError').textContent, /no tiene permisos de administrador/);
});

test('allows the verified configured Google account without a custom claim', async () => {
  const { access, el, loginGoogle } = setup({ isAdmin: false });
  await loginGoogle();
  assert.equal(access.authenticated, true);
  assert.equal(el('adminView').inert, false);
});

test('shows a clear setup error when Google sign-in is unavailable', async () => {
  const { el, loginGoogle } = setup({ popupError: 'auth/operation-not-allowed' });
  await loginGoogle();
  assert.match(el('adminLoginError').textContent, /todavía no está habilitado/);
});

test('sign out locks the panel after authentication', async () => {
  const { access, el, loginGoogle } = setup();
  await loginGoogle();
  await el('adminLogoutBtn').events.click();
  assert.equal(access.authenticated, false);
  assert.equal(el('adminLoginDialog').open, true);
});

test('reautentica con Google o con contraseña según el proveedor activo', async () => {
  const g = setup({ signInProvider: 'google.com' });
  await g.loginGoogle();
  await g.access.reauthenticate();
  assert.equal(g.reauthCounts().google, 1);

  const p = setup({ isAdmin: false, signInProvider: 'password' });
  await p.loginPassword();
  await p.access.reauthenticate();
  assert.equal(p.reauthCounts().password, 1);
});

test('admin page incluye el diseño oscuro con correo, contraseña, Recordarme y Google sin exponer claves', () => {
  const html = readAdminSource();
  assert.match(html, /<body data-admin-locked/);
  assert.match(html, /Entre a su cuenta/);
  assert.match(html, /id="adminLoginEmail"/);
  assert.match(html, /id="adminLoginPassword"/);
  assert.match(html, /id="adminTogglePassword"/);
  assert.match(html, /id="adminRememberMe"/);
  assert.match(html, /id="adminGoogleLoginBtn"/);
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
