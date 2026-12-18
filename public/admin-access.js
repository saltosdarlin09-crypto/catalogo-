import {
  getAuth,
  setPersistence,
  inMemoryPersistence,
  browserLocalPersistence,
  onAuthStateChanged,
  GoogleAuthProvider,
  EmailAuthProvider,
  signInWithEmailAndPassword,
  signInWithCustomToken,
  signInWithPopup,
  reauthenticateWithPopup,
  reauthenticateWithCredential,
  signOut
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";

const ADMIN_EMAIL = 'saltosdarlin09@gmail.com';
const REMEMBER_SESSION_KEY = 'cris_admin_remember_session';
const REMEMBER_EMAIL_KEY = 'cris_admin_remember_email';

function readStorage(key) {
  try { return window.localStorage?.getItem(key) || ''; } catch { return ''; }
}
function writeStorage(key, value) {
  try { window.localStorage?.setItem(key, value); } catch { /* modo privado */ }
}
function removeStorage(key) {
  try { window.localStorage?.removeItem(key); } catch { /* modo privado */ }
}

function getRbac() {
  return (typeof window !== 'undefined' && window.CrisAdminRBAC) ? window.CrisAdminRBAC : null;
}

function resolveUsersApiBaseUrl(options = {}) {
  const fromOption = typeof options.getApiBaseUrl === 'function' ? options.getApiBaseUrl() : options.apiBaseUrl;
  const fromWindow = typeof window !== 'undefined' ? window.__CRIS_ADMIN_USERS_API_URL__ : '';
  const raw = String(fromOption || fromWindow || '').trim();
  return raw ? raw.replace(/\/+$/, '') : '';
}

export function initializeAdminAccess(app, options = {}) {
  const auth = getAuth(app);
  const panel = document.getElementById('adminView');
  const dialog = document.getElementById('adminLoginDialog');
  const loginForm = document.getElementById('adminLoginForm');
  const emailInput = document.getElementById('adminLoginEmail');
  const passwordInput = document.getElementById('adminLoginPassword');
  const togglePasswordBtn = document.getElementById('adminTogglePassword');
  const rememberCheckbox = document.getElementById('adminRememberMe');
  const submitBtn = document.getElementById('adminLoginSubmit');
  const googleBtn = document.getElementById('adminGoogleLoginBtn');
  const loginError = document.getElementById('adminLoginError');
  const logoutBtn = document.getElementById('adminLogoutBtn');
  const sidebarLogoutBtn = document.getElementById('adminSidebarLogoutBtn');
  const isAdminPage = document.body.dataset.adminPage === 'true' || window.location.pathname.includes('admin');

  const isRememberEnabled = () => Boolean(rememberCheckbox?.checked) || readStorage(REMEMBER_SESSION_KEY) === '1';
  const initialRemember = readStorage(REMEMBER_SESSION_KEY) === '1';
  if (rememberCheckbox) rememberCheckbox.checked = initialRemember;
  const savedEmail = readStorage(REMEMBER_EMAIL_KEY);
  if (emailInput && savedEmail && !emailInput.value) emailInput.value = savedEmail;

  // Sin «Recordarme», la sesión vive solo en memoria y se cierra al salir o recargar.
  setPersistence(auth, initialRemember ? browserLocalPersistence : inMemoryPersistence)
    .catch(error => console.error('No se pudo configurar la persistencia de sesión:', error));

  const runtimeOptions = { ...options };
  let signedInHere = initialRemember;
  let authenticated = false;
  let currentProfile = null;
  let pendingStaffProfile = null;

  function buildOwnerProfile(user) {
    const rbac = getRbac();
    return {
      uid: user?.uid || 'owner',
      username: 'propietario',
      email: user?.email || ADMIN_EMAIL,
      displayName: user?.displayName || 'Propietario CRIS',
      role: 'owner',
      roleLabel: 'Propietario',
      isOwner: true,
      active: true,
      mustChangePassword: false,
      permissions: rbac ? rbac.normalizePermissions(null, 'owner', { allowOwner: true }) : null
    };
  }

  function buildEmployeeProfile(user, rawProfile) {
    const rbac = getRbac();
    const role = rawProfile?.role && rawProfile.role !== 'owner' ? rawProfile.role : 'custom';
    const permissions = rbac
      ? rbac.normalizePermissions(rawProfile?.permissions, role, { allowOwner: false })
      : (rawProfile?.permissions || {});
    return {
      uid: user?.uid || rawProfile?.uid || '',
      username: String(rawProfile?.username || '').trim().toLowerCase(),
      email: '',
      displayName: String(rawProfile?.displayName || rawProfile?.username || 'Empleado'),
      role,
      roleLabel: rbac ? rbac.getRoleLabel(role) : role,
      isOwner: false,
      active: rawProfile?.active === true,
      mustChangePassword: Boolean(rawProfile?.mustChangePassword),
      permissions
    };
  }

  function setBusy(busy) {
    if (submitBtn) submitBtn.disabled = busy;
    if (googleBtn) googleBtn.disabled = busy;
  }

  function lock() {
    currentProfile = null;
    document.body.dataset.adminLocked = 'true';
    if (panel) {
      panel.classList.add('hidden');
      panel.inert = true;
    }
    if (dialog && !dialog.open && isAdminPage) {
      dialog.classList.remove('hidden');
      try {
        dialog.showModal();
      } catch (e) {
        dialog.style.display = 'block';
      }
    }
  }

  function unlock() {
    delete document.body.dataset.adminLocked;
    if (panel) {
      panel.classList.remove('hidden');
      panel.inert = false;
    }
    if (dialog) {
      dialog.classList.add('hidden');
      if (dialog.open) {
        try {
          dialog.close();
        } catch (e) {
          dialog.style.display = 'none';
        }
      }
    }
    // Aviso local (sin datos) para iniciar las lecturas del panel solo después de verificar el permiso.
    try { document.dispatchEvent(new CustomEvent('cris:admin-unlocked')); } catch { /* entorno sin eventos */ }
  }

  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account', login_hint: ADMIN_EMAIL });

  // Debe coincidir con las reglas de Firestore; jamás autorizar por contener "admin" en el correo.
  function hasPermission(user, token) {
    const signInProvider = token?.signInProvider || token?.claims?.firebase?.sign_in_provider;
    const allowedProvider = signInProvider === 'google.com' || signInProvider === 'password';
    return Boolean(user && (token?.claims?.admin === true ||
      token?.claims?.owner === true ||
      (user.email?.toLowerCase() === ADMIN_EMAIL &&
       user.emailVerified && allowedProvider)));
  }

  function isStaffToken(user, token) {
    return Boolean(user && token?.claims?.staff === true && token?.claims?.active !== false);
  }

  async function resolveStaffAccess(user, token) {
    if (!isStaffToken(user, token)) return null;
    let raw = null;
    if (typeof runtimeOptions.loadStaffProfile === 'function') {
      try {
        raw = await runtimeOptions.loadStaffProfile(user.uid);
      } catch (err) {
        console.error('No se pudo leer el perfil del empleado:', err);
        raw = null;
      }
    }
    if (!raw && pendingStaffProfile && pendingStaffProfile.uid === user.uid) {
      raw = pendingStaffProfile;
    }
    if (!raw || raw.active !== true || raw.role === 'owner') return null;
    return buildEmployeeProfile(user, raw);
  }

  function deniedMessage(user, usedPassword) {
    if (usedPassword && user?.email?.toLowerCase() === ADMIN_EMAIL && !user.emailVerified) {
      return 'Tu correo aún no está verificado en Firebase Authentication. Usa «Continuar con Google» o verifica tu correo.';
    }
    return 'Esta cuenta no tiene permisos de administrador.';
  }

  async function applyRememberPreference(identifierForStorage = '') {
    const remember = Boolean(rememberCheckbox?.checked);
    if (remember) {
      writeStorage(REMEMBER_SESSION_KEY, '1');
      if (identifierForStorage) writeStorage(REMEMBER_EMAIL_KEY, identifierForStorage);
    } else {
      removeStorage(REMEMBER_SESSION_KEY);
      removeStorage(REMEMBER_EMAIL_KEY);
    }
    await setPersistence(auth, remember ? browserLocalPersistence : inMemoryPersistence);
  }

  function getAccessSnapshot() {
    return {
      authenticated,
      isOwner: Boolean(currentProfile?.isOwner),
      role: currentProfile?.role || '',
      active: currentProfile ? currentProfile.active !== false : false,
      permissions: currentProfile?.permissions || null
    };
  }

  const access = {
    auth, lock, unlock,
    get authenticated() { return authenticated; },
    get profile() { return currentProfile; },
    get isOwner() { return Boolean(authenticated && currentProfile?.isOwner); },
    get role() { return currentProfile?.role || ''; },
    get roleLabel() { return currentProfile?.roleLabel || ''; },
    get permissions() { return currentProfile?.permissions || null; },
    get mustChangePassword() { return Boolean(currentProfile?.mustChangePassword); },
    configure(extraOptions = {}) {
      Object.assign(runtimeOptions, extraOptions || {});
      return access;
    },
    getApiBaseUrl() { return resolveUsersApiBaseUrl(runtimeOptions); },
    async getIdToken(forceRefresh = false) {
      if (!authenticated || !auth.currentUser) throw new Error('Sesión no iniciada.');
      return auth.currentUser.getIdToken(forceRefresh);
    },
    can(moduleKey, action = 'view') {
      if (!authenticated || !auth.currentUser) return false;
      if (currentProfile?.isOwner) return true;
      const rbac = getRbac();
      if (!rbac) return Boolean(currentProfile?.isOwner);
      return rbac.canPerformAction(getAccessSnapshot(), moduleKey, action);
    },
    canAccess(moduleKey) {
      return access.can(moduleKey, 'view');
    },
    canAccessRoute(tab, sectionId = '', filter = '') {
      if (!authenticated || !auth.currentUser) return false;
      if (currentProfile?.isOwner) return true;
      const rbac = getRbac();
      if (!rbac) return Boolean(currentProfile?.isOwner);
      return rbac.canAccessRoute(getAccessSnapshot(), tab, sectionId, filter);
    },
    isStockOnlyEditor() {
      if (!authenticated || currentProfile?.isOwner) return false;
      const rbac = getRbac();
      return rbac ? rbac.isStockOnlyEditor(getAccessSnapshot()) : false;
    },
    require() {
      if (!authenticated || !auth.currentUser) { lock(); return false; }
      return true;
    },
    requirePermission(moduleKey, action = 'view', message = '') {
      if (!access.require()) return false;
      if (access.can(moduleKey, action)) return true;
      if (typeof runtimeOptions.onPermissionDenied === 'function') {
        runtimeOptions.onPermissionDenied(message || 'Tu cuenta no tiene permiso para realizar esta acción.');
      }
      return false;
    },
    async refreshStaffProfile() {
      if (!authenticated || !auth.currentUser || currentProfile?.isOwner) return currentProfile;
      if (typeof runtimeOptions.loadStaffProfile !== 'function') return currentProfile;
      const fresh = await runtimeOptions.loadStaffProfile(auth.currentUser.uid);
      if (!fresh || fresh.active !== true || fresh.role === 'owner') {
        authenticated = false;
        lock();
        await signOut(auth).catch(() => {});
        return null;
      }
      currentProfile = buildEmployeeProfile(auth.currentUser, fresh);
      try { document.dispatchEvent(new CustomEvent('cris:admin-profile-updated', { detail: { profile: currentProfile } })); } catch {}
      return currentProfile;
    },
    async changeOwnPassword(currentPassword, newPassword) {
      if (!access.require()) throw new Error('Debes iniciar sesión.');
      if (currentProfile?.isOwner) {
        throw new Error('Como propietario, gestiona tu contraseña directamente en Google o Firebase Authentication.');
      }
      const apiBase = resolveUsersApiBaseUrl(runtimeOptions);
      if (!apiBase) {
        throw new Error('El servicio seguro de empleados aún no está activado.');
      }
      const token = await auth.currentUser.getIdToken(true);
      const res = await fetch(`${apiBase}/staff/me/password`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ currentPassword, newPassword })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'No se pudo actualizar la contraseña.');
      if (currentProfile) currentProfile.mustChangePassword = false;
      try { document.dispatchEvent(new CustomEvent('cris:admin-profile-updated', { detail: { profile: currentProfile } })); } catch {}
      return data;
    },
    async reauthenticate() {
      if (!access.require()) throw new Error('Debes iniciar sesión como administrador.');
      if (!currentProfile?.isOwner) {
        throw new Error('Esta acción delicada está reservada exclusivamente para el propietario.');
      }
      const currentToken = await auth.currentUser.getIdTokenResult();
      const activeProvider = currentToken?.signInProvider || currentToken?.claims?.firebase?.sign_in_provider;
      let credential;
      if (activeProvider === 'password') {
        const pwd = typeof window.prompt === 'function' ? window.prompt('Confirma tu contraseña de administrador para continuar:') : '';
        if (!pwd) throw new Error('Confirmación cancelada.');
        credential = await reauthenticateWithCredential(
          auth.currentUser,
          EmailAuthProvider.credential(auth.currentUser.email, pwd)
        );
      } else {
        credential = await reauthenticateWithPopup(auth.currentUser, provider);
      }
      const token = await auth.currentUser.getIdTokenResult(true);
      if (!hasPermission(auth.currentUser, token)) {
        authenticated = false; lock();
        throw new Error('Esta cuenta no tiene permisos administrativos.');
      }
      return credential;
    }
  };

  if (togglePasswordBtn && passwordInput) {
    togglePasswordBtn.addEventListener('click', () => {
      const reveal = passwordInput.type === 'password';
      passwordInput.type = reveal ? 'text' : 'password';
      togglePasswordBtn.setAttribute?.('aria-pressed', String(reveal));
      togglePasswordBtn.setAttribute?.('aria-label', reveal ? 'Ocultar contraseña' : 'Mostrar contraseña');
    });
  }

  lock();
  onAuthStateChanged(auth, async user => {
    authenticated = false;
    currentProfile = null;
    if (!user) { lock(); return; }
    if (!signedInHere && readStorage(REMEMBER_SESSION_KEY) !== '1') {
      lock();
      signOut(auth).catch(error => console.error('No se pudo cerrar la sesión anterior:', error));
      return;
    }
    try {
      const token = await user.getIdTokenResult();
      if (auth.currentUser?.uid !== user.uid) return;
      if (hasPermission(user, token)) {
        currentProfile = buildOwnerProfile(user);
        authenticated = hasPermission(user, token);
        if (authenticated) unlock();
        return;
      }
      if (isStaffToken(user, token)) {
        const staffProfile = await resolveStaffAccess(user, token);
        if (staffProfile && staffProfile.active) {
          currentProfile = staffProfile;
          pendingStaffProfile = null;
          authenticated = true;
          unlock();
          return;
        }
        lock();
        if (loginError) loginError.textContent = 'Tu cuenta de empleado está desactivada o no tiene acceso vigente.';
        signOut(auth).catch(() => {});
        return;
      }
      authenticated = false;
      lock();
      if (loginError) loginError.textContent = deniedMessage(user, token?.signInProvider === 'password');
    } catch (error) {
      console.error('No se pudo verificar el acceso:', error);
      lock();
    }
  });

  async function runGoogleSignIn() {
    if (loginError) loginError.textContent = '';
    setBusy(true);
    signedInHere = true;
    try {
      await applyRememberPreference(emailInput?.value?.trim() || '');
      const credential = await signInWithPopup(auth, provider);
      const user = credential.user;
      const token = await user.getIdTokenResult();
      authenticated = hasPermission(user, token);
      if (authenticated) {
        currentProfile = buildOwnerProfile(user);
        if (rememberCheckbox?.checked && user.email) writeStorage(REMEMBER_EMAIL_KEY, user.email);
        unlock();
      } else {
        lock();
        if (loginError) loginError.textContent = deniedMessage(user, false);
        await signOut(auth);
      }
    } catch (err) {
      if (!auth.currentUser) signedInHere = false;
      if (loginError) {
        loginError.textContent = err?.code === 'auth/operation-not-allowed'
          ? 'El inicio de sesión con Google todavía no está habilitado en Firebase Authentication.'
          : err?.code === 'auth/popup-closed-by-user'
            ? 'Se cerró la ventana de Google antes de completar el acceso.'
            : 'Error al iniciar sesión: ' + (err?.message || 'No se pudo acceder con Google.');
      }
    } finally {
      setBusy(false);
    }
  }

  if (googleBtn) {
    googleBtn.addEventListener('click', runGoogleSignIn);
  }

  async function runUsernameSignIn(username, password) {
    const apiBase = resolveUsersApiBaseUrl(runtimeOptions);
    if (!apiBase) {
      if (loginError) {
        loginError.textContent = 'El acceso por nombre de usuario requiere activar el servicio seguro de empleados. Si eres el propietario, entra con tu correo o con Google.';
      }
      return;
    }
    const rbac = getRbac();
    const check = rbac ? rbac.validateEmployeeUsername(username) : { valid: Boolean(username), username: username.toLowerCase() };
    if (!check.valid) {
      if (loginError) loginError.textContent = 'Usuario o contraseña incorrectos.';
      return;
    }
    setBusy(true);
    signedInHere = true;
    try {
      await applyRememberPreference(check.username);
      const res = await fetch(`${apiBase}/auth/username-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: check.username, password })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.customToken) {
        signedInHere = false;
        if (loginError) loginError.textContent = data.error || 'Usuario o contraseña incorrectos.';
        return;
      }
      pendingStaffProfile = data.profile || null;
      const credential = await signInWithCustomToken(auth, data.customToken);
      const user = credential.user;
      const token = await user.getIdTokenResult();
      const staffProfile = await resolveStaffAccess(user, token);
      if (staffProfile && staffProfile.active) {
        currentProfile = staffProfile;
        pendingStaffProfile = null;
        authenticated = true;
        passwordInput.value = '';
        unlock();
      } else {
        pendingStaffProfile = null;
        authenticated = false;
        lock();
        if (loginError) loginError.textContent = 'Usuario o contraseña incorrectos.';
        await signOut(auth);
      }
    } catch (err) {
      pendingStaffProfile = null;
      if (!auth.currentUser) signedInHere = false;
      if (loginError) {
        loginError.textContent = 'No se pudo conectar con el servicio de acceso de empleados. Inténtalo nuevamente.';
      }
    } finally {
      setBusy(false);
    }
  }

  if (loginForm) {
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!emailInput || !passwordInput) {
        await runGoogleSignIn();
        return;
      }
      if (loginError) loginError.textContent = '';
      const identifier = String(emailInput.value || '').trim();
      const password = String(passwordInput.value || '');
      if (!identifier || !password) {
        if (loginError) loginError.textContent = 'Ingresa tu correo electrónico y contraseña.';
        if (!identifier) emailInput.focus?.(); else passwordInput.focus?.();
        return;
      }

      // Si no contiene "@", se autentica como empleado con nombre de usuario vía backend protegido.
      if (!identifier.includes('@')) {
        await runUsernameSignIn(identifier, password);
        return;
      }

      setBusy(true);
      signedInHere = true;
      try {
        await applyRememberPreference(identifier);
        const credential = await signInWithEmailAndPassword(auth, identifier, password);
        const user = credential.user;
        const token = await user.getIdTokenResult();
        authenticated = hasPermission(user, token);
        if (authenticated) {
          currentProfile = buildOwnerProfile(user);
          passwordInput.value = '';
          unlock();
        } else {
          lock();
          if (loginError) loginError.textContent = deniedMessage(user, true);
          await signOut(auth);
        }
      } catch (err) {
        if (!auth.currentUser) signedInHere = false;
        if (loginError) {
          const code = err?.code || '';
          if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found' || code === 'auth/invalid-email') {
            loginError.textContent = 'Correo electrónico o contraseña incorrectos.';
          } else if (code === 'auth/operation-not-allowed') {
            loginError.textContent = 'El acceso con correo y contraseña aún no está habilitado en Firebase Authentication.';
          } else if (code === 'auth/too-many-requests') {
            loginError.textContent = 'Demasiados intentos fallidos. Espera unos minutos e inténtalo nuevamente.';
          } else {
            loginError.textContent = 'Error al iniciar sesión: ' + (err?.message || 'No se pudo validar tu cuenta.');
          }
        }
      } finally {
        setBusy(false);
      }
    });
  }

  // Sin «Recordarme», al salir de la página se cierra la sesión. Si el navegador restaura
  // la página desde caché (botón Atrás), vuelve bloqueada y pide iniciar sesión de nuevo.
  function endPageSession() {
    if (isRememberEnabled()) return;
    signedInHere = false;
    authenticated = false;
    currentProfile = null;
    lock();
    if (auth.currentUser) signOut(auth).catch(() => { /* la memoria se descarta al salir */ });
  }
  window.addEventListener?.('pagehide', endPageSession);
  window.addEventListener?.('pageshow', event => { if (event.persisted) endPageSession(); });

  const handleLogout = async () => {
    signedInHere = false;
    currentProfile = null;
    removeStorage(REMEMBER_SESSION_KEY);
    try {
      await signOut(auth);
      window.location.href = './index.html';
    } catch (err) {
      console.error(err);
    }
  };

  if (logoutBtn) logoutBtn.addEventListener('click', handleLogout);
  if (sidebarLogoutBtn) sidebarLogoutBtn.addEventListener('click', handleLogout);

  return access;
}
