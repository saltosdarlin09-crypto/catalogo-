/*
 * CRIS Cosmétics y Accesorios — Módulo UI de Usuarios, Roles, Permisos y Acceso Seguro (CP-19)
 * - Se comunica exclusivamente con el Worker protegido (`admin-users-config.js`) usando Firebase ID Token.
 * - Jamás guarda contraseñas, tokens ni directorios de empleados en localStorage o archivos públicos.
 * - Jamás simula guardados exitosos si el servicio backend no está configurado o responde error.
 */
import { escapeHtml } from './catalog-shared.js';

const ADMIN_LUCIDE_PATHS = {
  'shield-check': '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  'user-cog': '<circle cx="18" cy="15" r="3"/><circle cx="9" cy="7" r="4"/><path d="M10 15H6a4 4 0 0 0-4 4v2"/><path d="m21.7 16.4-.9-.3"/><path d="m15.2 13.9-.9-.3"/><path d="m16.6 18.7.3-.9"/><path d="m19.1 12.2.3-.9"/><path d="m19.6 18.7-.4-1"/><path d="m16.8 12.3-.4-1"/><path d="m14.3 16.6 1-.4"/><path d="m20.7 13.8 1-.4"/>',
  'log-out': '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>',
  'user-check': '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><polyline points="16 11 18 13 22 9"/>',
  'key-round': '<path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/>',
  'alert-triangle': '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>'
};

