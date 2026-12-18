import { CLOUDINARY_CLOUD_NAME, CLOUDINARY_UPLOAD_PRESET } from "./cloudinary-config.js";

export function isValidCloudinaryImageUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.hostname !== 'res.cloudinary.com') return false;
    const segments = url.pathname.split('/').filter(Boolean);
    const uploadIndex = segments.findIndex((segment, index) => segment === 'image' && segments[index + 1] === 'upload');
    return uploadIndex >= 0 && segments[uploadIndex + 2] !== undefined;
  } catch {
    return false;
  }
}

export function getCloudinaryPublicId(value) {
  if (!isValidCloudinaryImageUrl(value)) return null;
  try {
    const url = new URL(value.trim());
    const segments = url.pathname.split('/').filter(Boolean);
    const uploadIndex = segments.findIndex((segment, index) => segment === 'image' && segments[index + 1] === 'upload');
    const deliverySegments = segments.slice(uploadIndex + 2);
    const versionIndex = deliverySegments.findIndex(segment => /^v\d+$/.test(segment));
    let publicSegments;
    if (versionIndex >= 0) {
      publicSegments = deliverySegments.slice(versionIndex + 1);
    } else {
      publicSegments = [...deliverySegments];
      const isTransformation = segment => segment.split(',').every(part =>
        /^(?:a|b|c|d|e|f|fl|g|h|q|r|t|w|x|y|z|ac|ar|br|cs|dpr|du|eo|fps|ki|l|o|pg|sp|vc|vs|zoom)_[\w.:-]+$/i.test(part)
      );
      while (publicSegments.length && isTransformation(publicSegments[0])) publicSegments.shift();
    }
    if (!publicSegments.length) return null;
    const last = publicSegments.length - 1;
    publicSegments[last] = decodeURIComponent(publicSegments[last])
      .replace(/\.(?:jpg|jpeg|png|gif|webp|avif|bmp|tif|tiff|svg|ico)$/i, '');
    return publicSegments.map((segment, index) => index === last ? segment : decodeURIComponent(segment)).join('/');
  } catch {
    return null;
  }
}

// Admite Cloudinary y también cualquier URL web válida o imagen directa externa (zarimport, worldshop, unsplash, etc.)
export function isValidImageUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  const raw = value.trim();
  // Only externally hosted HTTPS images are accepted for catalog records.
  // Base64 data is handled solely by the legacy migration utility.
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function optimizeCloudinaryImageUrl(value) {
  const url = String(value || '').trim();
  if (!isValidCloudinaryImageUrl(url)) return url;
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split('/');
    const uploadIndex = segments.findIndex((segment, index) => segment === 'image' && segments[index + 1] === 'upload');
    const transformIndex = uploadIndex + 2;
    const isTransformation = segment => segment.split(',').every(part => /^(?:a|b|c|d|e|f|fl|g|h|q|r|t|w|x|y|z|ac|ar|br|cs|dpr|du|eo|fps|ki|l|o|pg|sp|vc|vs|zoom)_[\w.:-]+$/i.test(part));
    let existingTransformIndex = -1;
    const existingTransformParts = new Set();
    for (let index = transformIndex; index < segments.length && !/^v\d+$/.test(segments[index]); index++) {
      if (!isTransformation(segments[index])) break;
      if (existingTransformIndex < 0) existingTransformIndex = index;
      segments[index].split(',').forEach(part => existingTransformParts.add(part));
    }
    if (existingTransformIndex < 0) {
      segments.splice(transformIndex, 0, 'f_auto,q_auto');
    } else {
      if (!existingTransformParts.has('f_auto')) segments[existingTransformIndex] += ',f_auto';
      if (!existingTransformParts.has('q_auto')) segments[existingTransformIndex] += ',q_auto';
    }
    parsed.pathname = segments.join('/');
    return parsed.href;
  } catch {
    return url;
  }
}

