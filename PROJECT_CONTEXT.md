# PROJECT CONTEXT — CRIS COSMÉTICS Y ACCESORIOS

## Arquitectura y plataforma
- **Hosting y base de datos:** Firebase Spark (gratuito) — Hosting estático + Cloud Firestore (sin Cloud Functions ni Firebase Storage).
- **Imágenes:** Cloudinary Free con URLs responsivas (`c_limit,w_*,q_auto,f_auto`), nombres únicos por producto/variante (`<CODIGO>_<nombre>_<token>.<ext>`) compatibles con unsigned upload, deduplicación acotada por producto en carga masiva y Cloudflare Worker Free para borrado autenticado.
- **Tienda pública (`public/index.html`):**
  - `public/catalog-shared.js`: utilidades compartidas entre tienda y admin (normalización, búsqueda, ordenamiento estratégico, mapa centralizado Lucide `LUCIDE_ICON_PATHS` / `lucideIconMarkup` / `getFamilyLucideIconName` y logotipos canónicos de categorías `getCategoryAutoLogoUri`).
  - `public/storefront-app.js`: lógica principal del escaparate (catálogo con carga automática progresiva incremental en lotes de 24 vía `IntersectionObserver`, búsqueda, filtros, vista detallada con galería permanente versionada, visor pantalla completa seguro, aviso «Última unidad», favoritos, carrito local unificado y solicitudes por WhatsApp).
  - `public/product-variants.js`: normalización de variantes/tonos, tallas (`normalizeProductSizes`), formato combinado `selectedTone` (`formatSelectedOption` / `splitSelectedOption`) y editor de variantes en Admin.
  - `public/product-related.js`: motor de productos relacionados en memoria (sin consultas extra a Firestore).
  - `public/product-newness.js`: detección de productos nuevos (ventana de novedades).
  - `public/storefront-media-fit.js`: ajuste no destructivo de logotipos y miniaturas.
  - `public/storefront.css`, `public/home-enhancements.css`, `public/product-detail.css`, `public/tailwind.css`, `public/fontawesome-store.css`.
- **Panel administrativo (`public/admin.html`):** módulo independiente Premium Minimalista con Firebase Auth + RBAC granular (`admin-app.js`, `admin-access.js`, `admin-rbac.js`, `admin-users-ui.js`, `admin-users-config.js`, `admin-premium.css`, `admin-product-editor-ux.js`, `product-image-editor.js`).
- **Backend seguro de empleados (`cloudflare-worker-admin-users/`):** Cloudflare Worker Free ($0/mes, compatible con Firebase Spark) para login por `usuario + contraseña` (`signInWithCustomToken`), gestión exclusiva del Propietario y cambio de contraseña de empleados (pendiente de despliegue autorizado).

## Identidad visual corporativa
- Paleta oficial: blanco puro `#ffffff`, rosa muy suave `#fff5f8` / `#fdf2f8` / `#fce7f3`, rosa corporativo `#d81b67` / `#db2777` / `#be185d`, bordes suaves `#f3e8ef` / `#fbcfe8`, tinta oscura `#1f2937` / `#241a30`.
- Estilo: **Premium Minimalista**, bordes redondeados discretos, sombras ligeras, jerarquía clara, accesibilidad por teclado y respeto por `prefers-reduced-motion`.
- Iconografía: **Lucide Icons** (SVG inline ligeros, cero dependencias externas pesadas) para nuevos controles y estados interactivos, preservando `fontawesome-store.css` en componentes existentes que lo requieren.

## Persistencia en cliente (sin claves paralelas)
- `aura_favorites`: arreglo JSON de IDs de productos guardados en favoritos.
- `aura_cart`: arreglo JSON de artículos en el carrito (`id`, `quantity`, `price`, `selectedTone`, `selectedSize`, metadatos del producto).
- Las reglas de Firestore de `orderRequests` aceptan únicamente `['id','code','name','quantity','price','selectedTone','image']` por artículo; tono y talla viajan combinados en `selectedTone` mediante `formatSelectedOption(tone, size)`.

## Flujo de ramas y despliegue
- Trabajo activo en rama `develop` (`origin/develop`).
- Rama `main` reservada intacta.
- No desplegar en Firebase sin autorización explícita.
- Validación obligatoria: `npm run build` y `npm test` (`node --test`).
