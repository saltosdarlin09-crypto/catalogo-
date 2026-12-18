# DECISIONES TÉCNICAS — CRIS COSMÉTICS (RAMA `develop`)

## 1. Iconografía Lucide Icons sin dependencias pesadas
- Se utilizan SVG inline ligeros con las rutas oficiales de Lucide (`sparkles`, `heart`, `shopping-bag`, `shopping-cart`, `chevron-left`, `chevron-right`, `zoom-in`, `zoom-out`, `maximize-2`, `share-2`, `link-2`, `x`, `minus`, `plus`, `check`).
- Evita peticiones CDN externas, preserva 100% compatibilidad offline/PWA y mantiene `fontawesome-store.css` intacto para componentes heredados.

## 2. Centralización de estilos de la vista detallada (`public/product-detail.css`)
- Se aisló la capa visual de `#productDetailModal`, `#productDetailRelated` y estados de tarjetas en `public/product-detail.css` para eliminar conflictos de especificidad con `public/home-enhancements.css` y `public/storefront.css`.
- La galería `.cris-detail-media` usa `position: static` dentro de `.modal-scroll-content` (`grid-auto-rows: max-content; align-content: start;`) garantizando un único desplazamiento vertical sin superposición.

## 3. Sincronización de favoritos y carrito basada en estado real
- `window.syncProductCardStates()` calcula estados directamente desde `AppState.favorites` (`aura_favorites`) y `AppState.cart` (`aura_cart`) sin claves nuevas ni redibujado completo del catálogo.
- En tarjetas exteriores del catálogo/portada: `"Ya está en el carrito"` → segundo clic abre `toggleCartDrawer(true)` sin duplicar unidades.
- En tarjetas de productos relacionados (`#productDetailRelatedGrid`): `"En el carrito"` con Lucide `shopping-cart` (sin icono `check`) → clic posterior abre `toggleCartDrawer(true)` sin duplicar unidades.

## 4. Carrusel horizontal nativo para productos relacionados
- Implementado con CSS Grid horizontal (`grid-auto-flow: column`, `scroll-snap-type: x mandatory`, `overflow-x: auto`, `overscroll-behavior-x: contain`) y JavaScript nativo sin librerías externas ni temporizadores de autoplay.
- `getRelatedProducts()` conserva `limit = 8` por defecto y admite hasta `16` artículos (la vista detallada solicita hasta `12` cuando hay inventario suficiente) sin consultas adicionales a Firestore.
- La eliminación de cantidades de stock en tarjetas relacionadas es estrictamente visual; toda validación de disponibilidad y agotados permanece intacta.

## 5. Galería unificada permanente y sincronización bidireccional de tonos
- `buildUnifiedProductGallery(product)` construye una única lista ordenada (`general` + todas las fotos reales de variantes) deduplicada por URL normalizada (ignorando variantes de transformación Cloudinary `f_auto,q_auto` / `c_limit,w_*`), conservando las referencias a todas las variantes asociadas y excluyendo muestras de solo color sin foto real.
- `modalImages` ya no se reemplaza al elegir tono: seleccionar tono navega a su primera fotografía (o general si no tiene propia) y desplaza suavemente el carrusel horizontal de miniaturas.
- La sincronización inversa (`Photo → Tone`) se activa únicamente cuando la fotografía pertenece de forma inequívoca a una sola variante disponible (`!entry.hasGeneral && entry.variants.length === 1 && !target.btn.disabled`), evitando alterar selecciones con fotos generales, elegir arbitrariamente fotos compartidas o habilitar variantes agotadas.
- Carga libre de condiciones de carrera: cada cambio incrementa `modalMainImageRequestId`, reutiliza caché LRU decodificada + dedupe en vuelo (`modalDecodedImageCache` / `modalInflightImageLoads`), oculta la foto previa con `#productDetailImageLoader` solo si la nueva aún no está lista, descarta cualquier carga vencida, precarga únicamente anterior y siguiente (máx. 2 adyacentes con `fetchPriority: 'low'`) y resuelve fallos de red en un único intento a original + respaldo inline sin bucles.

## 6. Unificación visual, visor ampliado seguro, categorías canónicas y «Última unidad» (`CP-14`)
- **Iconografía centralizada:** `LUCIDE_ICON_PATHS`, `lucideIconMarkup()` y `getFamilyLucideIconName()` viven en `public/catalog-shared.js` y se comparten entre `storefront-app.js` y `admin-app.js`; se conservan iconos oficiales externos (WhatsApp/Instagram/TikTok) y `fontawesome-store.css` para componentes heredados.
- **Visor pantalla completa compartido:** `#productImageViewer` comparte el mismo caché LRU (`modalDecodedImageCache` con prefijo `viewer::`) y el mismo flujo de descodificación con `modalViewerImageRequestId` independiente, sin crear un segundo sistema de caché.
- **Categorías canónicas:** `resolveCanonicalCategoryConcept()` asigna símbolo y paleta fijos por concepto semántico normalizado sin depender de `family` ni coincidencias parciales espurias, respetando siempre los logotipos personalizados guardados en `categoryLogos`.
- **Etiqueta «Última unidad»:** `getEffectiveProductStock(product, variant)` aplica exactamente el mismo cálculo de stock efectivo que las validaciones de compra; muestra `.cris-last-unit` (texto rojo seminegrita con `text-shadow` sutil, sin tarjeta ni animaciones) únicamente cuando el resultado válido es `1`.