function lucideIconMarkup(name, opts = {}) {
  const size = Number(opts?.size) || 16;
  const path = ADMIN_LUCIDE_PATHS[name] || '';
  return `<svg class="cris-lucide-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
}

const ACTION_LABELS = {
  view: 'Ver',
  create: 'Crear',
  edit: 'Editar',
  delete: 'Eliminar',
  export: 'Exportar'
};

function getRbac() {
  return window.CrisAdminRBAC || null;
}

function getAccess() {
  return window.adminAccess || null;
}

function formatDateTime(iso) {
  if (!iso) return 'Sin accesos aún';
  try {
    return new Date(iso).toLocaleString('es-EC', { dateStyle: 'short', timeStyle: 'short' });
  } catch {
    return String(iso);
  }
}

function getInitials(name) {
  const clean = String(name || 'CR').trim();
  if (!clean) return 'CR';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

export function initializeAdminUsersUI() {
  const state = {
    users: [],
    loading: false,
    backendStatus: 'unconfigured', // 'unconfigured' | 'online' | 'offline'
    selectedUid: '',
    draftRole: 'sales',
    draftPermissions: null,
    dirty: false,
    filterSearch: '',
    filterStatus: 'all',
    showCreateForm: false
  };

  function setStatusMessage(id, message, tone = 'info') {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = message || '';
    el.classList.remove('hidden', 'text-emerald-700', 'text-amber-700', 'text-red-700', 'text-slate-600');
    if (!message) {
      el.classList.add('hidden');
      return;
    }
    const cls = tone === 'ok'
      ? 'text-emerald-700'
      : tone === 'warn'
        ? 'text-amber-700'
        : tone === 'error'
          ? 'text-red-700'
          : 'text-slate-600';
    el.classList.add(cls);
  }

  async function apiRequest(path, options = {}) {
    const access = getAccess();
    const base = access?.getApiBaseUrl?.() || '';
    if (!base) {
      throw new Error('El servicio backend de empleados aún no está activado. Revisa auditoria/ARQUITECTURA_USUARIOS_PERMISOS.md.');
    }
    const token = await access.getIdToken(false);
    const res = await fetch(`${base}${path}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(options.headers || {})
      }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `El servidor rechazó la solicitud (${res.status}).`);
    }
    return data;
  }

  // ==================== 1. SINCRONIZACIÓN DE ENCABEZADO Y VISIBILIDAD POR PERMISOS ====================
  function syncAdminIdentityHeader() {
    const access = getAccess();
    const profile = access?.profile;
    const displayName = profile?.displayName || (profile?.isOwner ? 'Propietario CRIS' : 'Cuenta conectada');
    const roleLabel = profile?.roleLabel || (profile?.isOwner ? 'Propietario' : 'Empleado');
    const identifier = profile?.isOwner
      ? (profile?.email || 'saltosdarlin09@gmail.com')
      : (profile?.username ? `@${profile.username}` : 'Empleado');

    const avatar = document.getElementById('adminAccountAvatar');
    const nameEl = document.getElementById('adminAccountName');
    const roleEl = document.getElementById('adminAccountRole');
    const dropName = document.getElementById('adminAccountDropName');
    const dropId = document.getElementById('adminAccountDropId');
    const mustChangeBanner = document.getElementById('adminMustChangeBanner');

    if (avatar) avatar.textContent = getInitials(displayName);
    if (nameEl) nameEl.textContent = displayName;
    if (roleEl) roleEl.textContent = roleLabel;
    if (dropName) dropName.textContent = `${displayName} · ${roleLabel}`;
    if (dropId) dropId.textContent = identifier;
    if (mustChangeBanner) {
      mustChangeBanner.classList.toggle('hidden', !Boolean(profile && !profile.isOwner && profile.mustChangePassword));
    }
  }

  function applyAdminPermissionVisibility() {
    const access = getAccess();
    if (!access?.authenticated) return;

    // 1. Elementos con atributos declarativos data-perm-module y opcional data-perm-action
    document.querySelectorAll('[data-perm-module]').forEach(el => {
      const mod = el.dataset.permModule;
      const action = el.dataset.permAction || 'view';
      const altMod = el.dataset.permAltModule || '';
      const allowed = access.can(mod, action) || (altMod ? access.can(altMod, action) : false);
      el.dataset.permHidden = allowed ? 'false' : 'true';
      if (el.tagName === 'BUTTON' && el.hasAttribute('data-perm-disable')) {
        el.disabled = !allowed;
      }
    });

    // 2. Ocultar grupos del menú lateral si todos sus hijos quedaron restringidos
    document.querySelectorAll('#adminSidebar [data-admin-submenu-toggle]').forEach(toggleBtn => {
      const groupKey = toggleBtn.dataset.adminSubmenuToggle;
      const submenu = document.querySelector(`#adminSidebar [data-admin-group="${groupKey}"]`);
      if (!submenu) return;
      const buttons = Array.from(submenu.querySelectorAll('button'));
      const anyVisible = buttons.some(btn => btn.dataset.permHidden !== 'true');
      toggleBtn.dataset.permHidden = anyVisible ? 'false' : 'true';
      if (!anyVisible) submenu.classList.add('hidden');
    });

    // 3. Modo solo inventario: bloquea edición de precios y campos comerciales en el formulario de producto
    const stockOnly = access.isStockOnlyEditor();
    const stockOnlyNotice = document.getElementById('productStockOnlyNotice');
    if (stockOnlyNotice) stockOnlyNotice.classList.toggle('hidden', !stockOnly);
    const nonStockFieldIds = [
      'formProdName', 'formProdCode', 'formProdFamily', 'formProdSubfamily',
      'formProdBrand', 'formProdDescription', 'formProdPrice', 'formProdSizes',
      'formProdFeatured', 'formProdPriority', 'formProdImageFiles', 'formProdImageUrl'
    ];
    nonStockFieldIds.forEach(id => {
      const field = document.getElementById(id);
      if (field) {
        field.disabled = stockOnly;
      }
    });
    const addFamilyBtn = document.querySelector('[data-action="add-family"]');
    const addSubfamilyBtn = document.querySelector('[data-action="add-subfamily"]');
    if (addFamilyBtn) addFamilyBtn.disabled = stockOnly;
    if (addSubfamilyBtn) addSubfamilyBtn.disabled = stockOnly;

    renderSecurityHub();
  }

  // ==================== 2. CONFIGURACIÓN -> ACCESO SEGURO ====================
  function renderSecurityHub() {
    const host = document.getElementById('settingsSecurityContent');
    if (!host) return;
    const access = getAccess();
    const profile = access?.profile;
    const isOwner = Boolean(access?.isOwner);
    const apiBase = access?.getApiBaseUrl?.() || '';

    if (isOwner) {
      host.innerHTML = `
        <div class="security-hub-grid">
          <div class="security-tile">
            <h5>${lucideIconMarkup('shield-check', { size: 17 })} Propietario único protegido</h5>
            <p>Tu cuenta principal (<strong>${escapeHtml(profile?.email || 'saltosdarlin09@gmail.com')}</strong>) controla el acceso administrativo mediante Google y Firebase Authentication. Ningún empleado puede modificar ni sustituir tu cuenta.</p>
            <div class="security-pill-row">
              <span class="users-status-pill is-active">Propietario verificado</span>
              <span class="users-role-pill">Control total</span>
            </div>
          </div>
          <div class="security-tile is-white">
            <h5>${lucideIconMarkup('users', { size: 17 })} Servicio seguro de empleados</h5>
            <p>${apiBase
              ? `Conectado a <code>${escapeHtml(apiBase)}</code>. Puedes crear empleados con usuario y contraseña, asignar roles y revocar sesiones.`
              : 'Pendiente de activar el Worker gratuito de Cloudflare (<code>cloudflare-worker-admin-users</code>). Tu acceso de propietario sigue 100% operativo.'}</p>
            <div class="security-pill-row">
              <button type="button" class="cris-btn-primary" id="securityGoUsersBtn">
                ${lucideIconMarkup('user-cog', { size: 15 })} Ir a Usuarios y permisos
              </button>
              <button type="button" class="cris-btn-secondary" id="securityOwnerLogoutBtn">
                ${lucideIconMarkup('log-out', { size: 15 })} Cerrar sesión
              </button>
            </div>
          </div>
        </div>
      `;
      document.getElementById('securityGoUsersBtn')?.addEventListener('click', () => {
        window.openAdminView?.('users', 'users-list');
      });
      document.getElementById('securityOwnerLogoutBtn')?.addEventListener('click', () => {
        document.getElementById('adminLogoutBtn')?.click();
      });
      return;
    }

    // Vista de empleado autenticado: cambio de su propia contraseña únicamente
    host.innerHTML = `
      <div class="security-hub-grid">
        <div class="security-tile">
          <h5>${lucideIconMarkup('user-check', { size: 17 })} Tu sesión de empleado</h5>
          <p>Conectado como <strong>${escapeHtml(profile?.displayName || 'Empleado')}</strong> (<span class="users-username-code">@${escapeHtml(profile?.username || '')}</span>) con rol <strong>${escapeHtml(profile?.roleLabel || 'Empleado')}</strong>.</p>
          ${profile?.mustChangePassword
            ? '<p class="text-amber-700 font-semibold">Tienes una contraseña temporal asignada. Cámbiala ahora para proteger tu cuenta.</p>'
            : '<p>Tu contraseña está protegida en Firebase Authentication y nunca es visible en texto plano.</p>'}
        </div>
        <div class="security-tile is-white">
          <h5>${lucideIconMarkup('key-round', { size: 17 })} Cambiar mi contraseña</h5>
          <form id="employeeChangePasswordForm" class="security-password-form" novalidate>
            <label>
              Contraseña actual
              <input type="password" id="empCurrentPassword" autocomplete="current-password" required placeholder="••••••••">
            </label>
            <label>
              Nueva contraseña
              <input type="password" id="empNewPassword" autocomplete="new-password" required placeholder="Mínimo 8 caracteres, letras y números">
            </label>
            <label>
              Confirmar nueva contraseña
              <input type="password" id="empConfirmPassword" autocomplete="new-password" required placeholder="Repite la nueva contraseña">
            </label>
            <div style="grid-column:1/-1;display:flex;flex-wrap:wrap;align-items:center;gap:10px;">
              <button type="submit" id="empChangePasswordBtn" class="cris-btn-primary">Actualizar contraseña</button>
              <span id="empChangePasswordStatus" class="text-xs font-semibold hidden" role="status" aria-live="polite"></span>
            </div>
          </form>
        </div>
      </div>
    `;

    document.getElementById('employeeChangePasswordForm')?.addEventListener('submit', async event => {
      event.preventDefault();
      const rbac = getRbac();
      const currentPwd = document.getElementById('empCurrentPassword')?.value || '';
      const newPwd = document.getElementById('empNewPassword')?.value || '';
      const confirmPwd = document.getElementById('empConfirmPassword')?.value || '';
      const btn = document.getElementById('empChangePasswordBtn');

      if (!currentPwd || !newPwd || !confirmPwd) {
        setStatusMessage('empChangePasswordStatus', 'Completa todos los campos de contraseña.', 'error');
        return;
      }
      if (newPwd !== confirmPwd) {
        setStatusMessage('empChangePasswordStatus', 'La nueva contraseña y su confirmación no coinciden.', 'error');
        return;
      }
      const check = rbac?.validatePasswordStrength(newPwd, profile?.username || '');
      if (check && !check.valid) {
        setStatusMessage('empChangePasswordStatus', check.error, 'error');
        return;
      }
      if (btn) btn.disabled = true;
      setStatusMessage('empChangePasswordStatus', 'Actualizando contraseña de forma segura...', 'info');
      try {
        await access.changeOwnPassword(currentPwd, newPwd);
        document.getElementById('empCurrentPassword').value = '';
        document.getElementById('empNewPassword').value = '';
        document.getElementById('empConfirmPassword').value = '';
        syncAdminIdentityHeader();
        setStatusMessage('empChangePasswordStatus', 'Contraseña actualizada correctamente.', 'ok');
      } catch (err) {
        setStatusMessage('empChangePasswordStatus', err?.message || 'No se pudo actualizar la contraseña.', 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  }

  // ==================== 3. PANEL USUARIOS Y PERMISOS (PROPIETARIO) ====================
  function renderUsersStats() {
    const total = state.users.length;
    const activeCount = state.users.filter(u => u.active !== false).length;
    const inactiveCount = total - activeCount;
    const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = String(val); };
    set('usersStatTotal', total);
    set('usersStatActive', activeCount);
    set('usersStatInactive', inactiveCount);
    set(
      'usersStatBackend',
      state.backendStatus === 'online'
        ? 'Activo'
        : state.backendStatus === 'offline'
          ? 'Sin conexión'
          : 'Pendiente'
    );

    const banner = document.getElementById('usersServiceBanner');
    if (banner) {
      banner.classList.toggle('is-online', state.backendStatus === 'online');
      if (state.backendStatus === 'online') {
        banner.innerHTML = `
          <div>
            <strong>${lucideIconMarkup('shield-check', { size: 16 })} Servicio seguro de empleados conectado</strong>
            <p class="text-xs mt-1">Todas las altas, cambios de rol, permisos y revocaciones se validan en el servidor y se sincronizan con Firebase Authentication y Firestore.</p>
          </div>
          <button type="button" id="usersRefreshBtn" class="cris-btn-secondary">Actualizar lista</button>
        `;
      } else if (state.backendStatus === 'offline') {
        banner.innerHTML = `
          <div>
            <strong>${lucideIconMarkup('alert-triangle', { size: 16 })} No se pudo conectar con el servicio de empleados</strong>
            <p class="text-xs mt-1">Verifica la URL del Worker en <code>public/admin-users-config.js</code> y su despliegue en Cloudflare Workers. No se guardarán cambios simulados.</p>
          </div>
          <button type="button" id="usersRefreshBtn" class="cris-btn-secondary">Reintentar conexión</button>
        `;
      } else {
        banner.innerHTML = `
          <div>
            <strong>${lucideIconMarkup('info', { size: 16 })} Servicio backend de empleados pendiente de activación ($0/mes)</strong>
            <p class="text-xs mt-1">Puedes explorar los roles y la matriz de permisos aquí. Para crear cuentas reales y guardar permisos en servidor sin activar facturación Blaze, despliega <code>cloudflare-worker-admin-users</code> y registra su URL en <code>public/admin-users-config.js</code>.</p>
          </div>
          <button type="button" id="usersRefreshBtn" class="cris-btn-secondary">Comprobar estado</button>
        `;
      }
      document.getElementById('usersRefreshBtn')?.addEventListener('click', () => loadUsersFromServer());
    }
  }

  function renderRoleTemplatesGrid() {
    const host = document.getElementById('usersRoleTemplatesGrid');
    const rbac = getRbac();
    if (!host || !rbac) return;

    const roles = Object.values(rbac.ADMIN_ROLE_TEMPLATES);
    host.innerHTML = roles.map(tpl => {
      const isOwnerTpl = tpl.key === 'owner';
      const enabledCount = rbac.ADMIN_MODULES.filter(m => tpl.permissions?.[m.key]?.view).length;
      return `
        <article class="users-role-card ${isOwnerTpl ? 'is-owner' : ''}">
          <div class="flex items-center justify-between gap-2">
            <h4>${escapeHtml(tpl.label)}</h4>
            <span class="users-role-pill">${enabledCount} módulos</span>
          </div>
          <p>${escapeHtml(tpl.description)}</p>
          ${isOwnerTpl
            ? '<span class="text-[11px] font-bold text-pink-700">Cuenta protegida · No asignable a empleados</span>'
            : `<button type="button" class="cris-btn-secondary mt-auto" data-apply-role-template="${escapeHtml(tpl.key)}">Aplicar a la matriz</button>`}
        </article>
      `;
    }).join('');

    host.querySelectorAll('[data-apply-role-template]').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.applyRoleTemplate;
        applyRoleTemplateToMatrix(key);
        document.getElementById('users-matrix')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
  }

  function renderUsersTable() {
    const tbody = document.getElementById('usersTableBody');
    const rbac = getRbac();
    if (!tbody) return;

    const query = state.filterSearch.trim().toLowerCase();
    const filtered = state.users.filter(user => {
      if (state.filterStatus === 'active' && user.active === false) return false;
      if (state.filterStatus === 'inactive' && user.active !== false) return false;
      if (query) {
        const hay = `${user.displayName} ${user.username} ${rbac?.getRoleLabel(user.role) || user.role}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    if (state.loading) {
      tbody.innerHTML = '<tr><td colspan="6" class="text-center py-6 text-slate-500">Cargando empleados registrados...</td></tr>';
      return;
    }

    if (!filtered.length) {
      const emptyMsg = state.backendStatus === 'online'
        ? 'Aún no hay empleados registrados. Pulsa «Nuevo usuario» para crear la primera cuenta.'
        : 'Sin empleados cargados todavía. Activa el servicio seguro de empleados para gestionar cuentas reales.';
      tbody.innerHTML = `<tr><td colspan="6" class="text-center py-6 text-slate-500">${escapeHtml(emptyMsg)}</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered.map(user => {
      const isSelected = user.uid === state.selectedUid;
      const roleLabel = rbac ? rbac.getRoleLabel(user.role) : user.role;
      const active = user.active !== false;
      return `
        <tr class="${isSelected ? 'bg-pink-50/50' : ''}">
          <td data-label="Nombre">
            <strong>${escapeHtml(user.displayName)}</strong>
            ${user.mustChangePassword ? '<span class="block text-[11px] text-amber-700 font-semibold">Clave temporal pendiente</span>' : ''}
          </td>
          <td data-label="Usuario"><span class="users-username-code">@${escapeHtml(user.username)}</span></td>
          <td data-label="Rol"><span class="users-role-pill">${escapeHtml(roleLabel)}</span></td>
          <td data-label="Estado">
            <span class="users-status-pill ${active ? 'is-active' : 'is-inactive'}">${active ? 'Activo' : 'Desactivado'}</span>
          </td>
          <td data-label="Último acceso"><span class="text-xs text-slate-500">${escapeHtml(formatDateTime(user.lastLoginAt))}</span></td>
          <td data-label="Acciones">
            <div class="users-row-actions">
              <button type="button" data-user-action="matrix" data-uid="${escapeHtml(user.uid)}">Permisos</button>
              <button type="button" data-user-action="reset-pwd" data-uid="${escapeHtml(user.uid)}">Clave</button>
              <button type="button" data-user-action="toggle" data-uid="${escapeHtml(user.uid)}">${active ? 'Desactivar' : 'Activar'}</button>
              <button type="button" data-user-action="revoke" data-uid="${escapeHtml(user.uid)}">Revocar</button>
              <button type="button" data-user-action="delete" data-uid="${escapeHtml(user.uid)}" class="text-red-700">Eliminar</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('[data-user-action]').forEach(btn => {
      btn.addEventListener('click', () => handleUserRowAction(btn.dataset.userAction, btn.dataset.uid));
    });
  }

  function selectUserForMatrix(uid) {
    const rbac = getRbac();
    const user = state.users.find(u => u.uid === uid);
    if (!user || !rbac) return;
    state.selectedUid = user.uid;
    state.draftRole = user.role || 'custom';
    state.draftPermissions = rbac.normalizePermissions(user.permissions, state.draftRole);
    state.dirty = false;
    renderUsersTable();
    renderPermissionMatrix();
  }

  function applyRoleTemplateToMatrix(roleKey) {
    const rbac = getRbac();
    if (!rbac) return;
    const tpl = rbac.getRoleTemplate(roleKey);
    if (tpl.key === 'owner') return;
    state.draftRole = tpl.key;
    state.draftPermissions = rbac.clonePermissions(tpl.permissions);
    state.dirty = Boolean(state.selectedUid);
    const roleSelect = document.getElementById('permMatrixRoleSelect');
    if (roleSelect) roleSelect.value = state.draftRole;
    renderPermissionMatrix();
  }

  function renderPermissionMatrix() {
    const tbody = document.getElementById('permMatrixTableBody');
    const targetSelect = document.getElementById('permMatrixUserSelect');
    const roleSelect = document.getElementById('permMatrixRoleSelect');
    const saveBtn = document.getElementById('permMatrixSaveBtn');
    const cancelBtn = document.getElementById('permMatrixCancelBtn');
    const rbac = getRbac();
    if (!tbody || !rbac) return;

    if (!state.draftPermissions) {
      state.draftPermissions = rbac.clonePermissions(rbac.getRoleTemplate(state.draftRole).permissions);
    }

    if (targetSelect) {
      const optionsHtml = ['<option value="">Vista previa de plantilla (selecciona un empleado para guardar)</option>']
        .concat(state.users.map(u => `<option value="${escapeHtml(u.uid)}" ${u.uid === state.selectedUid ? 'selected' : ''}>${escapeHtml(u.displayName)} (@${escapeHtml(u.username)})</option>`));
      targetSelect.innerHTML = optionsHtml.join('');
    }
    if (roleSelect) roleSelect.value = state.draftRole;

    const actions = rbac.PERMISSION_ACTIONS;
    tbody.innerHTML = rbac.ADMIN_MODULES.map(mod => {
      const isOwnerOnly = Boolean(mod.ownerOnly);
      const cells = actions.map(action => {
        const supported = mod.actions.includes(action);
        if (!supported) {
          return `<td><span class="perm-na" aria-label="No aplica">—</span></td>`;
        }
        if (isOwnerOnly) {
          return `<td><span class="perm-na" title="Exclusivo del propietario">Solo propietario</span></td>`;
        }
        const checked = Boolean(state.draftPermissions?.[mod.key]?.[action]);
        return `
          <td>
            <label class="perm-checkbox-label">
              <input type="checkbox" data-perm-cell-mod="${escapeHtml(mod.key)}" data-perm-cell-act="${escapeHtml(action)}" ${checked ? 'checked' : ''}>
              <span>${escapeHtml(ACTION_LABELS[action])}</span>
            </label>
          </td>
        `;
      }).join('');
      return `
        <tr>
          <td>
            <div class="perm-matrix-module">
              <strong>${escapeHtml(mod.label)}</strong>
              <small>${escapeHtml(mod.description)}</small>
            </div>
          </td>
          ${cells}
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('input[data-perm-cell-mod]').forEach(checkbox => {
      checkbox.addEventListener('change', () => {
        const modKey = checkbox.dataset.permCellMod;
        const actKey = checkbox.dataset.permCellAct;
        state.draftPermissions[modKey][actKey] = checkbox.checked;
        if (checkbox.checked && actKey !== 'view') {
          state.draftPermissions[modKey].view = true;
        }
        if (!checkbox.checked && actKey === 'view') {
          for (const a of actions) state.draftPermissions[modKey][a] = false;
        }
        state.draftRole = 'custom';
        state.dirty = true;
        renderPermissionMatrix();
      });
    });

    const canSave = Boolean(state.selectedUid && state.backendStatus === 'online');
    if (saveBtn) saveBtn.disabled = !canSave;
    if (cancelBtn) cancelBtn.disabled = !state.dirty;
  }

  async function handleUserRowAction(action, uid) {
    const user = state.users.find(u => u.uid === uid);
    if (!user) return;
    const rbac = getRbac();

    if (action === 'matrix') {
      selectUserForMatrix(uid);
      document.getElementById('users-matrix')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    if (state.backendStatus !== 'online') {
      setStatusMessage('usersActionStatus', 'Activa el servicio seguro de empleados para ejecutar esta acción.', 'warn');
      return;
    }

    try {
      if (action === 'toggle') {
        const nextActive = user.active === false;
        const confirmMsg = nextActive
          ? `¿Reactivar la cuenta de ${user.displayName} (@${user.username})?`
          : `¿Desactivar a ${user.displayName} (@${user.username})? Su sesión se cerrará inmediatamente.`;
        if (!window.confirm(confirmMsg)) return;
        const data = await apiRequest(`/staff/${encodeURIComponent(uid)}`, {
          method: 'PATCH',
          body: JSON.stringify({ active: nextActive })
        });
        const idx = state.users.findIndex(u => u.uid === uid);
        if (idx >= 0 && data.user) state.users[idx] = data.user;
        renderUsersStats();
        renderUsersTable();
        setStatusMessage('usersActionStatus', nextActive ? 'Empleado reactivado.' : 'Empleado desactivado y sesión revocada.', 'ok');
      } else if (action === 'reset-pwd') {
        const pwd = window.prompt(`Nueva contraseña temporal para @${user.username} (mínimo 8 caracteres con letras y números):`);
        if (!pwd) return;
        const check = rbac?.validatePasswordStrength(pwd, user.username);
        if (check && !check.valid) {
          setStatusMessage('usersActionStatus', check.error, 'error');
          return;
        }
        await apiRequest(`/staff/${encodeURIComponent(uid)}/reset-password`, {
          method: 'POST',
          body: JSON.stringify({ newPassword: pwd })
        });
        user.mustChangePassword = true;
        renderUsersTable();
        setStatusMessage('usersActionStatus', `Contraseña temporal restablecida para @${user.username}. Deberá cambiarla al ingresar.`, 'ok');
      } else if (action === 'revoke') {
        if (!window.confirm(`¿Revocar todas las sesiones activas de @${user.username}?`)) return;
        await apiRequest(`/staff/${encodeURIComponent(uid)}/revoke`, { method: 'POST', body: '{}' });
        setStatusMessage('usersActionStatus', `Sesiones de @${user.username} revocadas correctamente.`, 'ok');
      } else if (action === 'delete') {
        if (!window.confirm(`¿Eliminar permanentemente la cuenta de ${user.displayName} (@${user.username})? Esta acción no se puede deshacer.`)) return;
        await apiRequest(`/staff/${encodeURIComponent(uid)}`, { method: 'DELETE' });
        state.users = state.users.filter(u => u.uid !== uid);
        if (state.selectedUid === uid) state.selectedUid = '';
        renderUsersStats();
        renderUsersTable();
        renderPermissionMatrix();
        setStatusMessage('usersActionStatus', `Cuenta @${user.username} eliminada.`, 'ok');
      }
    } catch (err) {
      setStatusMessage('usersActionStatus', err?.message || 'Error al ejecutar la operación.', 'error');
    }
  }

  async function loadUsersFromServer() {
    const access = getAccess();
    if (!access?.isOwner) return;
    const apiBase = access.getApiBaseUrl();
    if (!apiBase) {
      state.backendStatus = 'unconfigured';
      state.users = [];
      renderUsersStats();
      renderUsersTable();
      renderPermissionMatrix();
      return;
    }

    state.loading = true;
    renderUsersTable();
    try {
      const data = await apiRequest('/staff', { method: 'GET' });
      state.backendStatus = 'online';
      state.users = Array.isArray(data.users) ? data.users : [];
      if (state.selectedUid && !state.users.some(u => u.uid === state.selectedUid)) {
        state.selectedUid = '';
      }
    } catch (err) {
      state.backendStatus = 'offline';
      setStatusMessage('usersActionStatus', err?.message || 'No se pudo cargar la lista de empleados.', 'error');
    } finally {
      state.loading = false;
      renderUsersStats();
      renderUsersTable();
      renderPermissionMatrix();
    }
  }

  function bindUsersControls() {
    const createToggleBtn = document.getElementById('usersOpenCreateBtn');
    const createPanel = document.getElementById('usersCreatePanel');
    const createCancelBtn = document.getElementById('usersCreateCancelBtn');
    const createForm = document.getElementById('usersCreateForm');
    const searchInput = document.getElementById('usersSearchInput');
    const statusFilter = document.getElementById('usersStatusFilter');
    const targetSelect = document.getElementById('permMatrixUserSelect');
    const roleSelect = document.getElementById('permMatrixRoleSelect');
    const resetRoleBtn = document.getElementById('permMatrixResetBtn');
    const cancelMatrixBtn = document.getElementById('permMatrixCancelBtn');
    const saveMatrixBtn = document.getElementById('permMatrixSaveBtn');

    createToggleBtn?.addEventListener('click', () => {
      state.showCreateForm = !state.showCreateForm;
      createPanel?.classList.toggle('hidden', !state.showCreateForm);
      if (state.showCreateForm) document.getElementById('newUserDisplayName')?.focus();
    });
    createCancelBtn?.addEventListener('click', () => {
      state.showCreateForm = false;
      createPanel?.classList.add('hidden');
      createForm?.reset();
      setStatusMessage('usersCreateStatus', '');
    });

    searchInput?.addEventListener('input', () => {
      state.filterSearch = searchInput.value || '';
      renderUsersTable();
    });
    statusFilter?.addEventListener('change', () => {
      state.filterStatus = statusFilter.value || 'all';
      renderUsersTable();
    });

    targetSelect?.addEventListener('change', () => {
      if (!targetSelect.value) {
        state.selectedUid = '';
        state.dirty = false;
        renderUsersTable();
        renderPermissionMatrix();
      } else {
        selectUserForMatrix(targetSelect.value);
      }
    });

    roleSelect?.addEventListener('change', () => {
      applyRoleTemplateToMatrix(roleSelect.value);
    });

    resetRoleBtn?.addEventListener('click', () => {
      applyRoleTemplateToMatrix(state.draftRole || 'sales');
      setStatusMessage('permMatrixStatus', 'Matriz restablecida a la plantilla del rol seleccionado.', 'info');
    });

    cancelMatrixBtn?.addEventListener('click', () => {
      if (state.selectedUid) selectUserForMatrix(state.selectedUid);
      else applyRoleTemplateToMatrix('sales');
      setStatusMessage('permMatrixStatus', 'Cambios locales descartados.', 'info');
    });

    saveMatrixBtn?.addEventListener('click', async () => {
      if (!state.selectedUid) return;
      if (state.backendStatus !== 'online') {
        setStatusMessage('permMatrixStatus', 'El servicio backend no está conectado. No se guardaron cambios.', 'error');
        return;
      }
      saveMatrixBtn.disabled = true;
      setStatusMessage('permMatrixStatus', 'Guardando permisos en el servidor...', 'info');
      try {
        const data = await apiRequest(`/staff/${encodeURIComponent(state.selectedUid)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            role: state.draftRole,
            permissions: state.draftPermissions
          })
        });
        const idx = state.users.findIndex(u => u.uid === state.selectedUid);
        if (idx >= 0 && data.user) state.users[idx] = data.user;
        state.dirty = false;
        renderUsersTable();
        renderPermissionMatrix();
        setStatusMessage('permMatrixStatus', 'Permisos guardados y aplicados en el servidor.', 'ok');
      } catch (err) {
        setStatusMessage('permMatrixStatus', err?.message || 'Error al guardar permisos.', 'error');
      } finally {
        saveMatrixBtn.disabled = !(state.selectedUid && state.backendStatus === 'online');
      }
    });

    createForm?.addEventListener('submit', async event => {
      event.preventDefault();
      const rbac = getRbac();
      const displayName = document.getElementById('newUserDisplayName')?.value?.trim() || '';
      const rawUsername = document.getElementById('newUserUsername')?.value?.trim() || '';
      const role = document.getElementById('newUserRole')?.value || 'sales';
      const password = document.getElementById('newUserPassword')?.value || '';
      const confirmPwd = document.getElementById('newUserPasswordConfirm')?.value || '';
      const active = document.getElementById('newUserActive')?.checked !== false;
      const submitBtn = document.getElementById('usersCreateSubmitBtn');

      if (!displayName || displayName.length < 2) {
        setStatusMessage('usersCreateStatus', 'Ingresa el nombre completo del empleado.', 'error');
        return;
      }
      const uCheck = rbac?.validateEmployeeUsername(rawUsername);
      if (uCheck && !uCheck.valid) {
        setStatusMessage('usersCreateStatus', uCheck.error, 'error');
        return;
      }
      if (password !== confirmPwd) {
        setStatusMessage('usersCreateStatus', 'Las contraseñas no coinciden.', 'error');
        return;
      }
      const pCheck = rbac?.validatePasswordStrength(password, uCheck?.username || rawUsername);
      if (pCheck && !pCheck.valid) {
        setStatusMessage('usersCreateStatus', pCheck.error, 'error');
        return;
      }
      if (state.backendStatus !== 'online') {
        setStatusMessage('usersCreateStatus', 'El servicio backend de empleados aún no está activado. No se creó ninguna cuenta.', 'warn');
        return;
      }

      const permissions = rbac ? rbac.clonePermissions(rbac.getRoleTemplate(role).permissions) : {};
      if (submitBtn) submitBtn.disabled = true;
      setStatusMessage('usersCreateStatus', 'Creando cuenta de empleado en Firebase Authentication...', 'info');
      try {
        const data = await apiRequest('/staff', {
          method: 'POST',
          body: JSON.stringify({
            displayName,
            username: uCheck?.username || rawUsername.toLowerCase(),
            role,
            password,
            active,
            permissions
          })
        });
        if (data.user) {
          state.users.unshift(data.user);
          selectUserForMatrix(data.user.uid);
        }
        createForm.reset();
        state.showCreateForm = false;
        createPanel?.classList.add('hidden');
        renderUsersStats();
        renderUsersTable();
        setStatusMessage('usersActionStatus', `Empleado @${data.user?.username || rawUsername} creado correctamente.`, 'ok');
      } catch (err) {
        setStatusMessage('usersCreateStatus', err?.message || 'No se pudo crear el usuario.', 'error');
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });

    // Cerrar menú de cuenta al hacer clic fuera o en una opción
    document.getElementById('adminAccountMenu')?.addEventListener('click', event => {
      if (event.target.closest('button, a')) {
        document.getElementById('adminAccountMenu')?.removeAttribute('open');
      }
    });
    document.getElementById('adminAccountSecurityBtn')?.addEventListener('click', () => {
      window.openAdminView?.('settings', 'settings-security');
    });
    document.getElementById('adminAccountUsersBtn')?.addEventListener('click', () => {
      window.openAdminView?.('users', 'users-list');
    });
    document.getElementById('adminMustChangeBtn')?.addEventListener('click', () => {
      window.openAdminView?.('settings', 'settings-security');
    });
  }

  bindUsersControls();
  renderRoleTemplatesGrid();
  renderPermissionMatrix();

  const onSessionReady = () => {
    syncAdminIdentityHeader();
    applyAdminPermissionVisibility();
    if (getAccess()?.isOwner) {
      loadUsersFromServer();
    }
  };

  document.addEventListener('cris:admin-unlocked', onSessionReady);
  document.addEventListener('cris:admin-profile-updated', onSessionReady);

  return {
    syncAdminIdentityHeader,
    applyAdminPermissionVisibility,
    renderSecurityHub,
    loadUsersFromServer,
    onTabOpened(tab) {
      if (tab === 'users' && getAccess()?.isOwner) {
        renderUsersStats();
        renderRoleTemplatesGrid();
        renderPermissionMatrix();
        if (!state.loading && state.backendStatus !== 'online') {
          loadUsersFromServer();
        }
      }
    }
  };
}