// Conjunto limitado de anchos: pocas transformaciones derivadas en Cloudinary Free
// y caché compartida entre tarjetas, galerías y banners.
export const CLOUDINARY_RESPONSIVE_WIDTHS = Object.freeze([160, 320, 480, 640, 960, 1280]);
const AUTO_ONLY_PART = /^(?:f_auto|q_auto(?::[a-z]+)?|c_limit|w_\d+|h_\d+|dpr_[\d.]+)$/i;
const TRANSFORMATION_PART = /^(?:a|b|c|d|e|f|fl|g|h|q|r|t|w|x|y|z|ac|ar|br|cs|dpr|du|eo|fps|ki|l|o|pg|sp|vc|vs|zoom)_[\w.:-]+$/i;

export function snapCloudinaryWidth(width) {
  const wanted = Math.max(1, Math.round(Number(width) || 640));
  return CLOUDINARY_RESPONSIVE_WIDTHS.find(size => size >= wanted) || CLOUDINARY_RESPONSIVE_WIDTHS.at(-1);
}

/**
 * Devuelve la misma fotografía de Cloudinary limitada a un ancho del conjunto fijo.
 * c_limit nunca amplía ni recorta: conserva proporciones, colores y la imagen original.
 * Se conservan las transformaciones propias (recortes del editor, e_trim); solo se
 * sustituyen los segmentos automáticos f_auto/q_auto/w_/h_ anteriores.
 * URLs firmadas, de otros servidores o inválidas se devuelven sin cambios.
 */
export function cloudinarySizedUrl(value, width) {
  const url = String(value || '').trim();
  if (!isValidCloudinaryImageUrl(url)) return url;
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split('/');
    const uploadIndex = segments.findIndex((segment, index) => segment === 'image' && segments[index + 1] === 'upload');
    const start = uploadIndex + 2;
    if (segments.slice(start).some(segment => /^s--/.test(segment))) return url;
    let end = start;
    while (end < segments.length - 1 && !/^v\d+$/.test(segments[end]) && segments[end].split(',').every(part => TRANSFORMATION_PART.test(part))) end++;
    const own = segments.slice(start, end).filter(segment => !segment.split(',').every(part => AUTO_ONLY_PART.test(part)));
    parsed.pathname = [...segments.slice(0, start), ...own, `c_limit,w_${snapCloudinaryWidth(width)},q_auto,f_auto`, ...segments.slice(end)].join('/');
    return parsed.href;
  } catch {
    return url;
  }
}

export function cloudinarySrcset(value, widths = [320, 480, 640]) {
  if (!isValidCloudinaryImageUrl(value)) return '';
  return [...new Set(widths.map(snapCloudinaryWidth))].map(width => `${cloudinarySizedUrl(value, width)} ${width}w`).join(', ');
}

export function optimizeBrandLogoUrl(value) {
  const optimized = optimizeCloudinaryImageUrl(value);
  if (!isValidCloudinaryImageUrl(optimized)) return optimized;
  try {
    const parsed = new URL(optimized);
    const segments = parsed.pathname.split('/');
    const uploadIndex = segments.findIndex((segment, index) => segment === 'image' && segments[index + 1] === 'upload');
    const transformIndex = uploadIndex + 2;
    let trimFound = false;
    for (let index = transformIndex; index < segments.length && !/^v\d+$/.test(segments[index]); index++) {
      if (!/^(?:a|b|c|d|e|f|fl|g|h|q|r|t|w|x|y|z|ac|ar|br|cs|dpr|du|eo|fps|ki|l|o|pg|sp|vc|vs|zoom)_/i.test(segments[index])) break;
      if (segments[index].split(',').includes('e_trim')) trimFound = true;
    }
    if (!trimFound) segments[transformIndex] += ',e_trim';
    parsed.pathname = segments.join('/');
    return parsed.href;
  } catch {
    return optimized;
  }
}

