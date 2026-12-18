# REPORTE DE AUDITORÍA — FOTOGRAFÍA INCORRECTA (`1piFMo1EvU1hvLMtDI4ROY15LBO1nZyds`)

- **Última reauditoría (solo lectura):** 2026-12-17 23:57 (CP-18)
- **Proyecto Firestore:** `cris-cosmeticos-accesorios`
- **Enlace objetivo:** `https://lh3.googleusercontent.com/d/1piFMo1EvU1hvLMtDI4ROY15LBO1nZyds`
- **Identificador Google Drive:** `1piFMo1EvU1hvLMtDI4ROY15LBO1nZyds`
- **SHA-256 verificado del archivo (HTTP 200, `image/jpeg`, 48 697 bytes):** `54dd1d072e5ce94d7dd0a07dd2acdc97e3bd9675c9403c4e39447985a0e1ec39`
- **Respaldo histórico local (fuera de Git):** `auditoria/respaldos-locales/respaldo-imagen-1piFMo1EvU1hvLMtDI4ROY15LBO1nZyds-2026-12-18T04-57-47-461Z.json` (sin sobrescribir respaldos previos)
- **Estado en producción:** **0 ESCRITURAS EJECUTADAS** — ejecución real detenida limpiamente porque el entorno local no cuenta con credenciales administrativas configuradas (`GOOGLE_APPLICATION_CREDENTIALS` y `FIREBASE_AUTH_TOKEN` ausentes; `gcloud` no instalado; `firestore.rules` intactas).

## Hallazgo crítico sobre `AC55` (`SANDALIAS 22000`) tras intervención manual

- La reauditoría confirmó que el administrador **sí editó y guardó manualmente `AC55`** (`updateTime` cambió de `2026-12-18T04:32:28.528730Z` a **`2026-12-18T04:47:49.847295Z`**).
- Sin embargo, `AC55` **aún conserva las 3 referencias** (`image`, `images[0]`, `imageAssets[0].url`) porque el panel de administración publicado actualmente en Firebase Hosting todavía ejecuta la versión **anterior a `CP-15`** (donde `handleProductSubmit()` reinyectaba automáticamente cualquier imagen retirada desde `previousImageUrls`).
- Sus **16 fotografías válidas de tonos (`01`–`16`)** están 100 % intactas y sin ninguna referencia incorrecta (`variantsHaveBadRef: false`).
- La corrección que impide esa reinyección (`productImageEditor.getRemovedUrls()` + `explicitlyRemovedKeys` en `public/admin-app.js`) ya está probada y guardada en la rama `develop` (`CP-15`), pendiente de despliegue cuando se autorice.

## Resumen del escaneo y verificación binaria SHA-256

- **Productos escaneados en `products`:** 870
- **Verificación binaria SHA-256 acotada:** `38 / 38` URLs candidatas comprobadas (todas las externas a Cloudinary, compartidas y todas las de los productos con coincidencia):
  - **1 coincidencia binaria exacta** (el enlace objetivo de Google Drive).
  - **37 verificadas como distintas** (todas las fotos en Cloudinary de los 5 productos y sus variantes tienen contenido distinto).
  - **0 pendientes de verificación** (sin errores HTTP, CORS ni límites excedidos).
- **Coincidencias en `catalogConfig` / `configuracion` (logotipos oficiales, encabezado, pie de página, marcas):** **0** (100 % intactos).
- **Productos afectados:** **5** (exactamente los mismos tras reauditoría fresca).

## Lista de productos afectados y estado de portada

