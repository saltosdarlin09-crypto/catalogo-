# REPORTE DE AUDITORÍA — FOTOGRAFÍA INCORRECTA (`1piFMo1EvU1hvLMtDI4ROY15LBO1nZyds`)

- **Fecha de auditoría (solo lectura):** 2026-12-17
- **Proyecto Firestore:** `cris-cosmeticos-accesorios`
- **Enlace objetivo:** `https://lh3.googleusercontent.com/d/1piFMo1EvU1hvLMtDI4ROY15LBO1nZyds`
- **Identificador Google Drive:** `1piFMo1EvU1hvLMtDI4ROY15LBO1nZyds`
- **SHA-256 verificado del archivo (HTTP 200, `image/jpeg`, 48 697 bytes):** `54dd1d072e5ce94d7dd0a07dd2acdc97e3bd9675c9403c4e39447985a0e1ec39`
- **Respaldo completo previo a cambios:** `auditoria/respaldo-imagen-1piFMo1EvU1hvLMtDI4ROY15LBO1nZyds.json`
- **Estado en producción:** **SIN MODIFICACIONES EJECUTADAS** (pendiente de confirmación explícita del administrador).

## Resumen del escaneo

- **Productos escaneados en `products`:** 870
- **Productos afectados:** 5
- **Coincidencias por variaciones de enlace Google Drive o SHA-256 en `imageAssets`:** 11 referencias en 5 productos
- **Coincidencias en `catalogConfig` / `configuracion` (logotipos oficiales, encabezado, pie de página, marcas):** **0** (intactos)

## Lista de productos afectados

| Código | Producto | ID Firestore | Familia | Referencias encontradas | Fotos válidas restantes | Portada resultante tras limpieza |
|---|---|---|---|---|---|---|
| `02326` | LABIAL LOCKED MATTE ITALIA DELUXE | `0obK670mv04kCOG8k64j` | Cosméticos | `images[6]`, `imageAssets[6].url` | 6 | Se conserva portada actual (`02326.webp`) |
| `AC55` | SANDALIAS 22000 | `7c2JBfbPUb5GJnlb4Iyd` | Accesorios | `image`, `images[0]`, `imageAssets[0].url` | 0 | Sin foto (`image: ""`, `images: []`) |
| `AC56` | SANDALIAS 22200 | `7qjoUMD2wguRVeJEEV1s` | Accesorios | `images[1]`, `imageAssets[1].url` | 1 | Se conserva portada actual (`Gemini_Generated_Image_plhg80plhg80plhg.jpg`) |
| `02688` | ANILLO RECIPIENTE PARA GOMA | `Uw4eSWr3f4uLKXZDD1Sd` | Accesorios | `images[3]`, `imageAssets[3].url` | 3 | Se conserva portada actual (`02608.jpg`) |
| `01886` | ACEITE CABELLO FLOWER SECRET | `j2CfEwDwh3DZvWp4jLXo` | Cosméticos | `images[1]`, `imageAssets[1].url` | 1 | Se conserva portada actual (`combo_flower.webp`) |

## Garantías del procedimiento controlado

1. Todas las demás fotografías válidas de los 5 productos permanecen intactas.
2. En `AC55` (donde la fotografía incorrecta es la portada y única foto), el parche deja `image: ""`, `images: []`, `imageAssets: []`.
3. `public/photo-reference-cleanup.js` limpia además cualquier campo heredado (`imageUrl`, `imageURL`, `photos`, `gallery`, `fotos`, `imagen`, `imagenes`, `imageSources`) y variantes (`image`, `images`, `imageAssets`, `swatchImage`, `swatchImageReference`, `swatchImageHistory`) si aparecieran en futuros registros.
4. En `public/product-image-editor.js` + `public/admin-app.js`, las fotos retiradas explícitamente por el administrador ya no se vuelven a reinyectar desde `previousImageUrls` ni campos antiguos al editar y guardar el producto.
5. No toca `catalogConfig`, `configuracion`, logotipo oficial, encabezado ni pie de página.

## Ejecución controlada (solo tras confirmación explícita del administrador)

1. Verificar el respaldo en `auditoria/respaldo-imagen-1piFMo1EvU1hvLMtDI4ROY15LBO1nZyds.json`.
2. Ejecutar primero simulación:
   ```bash
   node scripts/cleanup-incorrect-photo.mjs
   ```
3. Aplicar únicamente con token administrativo autorizado y confirmación explícita:
   ```bash
   FIREBASE_AUTH_TOKEN="<idToken>" node scripts/cleanup-incorrect-photo.mjs --apply --confirm=ELIMINAR_REFERENCIAS_1piFMo1EvU1hvLMtDI4ROY15LBO1nZyds
   ```
