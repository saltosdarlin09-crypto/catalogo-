# CHECKPOINTS — CRIS COSMÉTICS

## CP-01 — Pre-modificación (Auditoría inicial y creación de rama `develop`)
- **Fecha:** 2026-12-15 19:35 (ECT)
- **Rama:** `develop`
- **Commit base:** `65ef170` (`Unificar apple-touch-icon 180x180 y etiquetas PWA Apple en paginas secundarias`)
- **Rama `main`:** intacta en `65ef170`
- **Pruebas base:** `node --test` -> 327 pass, 0 fail, 2 skipped
- **Acciones:** Auditoría completa de `public/index.html`, `public/storefront.css`, `public/home-enhancements.css`, `public/fontawesome-store.css`, `public/storefront-app.js`, `public/product-variants.js`, `public/product-related.js`, `public/product-image-editor.js`, `public/storefront-media-fit.js`. Registro de hallazgos en `auditoria/INFORME_ERRORES.md`.

## CP-02 — Implementación completa y verificación automatizada en `develop`
- **Fecha:** 2026-12-15 19:46 (ECT)
- **Rama:** `develop` (`main` intacta en `65ef170`)
- **Archivos modificados/creados:**
  - `public/product-detail.css` (nuevo)
  - `public/home-enhancements.css` (eliminado bloque conflictivo de `#productDetailModal`)
  - `public/index.html` (vista detallada rediseñada con Lucide Icons, visor navegable y controles accesibles)
  - `public/storefront-app.js` (motor adaptable de ficha, sincronización centralizada `syncProductCardStates`, corrección de favoritos y flujo de segundo clic del carrito)
  - `public/sw.js` (caché shell `cris-store-shell-v5` con `product-detail.css`)
  - `public/tailwind.css` (compilado vía `npm run build`)
  - `tests/product-detail-redesign.test.cjs` (nuevo)
  - `tests/favorites-cart-sync.test.cjs` (nuevo)
  - `PROJECT_CONTEXT.md`, `auditoria/ESTADO_ACTUAL.md`, `auditoria/CHECKPOINTS.md`, `auditoria/INFORME_ERRORES.md`
- **Verificación ejecutada:**
  - `node --check public/storefront-app.js` -> OK
  - `npm run build` (`tailwindcss`) -> OK (112 ms)
  - `npm test` (`node --test`) -> **333 pass, 0 fail, 2 skipped**
  - Verificación visual en Chrome DevTools: no ejecutada por falta de Chrome con depuración remota activa (`DevToolsActivePort` no disponible).
- **Despliegue en Firebase:** NO ejecutado (según instrucción explícita).

## CP-03 — Pre-corrección de desplazamiento y superposición en vista detallada (`develop`)
- **Fecha:** 2026-12-15 21:10 (ECT)
- **Rama:** `develop` (`main` intacta en `65ef170`)
- **Commit base:** `e19c220` (`Redisenar vista detallada adaptable y sincronizar favoritos y carrito con Lucide Icons`)
- **Reproducción confirmada en Chrome headless:**
  - En `1440×900`, `1024×768` y `768×900`, al desplazarse hacia la mitad o final de `.modal-scroll-content`, `.cris-detail-media` permanece fija (`mediaTop: 124`, `mediaBottom: 682` en 1440px) por `position: sticky; top: 0;` mientras `.cris-detail-description` (`descTop: 22`) y `#productDetailRelated` (`relTop: 285`) suben e invaden el espacio de la galería (`overlapsDesc: true`, `overlapsRel: true`).
  - Adicionalmente, `.product-variant-swatches[data-variant-layout="swatch-grid"]` mantenía un contenedor con desplazamiento vertical interno innecesario (`max-height: 248px; overflow-y: auto;`).
- **Solución mínima planificada:**
  1. Eliminar `position: sticky; top: 0;` de `#productDetailModal .cris-detail-media` y establecer flujo natural (`position: static;`) para que la galería se desplace junto con la fila principal en escritorio, tablet y móvil.
  2. Declarar `grid-auto-rows: max-content; align-content: start;` en `#productDetailModal .modal-scroll-content` para asegurar que cada fila del Grid se dimensione por su contenido real sin solapamientos.
  3. Eliminar el scroll vertical interno innecesario en `.product-variant-swatches[data-variant-layout="swatch-grid"]` (`max-height: none; overflow-y: visible;`) para mantener un único desplazamiento vertical principal dentro del modal.
  4. Agregar pruebas de regresión de distribución/no-superposición y validar en 320, 375, 390, 768, 1024 y 1440 px en Chrome headless con capturas.

## CP-04 — Corrección de desplazamiento y superposición validada en 6 viewports (`develop`)
- **Fecha:** 2026-12-15 21:14 (ECT)
- **Rama:** `develop` (`main` intacta en `65ef170`)
- **Archivos modificados:**
  - `public/product-detail.css` (`position: static` en `.cris-detail-media`, `grid-auto-rows: max-content; align-content: start;` en `.modal-scroll-content`, eliminación de `max-height`/`overflow-y: auto` en `swatch-grid`)
  - `public/index.html` (actualización de versión de caché `product-detail.css?v=20261215b`)
  - `tests/product-detail-redesign.test.cjs` (prueba de regresión de distribución y no-superposición)
  - `PROJECT_CONTEXT.md`, `auditoria/ESTADO_ACTUAL.md`, `auditoria/CHECKPOINTS.md`, `auditoria/INFORME_ERRORES.md`
- **Verificación ejecutada:**
  - `npm run build` (`tailwindcss`) -> OK (210 ms)
  - `npm test` (`node --test`) -> **334 pass, 0 fail, 2 skipped**
  - Validación real en Chrome headless (`320, 375, 390, 768, 1024, 1440 px` × 6 escenarios: 1 foto, varias fotos, 16 tonos + descripción larga + 8 relacionados, tallas, sin descripción, sin relacionados): **36/36 aprobados (`OVERLAPS: 0`, `H_OVERFLOW: 0`, `NON_STATIC: 0`, `NESTED_SWATCH_SCROLL: 0`)**.
- **Despliegue en Firebase:** NO ejecutado.

## CP-05 — Pre-implementación de cierre del carrito al pulsar fuera (`develop`)
- **Fecha:** 2026-12-15 21:20 (ECT)
- **Rama:** `develop` (`main` intacta en `65ef170`)
- **Commit base:** `44c9f04` (`Corregir desplazamiento y superposicion de galeria con relacionados en vista detallada`)
- **Alcance:**
  - Agregar un único listener `click` sobre `#cartDrawer` para cerrar mediante `toggleCartDrawer(false)` exclusivamente cuando `event.target === event.currentTarget` (fondo oscuro exterior).
  - Soportar cierre con tecla `Escape` respetando diálogos superiores abiertos (`#iosInstallModal`, `#productImageViewer`).
  - Preservar el desplazamiento del catálogo y restaurar el foco previo con `{ preventScroll: true }` al cerrar.
  - Conservar diseño visual del carrito, productos, cantidades, precios, políticas, envío por WhatsApp y botón `X`.

## CP-06 — Cierre del carrito al pulsar fuera validado (`develop`)
- **Fecha:** 2026-12-15 21:24 (ECT)
- **Rama:** `develop` (`main` intacta en `65ef170`)
- **Archivos modificados:**
  - `public/index.html` (`type="button"` y `aria-label="Cerrar carrito"` en el botón `X` de `#cartDrawer`, sin cambios visuales)
  - `public/storefront-app.js` (listener único de fondo exterior en `#cartDrawer`, cierre con `Escape` respetando diálogos superiores, restauración de foco y preservación de scroll en `toggleCartDrawer`)
  - `tests/favorites-cart-sync.test.cjs` (prueba de regresión para cierre por fondo oscuro, botón `X`, `Escape` y restauración de foco)
  - `auditoria/ESTADO_ACTUAL.md`, `auditoria/CHECKPOINTS.md`