| Código | Producto | ID Firestore | `updateTime` auditado | Referencias encontradas | Estado de portada | Fotos válidas de tonos | Acción recomendada |
|---|---|---|---|---|---|---|---|
| `02326` | LABIAL LOCKED MATTE ITALIA DELUXE | `0obK670mv04kCOG8k64j` | `2026-12-18T04:32:27.364249Z` | `images[6]`, `imageAssets[6].url` | **Portada válida conservada intacta** (`02326.webp`) | 8 tonos válidos (intactos) | Limpiar de forma independiente |
| `AC55` | SANDALIAS 22000 | `7c2JBfbPUb5GJnlb4Iyd` | `2026-12-18T04:32:28.528730Z` | `image`, `images[0]`, `imageAssets[0].url` | **PENDIENTE DE FOTOGRAFÍA CORRECTA** (quedaría `image: ""`, `images: []`) | **16 tonos válidos (`01`–`16`) en Cloudinary** (NO reasignados automáticamente como portada) | Subir portada válida o autorizar explícitamente cuál tono usar antes de limpiar |
| `AC56` | SANDALIAS 22200 | `7qjoUMD2wguRVeJEEV1s` | `2026-12-18T04:32:28.528730Z` | `images[1]`, `imageAssets[1].url` | **Portada válida conservada intacta** | 0 | Limpiar de forma independiente |
| `02688` | ANILLO RECIPIENTE PARA GOMA | `Uw4eSWr3f4uLKXZDD1Sd` | `2026-12-18T04:32:27.364249Z` | `images[3]`, `imageAssets[3].url` | **Portada válida conservada intacta** (`02608.jpg`) | 0 | Limpiar de forma independiente |
| `01886` | ACEITE CABELLO FLOWER SECRET | `j2CfEwDwh3DZvWp4jLXo` | `2026-12-18T04:32:27.364249Z` | `images[1]`, `imageAssets[1].url` | **Portada válida conservada intacta** (`combo_flower.webp`) | 2 tonos válidos (intactos) | Limpiar de forma independiente |

## Protección especial para `AC55` (SANDALIAS 22000)

- Su galería general (`image`, `images[0]`) contiene únicamente la fotografía incorrecta.
- Posee **16 fotografías válidas de tonos (`01` a `16`)** correctamente asociadas a sus variantes en `catalog/variant-products/*.jpg`.
- Por seguridad:
  - No se le asigna fotografía de otro producto ni el logotipo de CRIS.
  - No se reasigna automáticamente ninguna foto de tono como portada sin autorización explícita del administrador.
  - Queda marcado como **`pendingCorrectPhoto: true`** para limpiarse de forma separada (o tras subirle su portada correcta), sin bloquear la limpieza inmediata de los otros 4 artículos.

## Garantías de seguridad del procedimiento (`scripts/cleanup-incorrect-photo.mjs`)

1. **Modo simulación por defecto:** cero escrituras en Firestore.
2. **Respaldo histórico nuevo antes de cada `--apply`:** archivo con sello temporal más el respaldo más reciente.
3. **Precondición de versión (`currentDocument.updateTime`) + detección de modificaciones concurrentes:** releer el documento antes de escribir y omitir cualquier artículo modificado tras el respaldo.
4. **Ejecución por producto individual o lista selectiva:** `--product=<código>` / `--products=02326,AC56,02688,01886` / `--exclude-pending-photo`.
5. **Idempotente:** una segunda ejecución no vuelve a modificar productos ya limpios.
6. **Sin borrados físicos en Cloudinary, sin tocar `catalogConfig`/`configuracion`/logotipos y sin registrar tokens en archivos ni consola.**

## Comandos controlados (solo tras confirmación explícita del administrador)

1. Simulación y respaldo actualizado (solo lectura):
   ```bash
   node scripts/cleanup-incorrect-photo.mjs
   ```
2. Primera fase recomendada (4 artículos con portada válida, dejando `AC55` protegido):
   ```bash
   FIREBASE_AUTH_TOKEN="<idToken>" node scripts/cleanup-incorrect-photo.mjs --apply --products=02326,AC56,02688,01886 --confirm=ELIMINAR_REFERENCIAS_1piFMo1EvU1hvLMtDI4ROY15LBO1nZyds
   ```
3. Limpieza individual de `AC55` (solo después de subir su portada válida o confirmar explícitamente dejarlo sin foto general):
   ```bash
   FIREBASE_AUTH_TOKEN="<idToken>" node scripts/cleanup-incorrect-photo.mjs --apply --product=AC55 --confirm=ELIMINAR_REFERENCIAS_1piFMo1EvU1hvLMtDI4ROY15LBO1nZyds
   ```
