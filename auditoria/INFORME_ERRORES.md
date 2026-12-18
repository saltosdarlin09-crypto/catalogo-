# INFORME DE ERRORES Y CONFLICTOS DETECTADOS — AUDITORÍA

**Fecha:** 2026-12-15  
**Rama:** `develop` (base `65ef170`)  
**Archivos auditados:** `public/index.html`, `public/storefront.css`, `public/home-enhancements.css`, `public/fontawesome-store.css`, `public/storefront-app.js`, `public/product-variants.js`, `public/product-related.js`, `public/product-image-editor.js`, `public/storefront-media-fit.js`.

---

## A. Hallazgos de preparación del repositorio
1. **Rama `develop` inexistente al inicio:** El repositorio local y remoto (`origin`) únicamente contenían `main`. Se creó `develop` desde `65ef170` sin alterar `main`.
2. **Documentación de auditoría ausente:** No existían `PROJECT_CONTEXT.md`, `auditoria/ESTADO_ACTUAL.md`, `auditoria/CHECKPOINTS.md` ni `auditoria/INFORME_ERRORES.md`; se crearon para formalizar el seguimiento.

---

## B. Errores y conflictos en la vista detallada del producto (`#productDetailModal`)

1. **Conflicto CSS entre `storefront.css` y `home-enhancements.css` sobre swatches con nombre (`has-name`)**
   - `public/storefront.css` (L1782-1797) define `.product-variant-swatch.has-name { width: 64px; height: auto; flex: 0 0 64px; }`.
   - `public/home-enhancements.css` (cargado después, L63 y L80) sobrescribe `#productDetailModal .product-variant-swatch { width: 44px; height: 44px; flex-basis: 44px; }` (y `40px` en móvil), aplastando las etiquetas de texto y rompiendo la geometría del selector.
2. **Conflicto CSS en layout móvil (`@media (max-width: 767px)`)**
   - `storefront.css` (L1909-1956) usa `display: block`, `max-height: calc(100dvh - 100px ...)` y acciones `position: sticky`, mientras `home-enhancements.css` (L49, L75-86) impone `display: grid`, `max-height: none`, `padding: 0 !important` y `related-product-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); grid-auto-flow: row; }`, rompiendo el carrusel horizontal de relacionados en móvil y desalineando la barra inferior de acciones.
3. **Conflicto de proporción de imagen principal y zoom**
   - `storefront.css` (L1339) declara `transform: none !important; scale: 1 !important;` sobre `#productDetailMainImage` y luego L1622 vuelve a sobrescribir `.cris-zoomed` con `transform: scale(1.65) !important`. Además, `home-enhancements.css` (L52) cambia `aspect-ratio: 1; height: auto; max-height: none;`, generando altura excesiva en escritorios de baja altura vertical.
4. **Reconstrucción innecesaria del DOM de miniaturas en cada cambio de foto**
   - `showModalImage()` (`storefront-app.js` L1044-1051) ejecuta `gallery.replaceChildren()` y recrea todas las miniaturas en cada clic en lugar de actualizar solo `aria-current` cuando la galería activa no cambió.
5. **Selector de variantes rígido e insensible al contenido real**
   - Todos los productos con variantes se rotulan forzadamente como `"Tono:"` / `"Selecciona un tono"` con botones pequeños de 44px, independientemente de si tienen 2 variantes o 20, o de si los atributos son colores/tonos, modelos, presentaciones o acabados sin hex/foto propia.
6. **Falta de navegación con teclado en selector de tallas (`#productDetailSizes`)**
   - `#productDetailVariantSwatches` maneja flechas de teclado (`ArrowLeft/Right/Up/Down`), pero `#productDetailSizes` (también `role="radiogroup"`) carecía de navegación por teclado con flechas.
7. **Visor de pantalla completa (`#productImageViewer`) sin navegación de galería y zoom sin estado accesible**
   - Al ampliar un producto con múltiples fotografías, el visor no permitía avanzar/retroceder entre imágenes ni mostraba contador. `toggleProductZoom()` no actualizaba `aria-pressed` ni alternaba el icono de lupa (`zoom-in`/`zoom-out`).
8. **Botones del modal sin atributo `type="button"`**
   - En `public/index.html` (L488 y L492), `#productDetailNextBtn` y `#productZoomToggle` carecían de `type="button"`.