- **Verificación ejecutada:**
  - `node --check public/storefront-app.js` -> OK
  - `npm run build` (`tailwindcss`) -> OK (220 ms)
  - `npm test` (`node --test`) -> **335 pass, 0 fail, 2 skipped**
  - Verificación en Chrome headless (`1440×900`, `768×900`, `390×844`): clic en fondo oscuro cierra, clic en `X` cierra, `Escape` cierra, clic dentro del panel blanco / `+` / `Eliminar` / políticas mantiene abierto, productos y posición del catálogo conservados, foco restaurado.
- **Despliegue en Firebase:** NO ejecutado.

## CP-07 — Pre-rediseño Premium de productos relacionados (`develop`)
- **Fecha:** 2026-12-15 21:29 (ECT)
- **Rama:** `develop` (`main` intacta en `65ef170`)
- **Commit base:** `d74d641` (`Activar cierre del carrito lateral al pulsar fuera y con tecla Escape`)
- **Hallazgos previos:**
  - La sección `#productDetailRelated` muestra una cuadrícula estática en escritorio/tablet sin flechas ni indicador de progreso, con título `"Productos relacionados"` sin subtítulo ni icono `sparkles`.
  - Las tarjetas muestran texto visual de stock (`.related-product-stock`, p. ej. `"12 disp."`) que debe eliminarse visualmente preservando la validación real de inventario.
  - `public/product-related.js` limita el máximo a `8` (`Math.min(8, ...)`); se ampliará el tope permitido (hasta `16` manteniendo default `8`) para soportar carruseles de más de 10 artículos.
  - El estado agregado en tarjetas relacionadas usa actualmente `"Ya está en el carrito"` con `check`; se ajustará exclusivamente en tarjetas relacionadas a `"En el carrito"` con Lucide `shopping-cart` (sin icono `check`).

## CP-08 — Rediseño Premium de productos relacionados validado (`develop`)
- **Fecha:** 2026-12-15 21:35 (ECT)
- **Rama:** `develop` (`main` intacta en `65ef170`)
- **SHA inicial:** `d74d641`
- **Archivos modificados/creados:**
  - `public/index.html` (encabezado `"Descubre productos similares"` con `sparkles`, subtítulo, flechas prev/next e indicador de progreso)
  - `public/product-detail.css` (carrusel horizontal adaptable escritorio/tablet/móvil y tarjetas Premium Minimalista sin disponibilidad visual)
  - `public/product-related.js` (tope ampliado a `16` manteniendo default `8`)
  - `public/storefront-app.js` (hasta 12 relacionados, eliminación visual de stock, Lucide `shopping-cart` + `"En el carrito"`, controles/progreso nativos con `ResizeObserver` único y teclado `ArrowLeft`/`ArrowRight`)
  - `tests/related-products-carousel.test.cjs` (nuevo) y `tests/product-variant-swatches.test.cjs` (regex límite `8|12`)
  - `auditoria/DECISIONES_TECNICAS.md` (nuevo), `auditoria/ESTADO_ACTUAL.md`, `auditoria/CHECKPOINTS.md`, `auditoria/INFORME_ERRORES.md`
- **Verificación ejecutada:**
  - `node --check public/storefront-app.js` y `public/product-related.js` -> OK
  - `npm run build` (`tailwindcss`) -> OK (131 ms)
  - `npm test` (`node --test`) -> **339 pass, 0 fail, 2 skipped**
  - Chrome headless (`320, 375, 390, 768, 1024, 1440 px`): 0 relacionados (oculto), 1 relacionado (sin flechas), 12 relacionados (flechas, progreso, alturas uniformes, sin texto de stock, `"En el carrito"` con `shopping-cart` sin `check`, 2º clic abre carrito sin duplicar, tonos/tallas abren ficha, agotados bloqueados, favoritos sincronizados, 0 superposiciones, 0 desbordamiento, 0 errores JS).
- **Errores pendientes:** ninguno.
- **Despliegue en Firebase:** NO ejecutado.

## CP-09 — Pre-implementación de galería unificada permanente con sincronización bidireccional (`develop`)
- **Fecha:** 2026-12-15 21:38 (ECT)
- **Rama:** `develop` (`main` intacta en `65ef170`)
- **SHA inicial:** `ebb921b` (`Redisenar productos relacionados como carrusel horizontal Premium Minimalista`)
- **Problema confirmado:** En `public/storefront-app.js` (`openProductModal`), la galería inicia solo con `getProductImages(product)` y al elegir un tono reemplaza `modalImages = variantImages.length ? variantImages : baseModalImages`, ocultando las fotografías generales y las de las demás variantes.
- **Solución planificada:**
  1. Crear `buildUnifiedProductGallery(product)` que unifica foto principal, fotos generales adicionales y fotos reales de todas las variantes en orden original, deduplicando por URL normalizada sin perder asociaciones con variantes y sin incluir swatches de solo color.
  2. Eliminar la sustitución de `modalImages` al seleccionar un tono; en su lugar navegar a la primera foto del tono (o foto general si el tono no tiene foto propia) y desplazar suavemente el carrusel horizontal de miniaturas.
  3. Implementar sincronización bidireccional: al pulsar una miniatura o navegar con flechas/gestos hacia una foto perteneciente inequívocamente a un tono disponible, activar ese tono (precio, stock, `aria-checked`, preservando talla y sin agregar al carrito); imágenes generales o compartidas entre varias variantes no alteran arbitrariamente la selección ni habilitan variantes agotadas.
  4. Presentar las miniaturas en un carrusel horizontal compacto bajo la imagen principal en escritorio, tablet y celular.

## CP-10 — Galería unificada permanente con sincronización bidireccional validada (`develop`)
- **Fecha:** 2026-12-15 21:46 (ECT)
- **Rama:** `develop` (`main` intacta en `65ef170`)
- **SHA inicial:** `ebb921b`
- **Archivos modificados/creados:**
  - `public/storefront-app.js` (`normalizeGalleryUrlKey`, `buildUnifiedProductGallery`, `scrollThumbnailIntoHorizontalView`, actualización de `showModalImage`, `openProductModal`, `closeProductModal`, `showProductViewerStep`, flechas y swipe táctil; corrección de limpieza de miniaturas residuales al cambiar de producto)
  - `public/product-detail.css` (carrusel horizontal compacto de miniaturas bajo la imagen principal en escritorio, tablet y móvil)
  - `public/index.html` (`product-detail.css?v=20261215d`)
  - `tests/unified-gallery-sync.test.cjs` (nuevo)
  - `auditoria/CHECKPOINTS.md`, `auditoria/ESTADO_ACTUAL.md`, `auditoria/INFORME_ERRORES.md`, `auditoria/DECISIONES_TECNICAS.md`
- **Verificación ejecutada:**
  - `node --check public/storefront-app.js` -> OK
  - `npm run build` (`tailwindcss`) -> OK (135 ms)
  - `npm test` (`node --test`) -> **343 pass, 0 fail, 2 skipped**
  - Chrome headless (`1440×900`, `768×900`, `390×844`): los 20 escenarios obligatorios aprobados (1 foto, múltiples generales, 16 tonos + general = 17 imágenes, tono con 2 fotos, Tono→Foto sin reemplazar galería, Miniatura/Flechas/Swipe/Visor→Tono con precio y talla conservada, foto general sin borrar tono, duplicadas compartidas sin selección arbitraria, tono sin foto propia, tono agotado bloqueado, carrito validado, zoom/pantalla completa, cambio de producto con 0 miniaturas residuales, 0 errores JS).
- **Errores pendientes:** ninguno.
- **Despliegue en Firebase:** NO ejecutado.

