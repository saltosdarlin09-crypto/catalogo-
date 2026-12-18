# CRIS Cosmétics — Worker Seguro de Usuarios y Permisos (`cris-admin-users`)

Servicio backend protegido compatible con **Firebase Spark (Gratis)** + **Cloudflare Workers Free ($0/mes)**, sin activar facturación Blaze.

## Qué resuelve

1. **Inicio de sesión de empleados por nombre de usuario + contraseña** (`POST /auth/username-login`):
   - Resuelve `staffUsernames/{username}` desde servidor (colección cerrada al navegador en `firestore.rules`).
   - Verifica la contraseña con Firebase Identity Toolkit.
   - Aplica *rate limiting* por IP y por usuario, y responde con un error genérico para impedir enumeración de cuentas.
   - Emite un **Firebase Custom Token** oficial que el navegador canjea con `signInWithCustomToken`.
2. **Gestión de empleados exclusiva del Propietario** (`GET/POST /staff`, `PATCH/DELETE /staff/:uid`, `POST /staff/:uid/reset-password`, `POST /staff/:uid/revoke`):
   - Verifica firma RS256 del ID Token de Firebase y valida que el emisor sea el Propietario único (`OWNER_UID` u `OWNER_EMAIL` verificado).
   - Nunca permite que un empleado obtenga rol `owner`, permisos `users.*` ni modifique al propietario.
3. **Cambio de contraseña propio del empleado** (`POST /staff/me/password`):
   - Revalida la contraseña actual antes de actualizarla y quita `mustChangePassword`.

## Secretos requeridos (nunca en GitHub)

Configurar solo mediante `wrangler secret put` cuando el propietario decida activar el servicio:

```bash
cd cloudflare-worker-admin-users
npx wrangler secret put FIREBASE_WEB_API_KEY
npx wrangler secret put FIREBASE_SERVICE_ACCOUNT_EMAIL
npx wrangler secret put FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY
# Opcional pero recomendado para fijar el propietario por UID exacto:
npx wrangler secret put OWNER_UID
```

## Despliegue (solo cuando el propietario lo autorice)

```bash
cd cloudflare-worker-admin-users
npx wrangler deploy
```

Luego coloca la URL resultante en `public/admin-users-config.js` (`ADMIN_USERS_WORKER_URL`).