9. **Productos relacionados ignoraban `sizes`**
   - `renderRelatedProducts()` (L1064, L1097, L1102) solo evaluaba `hasVariants`, mostrando `"Agregar al carrito"` en productos relacionados que requerían elegir talla.
10. **Consumo vertical excesivo en botones de acción del modal**
    - Los 4 botones (Agregar al carrito, Favoritos, Compartir, Copiar enlace) estaban apilados a ancho completo, generando un bloque alto que competía con el contenido en móvil y pantallas medianas.

---

## C. Errores en favoritos y sincronización visual del carrito

1. **BUG CRÍTICO — El corazón de favoritos nunca se rellenaba en tarjetas del catálogo**
   - **Causa raíz:** En `public/storefront-app.js` (L701) el icono nace con `<i class="fa-regular text-gray-500 fa-heart"></i>`. Al marcar favorito (L732), solo se ejecutaba `classList.toggle('fa-solid', true)` **sin quitar `fa-regular`**. En `public/fontawesome-store.css` (L4-5), `.fa-regular { font-weight: 400 }` aparece **después** de `.fa-solid { font-weight: 900 }`, por lo que `.fa-regular` siempre ganaba en cascada y el corazón permanecía en contorno.
   - Adicionalmente, `public/storefront.css` (L1045) pintaba todos los corazones con `color: #d71c69` estuvieran o no en favoritos, haciendo indistinguible el estado activo del inactivo.
2. **Etiqueta accesible (`aria-label`) estática en botones de favoritos**
   - Los botones `[data-favorite-product]` mantenían siempre `"Guardar <nombre> en favoritos"` aunque el producto ya estuviera guardado.
3. **Redibujado completo del catálogo al cambiar favoritos y desincronización entre vistas**
   - `toggleFavorite()` (L1700-1706) y el botón eliminar del drawer de favoritos (L1689-1698) invocaban `renderCatalog()` completo en cada clic, destruyendo y recreando toda la cuadrícula de productos (pérdida de foco/selección rápida), y no sincronizaban `#productDetailFavoriteBtn`, tarjetas de ofertas ni tarjetas de productos relacionados.
4. **Badge del carrito sin inicialización al cargar la página**
   - `updateCartBadge()` nunca se ejecutaba durante `DOMContentLoaded`; al recargar la página con artículos persistidos en `aura_cart`, `#cartCountBadge` mostraba `0` hasta realizar una acción nueva.
5. **Botones exteriores del carrito sin estado visual "Ya está en el carrito" ni segundo clic para abrir carrito**
   - Las tarjetas de `#mainProductsGrid`, `#newArrivalsTrack`, `#offersTrack` y `#productDetailRelatedGrid` nunca consultaban `window.AppState.cart`.
   - Al agregar un producto al carrito, su botón seguía mostrando `"Agregar al carrito"` y un segundo clic añadía otra unidad en lugar de abrir el panel lateral del carrito (`toggleCartDrawer(true)`).
   - Al eliminar productos o modificar cantidades en `renderCartDrawerItems()`, las tarjetas exteriores y la vista detallada abierta no se sincronizaban.

---

## D. Estado de resolución (CP-02, rama `develop`)
- **B.1–B.10:** Resueltos mediante el rediseño centralizado en `public/product-detail.css`, la eliminación del bloque conflictivo en `public/home-enhancements.css`, la actualización accesible con Lucide Icons en `public/index.html` y el motor adaptable en `public/storefront-app.js` (`analyzeProductDetail`, `modalGallerySignature`, `syncZoomButtonState`, `showProductViewerStep`, navegación con flechas en `#productDetailSizes`).
- **C.1–C.5:** Resueltos mediante `window.syncProductCardStates()`, `handleExteriorCartButtonClick()`, iconos Lucide `heart`/`check`/`shopping-bag`, inicialización de `updateCartBadge()` en carga, sincronización por `storage` entre pestañas y eliminación del redibujado completo del catálogo al marcar/desmarcar favoritos.
- **Verificación:** `npm run build` OK y `npm test` -> **333 pass, 0 fail, 2 skipped**.

---

## E. Error de desplazamiento y superposición en la vista detallada (CP-03, confirmado en Chrome)