## CP-11 — Eliminación del recuadro blanco y relieve del logotipo en el pie de página (`develop`)
- **Fecha:** 2026-12-15 21:55 (ECT)
- **Rama:** `develop` (`main` intacta en `65ef170`)
- **SHA inicial:** `3b35258`
- **Verificación de la imagen oficial:** `LOCAL_LOGO.png` (`1440×530`, Cloudinary) inspeccionada por píxeles en Chrome -> **PNG 100% transparente** (`82.79%` píxeles transparentes, `0%` blanco opaco). El recuadro blanco con sombra procedía exclusivamente del CSS de `#storeFooter .footer-logo-wrap` en `public/storefront.css`.
- **Archivos modificados:**
  - `public/storefront.css` (eliminado fondo blanco `rgba(255,255,255,.76/.96)`, `box-shadow`, `border-radius`, `padding` y `min-height` artificial en `#storeFooter .footer-logo-wrap`; conservadas proporciones adaptables de `#storeFooter .footer-logo-image` sin filtros CSS ni `mix-blend-mode` y sin alterar las columnas del footer)
  - `tests/store-brand-colors.test.cjs` (prueba de regresión para el logotipo del pie sin tarjeta blanca, sombras ni filtros)
  - `auditoria/CHECKPOINTS.md`, `auditoria/ESTADO_ACTUAL.md`, `auditoria/INFORME_ERRORES.md`
- **Verificación ejecutada:**
  - `npm run build` (`tailwindcss`) -> OK (124 ms)
  - `npm test` (`node --test`) -> **344 pass, 0 fail, 2 skipped**
  - Comparación visual antes/después en Chrome headless (`1440×900`, `768×900`, `390×844`): logotipo integrado directamente sobre el fondo rosado del pie, sin recuadro, relieve ni sombra, columnas Tecnología/Accesorios/Cosméticos/Ayuda/Contacto intactas, 0 desbordamiento horizontal y 0 errores JS.
- **Errores pendientes:** ninguno.
- **Despliegue en Firebase:** NO ejecutado.

## CP-12 — Galería completa con carga versionada, caché decodificada y precarga acotada (`develop`)
- **Fecha:** 2026-12-15 22:02 (ECT)
- **Rama:** `develop` (`main` intacta en `65ef170`)
- **SHA inicial:** `23cc0f0`
- **Archivos modificados:**
  - `public/index.html` (indicador discreto `#productDetailImageLoader` dentro de `.cris-detail-stage` y `product-detail.css?v=20261215e`)
  - `public/product-detail.css` (estado `.is-loading` para ocultar la imagen anterior durante la carga y spinner discreto `.cris-stage-loader`/`.cris-stage-spinner` respetando `prefers-reduced-motion`)
  - `public/storefront-app.js` (`modalMainImageRequestId`, `modalViewerImageRequestId`, caché LRU decodificada `modalDecodedImageCache`, dedupe de descargas en curso `modalInflightImageLoads`, `loadAndDecodeDetailImage`, `preloadAdjacentModalImages` limitado a anterior/siguiente, ocultación de imagen anterior + indicador discreto, descarte de cargas obsoletas y recuperación de errores sin bucles ni bloqueos)
  - `tests/unified-gallery-sync.test.cjs` (prueba de regresión para 2, 8, 16 y 24 tonos, control de versión, precarga limitada e indicador de carga)
  - `auditoria/CHECKPOINTS.md`, `auditoria/ESTADO_ACTUAL.md`, `auditoria/DECISIONES_TECNICAS.md`
- **Verificación ejecutada:**
  - `node --check public/storefront-app.js` -> OK
  - `npm run build` (`tailwindcss`) -> OK (132 ms)
  - `npm test` (`node --test`) -> **345 pass, 0 fail, 2 skipped**
  - Chrome headless con instrumentación de red: validados productos de **2, 8, 16 y 24 tonos** (máx. 3 imágenes grandes al abrir, sin descargar las 24 simultáneamente), conexión lenta + condición de carrera desordenada (Tono 05 lento no sobrescribe a Tono 12 rápido), caché caliente (`0` peticiones extra e inmediato sin spinner), 10 clics rápidos seguidos sincronizados en Tono 15, y error HTTP 500 recuperado sin bucles ni bloqueo ni foto obsoleta (`0` errores JS).
- **Errores pendientes:** ninguno.
- **Despliegue en Firebase:** NO ejecutado.

## CP-13 — Eliminación del fondo blanco en la barra de familias (`develop`)
- **Fecha:** 2026-12-15 22:08 (ECT)
- **Rama:** `develop` (`main` intacta en `65ef170`)
- **SHA inicial:** `1f43594`
- **Archivos modificados:**
  - `public/home-enhancements.css` (`.cris-family-shell` cambiado de `background:#fff` a `background:transparent` y `.cris-family-shell #desktopFamilyNav` con `background:transparent;border-top:0`, sin tocar los botones `.family-nav-button`)
  - `tests/store-brand-colors.test.cjs` (prueba de regresión para la barra de familias transparente con botones intactos)
  - `auditoria/CHECKPOINTS.md`, `auditoria/ESTADO_ACTUAL.md`
- **Verificación ejecutada:**
  - `npm test` (`node --test`) -> **346 pass, 0 fail, 2 skipped**
  - Comparación visual antes/después en Chrome headless (`1440×900`, `390×844`): fondo blanco y línea superior eliminados (`shellBg: rgba(0, 0, 0, 0)`, `navBorderTop: 0px`), botones de familias intactos, 0 errores JS.
- **Errores pendientes:** ninguno.
- **Despliegue en Firebase:** NO ejecutado.

## CP-14 — Corrección integral, unificación visual, visor seguro y «Última unidad» (`develop`)
- **Fecha:** 2026-12-15 23:05 (ECT)
- **Rama:** `develop` (`main` intacta en `65ef170`)
- **SHA inicial:** `65343a1`
- **Errores corregidos:**
  - Visor pantalla completa (`#productImageViewer`) sin carga versionada ni indicador discreto ni protección contra respuestas tardías (`syncProductImageViewerUi`, `openProductImageViewer`, `closeProductImageViewer`).
  - Inconsistencia de botones añadidos al carrito (`"Ya está en el carrito"` con `check` en catálogo/portada vs `"En el carrito"` con `shopping-cart` en relacionados).
  - Inconsistencia de símbolos entre navegación principal, menú móvil y pie de página (`Cosméticos`, `Accesorios`, `Tecnología`) y duplicación de `LUCIDE_ICON_PATHS`.
  - Colisiones y variación de paleta por familia en `getCategoryAutoLogoUri(label, family)` (p. ej. `Calzado / sandalias` recibía diamante y `Hogar inteligente` recibía audífonos).
- **Mejoras implementadas:**
  - Carga versionada y segura en `#productImageViewer` compartiendo el mismo caché LRU `modalDecodedImageCache` + `modalInflightImageLoads`, loader discreto `#productImageViewerLoader`, precarga limitada a anterior/siguiente y gestos táctiles.
  - Mapa centralizado `LUCIDE_ICON_PATHS`, `lucideIconMarkup()` y `getFamilyLucideIconName()` en `public/catalog-shared.js`, aplicado a tienda pública (encabezado, menú móvil, tarjetas, favoritos, carrito, vista detallada, pie de página) y controles clave del panel administrativo, conservando iconos de marcas externas (WhatsApp/Instagram/TikTok) y el logotipo del footer sin fondo blanco.
  - Unificación total del carrito: `"Agregar al carrito"` (`shopping-bag`) → `"En el carrito"` (`shopping-cart`) en todas las tarjetas exteriores y favoritos; segundo clic abre el carrito sin duplicar.
  - Identidad canónica de categorías (`resolveCanonicalCategoryConcept` + `getCategoryAutoLogoUri`) con conservación prioritaria de logotipos personalizados del admin.
  - Aviso discreto `"Última unidad"` (rojo `#dc2626`, seminegrita, `text-shadow` sutil, sin tarjeta/fondo/borde/animación/iconos) junto al precio cuando `getEffectiveProductStock === 1`, recalculado en tiempo real al cambiar tono.
  - Caché del Service Worker actualizada a `cris-store-shell-v6` (red-primero, sin cachear fotos originales de Cloudinary).
