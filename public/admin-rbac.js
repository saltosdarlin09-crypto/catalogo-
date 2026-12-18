/*
 * CRIS Cosmétics y Accesorios — Modelo centralizado de Roles y Permisos (RBAC)
 * Compatible con navegador (window.CrisAdminRBAC) y pruebas Node.js (module.exports).
 * No almacena contraseñas ni credenciales reales.
 */
(function initCrisAdminRBAC(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.CrisAdminRBAC = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function buildCrisAdminRBAC() {
  'use strict';

  const OWNER_EMAIL = 'saltosdarlin09@gmail.com';
  const PERMISSION_ACTIONS = Object.freeze(['view', 'create', 'edit', 'delete', 'export']);

  const ADMIN_MODULES = Object.freeze([
    {
      key: 'dashboard',
      label: 'Inicio',
      description: 'Resumen del negocio, indicadores y accesos rápidos.',
      actions: ['view']
    },
    {
      key: 'products',
      label: 'Productos',
      description: 'Ficha de productos, precios, fotografías, variantes y duplicados.',
      actions: ['view', 'create', 'edit', 'delete', 'export']
    },
    {
      key: 'inventory',
      label: 'Inventario',
      description: 'Existencias, actualización de stock, agotados y artículos pendientes.',
      actions: ['view', 'create', 'edit', 'delete', 'export']
    },
    {
      key: 'orders',
      label: 'Pedidos',
      description: 'Solicitudes de WhatsApp, confirmación y seguimiento de órdenes.',
      actions: ['view', 'create', 'edit', 'delete', 'export']
    },
    {
      key: 'storeDesign',
      label: 'Diseño de tienda',
      description: 'Promociones, banners, página de inicio, marcas, categorías y pie de página.',
      actions: ['view', 'edit']
    },
    {
      key: 'reports',
      label: 'Reportes',
      description: 'Estadísticas operativas y exportaciones CSV.',
      actions: ['view', 'export']
    },
    {
      key: 'users',
      label: 'Usuarios y permisos',
      description: 'Gestión de empleados, roles y matriz de permisos (exclusivo del propietario).',
      actions: ['view', 'create', 'edit', 'delete'],
      ownerOnly: true
    },
    {
      key: 'settings',
      label: 'Configuración',
      description: 'Datos de contacto, redes sociales y acceso seguro.',
      actions: ['view', 'edit']
    },
    {
      key: 'tools',
      label: 'Herramientas',
      description: 'Diagnóstico, mantenimiento, copias de seguridad e inconsistencias.',
      actions: ['view', 'edit', 'delete', 'export']
    }
  ]);

  const MODULE_MAP = Object.freeze(
    ADMIN_MODULES.reduce((acc, mod) => {
      acc[mod.key] = mod;
      return acc;
    }, {})
  );

  function buildMatrix(overrides = {}) {
    const matrix = {};
    for (const mod of ADMIN_MODULES) {
      const modConfig = overrides[mod.key] || {};
      const entry = {};
      for (const action of PERMISSION_ACTIONS) {
        const supported = mod.actions.includes(action);
        entry[action] = Boolean(supported && modConfig[action]);
      }
      matrix[mod.key] = entry;
    }
    return matrix;
  }

  function buildFullOwnerMatrix() {
    const matrix = {};
    for (const mod of ADMIN_MODULES) {
      const entry = {};
      for (const action of PERMISSION_ACTIONS) {
        entry[action] = mod.actions.includes(action);
      }
      matrix[mod.key] = entry;
    }
    return matrix;
  }

  const ADMIN_ROLE_TEMPLATES = Object.freeze({
    owner: {
      key: 'owner',
      label: 'Propietario',
      shortLabel: 'Propietario',
      description: 'Control total protegido de la tienda, configuración y gestión de empleados.',
      assignable: false,
      permissions: buildFullOwnerMatrix()
    },
    ops_admin: {
      key: 'ops_admin',
      label: 'Administrador operativo',
      shortLabel: 'Admin operativo',
      description: 'Gestiona catálogo, inventario, pedidos, diseño de tienda y reportes sin acceso a cuentas de usuarios.',
      assignable: true,
      permissions: buildMatrix({
        dashboard: { view: true },
        products: { view: true, create: true, edit: true, delete: true, export: true },
        inventory: { view: true, create: true, edit: true, delete: false, export: true },
        orders: { view: true, create: true, edit: true, delete: false, export: true },
        storeDesign: { view: true, edit: true },
        reports: { view: true, export: true },
        settings: { view: true, edit: true },
        tools: { view: true, edit: false, delete: false, export: true }
      })
    },
    catalog_editor: {
      key: 'catalog_editor',
      label: 'Editor de catálogo',
      shortLabel: 'Catálogo',
      description: 'Crea y edita productos, fotografías, variantes, categorías y diseño visual de la tienda.',
      assignable: true,
      permissions: buildMatrix({
        dashboard: { view: true },
        products: { view: true, create: true, edit: true, delete: false, export: true },
        inventory: { view: true, create: false, edit: false, delete: false, export: false },
        orders: { view: false },
        storeDesign: { view: true, edit: true },
        reports: { view: true, export: true },
        settings: { view: false },
        tools: { view: false }
      })
    },
    inventory: {
      key: 'inventory',
      label: 'Inventario',
      shortLabel: 'Inventario',
      description: 'Consulta productos y actualiza exclusivamente stock y existencias, sin modificar precios ni datos comerciales.',
      assignable: true,
      permissions: buildMatrix({
        dashboard: { view: true },
        products: { view: true, create: false, edit: false, delete: false, export: false },
        inventory: { view: true, create: false, edit: true, delete: false, export: true },
        orders: { view: false },
        storeDesign: { view: false },
        reports: { view: true, export: true },
        settings: { view: false },
        tools: { view: false }
      })
    },
    sales: {
      key: 'sales',
      label: 'Ventas',
      shortLabel: 'Ventas',
      description: 'Atiende pedidos, solicitudes de WhatsApp y consulta catálogo e inventario en modo lectura.',
      assignable: true,
      permissions: buildMatrix({
        dashboard: { view: true },
        products: { view: true, create: false, edit: false, delete: false, export: false },
        inventory: { view: true, create: false, edit: false, delete: false, export: false },
        orders: { view: true, create: true, edit: true, delete: false, export: true },
        storeDesign: { view: false },
        reports: { view: true, export: true },
        settings: { view: false },
        tools: { view: false }
      })
    },
    custom: {
      key: 'custom',
      label: 'Personalizado',
      shortLabel: 'Personalizado',
      description: 'Permisos ajustados manualmente módulo por módulo desde la matriz de control.',
      assignable: true,
      permissions: buildMatrix({
        dashboard: { view: true }
      })
    }
  });

  const RESERVED_USERNAMES = Object.freeze(new Set([
    'root', 'system', 'admin', 'administrator', 'administrador',
    'owner', 'propietario', 'superadmin', 'superuser', 'support',
    'soporte', 'cris', 'criscosmetics', 'criscosmeticos', 'firebase',
    'security', 'seguridad', 'staff', 'empleado', 'empleados',
    'null', 'undefined', 'anonymous', 'guest', 'invitado',
    'test', 'api', 'auth', 'login', 'logout', 'me'
  ]));

  function normalizeUsername(raw) {
    return String(raw || '').trim().toLowerCase();
  }

  function validateEmployeeUsername(raw) {
    const username = normalizeUsername(raw);
    if (!username) {
      return { valid: false, username: '', error: 'Ingresa un nombre de usuario.' };
    }
    if (username.includes('@')) {
      return { valid: false, username, error: 'El nombre de usuario no debe llevar @ ni formato de correo.' };
    }
    if (username.length < 3 || username.length > 30) {
      return { valid: false, username, error: 'El usuario debe tener entre 3 y 30 caracteres.' };
    }
    if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username)) {
      return { valid: false, username, error: 'Usa solo letras minúsculas, números, punto, guion o guion bajo (empezando por letra o número).' };
    }
    if (/\.\./.test(username) || /[._-]$/.test(username)) {
      return { valid: false, username, error: 'El usuario no puede terminar en símbolo ni contener puntos seguidos.' };
    }
    if (RESERVED_USERNAMES.has(username)) {
      return { valid: false, username, error: `El nombre de usuario «${username}» está reservado por seguridad.` };
    }
    return { valid: true, username, error: '' };
  }

  function validatePasswordStrength(password, username = '') {
    const value = String(password || '');
    if (value.length < 8) {
      return { valid: false, error: 'La contraseña debe tener al menos 8 caracteres.' };
    }
    if (value.length > 128) {
      return { valid: false, error: 'La contraseña no debe superar 128 caracteres.' };
    }
    if (!/[A-Za-z]/.test(value) || !/[0-9]/.test(value)) {
      return { valid: false, error: 'Incluye al menos una letra y un número en la contraseña.' };
    }
    const cleanUser = normalizeUsername(username);
    if (cleanUser && value.toLowerCase().includes(cleanUser)) {
      return { valid: false, error: 'La contraseña no puede contener el nombre de usuario.' };
    }
    return { valid: true, error: '' };
  }

  function getRoleTemplate(roleKey) {
    const key = String(roleKey || '').trim().toLowerCase();
    return ADMIN_ROLE_TEMPLATES[key] || ADMIN_ROLE_TEMPLATES.custom;
  }

  function clonePermissions(matrix) {
    const copy = {};
    for (const mod of ADMIN_MODULES) {
      copy[mod.key] = {};
      for (const action of PERMISSION_ACTIONS) {
        copy[mod.key][action] = Boolean(matrix?.[mod.key]?.[action]);
      }
    }
    return copy;
  }

  function normalizePermissions(rawPermissions, roleKey = 'custom', options = {}) {
    const allowOwner = Boolean(options.allowOwner && roleKey === 'owner');
    if (allowOwner) return buildFullOwnerMatrix();

    const template = getRoleTemplate(roleKey === 'owner' ? 'custom' : roleKey);
    const source = rawPermissions && typeof rawPermissions === 'object' ? rawPermissions : template.permissions;
    const normalized = {};

    for (const mod of ADMIN_MODULES) {
      const modInput = source[mod.key] && typeof source[mod.key] === 'object' ? source[mod.key] : {};
      const entry = {};
      for (const action of PERMISSION_ACTIONS) {
        if (mod.ownerOnly || !mod.actions.includes(action)) {
          entry[action] = false;
        } else {
          entry[action] = Boolean(modInput[action]);
        }
      }
      // Si tiene alguna acción operativa en el módulo, requiere vista del módulo
      if (!mod.ownerOnly && (entry.create || entry.edit || entry.delete || entry.export)) {
        entry.view = true;
      }
      normalized[mod.key] = entry;
    }

    return normalized;
  }

  function isOwnerContext(ctx) {
    if (!ctx) return false;
    return Boolean(ctx.isOwner === true || ctx.role === 'owner');
  }

  function isActiveContext(ctx) {
    if (!ctx) return false;
    if (isOwnerContext(ctx)) return true;
    return ctx.active !== false;
  }

  function canPerformAction(ctx, moduleKey, action = 'view') {
    if (!ctx || !ctx.authenticated) return false;
    if (!isActiveContext(ctx)) return false;
    if (isOwnerContext(ctx)) return true;
    const mod = MODULE_MAP[moduleKey];
    if (!mod || mod.ownerOnly) return false;
    const normalizedAction = PERMISSION_ACTIONS.includes(action) ? action : 'view';
    if (!mod.actions.includes(normalizedAction)) return false;
    return Boolean(ctx.permissions?.[moduleKey]?.[normalizedAction]);
  }

  function canAccessModule(ctx, moduleKey) {
    return canPerformAction(ctx, moduleKey, 'view');
  }

  function isStockOnlyEditor(ctx) {
    if (!ctx || !ctx.authenticated || isOwnerContext(ctx)) return false;
    return canPerformAction(ctx, 'inventory', 'edit') && !canPerformAction(ctx, 'products', 'edit');
  }

  function resolveRouteRequirement(tab, sectionId = '', filter = '') {
    const cleanTab = String(tab || '').trim();
    const cleanSection = String(sectionId || '').trim();

    if (cleanTab === 'users' || cleanSection.startsWith('users-')) {
      return { module: 'users', action: 'view', label: 'Usuarios y permisos' };
    }
    if (cleanTab === 'orders') {
      return { module: 'orders', action: 'view', label: 'Pedidos' };
    }
    if (cleanTab === 'dashboard') {
      if (cleanSection === 'crisDiagnostics') {
        return { module: 'tools', action: 'view', label: 'Diagnóstico y herramientas' };
      }
      return { module: 'dashboard', action: 'view', label: 'Inicio' };
    }
    if (cleanTab === 'inventory') {
      if (cleanSection === 'inventory-product-create') {
        return { module: 'products', action: 'create', label: 'Crear o editar producto' };
      }
      if (cleanSection === 'inventory-photo-bulk' || cleanSection === 'inventory-product-duplicates') {
        return { module: 'products', action: 'edit', label: 'Herramientas de productos' };
      }
      if (cleanSection === 'inventory-stock-update' || cleanSection === 'inventory-import' || cleanSection === 'inventory-pending') {
        return { module: 'inventory', action: 'edit', label: 'Gestión de inventario' };
      }
      if (filter === 'out' || filter === 'low' || filter === 'available') {
        return { module: 'inventory', action: 'view', label: 'Inventario' };
      }
      return { module: 'products', action: 'view', label: 'Productos e inventario', altModule: 'inventory' };
    }
    if (cleanTab === 'settings') {
      if (cleanSection === 'settings-reports') {
        return { module: 'reports', action: 'view', label: 'Reportes' };
      }
      if (cleanSection === 'settings-image-migration') {
        return { module: 'tools', action: 'view', label: 'Mantenimiento y copias de seguridad' };
      }
      if (cleanSection === 'settings-security') {
        return { module: 'dashboard', action: 'view', label: 'Acceso seguro', allowAnyAuthenticated: true };
      }
      if (['settings-banners', 'settings-hero-photos', 'settings-home-design', 'settings-brand', 'settings-brands', 'settings-categories', 'settings-footer'].includes(cleanSection)) {
        return { module: 'storeDesign', action: 'view', label: 'Diseño de tienda' };
      }
      if (['settings-contact', 'settings-social'].includes(cleanSection)) {
        return { module: 'settings', action: 'view', label: 'Configuración' };
      }
      return { module: 'settings', action: 'view', label: 'Configuración', altModule: 'storeDesign' };
    }
    return { module: 'dashboard', action: 'view', label: 'Panel administrativo' };
  }

  function canAccessRoute(ctx, tab, sectionId = '', filter = '') {
    if (!ctx || !ctx.authenticated || !isActiveContext(ctx)) return false;
    if (isOwnerContext(ctx)) return true;
    const req = resolveRouteRequirement(tab, sectionId, filter);
    if (req.allowAnyAuthenticated) return true;
    if (canPerformAction(ctx, req.module, req.action)) return true;
    if (req.altModule && canPerformAction(ctx, req.altModule, req.action)) return true;
    return false;
  }

  function getFirstAllowedTab(ctx) {
    if (!ctx || !ctx.authenticated || !isActiveContext(ctx)) return 'dashboard';
    if (isOwnerContext(ctx)) return 'dashboard';
    if (canAccessModule(ctx, 'dashboard')) return 'dashboard';
    if (canAccessModule(ctx, 'orders')) return 'orders';
    if (canAccessModule(ctx, 'products') || canAccessModule(ctx, 'inventory')) return 'inventory';
    if (canAccessModule(ctx, 'storeDesign') || canAccessModule(ctx, 'settings') || canAccessModule(ctx, 'reports') || canAccessModule(ctx, 'tools')) return 'settings';
    return 'settings';
  }

  function getRoleLabel(roleKey) {
    return getRoleTemplate(roleKey).label;
  }

  return Object.freeze({
    OWNER_EMAIL,
    PERMISSION_ACTIONS,
    ADMIN_MODULES,
    ADMIN_ROLE_TEMPLATES,
    RESERVED_USERNAMES,
    normalizeUsername,
    validateEmployeeUsername,
    validatePasswordStrength,
    getRoleTemplate,
    getRoleLabel,
    clonePermissions,
    normalizePermissions,
    isOwnerContext,
    isActiveContext,
    canPerformAction,
    canAccessModule,
    isStockOnlyEditor,
    resolveRouteRequirement,
    canAccessRoute,
    getFirstAllowedTab
  });
});