1. **Causa raíz principal (`public/product-detail.css` L140–147):**
   - `#productDetailModal .cris-detail-media` tenía `position: sticky; top: 0;` siendo hijo directo de `#productDetailModal .modal-scroll-content` (que es simultáneamente el contenedor Grid y el contenedor de scroll `overflow-y: auto`).
   - En CSS Grid + Positioned Layout, el bloque contenedor de un ítem `sticky` es el contenedor Grid completo, no solo la fila 1. Al hacer scroll hacia `.cris-detail-description` y `#productDetailRelated` (`grid-column: 1 / -1`), la galería permanecía fijada arriba (`mediaTop: 124`, `mediaBottom: 682` en `1440×900`) mientras descripción y productos relacionados subían superponiéndose sobre la imagen principal (`overlapsDesc: true`, `overlapsRel: true` en 768, 1024 y 1440 px).
2. **Contenedor de desplazamiento vertical secundario innecesario (`public/product-detail.css` L551–554 y L1312):**
   - `.product-variant-swatches[data-variant-layout="swatch-grid"]` aplicaba `max-height: 248px; overflow-y: auto;` (y `max-height: 210px` en móvil), creando un scroll vertical anidado innecesario en productos con 16+ tonos dentro del scroll principal del modal.
3. **Resolución y verificación (CP-04, rama `develop`):**
   - Reemplazado `position: sticky; top: 0;` por `position: static;` en `.cris-detail-media`, agregado `grid-auto-rows: max-content; align-content: start;` en `.modal-scroll-content` y eliminado el scroll vertical interno en `swatch-grid` (`max-height: none; overflow-y: visible;`).
   - Confirmado en Chrome headless en 36 combinaciones (`320, 375, 390, 768, 1024, 1440 px` × 6 escenarios): **0 superposiciones, 0 desbordamientos horizontales**.
   - `npm run build` OK y `npm test` -> **334 pass, 0 fail, 2 skipped**.

---

## F. Hallazgos previos al rediseño Premium de productos relacionados (CP-07)
1. **Presentación en cuadrícula fija sin controles de carrusel:** En escritorio/tablet `#productDetailRelatedGrid` usaba cuadrícula vertical en lugar de carrusel horizontal con flechas prev/next e indicador de progreso adaptable.
2. **Disponibilidad visual en tarjetas relacionadas:** `renderRelatedProducts()` renderizaba `.related-product-stock` (`"${stock} disp."`); debe omitirse visualmente conservando intactas las reglas de stock y bloqueo de agotados.
3. **Tope rígido de 8 relacionados en `public/product-related.js`:** `Math.min(8, Number(limit) || 8)` impedía solicitar más de 10 artículos en el carrusel; se conserva `limit = 8` por defecto y se permite hasta `16` al pasar un límite explícito.
4. **Estado de botón en tarjetas relacionadas:** debe mostrar `"En el carrito"` con Lucide `shopping-cart` (sin `check`) en lugar de `"Ya está en el carrito"` con `check`.
5. **Resolución y verificación (CP-08, rama `develop`):**
   - Implementado carrusel horizontal nativo `"Descubre productos similares"` con Lucide `sparkles`, flechas, progreso, tarjetas uniformes sin disponibilidad visual, `"En el carrito"` con `shopping-cart` y soporte para >10 artículos.
   - `npm run build` OK, `npm test` -> **339 pass, 0 fail, 2 skipped** y validación completa en Chrome headless en `320, 375, 390, 768, 1024, 1440 px` sin errores JS ni superposiciones.

---

## G. Sustitución destructiva de la galería al cambiar de tono (CP-09)
1. **Problema detectado (`public/storefront-app.js`, `openProductModal`):**
   - Al abrir la ficha, `modalImages` solo cargaba `getProductImages(product)` y omitía inicialmente las fotos de variantes.
   - Al seleccionar un tono, el manejador sobrescribía `modalImages = variantImages.length ? variantImages : baseModalImages`, eliminando las fotos generales y las de todos los demás tonos, obligando a reconstruir las miniaturas en cada cambio de tono y rompiendo la exploración libre.
