/*
 * CRIS Cosmétics — Configuración pública del servicio seguro de empleados.
 *
 * IMPORTANTE:
 * - Este archivo NO contiene secretos, tokens ni credenciales.
 * - Deja ADMIN_USERS_WORKER_URL vacío hasta desplegar cloudflare-worker-admin-users
 *   en Cloudflare Workers Free (ver auditoria/ARQUITECTURA_USUARIOS_PERMISOS.md).
 * - Cuando la URL esté configurada (ej. 'https://cris-admin-users.<tu-subdominio>.workers.dev'),
 *   el inicio de sesión por nombre de usuario y el panel "Usuarios y permisos" operan contra el backend.
 */
export const ADMIN_USERS_WORKER_URL = 'https://cris-admin-users.saltosdarlin09.workers.dev';

export function resolveAdminUsersApiUrl() {
  const override = typeof window !== 'undefined' ? window.__CRIS_ADMIN_USERS_API_URL__ : '';
  const raw = String(override || ADMIN_USERS_WORKER_URL || '').trim();
  return raw ? raw.replace(/\/+$/, '') : '';
}