export async function trimBrandLogoWhitespace(file) {
  if (!file || String(file.type || '').toLowerCase() === 'image/gif' ||
      typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file;

  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return file;
  }

  try {
    const { width, height } = bitmap;
    if (!width || !height) return file;
    const source = document.createElement('canvas');
    source.width = width;
    source.height = height;
    const context = source.getContext('2d', { alpha: true });
    if (!context) return file;
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, width, height);
    const isBlank = (x, y) => {
      const offset = (y * width + x) * 4;
      const alpha = data[offset + 3];
      return alpha <= 16 || (alpha >= 245 && data[offset] >= 245 && data[offset + 1] >= 245 && data[offset + 2] >= 245);
    };
    const blankRatio = (start, end, fixed, horizontal) => {
      const length = end - start;
      let blank = 0;
      for (let index = start; index < end; index++) {
        if (horizontal ? isBlank(index, fixed) : isBlank(fixed, index)) blank++;
      }
      return blank / length;
    };
    const maxX = Math.floor(width * 0.4);
    const maxY = Math.floor(height * 0.4);
    let left = 0;
    let right = width;
    let top = 0;
    let bottom = height;
    while (left < maxX && blankRatio(top, bottom, left, false) >= 0.995) left++;
    while (right > width - maxX && blankRatio(top, bottom, right - 1, false) >= 0.995) right--;
    while (top < maxY && blankRatio(left, right, top, true) >= 0.995) top++;
    while (bottom > height - maxY && blankRatio(left, right, bottom - 1, true) >= 0.995) bottom--;
    const cropWidth = right - left;
    const cropHeight = bottom - top;
    if (cropWidth < width * 0.5 || cropHeight < height * 0.5 || (left === 0 && top === 0 && right === width && bottom === height)) return file;

    const cropped = document.createElement('canvas');
    cropped.width = cropWidth;
    cropped.height = cropHeight;
    const croppedContext = cropped.getContext('2d', { alpha: true });
    if (!croppedContext) return file;
    croppedContext.drawImage(bitmap, left, top, cropWidth, cropHeight, 0, 0, cropWidth, cropHeight);
    const blob = await new Promise(resolve => cropped.toBlob(resolve, 'image/png'));
    if (!blob || typeof File !== 'function') return file;
    const filename = String(file.name || 'logo').replace(/\.[^.]+$/, '') + '.png';
    return new File([blob], filename, { type: 'image/png', lastModified: Date.now() });
  } catch {
    return file;
  } finally {
    bitmap.close?.();
  }
}

export const CLOUDINARY_FREE_MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const FREE_ALLOWED_IMAGE_TYPES = new Set(['image/jpeg','image/png','image/webp','image/gif','image/avif']);


// Optimización local: se ejecuta solo si el archivo supera el límite preventivo.
// No activa funciones de pago ni modifica las imágenes almacenadas anteriormente.
const UPLOAD_TARGET_BYTES = Math.floor(CLOUDINARY_FREE_MAX_UPLOAD_BYTES * 0.94);
const IMAGE_QUALITY_STEPS = [0.96, 0.92, 0.88, 0.84, 0.80];

export async function prepareImageForFreeUpload(file) {
  if (!file || !Number.isFinite(file.size) || file.size <= CLOUDINARY_FREE_MAX_UPLOAD_BYTES) return file;
  const mimeType = String(file.type || '').toLowerCase();
  if (mimeType === 'image/gif') {
    throw new Error('El GIF supera 8 MB. Para conservar la animación, reduce el archivo antes de subirlo.');
  }
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') {
    throw new Error('Este navegador no permite optimizar automáticamente esta imagen. Utiliza Chrome, Edge o Firefox actualizado.');
  }

  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch (error) {
    throw new Error('No se pudo abrir la imagen para optimizarla. Comprueba que el formato sea compatible.', { cause: error });
  }
  try {
    const width = bitmap.width;
    const height = bitmap.height;
    if (!width || !height) throw new Error('La imagen tiene dimensiones inválidas.');
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { alpha: true });
    if (!context) throw new Error('No se pudo preparar el compresor de imágenes.');
    // WebP conserva transparencias y suele ocupar menos que PNG sin alterar el color perceptiblemente.
    const outputType = 'image/webp';
    const toBlob = quality => new Promise((resolve, reject) => {
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('No se pudo convertir la fotografía.')), outputType, quality);
    });

    let scale = 1;
    for (let dimensionAttempt = 0; dimensionAttempt < 8; dimensionAttempt++) {
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of IMAGE_QUALITY_STEPS) {
        const blob = await toBlob(quality);
        // Algunos navegadores ignoran WebP y devuelven PNG: comprobar el tipo real.
        if (blob.type !== outputType) throw new Error('Este navegador no permite comprimir en WebP.');
        if (blob.size <= UPLOAD_TARGET_BYTES) {
          const filename = String(file.name || 'imagen').replace(/\.[^.]+$/, '') + '.webp';
          return new File([blob], filename, { type: outputType, lastModified: Date.now() });
        }
      }
      scale *= 0.82;
    }
    throw new Error('No se pudo reducir la fotografía a menos de 8 MB sin reducirla demasiado. Prueba una imagen de menor resolución.');
  } finally {
    bitmap.close?.();
  }
}