2. **Defecto secundario detectado en verificación Chrome (`showModalImage`):**
   - Al cambiar de un producto con múltiples fotos a uno de 1 sola foto, `modalGallerySignature` reiniciado a `''` coincidía con `nextSignature = ''`, omitiendo `gallery.replaceChildren()` y dejando botones de miniaturas del producto anterior ocultos en el DOM.
3. **Resolución y verificación (CP-10, rama `develop`):**
   - Implementada galería unificada permanente (`buildUnifiedProductGallery`), sincronización bidireccional segura (`Tone → Photo` y `Photo → Tone` solo para variantes inequívocas disponibles), carrusel horizontal de miniaturas y reinicio seguro de `modalGallerySignature = null` con ID de producto en la firma.
   - `npm run build` OK, `npm test` -> **343 pass, 0 fail, 2 skipped** y 20/20 escenarios validados en Chrome headless (`1440×900`, `768×900`, `390×844`) con 0 errores JS.

---

## H. Recuadro blanco con relieve detrás del logotipo del pie de página (CP-11)
1. **Causa raíz confirmada (`public/storefront.css` L87–97, L206, L1395–1401, L1477):**
   - La imagen oficial (`LOCAL_LOGO.png`, `1440×530`) ya posee fondo 100% transparente (`0%` blanco opaco).
   - El contenedor `#storeFooter .footer-logo-wrap` aplicaba `background: rgba(255,255,255,.76)` (y `.96` en el bloque base), `box-shadow: 0 9px 22px rgba(136,22,79,.09)`, `border-radius: 24px`, `padding: 9px 14px` y `min-height: 105px` (`92px` en tablet), generando un recuadro blanco con efecto tarjeta/relieve.
2. **Resolución y verificación (CP-11, rama `develop`):**
   - Eliminados fondo, sombras, bordes, `border-radius`, `padding` y `min-height` artificial en `#storeFooter .footer-logo-wrap`, manteniendo `#storeFooter .footer-logo-image` proporcional (`height: auto; max-height: 84px; object-fit: contain`) sin filtros CSS ni `mix-blend-mode`.
   - `npm run build` OK, `npm test` -> **344 pass, 0 fail, 2 skipped** y comparación visual antes/después en Chrome headless (`1440×900`, `768×900`, `390×844`) sin errores JS.

---

## I. Inconsistencias auditadas y corregidas en la fase integral (CP-14)
1. **Visor ampliado (`#productImageViewer`) sin carga versionada ni indicador discreto:**
   - `openProductImageViewer()` y `syncProductImageViewerUi()` asignaban `image.src` directamente sin compartir `loadAndDecodeDetailImage()` ni ocultar la foto previa mientras descargaba la nueva.
   - **Resolución:** reutilizado `modalDecodedImageCache` + `modalInflightImageLoads` (clave `viewer::`), añadido `#productImageViewerLoader`, ocultación `.is-loading`, descarte por `modalViewerImageRequestId`, precarga limitada a anterior/siguiente y swipe táctil.
2. **Representación duplicada del estado añadido en carrito (`syncProductCardStates`):**
   - Tarjetas generales mostraban `"Ya está en el carrito"` con `check`, mientras relacionados mostraban `"En el carrito"` con `shopping-cart`.
   - **Resolución:** unificadas todas las tarjetas exteriores y favoritos a `"En el carrito"` con Lucide `shopping-cart` (inicial `"Agregar al carrito"` con `shopping-bag`).
3. **Símbolos inconsistentes entre navegación, menú móvil, pie de página y admin:**
   - `Cosméticos` usaba `fa-wand-magic-sparkles` arriba y `fa-pump-soap` en el footer; `Tecnología` usaba `fa-bolt` arriba y `fa-laptop` en el footer; menú móvil carecía de iconos.
   - **Resolución:** centralizado `LUCIDE_ICON_PATHS` y `getFamilyLucideIconName()` en `public/catalog-shared.js`, unificando `Cosméticos` (`sparkles`), `Accesorios` (`gem`) y `Tecnología` (`laptop`) en toda la tienda y alineando los iconos principales del administrador.
