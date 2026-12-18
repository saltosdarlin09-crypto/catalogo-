# CRIS Cosmétics y Accesorios — Arquitectura Segura de Usuarios, Roles y Permisos (CP-19)

## 1. Resumen de arquitectura

El sistema de empleados y permisos granulares está diseñado para ofrecer seguridad de nivel producción **sin activar facturación Blaze** (costo **$0/mes** sobre Firebase Spark + Cloudflare Workers Free):

```text
Navegador (admin.html)
 ├── Propietario único -> Firebase Authentication (Google o correo/contraseña verificados)
 ├── Empleados (usuario + contraseña)
 │    └── POST /auth/username-login -> Cloudflare Worker (cris-admin-users)
 │         ├── Rate limiting por IP + usuario (anti fuerza bruta)
 │         ├── Lee staffUsernames/{username} vía Service Account (colección privada)
 │         ├── Verifica staffProfiles/{uid}.active === true
 │         ├── Valida contraseña en Firebase Identity Toolkit
 │         └── Emite Custom Token oficial -> signInWithCustomToken(auth, token)
 └── Operaciones en Firestore -> Validadas por firestore.rules (RBAC granular + modo solo-stock)
```

## 2. Comparativa de costos: Spark + Cloudflare Workers Free vs Firebase Blaze

| Concepto | Spark + Cloudflare Workers Free (Implementado) | Firebase Blaze + Cloud Functions v2 |
|---|---|---|
| Costo mensual estimado (tienda PyME) | **$0/mes** (100 000 req/día en Workers Free) | \$0 en cuota gratuita, pero **exige tarjeta y facturación Blaze activa** |
| Autenticación oficial Firebase Auth | Sí (`signInWithCustomToken` + ID Tokens RS256) | Sí |
| Privacidad de `staffUsernames` y contraseñas | 100% en servidor; jamás expuestos al navegador | 100% en servidor |
| Riesgo de cobros inesperados | Nulo en Spark | Requiere presupuestos y alertas en Cloud Billing |

**Decisión técnica:** se implementa `cloudflare-worker-admin-users/` como solución primaria \$0/mes consistente con el Worker ya desplegado para Cloudinary (`cloudflare-worker/`).

## 3. Modelo de datos y colecciones privadas

1. `staffProfiles/{uid}`:
   - Campos: `uid`, `username`, `displayName`, `role`, `active`, `mustChangePassword`, `permissions`, `createdAt`, `updatedAt`, `createdBy`, `lastLoginAt`.
   - **Reglas (`firestore.rules`):** solo lectura de su propio documento para el empleado autenticado (`get`), listado exclusivo del Propietario (`list`), **cero escrituras desde navegador** (`create, update, delete: if false`).
2. `staffUsernames/{username}`:
   - Campos: `username`, `uid`, `internalEmail`, `createdAt`.
   - **Reglas (`firestore.rules`):** `allow read, write: if false;` (100% inaccesible desde navegadores; consultado únicamente por el Worker con Service Account).
3. Protección a nivel de campo en `products/{productId}`:
   - Un empleado con rol `Inventario` (`inventory.edit = true`, `products.edit = false`) solo puede modificar `['stock', 'variants', 'lastRestockedAt', 'updatedAt']` con `stock` entero en `[0, 1000000]`. Cualquier intento de cambiar `price`, `name`, `code` o borrar productos es rechazado por Firestore.

## 4. Roles predefinidos

| Rol | Clave | Alcance principal |
|---|---|---|
| **Propietario** | `owner` | Control total protegido. Único que puede gestionar empleados y permisos. No asignable a empleados. |
| **Administrador operativo** | `ops_admin` | Catálogo, inventario, pedidos, diseño, reportes y configuración de contacto/redes. Sin gestión de usuarios. |
| **Editor de catálogo** | `catalog_editor` | Productos, fotografías, variantes, diseño visual y reportes de catálogo. Sin pedidos ni usuarios. |
| **Inventario** | `inventory` | Consulta de productos y actualización exclusiva de stock/existencias. Sin precios ni datos comerciales. |
| **Ventas** | `sales` | Gestión de pedidos y solicitudes WhatsApp + lectura de catálogo/inventario. Sin edición de precios ni borrado. |
| **Personalizado** | `custom` | Configuración manual casilla por casilla en la matriz (nunca otorga `users.*` ni `owner`). |

## 5. Guía de activación paso a paso (cuando el propietario lo autorice)

1. **Publicar las reglas actualizadas de Firestore** (cuando decidas desplegar):
   ```bash
   firebase deploy --only firestore:rules
   ```
2. **Desplegar el Worker gratuito de empleados**:
   ```bash
   cd cloudflare-worker-admin-users
   npx wrangler secret put FIREBASE_WEB_API_KEY
   npx wrangler secret put FIREBASE_SERVICE_ACCOUNT_EMAIL
   npx wrangler secret put FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY
   # Recomendado: fija tu UID real de propietario desde Firebase Auth
   npx wrangler secret put OWNER_UID
   npx wrangler deploy
   ```
3. **Conectar el frontend administrativo**:
   - Colocar la URL desplegada (`https://cris-admin-users.<subdominio>.workers.dev`) en `public/admin-users-config.js` (`ADMIN_USERS_WORKER_URL`).
   - Desplegar Hosting cuando apruebes el paso de `develop` a `main`.
4. **Probar y migrar propietario por UID**:
   - Iniciar sesión como Propietario, entrar en **Usuarios y permisos**, confirmar el estado **Activo** y crear el primer empleado de prueba.

## 6. Estado actual en `develop` (CP-19)

- Código frontend, RBAC, Worker, reglas de Firestore y pruebas unitarias + emulador: **implementados y verificados en `develop`**.
- Despliegue en Firebase Hosting, `firestore.rules` en producción, despliegue del Worker en Cloudflare y creación de empleados reales: **pendientes de autorización explícita del propietario**.