// Reintento limitado: solo fallos de red o del servidor (5xx/408). Nunca ante cuotas, límites o datos inválidos.
export const CLOUDINARY_UPLOAD_MAX_ATTEMPTS = 2;
const CLOUDINARY_RETRY_DELAY_MS = 1200;
const waitForRetry = ms => new Promise(resolve => setTimeout(resolve, ms));

const MIME_TO_EXTENSION = Object.freeze({
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif'
});

function generateUniqueImageToken(length = 6) {
  const bytesCount = Math.max(3, Math.ceil(length / 2));
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    const bytes = new Uint8Array(bytesCount);
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('').slice(0, length);
  }
  return (Date.now().toString(16) + Math.random().toString(16).slice(2)).slice(-length).padStart(length, '0');
}

function sanitizeImageSegment(value, { uppercase = false, maxLength = 40 } = {}) {
  const cleaned = String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .replace(/_+/g, '_')
    .slice(0, maxLength);
  return uppercase ? cleaned.toUpperCase() : cleaned.toLowerCase();
}

export function buildUniqueProductImageFilename(originalName = 'imagen.jpg', {
  productCode = '',
  variantName = '',
  mimeType = '',
  uniqueToken = ''
} = {}) {
  const basename = String(originalName || 'imagen').replace(/\\/g, '/').split('/').pop().trim();
  const dotIndex = basename.lastIndexOf('.');
  const rawStem = dotIndex > 0 ? basename.slice(0, dotIndex) : basename;
  const rawExt = dotIndex > 0 ? basename.slice(dotIndex + 1).toLowerCase().replace(/[^a-z0-9]/g, '') : '';
  const mimeExt = MIME_TO_EXTENSION[String(mimeType || '').toLowerCase()] || '';
  const extension = mimeExt || (['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif'].includes(rawExt) ? (rawExt === 'jpeg' ? 'jpg' : rawExt) : 'jpg');

  const codePart = sanitizeImageSegment(productCode, { uppercase: true, maxLength: 32 });
  const variantPart = sanitizeImageSegment(variantName, { uppercase: false, maxLength: 20 });
  const stemPart = sanitizeImageSegment(rawStem, { uppercase: false, maxLength: 40 }) || 'imagen';
  const tokenPart = sanitizeImageSegment(uniqueToken, { uppercase: false, maxLength: 16 }) || generateUniqueImageToken(6);

  const parts = [codePart, variantPart, stemPart, tokenPart].filter(Boolean);
  return `${parts.join('_')}.${extension}`;
}

function createRenamedUploadFile(file, uniqueFilename) {
  if (!file || !uniqueFilename) return file;
  if (typeof File === 'function') {
    try {
      return new File([file], uniqueFilename, {
        type: file.type || 'application/octet-stream',
        lastModified: Number.isFinite(file.lastModified) ? file.lastModified : Date.now()
      });
    } catch {
      return file;
    }
  }
  return file;
}