- **Archivos modificados/creados:** `public/catalog-shared.js`, `public/storefront-app.js`, `public/index.html`, `public/product-detail.css`, `public/admin.html`, `public/admin-app.js`, `public/admin-settings.css`, `public/sw.js`, `tests/integral-unification-validation.test.cjs` (nuevo), `tests/favorites-cart-sync.test.cjs`, `tests/related-products-carousel.test.cjs`, `tests/unified-gallery-sync.test.cjs`, `tests/new-30-days-visual.test.cjs`, `tests/icon-subset.test.cjs`, `PROJECT_CONTEXT.md`, `auditoria/CHECKPOINTS.md`, `auditoria/ESTADO_ACTUAL.md`, `auditoria/INFORME_ERRORES.md`, `auditoria/DECISIONES_TECNICAS.md`.
- **Pruebas aprobadas:** `node --check` en los 4 JS modificados OK; `npm run build` (`tailwindcss`) OK; `npm test` -> **351 aprobadas, 0 fallidas**; Chrome headless en 6 viewports (`320, 375, 390, 768, 1024, 1440 px`) con 0 desbordamientos, 0 superposiciones y 0 errores JS.
- **Pruebas omitidas:** **2 omitidas** (pruebas de reglas dependientes del emulador local de Firestore no iniciado en este entorno).
- **Riesgos / pendientes:** Ningún fallo en tienda ni pruebas unitarias; las 2 pruebas de emulador Firestore quedan registradas como omitidas (no aprobadas).
- **Despliegue en Firebase:** NO ejecutado.

## CP-15 — Aislamiento de fotografías por producto, auditoría/respaldo de imagen incorrecta y carga automática del catálogo (`develop`)
- **Fecha:** 2026-12-17 23:35 (ECT)
- **Rama:** `develop` (`main` intacta en `40af7d6`)
- **SHA inicial:** `9c858bf` (posterior a `40af7d6`)
- **Errores corregidos:**
  1. **Colisión/mezcla de fotografías al subir nombres repetidos o contenido idéntico:**
     - Confirmado en URLs reales de Firestore que el preset unsigned `Catalogo locales` de Cloudinary usa el nombre del archivo como `public_id` (`catalog/products/<nombre>`) sin sufijo aleatorio; subir `imagen1.jpg` en otro producto sobrescribía/colisionaba en Cloudinary.
     - `public/bulk-photo-import.js` deduplicaba por SHA-256 globalmente entre todos los productos (`existingAssetsByHash`, `sessionAssetsByHash`, `getUploadGroups`), compartiendo el mismo activo Cloudinary entre productos distintos y activando conflictos con `suppressSharedProductPhotos()`.
     - `public/admin-app.js` (`handleProductSubmit`) reinyectaba automáticamente cualquier imagen retirada desde `previousImageUrls` / campos antiguos al editar y guardar un producto.
  2. **Botón obsoleto `#crisCatalogMore` («Mostrar más productos»):** sustituido por carga automática incremental en lotes de 24 sin reconstruir tarjetas previas.
- **Mejoras implementadas:**
  - `public/cloudinary-image-storage.js`: `buildUniqueProductImageFilename()` genera nombres únicos `<CODIGO>_<nombre_normalizado>_<token>.<ext>` (ej. `AC55_imagen1_a81f2c.jpg`) compatibles con el flujo unsigned sin credenciales privadas ni parámetros prohibidos (`public_id`), aplicado a galería principal, adicionales, variantes, muestras de tonos y carga masiva.
  - `public/bulk-photo-import.js`: deduplicación estrictamente acotada por producto (`${productId}:${hash}`); cada producto sube su propio activo independiente aunque tenga nombre o bytes idénticos.
  - `public/product-image-editor.js` + `public/admin-app.js`: rastreo de URLs retiradas explícitamente (`getRemovedUrls()`) para impedir que campos antiguos vuelvan a introducir imágenes eliminadas al guardar.
  - `public/photo-reference-cleanup.js` + `scripts/cleanup-incorrect-photo.mjs` + `auditoria/respaldo-imagen-1piFMo1EvU1hvLMtDI4ROY15LBO1nZyds.json` + `auditoria/REPORTE_IMAGEN_INCORRECTA.md`: auditoría solo lectura de los 870 productos reales en Firestore (5 productos afectados: `02326`, `AC55`, `AC56`, `02688`, `01886`; 0 afectaciones en logotipos/header/footer/configuración), respaldo completo y procedimiento controlado con confirmación explícita (sin mutaciones ejecutadas en producción).
  - `public/index.html`, `public/storefront-app.js`, `public/home-enhancements.css`: eliminado `#crisCatalogMore`, añadido centinela `#crisCatalogSentinel` + indicador discreto `#crisCatalogAutoLoader`, `IntersectionObserver` (`rootMargin: 420px`) + alternativa pasiva por scroll sin botones, inserción incremental por `DocumentFragment` (`appendCatalogBatch`) sin reconstruir nodos anteriores ni lecturas extra a Firestore, control de generación (`catalogRenderGeneration`) y anti-reentrada (`catalogBatchLoading`).
- **Archivos modificados/creados:** `public/cloudinary-image-storage.js`, `public/bulk-photo-import.js`, `public/product-variants.js`, `public/product-image-editor.js`, `public/admin-app.js`, `public/photo-reference-cleanup.js` (nuevo), `scripts/cleanup-incorrect-photo.mjs` (nuevo), `public/index.html`, `public/storefront-app.js`, `public/home-enhancements.css`, `public/tailwind.css`, `tests/photo-isolation-and-autoload.test.cjs` (nuevo), `tests/catalog-performance.test.cjs`, `tests/pwa-and-ux.test.cjs`, `tests/product-variant-swatches.test.cjs`, `tests/variant-photo-ux.test.cjs`, `tests/global-search-brand-swatch.test.cjs`, `auditoria/respaldo-imagen-1piFMo1EvU1hvLMtDI4ROY15LBO1nZyds.json` (nuevo), `auditoria/REPORTE_IMAGEN_INCORRECTA.md` (nuevo), `auditoria/CHECKPOINTS.md`, `auditoria/ESTADO_ACTUAL.md`, `auditoria/INFORME_ERRORES.md`, `auditoria/DECISIONES_TECNICAS.md`, `PROJECT_CONTEXT.md`.
- **Verificación ejecutada:** `node --check` en los 8 archivos JS modificados/creados OK; `npm run build` (`tailwindcss`) OK; `npm test` (`node --test`) -> **366 aprobadas, 0 fallidas, 2 omitidas** (emulador Firestore).
- **Despliegue en Firebase:** NO ejecutado.
- **Limpieza irreversible en Firestore:** NO ejecutada (respaldo y reporte listos esperando confirmación explícita del administrador).

## CP-16 — Perfeccionamiento de conservación de portadas, detección SHA-256 binaria acotada y seguridad de limpieza (`develop`)
- **Fecha:** 2026-12-17 23:45 (ECT)
- **Rama:** `develop` (`main` intacta en `40af7d6`)
- **SHA inicial:** `39ccc43` (`39ccc4382f1424886dd783bfe03b9c26ddf7cc3e`)
- **Errores corregidos:**
  1. `public/photo-reference-cleanup.js` (`buildCleanedProductPhotoPatch`): antes seleccionaba `cleanedImages[0]` como portada incluso cuando la portada actual `product.image` era válida. Ahora conserva intacta la portada válida existente (Caso A), solo promueve la primera foto general válida cuando la portada actual es la incorrecta (Caso B) y limpia únicamente referencias malas en campos heredados sin tocar datos válidos (Caso C).
  2. Protección especial para `AC55` (`SANDALIAS 22000`): reauditado en tiempo real; su galería general solo tiene la foto incorrecta, pero posee **16 fotos válidas de tonos (`01`–`16`)**. Marcado como `pendingCorrectPhoto: true` sin auto-reasignar tonos ni bloquear la limpieza individual de `02326`, `AC56`, `02688` y `01886`.
