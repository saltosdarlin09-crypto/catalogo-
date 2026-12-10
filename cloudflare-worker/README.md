# Borrado seguro de fotos con Cloudflare Workers Free

Este Worker elimina imágenes de Cloudinary antes de retirar sus referencias de Firestore. No usa Firebase Cloud Functions, Firebase Storage, claves de cuenta de servicio ni el plan Blaze. La autorización se realiza verificando el ID token firmado de Firebase Authentication; Firestore REST recibe el mismo token y aplica las reglas existentes de administrador.

El Worker conserva las fotos que todavía están referenciadas por otro producto. Para una foto compartida quita la referencia del producto actual e informa que el archivo permanece en Cloudinary. Si Cloudinary no confirma el borrado, no modifica Firestore. Si Firestore falla luego del borrado, reintenta tres veces; al reintentar la operación, la respuesta idempotente `not found` de Cloudinary permite terminar la limpieza.

## 1. Crear la cuenta gratuita

1. Crea o inicia sesión en Cloudflare en <https://dash.cloudflare.com/>.
2. Abre **Workers & Pages** y crea una aplicación Worker. No elijas un plan de pago ni agregues una tarjeta.
3. En una terminal con Node.js, cambia a la carpeta `cloudflare-worker` del proyecto.
4. Inicia sesión en Wrangler:

   ```powershell
   npx wrangler login
   ```

## 2. Obtener credenciales de Cloudinary

En Cloudinary, abre **Console > Settings > API Keys** y ten a mano el API Key y API Secret del mismo cloud `c0jrtlzu`. Se guardarán como secretos en el paso 4. No los pongas en archivos, variables `[vars]`, el navegador ni el chat.

## 3. Revisar configuración y desplegar el Worker

`wrangler.toml` ya contiene el proyecto Firebase, el cloud name de Cloudinary y los dos orígenes del sitio publicados. Si utilizas un dominio propio, añade su origen HTTPS exacto a `ALLOWED_ORIGINS`, separado por coma. No agregues `*`.

Despliega desde `cloudflare-worker`:

```powershell
npx wrangler deploy
```

Wrangler mostrará una URL similar a `https://cris-catalog-image-delete.<tu-subdominio>.workers.dev`. Copia esa URL base. En este primer despliegue las operaciones de borrado responden temporalmente que el Worker no está configurado hasta que guardes los secretos.

## 4. Guardar credenciales de Cloudinary como secretos

Desde `cloudflare-worker`, configura cada secreto. Wrangler solicitará el valor de forma interactiva:

```powershell
npx wrangler secret put CLOUDINARY_API_KEY
npx wrangler secret put CLOUDINARY_API_SECRET
```

En el Dashboard también puedes abrir el Worker en **Settings > Variables and Secrets > Add** y agregar `CLOUDINARY_API_KEY` y `CLOUDINARY_API_SECRET` como tipo **Secret**. No configures estos valores como texto plano ni en `[vars]`.

## 5. Conectar el administrador al Worker

Abre `public/cloudinary-config.js` y reemplaza el valor vacío de `CLOUDINARY_DELETE_WORKER_URL` por la URL desplegada, sin `/delete` al final:

```js
export const CLOUDINARY_DELETE_WORKER_URL = 'https://cris-catalog-image-delete.<tu-subdominio>.workers.dev';
```

Desde la raíz del proyecto, publica únicamente Hosting:

```powershell
firebase deploy --only hosting
```

Este comando no despliega Functions ni cambia el plan de Firebase. El Worker solo permite solicitudes desde los orígenes configurados y exige que el administrador haya iniciado sesión en Firebase.

## 6. Uso y reintentos

1. En el panel, inicia sesión como administrador y edita el producto.
2. En la galería, pulsa **Quitar esta fotografía** y confirma el borrado permanente.
3. El panel contacta el Worker. El Worker verifica el token y que el producto de Firestore tenga una referencia a esa imagen; obtiene el `public_id` de la URL Cloudinary guardada.
4. Si ningún otro producto la utiliza, envía a Cloudinary una solicitud firmada con `invalidate=true`. Solo tras recibir `ok` o `not found` elimina la referencia de Firestore.
5. Si Cloudinary o Firestore devuelve un error, el panel muestra el motivo y conserva la foto en el editor para reintentar. En un fallo persistente de Firestore, la referencia se conserva y puede volver a enviarse; el borrado de Cloudinary es idempotente.

También se usa el Worker antes de eliminar un producto o vaciar el inventario. Enlaces externos HTTPS no se pueden borrar desde Cloudinary y continúan eliminándose solo del catálogo/Firestore.

## 7. Cuotas y comprobación

Workers Free tiene cuotas y límites sujetos a la cuenta y a las condiciones vigentes de Cloudflare. Esta configuración no solicita activar Blaze ni configurar billing de Firebase. Antes de usarlo con un catálogo grande, consulta los límites de Workers Free en <https://developers.cloudflare.com/workers/platform/pricing/>.

En Cloudflare, revisa **Workers & Pages > tu Worker > Logs**. Un error de Cloudinary deja intacta la referencia Firestore; un fallo de Firestore después de confirmar el borrado informa que se puede reintentar.