export function createImageUploader({
  cloudName = CLOUDINARY_CLOUD_NAME,
  uploadPreset = CLOUDINARY_UPLOAD_PRESET,
  preserveOriginal = false,
  includeMetadata = false
} = {}) {
  return async function uploadImageToCloudinary(file, category, { signal, productCode = '', variantName = '' } = {}) {
    if (!file) throw new Error('Selecciona un archivo de imagen.');
    if (!/^[a-zA-Z0-9_-]+$/.test(String(cloudName)) || cloudName === 'YOUR_CLOUD_NAME') {
      throw new Error('Configura correctamente CLOUDINARY_CLOUD_NAME.');
    }
    if (!String(uploadPreset || '').trim() || uploadPreset === 'YOUR_UNSIGNED_UPLOAD_PRESET') {
      throw new Error('Configura correctamente CLOUDINARY_UPLOAD_PRESET.');
    }
    const allowed = new Set(['products','variant-products','variant-swatches','banners','logos','brands','store','settings','store-logos','brand-logos','category-logos','variants']);
    if (category && !allowed.has(category)) throw new Error('La categoría de imagen no es válida.');
    if (file.type && !FREE_ALLOWED_IMAGE_TYPES.has(String(file.type).toLowerCase())) {
      throw new Error('Formato no permitido. Usa JPG, PNG, WEBP, GIF o AVIF.');
    }
    const brandLogoFile = category === 'brand-logos' ? await trimBrandLogoWhitespace(file) : file;
    if (preserveOriginal && Number.isFinite(brandLogoFile.size) && brandLogoFile.size > CLOUDINARY_FREE_MAX_UPLOAD_BYTES) {
      throw new Error('La fotografía original supera 8 MB. Para conservar su calidad, no se comprimió; reduce su tamaño antes de subirla.');
    }
    const preparedFile = preserveOriginal ? brandLogoFile : await prepareImageForFreeUpload(brandLogoFile);
    if (Number.isFinite(preparedFile.size) && preparedFile.size > CLOUDINARY_FREE_MAX_UPLOAD_BYTES) {
      throw new Error('No se pudo reducir la fotografía a menos de 8 MB.');
    }
    // Identificador único compatible con el flujo unsigned de Cloudinary (sin enviar credenciales ni sobrescribir public_id).
    const uniqueFilename = buildUniqueProductImageFilename(preparedFile.name || file.name || 'imagen.jpg', {
      productCode,
      variantName,
      mimeType: preparedFile.type || file.type || ''
    });
    const uploadFile = createRenamedUploadFile(preparedFile, uniqueFilename);
    const formData = new FormData();
    formData.append('file', uploadFile, uniqueFilename);
    formData.append('upload_preset', uploadPreset);
    if (category) formData.append('folder', `catalog/${category}`);

    let response;
    for (let attempt = 1; ; attempt++) {
      if (signal?.aborted) throw new Error('Subida cancelada.');
      try {
        response = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
          method: 'POST', body: formData, signal
        });
      } catch (error) {
        if (error?.name === 'AbortError') throw new Error('Subida cancelada.', {cause: error});
        if (attempt < CLOUDINARY_UPLOAD_MAX_ATTEMPTS) { await waitForRetry(CLOUDINARY_RETRY_DELAY_MS * attempt); continue; }
        throw new Error('No fue posible conectar con Cloudinary. Comprueba tu conexión a Internet.', {cause: error});
      }
      if ((response.status >= 500 || response.status === 408) && attempt < CLOUDINARY_UPLOAD_MAX_ATTEMPTS) {
        await waitForRetry(CLOUDINARY_RETRY_DELAY_MS * attempt);
        continue;
      }
      break;
    }
    let result;
    try { result = await response.json(); }
    catch { throw new Error('Cloudinary devolvió una respuesta inválida.'); }
    if (!response.ok) {
      const cloudinaryMessage = String(result?.error?.message || 'Error al subir imagen a Cloudinary');
      if (response.status === 420 || response.status === 429 || /quota|limit|credits|exceeded/i.test(cloudinaryMessage)) {
        throw new Error('Cloudinary rechazó la subida por límite o cuota. Revisa el uso del plan gratuito; no se activará ningún servicio de pago.');
      }
      throw new Error(cloudinaryMessage);
    }
    if (!isValidCloudinaryImageUrl(result?.secure_url)) {
      throw new Error('Cloudinary no devolvió una URL de imagen segura.');
    }
    if (includeMetadata) {
      if (typeof result.public_id !== 'string' || !result.public_id.trim()) {
        throw new Error('Cloudinary no devolvió el public_id de la fotografía.');
      }
      return {
        url: result.secure_url,
        public_id: result.public_id,
        bytes: Number.isFinite(result.bytes) ? result.bytes : preparedFile.size,
        format: String(result.format || '')
      };
    }
    return result.secure_url;
  };
}