- **Mejoras de seguridad y detección:**
  - `public/photo-reference-cleanup.js`: soporte de `targetMatchedUrls` (coincidencias verificadas por SHA-256 binario), preservación de portadas de variantes válidas, `collectProductPhotoUrls()`, idempotencia garantizada (`changed: false` en segunda ejecución) y cero alteraciones en precios, stock, nombres, códigos o tallas.
  - `scripts/cleanup-incorrect-photo.mjs`: verificación binaria SHA-256 acotada (`MAX_BINARY_DOWNLOADS = 60`, `MAX_BINARY_BYTES = 5 MB`, concurrencia `4`, timeout `8000 ms`, clasificación explícita `pending_verification`), respaldo histórico con sello temporal previo a `--apply`, detección de modificaciones concurrentes + precondición `currentDocument.updateTime` en cada `PATCH`, ejecución selectiva `--product=` / `--products=` / `--exclude-pending-photo`, sin borrados en Cloudinary, sin tocar `catalogConfig`/`configuracion` ni registrar tokens.
  - Reauditoría solo lectura ejecutada: **870 productos escaneados**, `38/38` URLs candidatas comprobadas por SHA-256 binario (**1 coincidencia**, **37 distintas**, **0 pendientes de verificación**), los mismos **5 productos afectados** (`02326`, `AC55`, `AC56`, `02688`, `01886`) y **0 en logotipos/configuración**.
- **Archivos modificados:** `public/photo-reference-cleanup.js`, `scripts/cleanup-incorrect-photo.mjs`, `tests/photo-isolation-and-autoload.test.cjs`, `auditoria/respaldo-imagen-1piFMo1EvU1hvLMtDI4ROY15LBO1nZyds.json`, `auditoria/REPORTE_IMAGEN_INCORRECTA.md`, `auditoria/CHECKPOINTS.md`, `auditoria/ESTADO_ACTUAL.md`, `auditoria/INFORME_ERRORES.md`, `auditoria/DECISIONES_TECNICAS.md`.
- **Verificación ejecutada:** `node --check` OK; `npm run build` (`tailwindcss`) OK; `npm test` (`node --test`) -> **369 aprobadas, 0 fallidas, 2 omitidas** (emulador Firestore).
- **Despliegue en Firebase / `--apply` en Firestore:** NO ejecutados.

## CP-17 — Rediseño responsive e inteligente de «Nuevos ingresos» (`develop`)
- **Fecha:** 2026-12-17 23:54 (ECT)
- **Rama:** `develop` (`main` intacta en `40af7d6`)
- **SHA inicial:** `7b8357b`
- **Problema visual anterior:**
  - `#newArrivalsTrack` usaba `justify-content: flex-start` siempre, dejando 1 sola tarjeta pegada al extremo izquierdo con un gran espacio rosado vacío en escritorio/tablet.
  - `CrisHome.carousel` mostraba las flechas `#newArrivalsPrevious`/`#newArrivalsNext` incluso cuando solo existía 1, 2 o 3 productos sin desbordamiento horizontal, con iconos FontAwesome en lugar de Lucide.
  - `.cris-home-card` presentaba proporciones reducidas (`140–190px`, imagen `125px`), botón de favoritos ovalado, sin `line-clamp` en el título y `arrivalsLimit` por defecto en `8`.
- **Corrección realizada:**
  - `public/index.html`: cabecera limpia `.cris-arrivals-header` («Nuevos ingresos» + «Ver todos →» conservado), atributos adaptativos (`data-arrivals-count`, `data-arrivals-mode`, `data-arrivals-overflow`) y flechas Lucide `chevron-left`/`chevron-right` ocultas por defecto.
  - `public/home-enhancements.css`: estilo Premium Minimalista acotado exclusivamente a `#newArrivalsSection` (sin tocar encabezado, banners, categorías, ofertas, catálogo ni footer): 1 producto centrado sin estirarse; 2–3 productos centrados cuando caben y con carrusel táctil en pantallas angostas; 6+ productos en carrusel horizontal suave con alturas uniformes, etiqueta «Nuevo», botón circular Lucide `heart`, nombre a 2 líneas con altura reservada, precio rosa corporativo + «Última unidad» y botón cápsula Lucide `shopping-bag` → `shopping-cart` («En el carrito»).
  - `public/storefront-app.js`: `homeCard()` actualizado con contenedor `.cris-home-card-media` (`width/height=640`, lazy loading a partir de la 5.ª tarjeta), `stopPropagation()` en favoritos y carrito, `.cris-home-card-footer` alineado al fondo; `syncNewArrivalsAdaptiveLayout()` + `ResizeObserver` único (con limpieza en `pagehide` y fallback `resize`) calculando desbordamiento real por ancho de tarjetas + separación para centrar u ocultar flechas automáticamente.
  - `public/home-enhancements.js`: ampliado `arrivalsLimit` por defecto de `8` a `24` (máx. `100`) para incorporar nuevos artículos progresivamente sin tope fijo de 6.
- **Archivos modificados/creados:** `public/index.html`, `public/home-enhancements.css`, `public/home-enhancements.js`, `public/storefront-app.js`, `public/tailwind.css`, `tests/new-arrivals-adaptive.test.cjs` (nuevo), `auditoria/CHECKPOINTS.md`, `auditoria/ESTADO_ACTUAL.md`, `auditoria/INFORME_ERRORES.md`, `auditoria/DECISIONES_TECNICAS.md`.
- **Validación ejecutada:**
  - `node --check` en `public/home-enhancements.js` y `public/storefront-app.js`: OK.
  - `npm run build` (`tailwindcss`): OK.
  - `npm test` (`node --test`): **371 aprobadas, 0 fallidas, 2 omitidas** (emulador Firestore).
  - **Chrome headless real (48/48 escenarios aprobados, 0 fallos, 0 errores JS):** viewports `320, 375, 390, 768, 1024, 1440 px` × `0, 1, 2, 3, 4, 6, 10, 20` productos nuevos + capturas verificadas de 1, 3 y 6 productos en `1440px` y `390px` + sincronización interactiva comprobada de favoritos (corazón relleno sincronizado con catálogo sin abrir ficha) y carrito (1er clic → «En el carrito», 2.º clic → abre carrito sin duplicar unidades).
- **Despliegue en Firebase:** NO ejecutado.

## CP-18 — Reauditoría post-intervención manual de AC55, respaldo histórico local y verificación de credenciales (`develop`)
- **Fecha:** 2026-12-17 23:58 (ECT)
- **Rama:** `develop` (`main` intacta en `40af7d6`)
- **SHA inicial:** `1a45fe6`
- **Reauditoría real en vivo de Firestore (solo lectura, 870 productos):**
  - `38 / 38` URLs candidatas verificadas por SHA-256 binario (`1` coincidencia exacta, `37` distintas, `0` pendientes de verificación, `0` coincidencias en `catalogConfig`/`configuracion`/logotipos oficiales).
  - **5 productos todavía contienen la fotografía incorrecta** (`02326`, `AC55`, `AC56`, `02688`, `01886`; 11 referencias totales).
  - **Hallazgo confirmado en `AC55` (`7c2JBfbPUb5GJnlb4Iyd`):** `updateTime` cambió a `2026-12-18T04:47:49.847295Z` (confirma que el administrador sí intentó quitarla manualmente), pero la versión actualmente desplegada en Firebase Hosting es anterior a `CP-15` y reinyectó automáticamente `image`, `images[0]` e `imageAssets[0].url` desde `previousImageUrls`. Sus **16 fotos válidas de tonos** permanecen 100 % intactas y limpias.