4. **Variación de color y colisiones por familia en `getCategoryAutoLogoUri(label, family)`:**
   - Concatenar `family` en el hash y en los regex provocaba paletas distintas para categorías equivalentes y asignaba diamante a `Calzado / sandalias` o audífonos a `Hogar inteligente`.
   - **Resolución:** normalización canónica por concepto (`resolveCanonicalCategoryConcept`) independiente de familia/acentos/mayúsculas, manteniendo intactos los logotipos personalizados del administrador.
5. **Ausencia de aviso discreto «Última unidad» para stock efectivo = 1:**
   - **Resolución:** implementado `getEffectiveProductStock()` y `.cris-last-unit` junto al precio en tarjetas y vista detallada, actualizado dinámicamente al cambiar tono y omitido cuando el inventario no es válido.
6. **Pruebas omitidas (registradas explícitamente):** 2 pruebas dependientes del emulador local de Firestore permanecieron omitidas por ausencia del emulador en el entorno; **351 aprobadas, 0 fallidas**.

---

## J. Mezcla de fotografías entre productos, imagen incorrecta de Google Drive y botón «Mostrar más productos» (CP-15)
1. **Colisión de nombres en Cloudinary unsigned (`public/cloudinary-image-storage.js`):**
   - Evidencia directa en URLs reales de producción (`catalog/products/Gemini_Generated_Image_plhg80plhg80plhg.jpg`, `catalog/products/02608.jpg`): el preset unsigned `Catalogo locales` utiliza el nombre del archivo tal cual como `public_id` sin sufijo aleatorio. Subir archivos con el mismo nombre para productos diferentes sobrescribía/colisionaba en Cloudinary.
   - **Resolución:** `buildUniqueProductImageFilename()` genera `<CODIGO>_<nombre_normalizado>_<token>.<ext>` (ej. `AC55_imagen1_a81f2c.jpg`) y renombra el archivo en `FormData` sin enviar `public_id` ni credenciales privadas.
2. **Reutilización global de activos entre productos (`public/bulk-photo-import.js`):**
   - `buildExistingHashIndex()`, `sessionAssetsByHash` y `getUploadGroups()` indexaban por SHA-256 globalmente en todo el catálogo, asignando la misma URL/activo a productos distintos y causando ocultamiento por `suppressSharedProductPhotos()`.
   - **Resolución:** claves acotadas estrictamente por producto (`${productId}:${hash}`); dos productos distintos siempre realizan subidas independientes.
3. **Reinyección de fotos eliminadas al guardar producto (`public/admin-app.js` + `public/product-image-editor.js`):**
   - `handleProductSubmit()` reincorporaba todas las URLs de `previousImageUrls` y campos antiguos aunque el administrador hubiera retirado una foto del editor.
   - **Resolución:** `productImageEditor.getRemovedUrls()` comunica las URLs retiradas explícitamente para excluirlas de `previousImageUrls` y limpiar sus campos heredados al guardar.
4. **Fotografía incorrecta `https://lh3.googleusercontent.com/d/1piFMo1EvU1hvLMtDI4ROY15LBO1nZyds`:**
   - Auditoría solo lectura sobre 870 productos detectó exactamente **5 productos afectados** (`02326`, `AC55`, `AC56`, `02688`, `01886`) y **0 coincidencias** en logotipos/header/footer/configuración. Respaldo JSON completo y procedimiento controlado (`public/photo-reference-cleanup.js`, `scripts/cleanup-incorrect-photo.mjs`, `auditoria/REPORTE_IMAGEN_INCORRECTA.md`) preparados sin ejecutar cambios irreversibles en producción.
5. **Reconstrucción completa del catálogo y botón `#crisCatalogMore` (`public/index.html`, `public/storefront-app.js`):**
   - **Resolución:** eliminado `#crisCatalogMore` y reemplazado por `#crisCatalogSentinel` + `IntersectionObserver` (`rootMargin: 420px`) + fallback pasivo por scroll sin botones, agregando lotes incrementales de 24 con `DocumentFragment` sin reconstruir nodos previos ni generar lecturas extra en Firestore.
   - **Verificación:** `npm run build` OK; `npm test` -> **366 aprobadas, 0 fallidas, 2 omitidas**.

---

