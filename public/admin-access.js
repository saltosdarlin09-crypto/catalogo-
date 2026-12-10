import {
  getAuth,
  setPersistence,
  inMemoryPersistence,
  browserLocalPersistence,
  onAuthStateChanged,
  GoogleAuthProvider,
  EmailAuthProvider,
  signInWithEmailAndPassword,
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

export function initializeAdminAccess(app) {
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

  let signedInHere = initialRemember;
  let authenticated = false;

  function setBusy(busy) {
    if (submitBtn) submitBtn.disabled = busy;
    if (googleBtn) googleBtn.disabled = busy;
  }

  function lock() {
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
      (user.email?.toLowerCase() === ADMIN_EMAIL &&
       user.emailVerified && allowedProvider)));
  }

  function deniedMessage(user, usedPassword) {
    if (usedPassword && user?.email?.toLowerCase() === ADMIN_EMAIL && !user.emailVerified) {
      return 'Tu correo aún no está verificado en Firebase Authentication. Usa «Continuar con Google» o verifica tu correo.';
    }
    return 'Esta cuenta no tiene permisos de administrador.';
  }

  async function applyRememberPreference(emailForStorage = '') {
    const remember = Boolean(rememberCheckbox?.checked);
    if (remember) {
      writeStorage(REMEMBER_SESSION_KEY, '1');
      if (emailForStorage) writeStorage(REMEMBER_EMAIL_KEY, emailForStorage);
    } else {
      removeStorage(REMEMBER_SESSION_KEY);
      removeStorage(REMEMBER_EMAIL_KEY);
    }
    await setPersistence(auth, remember ? browserLocalPersistence : inMemoryPersistence);
  }

  const access = {
    auth, lock, unlock,
    get authenticated() { return authenticated; },
    require() {
      if (!authenticated || !auth.currentUser) { lock(); return false; }
      return true;
    },
    async reauthenticate() {
      if (!access.require()) throw new Error('Debes iniciar sesión como administrador.');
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
    if (!user) { lock(); return; }
    if (!signedInHere && readStorage(REMEMBER_SESSION_KEY) !== '1') {
      lock();
      signOut(auth).catch(error => console.error('No se pudo cerrar la sesión anterior:', error));
      return;
    }
    try {
      const token = await user.getIdTokenResult();
      if (auth.currentUser?.uid !== user.uid) return;
      authenticated = hasPermission(user, token);
      if (authenticated) unlock();
      else {
        lock();
        if (loginError) loginError.textContent = deniedMessage(user, token?.signInProvider === 'password');
      }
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

  if (loginForm) {
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!emailInput || !passwordInput) {
        await runGoogleSignIn();
        return;
      }
      if (loginError) loginError.textContent = '';
      const email = String(emailInput.value || '').trim();
      const password = String(passwordInput.value || '');
      if (!email || !password) {
        if (loginError) loginError.textContent = 'Ingresa tu correo electrónico y contraseña.';
        if (!email) emailInput.focus?.(); else passwordInput.focus?.();
        return;
      }
      setBusy(true);
      signedInHere = true;
      try {
        await applyRememberPreference(email);
        const credential = await signInWithEmailAndPassword(auth, email, password);
        const user = credential.user;
        const token = await user.getIdTokenResult();
        authenticated = hasPermission(user, token);
        if (authenticated) {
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
    lock();
    if (auth.currentUser) signOut(auth).catch(() => { /* la memoria se descarta al salir */ });
  }
  window.addEventListener?.('pagehide', endPageSession);
  window.addEventListener?.('pageshow', event => { if (event.persisted) endPageSession(); });

  const handleLogout = async () => {
    signedInHere = false;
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
