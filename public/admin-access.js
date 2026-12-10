import { getAuth, setPersistence, inMemoryPersistence, onAuthStateChanged, GoogleAuthProvider, signInWithPopup, reauthenticateWithPopup, signOut } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";

export function initializeAdminAccess(app) {
  const auth = getAuth(app);
  // La sesión administrativa vive solo en la memoria de esta página: al salir (ir a la tienda,
  // cerrar la pestaña, recargar o volver atrás) se cierra y hay que iniciar sesión otra vez.
  setPersistence(auth, inMemoryPersistence).catch(error => console.error('No se pudo limitar la sesión a esta página:', error));
  // Solo se acepta la sesión iniciada en esta página; una sesión recordada de antes se cierra.
  let signedInHere = false;
  const panel = document.getElementById('adminView');
  const dialog = document.getElementById('adminLoginDialog');
  const loginForm = document.getElementById('adminLoginForm');
  const loginError = document.getElementById('adminLoginError');
  const logoutBtn = document.getElementById('adminLogoutBtn');
  const sidebarLogoutBtn = document.getElementById('adminSidebarLogoutBtn');
  const isAdminPage = document.body.dataset.adminPage === 'true' || window.location.pathname.includes('admin');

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
  provider.setCustomParameters({prompt: 'select_account', login_hint: 'saltosdarlin09@gmail.com'});
  let authenticated = false;
  const access = {
    auth, lock, unlock,
    get authenticated() { return authenticated; },
    require() {
      if (!authenticated || !auth.currentUser) { lock(); return false; }
      return true;
    },
    async reauthenticate() {
      if (!access.require()) throw new Error('Debes iniciar sesión como administrador.');
      const credential = await reauthenticateWithPopup(auth.currentUser, provider);
      const token = await auth.currentUser.getIdTokenResult(true);
      if (!hasPermission(auth.currentUser, token)) {
        authenticated = false; lock();
        throw new Error('Esta cuenta no tiene permisos administrativos.');
      }
      return credential;
    }
  };
  // Debe coincidir con las reglas de Firestore; jamás autorizar por contener "admin" en el correo.
  function hasPermission(user, token) {
    return Boolean(user && (token?.claims?.admin === true ||
      (user.email?.toLowerCase() === 'saltosdarlin09@gmail.com' &&
       user.emailVerified && token?.signInProvider === 'google.com')));
  }
  lock();
  onAuthStateChanged(auth, async user => {
    authenticated = false;
    if (!user) { lock(); return; }
    if (!signedInHere) {
      lock();
      signOut(auth).catch(error => console.error('No se pudo cerrar la sesión anterior:', error));
      return;
    }
    try {
      const token = await user.getIdTokenResult();
      if (auth.currentUser?.uid !== user.uid) return;
      authenticated = hasPermission(user, token);
      if (authenticated) unlock(); else { lock(); if(loginError) loginError.textContent='Esta cuenta no tiene permiso de administrador.'; }
    } catch(error) { console.error('No se pudo verificar el acceso:',error); lock(); }
  });

  if (loginForm) {
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (loginError) loginError.textContent = '';
      signedInHere = true;
      try {
        const credential = await signInWithPopup(auth, provider);
        const user = credential.user;
        const token = await user.getIdTokenResult();
        authenticated = hasPermission(user, token);
        if (authenticated) unlock();
        else {
          lock();
          if (loginError) loginError.textContent = 'Esta cuenta no tiene permisos de administrador.';
          await signOut(auth);
        }
      } catch (err) {
        if (!auth.currentUser) signedInHere = false;
        if (loginError) loginError.textContent = err.code === 'auth/operation-not-allowed'
          ? 'El inicio de sesión con Google todavía no está habilitado en Firebase Authentication.'
          : 'Error al iniciar sesión: ' + (err.message || 'No se pudo acceder con Google.');
      }
    });
  }

  // Al salir de la página se cierra la sesión. Si el navegador guarda la página en caché
  // (botón Atrás), vuelve bloqueada y pide iniciar sesión de nuevo.
  function endPageSession() {
    signedInHere = false;
    authenticated = false;
    lock();
    if (auth.currentUser) signOut(auth).catch(() => { /* la memoria se descarta al salir */ });
  }
  window.addEventListener?.('pagehide', endPageSession);
  window.addEventListener?.('pageshow', event => { if (event.persisted) endPageSession(); });

  const handleLogout = async () => {
    signedInHere = false;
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