- **Estado de escrituras en Firestore (`--apply`):**
  - **0 escrituras ejecutadas.** Detenido limpiamente conforme a las reglas de seguridad porque no existen credenciales administrativas legítimas en el entorno local (`FIREBASE_AUTH_TOKEN`, `FIREBASE_TOKEN` y `GOOGLE_APPLICATION_CREDENTIALS` ausentes; `gcloud` no instalado; `firebase-tools` no expone actualización parcial de documentos). No se modificó `firestore.rules` ni se solicitó pegar tokens en el chat.
- **Mejoras aplicadas al código/herramienta (`develop`):**
  - `.gitignore`: agregado `auditoria/respaldos-locales/` para conservar respaldos históricos locales con fecha/hora sin sobrescribir copias previas ni publicar datos completos del catálogo en GitHub.
  - `scripts/cleanup-incorrect-photo.mjs`: guarda siempre copia histórica local en `auditoria/respaldos-locales/` y agrega soporte estándar de `GOOGLE_APPLICATION_CREDENTIALS` (cuenta de servicio OAuth2 RS256 nativa sin dependencias externas ni impresión de secretos) junto con `FIREBASE_AUTH_TOKEN`.
- **Respaldo histórico local generado:** `auditoria/respaldos-locales/respaldo-imagen-1piFMo1EvU1hvLMtDI4ROY15LBO1nZyds-2026-12-18T04-57-47-461Z.json`.
- **Verificación ejecutada:** `node --check scripts/cleanup-incorrect-photo.mjs` OK; `npm run build` (`tailwindcss`) OK; `npm test` (`node --test`) -> **371 aprobadas, 0 fallidas, 2 omitidas** (emulador Firestore).
- **Despliegue en Firebase / escrituras en Firestore:** NO ejecutados.

## CP-19 — Rediseño Premium Minimalista del Administrador + Usuarios, Roles y Permisos Seguros (`develop`)
- **Fecha:** 2026-12-18
- **Rama:** `develop` (`main` intacta en `40af7d6`)
- **SHA inicial:** `18b893c`
- **Alcance exclusivo:** panel administrativo (`public/admin.html`, CSS/JS del admin, `firestore.rules` y `cloudflare-worker-admin-users/`). **Cero cambios en la tienda pública (`public/index.html`, `storefront-*`, `home-enhancements.*`, `product-detail.css`).**
- **Parte A — Rediseño Visual Premium Minimalista:**
  - Nueva capa visual unificada `public/admin-premium.css` (fondo blanco limpio, superficies rosa pastel `#fff5f9`/`#fce7f1`, fucsia corporativo `#d81b67`, texto gris oscuro legible, sombras discretas, iconografía Lucide consistente, sin bloques fucsias oscuros ni degradados agresivos).
  - Barra lateral reorganizada (9 grupos incluyendo **Usuarios y permisos**), colapsable en escritorio y deslizable en móvil, con visibilidad dinámica según permisos efectivos.
  - Encabezado superior compacto con título, ruta de navegación (`breadcrumb`), buscador administrativo, enlace a la tienda y menú de cuenta conectada (avatar, nombre, rol, Acceso seguro y Cerrar sesión).
  - Editor de productos organizado en **6 pestañas** (`Información general`, `Precios`, `Inventario`, `Fotografías`, `Variantes y tonos`, `Configuración adicional`) + `Vista previa`, conservando todos los campos, borradores locales, Cloudinary, aislamiento de fotos (`CP-15`) y carga masiva.
  - Pantalla de inicio de sesión (`#adminLoginDialog`) y sección **Configuración → Acceso seguro** rediseñadas en blanco y rosa pastel (con vista específica para Propietario y formulario real de cambio de contraseña para empleados).
- **Parte B — Sistema Seguro de Propietario, Empleados, Roles y Permisos:**
  - Modelo RBAC centralizado `public/admin-rbac.js` con 9 módulos, 6 plantillas de rol (`Propietario`, `Administrador operativo`, `Editor de catálogo`, `Inventario`, `Ventas`, `Personalizado`), validación de nombres de usuario + bloqueo de nombres reservados (`root`, `system`, `admin`, `owner`, `propietario`, etc.), política de contraseñas y modo solo-inventario.
  - Backend protegido `cloudflare-worker-admin-users/` ($0/mes sobre Firebase Spark + Cloudflare Workers Free, sin activar Blaze): login `POST /auth/username-login` con rate limiting, error genérico anti-enumeración y emisión de Firebase Custom Token oficial (`signInWithCustomToken`); CRUD/revocación/desactivación exclusivos del Propietario; cambio de contraseña propio `POST /staff/me/password`.
  - Módulo UI `public/admin-users-ui.js` (tabla de empleados, creación de usuarios, tarjetas de roles, matriz interactiva responsive escritorio/móvil y aviso honesto cuando el Worker aún no está activado — nunca simula guardados).
  - Reglas de Firestore actualizadas mediante especialista (`firestore-rules-author`): `isOwner()` protegido, `isActiveStaff()`, `staffCan(module, action)` prohibiendo `users`, `isStockOnlyProductUpdate()` a nivel de campo en `products`, `staffProfiles` de solo lectura propia y `staffUsernames` totalmente cerrado a navegadores (`allow read, write: if false`).
- **Validación ejecutada:**
  - `node --check` en todos los módulos nuevos/editados + Worker: **OK**.
  - `npm run build` (`tailwindcss`): **OK**.
  - `npm test` (`node --test`): **381 aprobadas, 0 fallidas, 3 omitidas** (las 3 del emulador ejecutadas por separado).
  - **Emulador real de Firestore (`firebase-tools@14 emulators:exec --only firestore` en puerto `8085`):** **3/3 suites aprobadas, 0 fallidas, 0 omitidas** (`firestore-rules-emulator.test.cjs`, `firestore-rules-emulator-extended.test.cjs`, `firestore-rules-emulator-rbac.test.cjs`).
  - **Chrome headless real:** inspección visual de login, dashboard, editor de 6 pestañas, Usuarios y permisos (incluyendo matriz responsive) y Acceso seguro en escritorio, tablet y móvil.
- **Documentación creada/actualizada:** `auditoria/ARQUITECTURA_USUARIOS_PERMISOS.md`, `PROJECT_CONTEXT.md`, `auditoria/CHECKPOINTS.md`, `auditoria/ESTADO_ACTUAL.md`, `auditoria/INFORME_ERRORES.md`, `auditoria/DECISIONES_TECNICAS.md`.
- **Pendiente de autorización explícita del propietario:** despliegue de Firebase Hosting, despliegue de `firestore.rules`, despliegue de `cloudflare-worker-admin-users` y creación de cuentas reales de empleados.

## CP-20 — Corrección y Rediseño de Páginas Informativas, Ubicación de Dos Locales y Menú Móvil (`develop`)
- **Fecha:** 2026-12-18
- **Rama:** `develop` (`main` intacta en `40af7d6`)
- **SHA inicial:** `8692012`
- **Ubicaciones oficiales verificadas (Google Maps HTTP 302):**
  - **Local 1 (`Cris Cosmetics`):** `https://maps.app.goo.gl/rEkGrsqE12Lbjcky6`
  - **Local 2 (`Cris Accesorios`):** `https://maps.app.goo.gl/yWzAgPygqB73odz69`
  - Sin inventar calles, horarios ni teléfonos no configurados; fusiona dinámicamente `homeDesign.locations` de Firestore mediante `mergeStoreLocations()` en `public/store-contact.js` sin duplicar locales equivalentes ni añadir lecturas extra.