## K. Corrección complementaria CP-16: conservación de portadas, SHA-256 binario y precondiciones de concurrencia
1. **Reemplazo innecesario de portada válida en `buildCleanedProductPhotoPatch()` (`public/photo-reference-cleanup.js`):**
   - Antes asignaba `nextCover = cleanedImages[0]` incluso si `product.image` ya era una fotografía válida.
   - **Resolución:** si `product.image` es válida y no coincide con la fotografía incorrecta, se conserva exactamente igual (no se incluye `image` en el parche) y se mantiene intacto el orden de `images`.
2. **Detección ampliada verificable por SHA-256 binario (`scripts/cleanup-incorrect-photo.mjs`):**
   - Añadida verificación binaria acotada (`MAX_BINARY_DOWNLOADS=60`, `MAX_BINARY_BYTES=5MB`, concurrencia `4`, timeout `8s`) sobre URLs preseleccionadas (externas a Cloudinary, compartidas y de artículos afectados), registrando inaccesibles como `pending_verification` y nunca decidiendo por nombre de archivo.
   - Resultado real en 870 productos: `38/38` candidatas comprobadas, `1` coincidencia (la imagen Google Drive), `37` distintas, `0` pendientes.
3. **Protección especial de `AC55` y seguridad ante concurrencia:**
   - `AC55` (`SANDALIAS 22000`) mantiene 16 fotos válidas de tonos (`01`–`16`) pero su galería general queda vacía al retirar la imagen incorrecta; marcado como `pendingCorrectPhoto: true` sin auto-reasignación y ejecutable por separado (`--products=02326,AC56,02688,01886`).
   - Cada `PATCH` exige `currentDocument.updateTime` tras relectura en vivo y respaldo histórico previo.
   - **Verificación:** `npm run build` OK; `npm test` -> **369 aprobadas, 0 fallidas, 2 omitidas**. `--apply` NO ejecutado.

---

## L. Espacio vacío y flechas innecesarias en «Nuevos ingresos» (CP-17)
1. **Causa raíz confirmada (`public/home-enhancements.css`, `public/home-enhancements.js`, `public/storefront-app.js`):**
   - `#newArrivalsTrack` alineaba siempre a la izquierda (`justify-content: flex-start`), dejando un amplio espacio rosado vacío cuando había 1–3 artículos nuevos.
   - `CrisHome.carousel` mostraba las flechas de navegación sin comprobar si realmente existía contenido desbordado (`scrollWidth > clientWidth`).
   - El límite por defecto de `arrivalsLimit` era `8` y las tarjetas tenían proporciones angostas con favoritos ovalados y sin icono inicial en el botón del carrito.
2. **Resolución y verificación (CP-17, rama `develop`):**
   - Rediseño Premium Minimalista acotado exclusivamente a `#newArrivalsSection` con centrado automático sin desbordamiento, carrusel horizontal suave con flechas Lucide solo cuando hay desbordamiento real (`syncNewArrivalsAdaptiveLayout` + `ResizeObserver`), tarjetas uniformes con favoritos y carrito sincronizados y `arrivalsLimit` ampliado (`24` por defecto, hasta `100`).
   - `npm run build` OK; `npm test` -> **371 aprobadas, 0 fallidas, 2 omitidas**; Chrome headless 48/48 escenarios (`320–1440 px` × `0–20` productos) aprobados con 0 fallos y 0 errores JS.

---

## M. Intento de ejecución de limpieza de imagen incorrecta y hallazgo en `AC55` (CP-18)
1. **Reaparición de la foto incorrecta en `AC55` tras edición manual en producción:**
   - **Causa confirmada:** `AC55` fue editado manualmente (`updateTime: 2026-12-18T04:47:49.847295Z`), pero Firebase Hosting todavía sirve la versión de `admin-app.js` previa a `CP-15`, que reinyectaba automáticamente imágenes retiradas desde `previousImageUrls`. La corrección ya existe en `develop` (`CP-15`).
2. **Bloqueo legítimo de escrituras en Firestore (`0` productos modificados):**
   - **Impedimento:** El entorno local no tiene configuradas credenciales administrativas (`GOOGLE_APPLICATION_CREDENTIALS`, `FIREBASE_AUTH_TOKEN`, `FIREBASE_TOKEN` ni `gcloud`), y `firebase-tools` no ofrece actualización parcial de campos Firestore. Conforme a las reglas de seguridad, se detuvieron todas las escrituras sin alterar `firestore.rules`.
   - **Preparación completada:** respaldo histórico local guardado en `auditoria/respaldos-locales/` (ignorado por Git) y soporte de `GOOGLE_APPLICATION_CREDENTIALS` añadido a `scripts/cleanup-incorrect-photo.mjs`.
   - **Verificación:** `npm run build` OK; `npm test` -> **371 aprobadas, 0 fallidas, 2 omitidas**.

