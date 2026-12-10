# Cris Cosmétics y Accesorios — Catálogo y Panel Administrativo

Tienda en línea y panel de administración construidos para operar completamente dentro de planes gratuitos:

- **Firebase Spark (gratuito):** Hosting estático, Firestore y Authentication (Google Sign-In). No usa Cloud Functions ni Firebase Storage.
- **Cloudinary Free:** alojamiento y entrega responsiva de fotografías del catálogo.
- **Cloudflare Workers Free:** borrado seguro y autenticado de fotografías en Cloudinary (`cloudflare-worker/`).

## Estructura principal

- `public/` — Sitio estático publicado en Firebase Hosting:
  - `index.html`, `storefront.css`, `storefront-app.js`, `storefront-media-fit.js`: tienda pública modularizada (búsqueda, categorías, variantes/tonos, tallas, favoritos, carrito local y solicitudes por WhatsApp).
  - `admin.html`, `admin-core.css`, `admin-app.js`: panel administrativo modularizado (acceso exclusivo con Google, sesión solo en memoria, inventario, pedidos, duplicados, carga masiva de fotos/Excel, configuración de tienda y diagnóstico local).
  - `firebase-config.js` y `catalog-shared.js`: configuración de Firebase y utilidades de búsqueda/escape compartidas entre tienda y panel.
  - `contacto.html`, `locales.html`, `nosotros.html`, `politicas.html`, `404.html`: páginas informativas y página de error.
  - `manifest.webmanifest`, `sw.js`, `icon-192.png`, `robots.txt`, `sitemap.xml`, `tailwind.css`, `fontawesome-store.css`.
- `styles/tailwind.css` — Entrada de Tailwind CSS v4 (compila hacia `public/tailwind.css`).
- `firestore.rules` y `firebase.json` — Reglas de seguridad de Firestore y configuración de Hosting.
- `cloudflare-worker/` — Worker de borrado seguro en Cloudinary (ver [cloudflare-worker/README.md](cloudflare-worker/README.md)).
- `tests/` — Suite de pruebas automatizadas con `node:test`.
- `.github/workflows/` — Validación automática en PR/push (`validate.yml`) y despliegue manual a Firebase Hosting (`deploy-manual.yml`).

## Comandos útiles

```powershell
# Compilar Tailwind CSS (actualiza public/tailwind.css)
npm run build

# Ejecutar toda la suite de pruebas local
npm test

# Ejecutar pruebas de seguridad y acceso administrativo
npm run test:security

# Ejecutar pruebas de reglas de Firestore en el emulador local (requiere Firebase CLI y Java)
npm run test:emulator

# Probar el Cloudflare Worker
node --test cloudflare-worker/src/index.test.js
```

> Nota en Windows PowerShell: si la política de ejecución bloquea `npm`, puedes ejecutar directamente `node --test` y `.\node_modules\.bin\tailwindcss.cmd -i .\styles\tailwind.css -o .\public\tailwind.css --minify`.

## Despliegue (plan Spark)

Antes de publicar, compila CSS y verifica que todas las pruebas pasen:

```powershell
npm run build
npm test
firebase deploy --only hosting
```

Si modificas `firestore.rules`:

```powershell
firebase deploy --only firestore:rules
```

También está disponible el despliegue manual desde GitHub Actions (**Desplegar a Firebase Hosting (manual)**) escribiendo `PUBLICAR` como confirmación.