- **Unificación visual Premium Minimalista:**
  - Nueva hoja compartida `public/info-pages.css` (encabezado sticky unificado con logo oficial, tarjetas blancas con bordes rosados suaves, botones fucsia corporativo `#d81b67`, iconos Lucide SVG y pie de página coherente en las 4 páginas).
  - `public/locales.html` y `public/locales.js`: dos tarjetas principales independientes (`Local 1 · Cris Cosmetics` y `Local 2 · Cris Accesorios`) con botón individual «Cómo llegar», soporte dinámico para dirección, horario, fotos y redes desde Firestore, sin depender de iframes abreviados.
  - `public/contacto.html` e `public/informational-page.js`: eliminado el iframe único genérico; muestra ambos locales con botones «Cómo llegar», enlace a `./locales.html`, teléfonos deduplicados, horarios, WhatsApp y redes sociales dinámicas; corregido el bug donde `#storeAddress` borraba su icono interno y limpiados listeners `onSnapshot` en `pagehide`.
  - `public/nosotros.html`: organizado en Presentación (descripción real del admin), Nuestra misión, Cosméticos, Accesorios, Tecnología, Atención al cliente y Nuestros locales, con botones «Explorar productos», «Nuestros locales» y «Contáctanos», sin datos históricos ficticios.
  - `public/politicas.html`: auditado respecto al funcionamiento real de la tienda y principios de la normativa ecuatoriana (LOPDP), sin marcadores vacíos ni afirmaciones falsas de cumplimiento integral; listado privado de pendientes jurídicos creado en `auditoria/PENDIENTES_LEGALES_PRIVACIDAD.md`.
- **Menú informativo móvil, pie de página y SEO:**
  - `public/index.html` y `public/storefront.css`: menú informativo móvil modernizado a 4 tarjetas blancas compactas con bordes rosados suaves, iconos Lucide individuales (`store`, `phone`, `map-pin`, `shield-check`), flecha derecha discreta y eliminación de `.mobile-secondary-link::before`.
  - Pie de página principal (`#storeFooter`): añadido `#footerLocationsLink` («Ubicación de nuestros locales») en la columna Ayuda conservando intactas todas las demás columnas.
  - `public/sitemap.xml`: actualizado `<lastmod>` a `2026-12-18` para las páginas modificadas; metadatos canonical/OG/Twitter/PWA verificados.
- **Validación ejecutada:**
  - `node --check` en `public/store-contact.js`, `public/informational-page.js`, `public/locales.js`: **OK**.
  - `npm run build` (`tailwindcss`): **OK**.
  - `npm test` (`node --test`) incluyendo `tests/informational-pages-and-locations.test.cjs`: **387 aprobadas, 0 fallidas, 3 omitidas** (emulador Firestore ya verificado 3/3 en `CP-19`, sin cambios en `firestore.rules`).
  - **Chrome headless real:** capturas visuales verificadas en `locales.html` (1440px y móvil), `contacto.html`, `nosotros.html` y `politicas.html` (0 errores JS, 0 desbordamientos).
- **Despliegue en Firebase / cambios en Firestore:** NO ejecutados.

## CP-21 — Publicación Autorizada en Firebase Hosting y Revisión Integral en Vivo (`develop`)
- **Fecha:** 2026-12-18
- **Rama publicada:** `develop` (`7721ae8685b89d3583adf61ea03bc1e8699dc6af`; `main` intacta en `40af7d69b5fdef6545de7aa3d0d90ce9c11110db`)
- **Proyecto Firebase:** `cris-cosmeticos-accesorios` (`532506692798`)
- **URL publicada:** `https://cris-cosmeticos-accesorios.web.app`
- **Comando ejecutado:** `npx --yes firebase-tools@14 deploy --only hosting --project cris-cosmeticos-accesorios --non-interactive` (`62` archivos subidos y liberados).
- **Alcance estricto respetado:** **solo Firebase Hosting** (NO se desplegaron `firestore.rules`, índices, Cloud Functions ni Cloudflare Workers; NO se crearon cuentas reales ni se escribió en Firestore).
- **Verificación previa al despliegue:**
  - `git status` limpio y sincronizado con `origin/develop` (`7721ae8`).
  - `npm ci` + `npm run build` (`tailwindcss`) + `npm test` (`node --test`): **387 aprobadas, 0 fallidas**.
  - Emulador real de Firestore (`firebase-tools@14` en puerto `8085`, `npm run test:rules`): **3/3 suites aprobadas, 0 fallidas, 0 omitidas**.
- **Revisión integral en vivo sobre `https://cris-cosmeticos-accesorios.web.app` (Chrome headless CDP, solo lectura):**
  - **Errores de consola JS / excepciones:** `0` errores (`consoleErrors: []`, `pageErrors: []`).
  - **Desbordamiento horizontal (`overflowX`):** `false` en todas las vistas auditadas (`1440px` y móvil `390px`).
  - **Inicio y catálogo:** logotipo oficial, banner principal, barra de familias transparente (`rgba(0, 0, 0, 0)`), marcas, «Nuevos ingresos» adaptativo, footer con logotipo sin recuadro blanco (`rgba(0, 0, 0, 0)`) y enlace «Ubicación de nuestros locales» en Ayuda, `54` productos visibles cargados desde Firestore, botón `#crisCatalogMore` eliminado y centinela `#crisCatalogSentinel` activo.
  - **Ficha detallada, galería, favoritos y carrito:** probado en vivo con `LABIAL LOCKED MATTE ITALIA DELUXE` (`8` tonos, `15` miniaturas unificadas, `mediaPosition: static`, zoom accesible, `12` tarjetas relacionadas sin stock visual, favoritos sincronizados y carrito con apertura/cierre por fondo oscuro, limpiando estado local tras la prueba).
  - **Menú móvil (`390px`):** 4 tarjetas blancas compactas con 4 iconos Lucide individuales y 4 flechas derechas.
  - **Páginas informativas (`/locales`, `/contacto`, `/nosotros`, `/politicas`):** diseño Premium Minimalista unificado, ambos enlaces oficiales de Google Maps (`Cris Cosmetics` y `Cris Accesorios`) + horarios reales cargados desde Firestore (`Lunes a Sábado: 9:00h a 20:00h Domingo: 10:00h a 18:00h`), WhatsApp `593990244939`, 4 redes sociales, 0 iframes y 6 bloques limpios en políticas.
  - **Administrador (`/admin`):** nuevo diálogo Premium Minimalista blanco/rosa cargado, `data-admin-locked="true"`, `adminView.inert === true`, botón Google + soporte «Usuario o correo electrónico», `admin-premium.css` activo y módulo de empleados indicando «Pendiente de activación» hasta desplegar su backend.
- **Procedimiento de reversión inmediata de Hosting (en caso de necesitar volver a la versión anterior):**
  1. Abrir Firebase Console → `cris-cosmeticos-accesorios` → **Hosting** → **Historial de lanzamientos**.
  2. Seleccionar la versión inmediatamente anterior al lanzamiento de `CP-21` y pulsar **Revertir** (restaura la versión previa en segundos sin tocar Firestore ni el código en GitHub).
  3. Alternativa CLI: `firebase hosting:clone cris-cosmeticos-accesorios:<VERSION_ID_ANTERIOR> cris-cosmeticos-accesorios:live`.