---

## N. Rediseño visual del Administrador y control de acceso RBAC (CP-19)
1. **Hallazgos corregidos durante la verificación en Chrome headless y pruebas:**
   - **Iconos SVG Lucide atenuados en la barra lateral:** las reglas heredadas de la barra oscura dejaban el trazo de `.cris-lucide` con bajo contraste sobre el nuevo menú blanco/rosa pastel; corregido en `public/admin-premium.css` con `stroke: currentColor; stroke-width: 1.9; color: #8f4769` (`#d81b67` al enfocar/seleccionar) e icono Lucide inline en `#adminDesktopCollapse`.
   - **Desbordamiento en móvil estrecho (`320–390 px`):** `.admin-section-intro` sin `flex-wrap: wrap` y cuadrículas de KPIs con ancho mínimo fijo; corregido en `public/admin-premium.css` con envoltura flexible, `box-sizing: border-box` y adaptación a 2 columnas (`<= 767px`) / 1 columna (`<= 360px`) más tarjetas verticales para la tabla de empleados y la matriz de permisos.
   - **Pills de estado en `#settings-security`:** `.users-status-pill` y `.users-role-pill` ampliados a `#adminView` para conservar estilo consistente tanto en **Usuarios y permisos** como en **Configuración → Acceso seguro**.
   - **Compatibilidad de mocks existentes (`processStockBulkUpdate` / `initializeAdminAccess`):** preservada 100 % compatibilidad mediante `access.configure(...)` y comprobación defensiva de `requirePermission`.
2. **Verificación final:**
   - `npm run build` OK; `npm test` -> **381 aprobadas, 0 fallidas, 3 omitidas**; Emulador real de Firestore (`npm run test:rules` en puerto `8085`) -> **3/3 suites aprobadas, 0 fallidas, 0 omitidas**.
   - Auditoría de privacidad automatizada: **0 claves privadas, 0 contraseñas reales y 0 directorios de empleados** en `public/`.
   - Tienda pública intacta (0 archivos públicos de escaparate modificados).

---

## O. Auditoría y corrección de páginas informativas, locales y menú móvil (CP-20)
1. **Errores detectados y corregidos:**
   - **Iframe de mapa único genérico en `contacto.html`:** impedía consultar ambos locales y cargaba un mapa externo innecesario. Reemplazado por tarjetas independientes de **Local 1 (Cris Cosmetics)** y **Local 2 (Cris Accesorios)** con botones «Cómo llegar» a los enlaces oficiales de Google Maps + acceso a `./locales.html`.
   - **`locales.html` con CSS inline aislado y estado vacío si `homeDesign.locations` no estaba poblado:** migrado a la hoja compartida `public/info-pages.css` y a `mergeStoreLocations()` en `public/store-contact.js`, garantizando ambos locales oficiales visibles y evitando duplicados al guardar locales equivalentes desde el administrador.
   - **Borrado accidental de icono en `#storeAddress` (`informational-page.js`):** `setText('storeAddress', ...)` sobrescribía el `<i class="fa-solid fa-location-dot">` hijo; corregido colocando `#storeAddress` en su propio `<span>` y cerrando los listeners `onSnapshot` en `pagehide`.
   - **Inconsistencia de `id="storeDescription"` vs `id="storeDescriptionFooter"` en `politicas.html` y ausencia de «Ubicación de nuestros locales» en el footer principal:** unificados encabezados, footers y enlaces en las 4 páginas y añadido `#footerLocationsLink` a la columna Ayuda del footer de `public/index.html`.
   - **Menú informativo móvil con puntos decorativos idénticos (`.mobile-secondary-link::before`):** reemplazado por 4 tarjetas blancas compactas con iconos Lucide individuales y flecha derecha discreta.
   - **Deduplicación de teléfonos repetidos en `store-contact.js`:** normalizados y deduplicados teléfonos separados por `,`, `;`, `/` o salto de línea.
