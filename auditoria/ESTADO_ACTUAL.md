# ESTADO ACTUAL — CRIS COSMÉTICS Y ACCESORIOS

- **Fecha:** 2026-12-18
- **Rama activa:** `develop` (`main` permanece intacta en `40af7d6`)
- **Estado de Firebase Hosting y servicios activos:** **PUBLICADO EN VIVO** en `https://cris-cosmeticos-accesorios.web.app` desde `develop` (`CP-22` + fix de icono único en menú móvil `eda35a6`; `CP-23` validado en `develop` y **pendiente de autorización de despliegue**; **costo $0/mes** en Firebase Spark + Cloudflare Workers Free, sin Blaze ni facturación).
- **Estado de compilación:** `npm run build` (`tailwindcss`) OK
- **Estado de pruebas:** `npm test` (`node --test`) -> **400 aprobadas, 0 fallidas, 3 omitidas** + **Emulador Firestore real (`npm run test:rules`):** **3/3 aprobadas, 0 fallidas** + **Worker en vivo (10/10 E2E aprobadas)**
- **Validación en navegador real (Chrome headless):** 6 viewports (`320, 375, 390, 768, 1024, 1440 px`) verificados para vista detallada, cierre del carrito, carrusel "Descubre productos similares" y galería unificada bidireccional (**0 superposiciones, 0 desbordamientos, 0 errores JS**).
- **Fases completadas en `develop`:**
  1. **Rediseño inteligente de la vista detallada del producto (`#productDetailModal`):**
     - Estilo Premium Minimalista (blanco, rosa muy suave, paleta oficial CRIS, bordes redondeados discretos, sombras ligeras).
     - Iconografía **Lucide Icons** (SVG inline ligeros, sin dependencias externas pesadas ni eliminar `fontawesome-store.css`).
     - Eliminación de conflictos CSS entre `public/storefront.css` y `public/home-enhancements.css`, consolidando estilos en `public/product-detail.css`.
     - Renderizado dinámico basado en datos reales (`analyzeProductDetail`): oculta selectores sin variantes, usa tarjetas compactas (1–4 variantes visuales), cuadrícula flexible (5+ variantes visuales) y chips limpios sin círculos vacíos para variantes solo texto; adapta la etiqueta (`Tono` / `Opción`) y conserva tallas con navegación por flechas de teclado.
     - Galería inteligente: oculta miniaturas, flechas y contador con 1 foto; evita reconstruir el DOM de miniaturas al cambiar dentro de la misma galería (`modalGallerySignature`); zoom con estado accesible (`aria-pressed` + `zoom-in`/`zoom-out`); visor pantalla completa navegable con flechas y teclado (`showProductViewerStep`).
     - Distribución adaptable escritorio / tablet / móvil respetando `safe-area-inset-*` y `prefers-reduced-motion`.
  2. **Corrección de favoritos y sincronización visual del carrito:**
     - Corregido el bug raíz en corazones de favoritos (antes `.fa-regular` sobrescribía `.fa-solid` y dejaba siempre el corazón vacío); ahora usa Lucide `heart` relleno en rosa corporativo (`#d81b67`) cuando está activo, actualiza `aria-pressed` y `aria-label` y sincroniza catálogo, nuevos ingresos, ofertas, relacionados y vista detallada sin redibujar el catálogo completo.
     - Función centralizada `window.syncProductCardStates()` basada en el estado real de `aura_favorites` y `aura_cart` (sin claves paralelas ni escrituras extra a Firestore).
     - Botones exteriores del carrito cambian automáticamente a `"Ya está en el carrito"` (con icono Lucide `check`) cuando el producto o al menos una combinación válida está en el carrito; el segundo clic (mouse, teclado o táctil, sin `dblclick`) abre directamente `toggleCartDrawer(true)` sin duplicar unidades.
     - Al eliminar del carrito o modificar cantidades, el botón exterior y el modal abierto se restauran/sincronizan automáticamente.
     - Inicialización de `updateCartBadge()` y `syncProductCardStates()` en `DOMContentLoaded` y sincronización entre pestañas con `storage`.
  3. **Corrección de desplazamiento y superposición en vista detallada:**
     - Eliminado `position: sticky; top: 0;` de `.cris-detail-media` (establecido `position: static`) para que la galería fluya naturalmente con la fila principal sin quedar fijada sobre descripción ni productos relacionados.
     - Declarado `grid-auto-rows: max-content; align-content: start;` en `.modal-scroll-content`.
     - Eliminado el scroll vertical interno innecesario en `.product-variant-swatches[data-variant-layout="swatch-grid"]` (`max-height: none; overflow-y: visible;`) manteniendo un único desplazamiento vertical principal.
  4. **Cierre del carrito lateral al pulsar fuera (`#cartDrawer`):**
     - Único listener `click` sobre `#cartDrawer` que invoca `toggleCartDrawer(false)` exclusivamente cuando `event.target === event.currentTarget` (fondo oscuro exterior), manteniendo el panel abierto al interactuar dentro.
     - Botón `X` conservado con `type="button"` y `aria-label="Cerrar carrito"`, soporte de cierre con `Escape` respetando diálogos superiores abiertos (`#iosInstallModal`, `#productImageViewer`), bloqueo/desbloqueo de `overflow` sin alterar `scrollY` y restauración de foco con `{ preventScroll: true }`.
  5. **Rediseño Premium de productos relacionados ("Descubre productos similares"):**
     - Encabezado con Lucide `sparkles`, título `"Descubre productos similares"`, subtítulo `"Otros artículos que también pueden interesarte"`, flechas prev/next e indicador de progreso adaptable.
     - Carrusel horizontal nativo (CSS Grid + `scroll-snap-type: x mandatory`, hasta 12 artículos sin consultas extra a Firestore ni autoplay), ocultando controles cuando todos caben.
     - Tarjetas uniformes sin disponibilidad visual (conservando validación real de stock y estado `"Agotado"`), corazones Lucide sincronizados y botón `"Agregar al carrito"` (`shopping-bag`) → `"En el carrito"` (`shopping-cart`, sin `check`, segundo clic abre carrito sin duplicar).
  6. **Galería unificada permanente con sincronización bidireccional de tonos:**
     - `buildUnifiedProductGallery(product)` construye al abrir la ficha una colección permanente con la foto principal, generales adicionales y todas las fotos reales de cada variante (deduplicadas por URL normalizada conservando asociaciones múltiples, omitiendo swatches de solo color).
     - Eliminada la sustitución destructiva de `modalImages` al seleccionar un tono: Tono → Foto navega a la primera foto del tono (o general si no tiene propia) con scroll horizontal suave en miniaturas; Foto (miniatura/flechas/swipe/visor) → Tono activa únicamente variantes inequívocas disponibles conservando talla y sin agregar al carrito.
     - Limpieza garantizada de miniaturas al cambiar de producto (`modalGallerySignature = null` + ID de producto en firma).
     - Carga bajo demanda versionada (`modalMainImageRequestId`), caché LRU decodificada (`modalDecodedImageCache`), precarga limitada a anterior y siguiente (`preloadAdjacentModalImages`), ocultación de imagen previa con indicador discreto `#productDetailImageLoader` y recuperación ante errores sin bucles ni condiciones de carrera (validado en 2, 8, 16 y 24 tonos).
  7. **Corrección del logotipo del pie de página (`#storeFooter`):**
     - Eliminados el fondo blanco, sombras/relieve, bordes redondeados, relleno y altura mínima de tarjeta en `#storeFooter .footer-logo-wrap` (`public/storefront.css`), integrando el PNG oficial transparente directamente sobre el fondo rosado sin filtros CSS ni alterar el archivo original ni las columnas del footer.
  8. **Eliminación del fondo blanco en la barra de familias (`.cris-family-shell`):**
     - Cambiado `.cris-family-shell` a `background: transparent` y `.cris-family-shell #desktopFamilyNav` a `background: transparent; border-top: 0` en `public/home-enhancements.css`, manteniendo intactos todos los botones `.family-nav-button`.
  9. **Corrección integral, unificación visual, visor ampliado seguro y aviso «Última unidad» (`CP-14`):**
     - Visor pantalla completa (`#productImageViewer`) unificado con carga versionada (`modalViewerImageRequestId`), reutilización del caché LRU compartido `modalDecodedImageCache`, loader discreto `#productImageViewerLoader`, precarga acotada (anterior/siguiente) y gestos táctiles.
     - Mapa centralizado Lucide (`LUCIDE_ICON_PATHS`, `lucideIconMarkup`, `getFamilyLucideIconName`) compartido en `public/catalog-shared.js`, coherencia total de `Cosméticos` (`sparkles`), `Accesorios` (`gem`) y `Tecnología` (`laptop`) entre encabezado, menú móvil y pie de página, y unificación del carrito (`"Agregar al carrito"` `shopping-bag` → `"En el carrito"` `shopping-cart`) en toda la tienda.
     - Logotipos automáticos de categorías canónicos por concepto (`resolveCanonicalCategoryConcept` + `getCategoryAutoLogoUri`) preservando logotipos personalizados del administrador.
     - Etiqueta discreta `"Última unidad"` (rojo seminegrita con `text-shadow` sutil, sin tarjeta ni animaciones) junto al precio cuando `getEffectiveProductStock === 1`, sincronizada con variantes.
     - Service Worker actualizado a `cris-store-shell-v6`.

  10. **Aislamiento de fotografías por producto, auditoría de imagen incorrecta y carga automática del catálogo (`CP-15`):**
      - Nombres de archivo únicos por producto/variante (`<CODIGO>_<nombre>_<token>.<ext>`) compatibles con unsigned upload de Cloudinary (`buildUniqueProductImageFilename` en `public/cloudinary-image-storage.js`) y deduplicación estrictamente acotada al mismo producto en `public/bulk-photo-import.js`.
      - Rastreo de fotos retiradas explícitamente (`getRemovedUrls()`) para impedir su reinyección desde campos antiguos al guardar en `admin-app.js`.
      - Auditoría solo lectura de 870 productos para `https://lh3.googleusercontent.com/d/1piFMo1EvU1hvLMtDI4ROY15LBO1nZyds`: 5 productos afectados (`02326`, `AC55`, `AC56`, `02688`, `01886`), 0 en logotipos/configuración; respaldo JSON completo y script controlado (`scripts/cleanup-incorrect-photo.mjs`) listos sin mutar producción.
      - Eliminado botón `#crisCatalogMore` («Mostrar más productos»); carga automática progresiva en lotes incrementales de 24 (`IntersectionObserver` + fallback pasivo por scroll + `DocumentFragment` sin reconstruir tarjetas previas ni lecturas extra de Firestore).

  11. **Perfeccionamiento de portadas, detección SHA-256 binaria y seguridad de limpieza (`CP-16`):**
      - `public/photo-reference-cleanup.js`: conservación estricta de portadas válidas existentes (Caso A), promoción controlada solo si la portada actual es la incorrecta (Caso B), limpieza quirúrgica de campos heredados (Caso C), soporte de coincidencias verificadas por SHA-256 binario (`targetMatchedUrls`), idempotencia total y protección especial para `AC55` (16 tonos válidos detectados sin auto-reasignación).
      - `scripts/cleanup-incorrect-photo.mjs`: verificación binaria SHA-256 acotada (`38/38` candidatas verificadas, `0` pendientes), respaldo histórico con sello temporal, detección de cambios concurrentes + precondición `currentDocument.updateTime` en Firestore `PATCH` y filtro por producto individual (`--product`/`--products`/`--exclude-pending-photo`), sin ejecutar `--apply`.

  12. **Rediseño responsive e inteligente de «Nuevos ingresos» (`CP-17`):**
      - Distribución adaptativa automática por cantidad y ancho real (`ResizeObserver` + cálculo exacto de desbordamiento): oculto con 0 productos, 1 tarjeta centrada sin flechas ni espacio vacío, 2–3 tarjetas centradas en escritorio/tablet y táctiles en celular, 6+ tarjetas en carrusel horizontal Premium sin límite fijo de 6 (default `24`, máx. `100`, 0 lecturas extra de Firestore).
      - Tarjetas Premium Minimalista unificadas (etiqueta «Nuevo», botón circular Lucide `heart` sincronizado sin abrir ficha, foto proporcional con lazy loading, título a 2 líneas, precio rosa + «Última unidad», botón cápsula Lucide `shopping-bag` → `shopping-cart` «En el carrito»).
      - Validado en Chrome headless en 48 escenarios (`320, 375, 390, 768, 1024, 1440 px` × `0, 1, 2, 3, 4, 6, 10, 20` artículos) con 0 errores JS y 0 desbordamientos.

  13. **Reauditoría post-intervención manual de `AC55` y bloqueo seguro por ausencia de credenciales (`CP-18`):**
      - Reauditoría solo lectura sobre 870 productos confirmó que los 5 artículos (`02326`, `AC55`, `AC56`, `02688`, `01886`) siguen con 11 referencias; `AC55` mostró edición manual (`updateTime: 2026-12-18T04:47:49.847295Z`) pero el Admin aún desplegado en producción (pre-`CP-15`) reinyectó la foto desde `previousImageUrls`. Sus 16 fotos de tonos y los logotipos oficiales siguen 100 % intactos.
      - `scripts/cleanup-incorrect-photo.mjs` actualizado con soporte oficial de `GOOGLE_APPLICATION_CREDENTIALS` y respaldos históricos locales en `auditoria/respaldos-locales/` (ignorado en `.gitignore`).
      - **Escrituras en Firestore:** **0 ejecutadas** (bloqueadas correctamente por falta de credenciales administrativas locales; `firestore.rules` sin cambios).

  14. **Rediseño completo Premium Minimalista del Administrador + Usuarios, Roles y Permisos seguros (`CP-19`):**
      - Rediseño integral del panel administrativo (`public/admin.html`, `public/admin-premium.css`, `public/admin-product-editor-ux.js`, `public/admin-users-ui.js`) con paleta blanca/rosa pastel/fucsia corporativo, barra lateral reorganizada (9 grupos con **Usuarios y permisos**), encabezado compacto con ruta y menú de cuenta, editor de productos de 6 pestañas y nueva sección **Acceso seguro** (cero cambios en la tienda pública).
      - Modelo RBAC centralizado (`public/admin-rbac.js`), login de empleados `usuario + contraseña` vía Firebase Custom Token (`public/admin-access.js`) y backend protegido $0/mes (`cloudflare-worker-admin-users/`) sin activar Blaze.
      - Reglas granulares de Firestore (`firestore.rules`, autorizadas con `firestore-rules-author`) validadas en vivo en el **Emulador de Firestore (3/3 suites aprobadas)**, incluyendo protección a nivel de campo para modo solo-stock y bloqueo total de `staffUsernames`.
      - Guía de arquitectura, costos y activación en `auditoria/ARQUITECTURA_USUARIOS_PERMISOS.md` (sin desplegar ni crear cuentas reales).

  15. **Corrección y rediseño de páginas informativas, dos locales oficiales y menú móvil (`CP-20`):**
      - Incorporados los dos enlaces oficiales de Google Maps verificados (`Local 1 · Cris Cosmetics` y `Local 2 · Cris Accesorios`) con fusión sin duplicados frente a `homeDesign.locations` (`mergeStoreLocations` en `public/store-contact.js`).
      - Unificada la identidad visual Premium Minimalista de `locales.html`, `contacto.html`, `nosotros.html` y `politicas.html` mediante `public/info-pages.css` (sin iframes abreviados de Google Maps, con encabezado/footer consistentes y checklist legal privado en `auditoria/PENDIENTES_LEGALES_PRIVACIDAD.md`).
      - Rediseñado el menú informativo móvil de `public/index.html` (`public/storefront.css`) a 4 tarjetas blancas con iconos Lucide individuales y flecha derecha, añadido «Ubicación de nuestros locales» a la columna Ayuda del footer y actualizado `public/sitemap.xml`.

  16. **Activación en producción de Usuarios/Permisos ($0) + Validación secuencial del checkout (`CP-22`):**
      - Worker `cris-admin-users` desplegado en Cloudflare Workers Free (`https://cris-admin-users.saltosdarlin09.workers.dev`) con secretos configurados vía `scripts/configure-admin-users-worker.mjs`, `OWNER_UID` verificado y `public/admin-users-config.js` conectado (10/10 pruebas E2E reales en producción aprobadas y cuenta temporal limpiada).
      - Validación obligatoria y secuencial en el checkout (`1. Nombre del cliente` → `2. Número de WhatsApp` → `3. Continuar por WhatsApp`) en frontend (`public/store-contact.js`, `public/index.html`, `public/storefront-app.js`, `public/storefront.css`), autocompletado editable en `localStorage`, registro y visualización segura en el historial de pedidos del administrador (`public/admin.html`, `public/admin-app.js`) y validación backend RE2 obligatoria en `firestore.rules`.

  17. **Auditoría técnica integral, rendimiento Lighthouse y correcciones (`CP-23`, en `develop` sin publicar):**
      - Eliminados iconos duplicados en menú móvil (`eda35a6`) y aplicados ajustes en `develop`: control antiduplicados en checkout, alerta de agotados en carrito, botón directo de WhatsApp y paginación en historial de pedidos admin, guardias RBAC consistentes en UI, caché `no-cache` en `/locales`, deduplicación CORS del logotipo (`logoBoundsInflight`), `<h1>` semántico, `aria-label` faltantes, `defer` en `home-enhancements.js` y mejora de CLS escritorio (`0.170 -> 0.069`) y TBT móvil (`280 ms -> 130 ms`).

## Pruebas nuevas agregadas
- `tests/product-detail-redesign.test.cjs`
- `tests/favorites-cart-sync.test.cjs`
- `tests/related-products-carousel.test.cjs`
- `tests/unified-gallery-sync.test.cjs`
- `tests/integral-unification-validation.test.cjs`
- `tests/photo-isolation-and-autoload.test.cjs`
- `tests/new-arrivals-adaptive.test.cjs`
- `tests/admin-rbac-and-redesign.test.cjs`
- `tests/firestore-rules-emulator-rbac.test.cjs`
- `tests/informational-pages-and-locations.test.cjs`
- `tests/checkout-customer-validation.test.cjs`
- `tests/audit-integral-cp23.test.cjs`