## CP-22 — Activación en Producción de Usuarios/Permisos ($0) + Validación Obligatoria y Secuencial del Checkout (`develop`)
- **Fecha:** 2026-12-18
- **Rama activa:** `develop` (`main` intacta en `40af7d69b5fdef6545de7aa3d0d90ce9c11110db`)
- **Costo mensual verificado:** **$0/mes** (Firebase Spark + Cloudflare Workers Free; NO se activó Blaze, ni facturación, ni Cloud Functions).
- **1. Activación definitiva del sistema de empleados y permisos (`cris-admin-users`):**
  - Cuenta de servicio verificada localmente (`project_id: cris-cosmeticos-accesorios`) sin imprimir ni commitear claves privadas; `OWNER_UID` verificado (`xapNG6V7yYfLsoc1hYkJvBWB4il2`).
  - Secretos cargados de forma segura por `stdin` mediante `scripts/configure-admin-users-worker.mjs`: `FIREBASE_WEB_API_KEY`, `FIREBASE_SERVICE_ACCOUNT_EMAIL`, `FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY`, `OWNER_UID`.
  - Worker desplegado en Cloudflare Workers Free: `https://cris-admin-users.saltosdarlin09.workers.dev` (con scope `cloud-platform` en `cloudflare-worker-admin-users/src/index.js`).
  - `public/admin-users-config.js` conectado a `https://cris-admin-users.saltosdarlin09.workers.dev` (eliminando el aviso «Pendiente de activación» en el panel de empleados).
  - `public/admin-premium.css`: añadido estado visual `:disabled` claro para botones primarios/secundarios/peligro.
  - **Pruebas reales en producción (10/10 aprobadas, cuenta temporal eliminada al finalizar):**
    - `GET /health` -> `200 ok`; origen no autorizado -> `403`.
    - `GET /staff` como propietario -> `200`; empleado intentando `GET /staff` -> `403` (RBAC).
    - `POST /staff` -> `201` (empleado creado solo con nombre, usuario y contraseña, sin correo ni verificación).
    - `POST /auth/username-login` -> `200` + Custom Token canjeado en Firebase Authentication.
    - `PATCH /staff/:uid` (guardar permisos por módulo) -> `200` persistido.
    - `POST /staff/:uid/reset-password` -> contraseña anterior rechazada (`401`), nueva aceptada (`200`).
    - Desactivación (`active: false`) + `POST /staff/:uid/revoke` -> acceso del empleado bloqueado de inmediato (`401`).
    - Limpieza final (`DELETE /staff/:uid`) -> `200` (0 cuentas de prueba residuales en producción).
- **2. Validación obligatoria y secuencial de datos del cliente en el checkout:**
  - **Orden obligatorio en `public/index.html` (`#cartDrawer`):** `1. Nombre del cliente` (`#checkoutCustomerName`) → `2. Número de WhatsApp` (`#checkoutCustomerPhone`) → `3. Continuar por WhatsApp` (`#checkoutSubmitBtn`, deshabilitado visual y funcionalmente hasta que ambos campos y políticas sean válidos).
  - **Validadores compartidos en `public/store-contact.js`:** `validateCustomerName()`, `validateCustomerWhatsApp()`, `validateCustomerCheckoutData()`. Rechazan vacíos, solo espacios, solo números y solo símbolos; admiten tildes, ñ, espacios, apóstrofos (`'`, `’`), guiones y puntos.
  - **Comportamiento secuencial y persistencia en `public/storefront-app.js` y `public/storefront.css`:**
    - Valida primero el nombre (`«Por favor, ingresa tu nombre»` + foco automático en `#checkoutCustomerName`) y después el WhatsApp (`«Por favor, ingresa tu número de WhatsApp»`).
    - Bloquea escrituras en Firestore (`orderRequests`) y la apertura de WhatsApp mientras falte o sea inválido cualquiera de los dos campos.
    - Autocompleta primero el nombre y luego el WhatsApp desde `localStorage` (`cris_checkout_customer`) en compras posteriores, permitiendo editar ambos antes de confirmar.
    - Incluye `customerName` y `customerPhone` en `orderRequests/{code}` y en el mensaje de WhatsApp.
  - **Historial administrativo en `public/admin.html` y `public/admin-app.js`:**
    - `confirmWhatsAppRequest` preserva `customerName` y `customerPhone` al confirmar el pedido en `orders/{id}`.
    - Tabla de pedidos (columna **Cliente** + búsqueda por código, nombre o WhatsApp), modal de detalle e impresión muestran nombre y WhatsApp usando `textContent` (sin `innerHTML`).
  - **Validación backend en `firestore.rules` (autorizado vía `firestore-rules-author`):**
    - Helpers RE2 `validCustomerName(name)` y `validCustomerPhone(phone)` exigidos en `match /orderRequests/{requestId}` (`hasOnly` + `hasAll` + `allow create`), preservando intactas todas las reglas RBAC.
- **3. Validación técnica y despliegues en producción:**
  - `npm run build` (`tailwindcss`): **OK**.
  - `npm test` (`node --test`, incluyendo `tests/checkout-customer-validation.test.cjs`): **394 aprobadas, 0 fallidas, 3 omitidas**.
  - **Emulador real de Firestore (`npm run test:rules`, puerto `8085`):** **3/3 suites aprobadas, 0 fallidas** (incluye rechazos backend para `customerName` vacío/numérico/símbolos y `customerPhone` inválido + escalamiento RBAC).
  - Desplegados en `cris-cosmeticos-accesorios`: `firestore:rules` y `hosting` (`https://cris-cosmeticos-accesorios.web.app`).
  - **Chrome headless en vivo (`https://cris-cosmeticos-accesorios.web.app`):** orden secuencial verificado, foco automático al nombre, mensajes exactos, botón deshabilitado/habilitado, autocompletado editable de `localStorage`, `/admin.html` con columna Cliente y Worker conectado, **0 errores de consola**.

## CP-23 — Auditoría Técnica Integral, Rendimiento (Lighthouse), Hardening y Correcciones (`develop`)
- **Fecha:** 2026-12-18
- **Rama activa:** `develop` (`main` intacta en `40af7d69b5fdef6545de7aa3d0d90ce9c11110db`)
- **Despliegue en producción:** **NO ejecutado** (requiere autorización explícita del propietario; costo mensual mantenido en **$0/mes**).
- **Auditoría ejecutada:**
  - Análisis estático integral de `public/` (`0` handlers inline faltantes, `0` enlaces `target="_blank"` inseguros, `0` referencias locales rotas, `0` `eval()`/`new Function()`).
  - Verificación real en Chrome headless sobre `/`, `/locales`, `/contacto`, `/nosotros`, `/politicas`, `/admin.html` y 6 resoluciones (`320, 375, 390, 768, 1024, 1440 px`): `0` errores consola, `0` excepciones, `0` HTTP `>= 400`, `0` desbordamientos horizontales.
  - Medición real de Lighthouse móvil (base: Perf `63`, A11y `100`, BP `100`, SEO `100`, TBT `280 ms`, CLS `0.283`) y escritorio (base: Perf `86`, A11y `100`, BP `100`, SEO `100`, TBT `20 ms`, CLS `0.170`).
- **Correcciones aplicadas en `develop`:**
  - `public/storefront-app.js`: prevención de pedidos duplicados por huella en memoria (`lastCheckoutSubmission`), aviso visual de agotados/eliminados en el carrito, corrección WCAG 2.5.3 en botones de carrito y `width`/`height` en logos de marcas.
  - `public/admin.html` y `public/admin-app.js`: botón directo de contacto por WhatsApp en tabla y detalle de pedidos (`#modalOrderWhatsappLink`), paginación del historial (`ORDERS_PAGE_SIZE = 25`, `#ordersPaginationBar`), guardias RBAC `requirePermission()` en acciones de escritura y `aria-label` en cierre del editor de marca.
  - `firebase.json`: añadido `/locales` al encabezado `no-cache, no-store, must-revalidate`.
  - `public/index.html` y `public/storefront-media-fit.js`: `<h1 class="sr-only">`, `aria-label` inicial en `#productDetailFavoriteBtn`, `defer` en `home-enhancements.js`, `width`/`height` en logotipos, `loading="lazy"` en iconos de instalación, reserva `#brandMarqueeTrack:empty` y `aspect-ratio: 2.336`, y deduplicación CORS `logoBoundsInflight`.
- **Resultados posteriores a las correcciones:**
  - `npm run build`: **OK**.
  - `npm test` (incluye `tests/audit-integral-cp23.test.cjs`): **400 aprobadas, 0 fallidas, 3 omitidas**.
  - Emulador real de Firestore (`npm run test:rules`, puerto `8085`): **3/3 aprobadas, 0 fallidas**.
  - Re-medición Lighthouse sobre `develop` local: escritorio **Performance `90` (+4)**, **CLS `0.069` (-59%)**, **TBT `10 ms` (-50%)**; móvil **TBT `130 ms` (-54%)** (CLS móvil documentado como mejora pendiente de iteración específica).