## 7. Aislamiento de fotografías por producto y carga automática incremental del catálogo (`CP-15`)
- **Nombres únicos compatibles con unsigned upload:** en lugar de enviar `public_id` (que los presets unsigned suelen rechazar) o credenciales privadas en el frontend, `createImageUploader` renombra el archivo en `FormData` con `buildUniqueProductImageFilename` (`<CODIGO>_<nombre>_<token>.<ext>`), garantizando `public_id` únicos en Cloudinary incluso si el preset usa el nombre original sin sufijo aleatorio.
- **Deduplicación acotada por producto:** en `public/bulk-photo-import.js`, las claves de hash se construyen con `${productId}:${hash}` para evitar compartir URLs entre productos distintos (eliminando colisiones con `suppressSharedProductPhotos()`).
- **Limpieza controlada sin mutación automática:** `public/photo-reference-cleanup.js` y `scripts/cleanup-incorrect-photo.mjs` operan en modo simulación + respaldo por defecto; requieren `--apply`, confirmación explícita y token administrativo autorizado para ejecutar escrituras, sin tocar configuraciones ni logotipos.
- **Carga progresiva del catálogo sin botón:** `#crisCatalogSentinel` + `IntersectionObserver` (`420px` de anticipación) + fallback pasivo por scroll añaden lotes de 24 tarjetas con `DocumentFragment` (`appendCatalogBatch`), manteniendo 0 lecturas adicionales a Firestore y preservando el estado y los listeners de las tarjetas ya renderizadas.

## 8. Conservación estricta de portadas y precondiciones de concurrencia en limpieza (`CP-16`)
- **Portada válida inmutable:** `buildCleanedProductPhotoPatch()` solo modifica `image` cuando la portada actual es la fotografía incorrecta (o está vacía); nunca sustituye una portada válida existente ni reasigna automáticamente fotos de variantes/tonos sin autorización explícita del administrador.
- **Verificación binaria acotada y verificable:** `scripts/cleanup-incorrect-photo.mjs` compara exclusivamente por URL exacta, ID Google Drive / variaciones, SHA-256 almacenado o SHA-256 binario verificado dentro de límites estrictos (`60` descargas, `5 MB`, concurrencia `4`, `8 s`), clasificando cualquier fallo como `pending_verification`.
- **Concurrencia optimista en Firestore:** cada actualización por producto comprueba `updateTime` en vivo contra el respaldo y envía `currentDocument.updateTime` en el `PATCH` REST, evitando sobrescribir ediciones realizadas después de la auditoría.

## 9. Distribución adaptativa de «Nuevos ingresos» basada en contenido y ancho real (`CP-17`)
- `syncNewArrivalsAdaptiveLayout()` mide la suma real de anchos de tarjetas + separación (`gap`) frente a `track.clientWidth`, evitando la asimetría de `scrollWidth` bajo `justify-content: center` en Chromium.
- Cuando `count <= 1` o el contenido cabe completo (`data-arrivals-overflow="false"`), las tarjetas se centran sin estirar sus dimensiones y las flechas se ocultan; al superar el espacio disponible (`data-arrivals-overflow="true"`), cambia automáticamente a carrusel horizontal táctil con flechas Lucide y `ResizeObserver` único limpiado en `pagehide`.

## 10. Arquitectura de Usuarios, Roles y Permisos a costo $0/mes (`CP-19`)
- **Backend elegido (Spark + Cloudflare Workers Free):** `cloudflare-worker-admin-users/` usa Web Crypto RS256 nativo (cero dependencias externas) para autenticar `usuario + contraseña` en servidor sobre `staffUsernames/{username}`, emitir Firebase Custom Tokens (`signInWithCustomToken`) y administrar empleados exclusivamente con ID Token verificado del Propietario, evitando activar facturación Blaze.
- **Defensa en profundidad en `firestore.rules`:** el frontend oculta módulos no permitidos y bloquea navegación directa (`canAccessRoute`), pero la aplicación real reside en Firestore Rules (validada en emulador real): `staffProfiles` sin escrituras desde cliente, `staffUsernames` cerrado (`false`), `users` bloqueado para empleados y `isStockOnlyProductUpdate()` limitando modificaciones de inventario a `['stock', 'variants', 'lastRestockedAt', 'updatedAt']`.
- **Capa visual aditiva `public/admin-premium.css`:** moderniza íntegramente el panel administrativo a Premium Minimalista blanco/rosa pastel/fucsia sin alterar la tienda pública ni romper los contratos estructurales de las pruebas existentes.

## 11. Unificación de páginas informativas y fusión de locales sin duplicados (`CP-20`)
- **`public/info-pages.css` compartida:** consolida la identidad visual Premium Minimalista (encabezado, tarjetas, botones, lectura de políticas y footer) en `locales.html`, `contacto.html`, `nosotros.html` y `politicas.html`, eliminando bloques `<style>` duplicados y el `<iframe>` externo de Google Maps.
- **`mergeStoreLocations()` en `public/store-contact.js`:** conserva como fuente canónica los dos enlaces oficiales verificados (`Cris Cosmetics` y `Cris Accesorios`) y los fusiona con `homeDesign.locations` de Firestore por URL o nombre equivalente sin duplicar registros ni crear lecturas adicionales.