2. **Verificación:** `npm run build` OK; `npm test` -> **387 aprobadas, 0 fallidas, 3 omitidas**; Chrome headless verificado en las 4 páginas informativas (PC y móvil) con 0 errores JS y 0 desbordamientos. Pendientes legales del propietario registrados en `auditoria/PENDIENTES_LEGALES_PRIVACIDAD.md`.

---

## P. Auditoría técnica integral en producción y correcciones verificadas (CP-23)
1. **Hallazgos detectados y corregidos en `develop` (sin publicar aún en producción):**
   - **AUD-01 (ALTO — Checkout duplicado):** `public/storefront-app.js` ahora evita crear documentos `orderRequests` duplicados al pulsar repetidamente «Continuar por WhatsApp» o regresar desde WhatsApp con el mismo carrito/datos en una ventana de 2 min (`lastCheckoutSubmission`).
   - **AUD-02 (ALTO — Agotados en carrito):** `renderCartDrawerItems()` alerta visualmente si un producto/tono guardado en `aura_cart` quedó agotado, eliminado o con menos stock y deshabilita `+`.
   - **AUD-03 (ALTO — Historial de pedidos Admin):** añadidos contacto directo por WhatsApp (`buildCustomerOrderWhatsAppUrl` con `target="_blank" rel="noopener noreferrer"`) en tabla y modal de detalle (`#modalOrderWhatsappLink`), y paginación en cliente (`ORDERS_PAGE_SIZE = 25`, `#ordersPaginationBar`) sin lecturas extra a Firestore.
   - **AUD-04 (MEDIO — RBAC UI consistente):** añadidos guardias `requirePermission()` en `updateOrderStatus`, `confirmWhatsAppRequest`, `rejectWhatsAppRequest`, `quickStockChange` y `saveDayBannerSelection` en `public/admin-app.js`.
   - **AUD-05 (MEDIO — Caché `/locales`):** añadido `/locales` al bloque `no-cache, no-store, must-revalidate` en `firebase.json` (antes se servía con `max-age=3600`).
   - **AUD-06 (MEDIO — Rendimiento / CLS / Duplicados):** deduplicación CORS en vuelo (`logoBoundsInflight` en `public/storefront-media-fit.js`), `defer` en `home-enhancements.js`, `width`/`height` reales en banner (`960×411`), logos y marcas, `loading="lazy"` en iconos ocultos de instalación, `#brandMarqueeTrack:empty { min-height: 56px; }` y reserva `aspect-ratio: 2.336`. Resultado medido: CLS móvil reducido de `0.318 -> 0.148` (eliminado el salto de `0.318` de `#clientView`), CLS escritorio `0.170 -> 0.069` y TBT móvil `280 ms -> 130 ms`.
   - **AUD-07 / AUD-08 (MEDIO/BAJO — SEO & A11y):** añadido `<h1 class="sr-only">` en `public/index.html`, corregido `label-content-name-mismatch` en botones del carrito y añadidos `aria-label` iniciales en `#productDetailFavoriteBtn` y el botón de cierre de marca en `public/admin.html`.
   - **AUD-09 (BAJO — CSP):** `Content-Security-Policy` queda documentada para una fase posterior (requiere migrar manejadores `onclick` inline para no afectar Cloudinary ni Firebase).
   - **Fix crítico adicional en Admin (`admin-app.js`):** eliminado el reemplazo de productos sin fotografía por el logo de Google Drive (`1piFMo1EvU1hvLMtDI4ROY15LBO1nZyds`), dejando `DEFAULT_PRODUCT_IMAGE = './product-placeholder.svg'` solo para respaldo visual y galería vacía (`0 fotografías`) en `editProduct()` y `handleProductSubmit()`.
   - **`auditoria/PENDIENTES_LEGALES_PRIVACIDAD.md`:** revisado; sin bloqueantes técnicos para el despliegue (solo datos legales/comerciales del propietario).
2. **Verificación:** `npm run build` OK; `npm test` -> **401 aprobadas, 0 fallidas, 3 omitidas** (suite `tests/audit-integral-cp23.test.cjs`); Emulador real de Firestore (`npm run test:rules`, puerto `8085`) -> **3/3 aprobadas, 0 fallidas**.
