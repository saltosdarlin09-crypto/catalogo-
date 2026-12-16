# ESTADO ACTUAL — CRIS COSMÉTICS Y ACCESORIOS

- **Fecha:** 2026-12-15
- **Rama activa:** `develop` (creada desde `main` en commit base `65ef170`; `main` permanece intacta)
- **Estado de compilación:** `npm run build` (`tailwindcss`) OK
- **Estado de pruebas:** `npm test` (`node --test`) -> **333 aprobadas, 0 fallidas, 2 omitidas** (pruebas de emulador Firestore)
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

## Pruebas nuevas agregadas
- `tests/product-detail-redesign.test.cjs`
- `tests/favorites-cart-sync.test.cjs`
