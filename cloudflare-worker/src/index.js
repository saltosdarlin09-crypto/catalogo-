const IMAGE_FIELD = /image|photo|gallery|foto/i;
const INHERITED_URL_FIELDS = new Set(['url', 'src', 'secure_url']);
const TRANSFORMATION = /^(?:a|b|c|d|e|f|fl|g|h|q|r|t|w|x|y|z|ac|ar|br|cs|dpr|du|eo|fps|ki|l|o|pg|sp|vc|vs|zoom)_[\w.:-]+$/i;
const ADMIN_EMAIL = 'saltosdarlin09@gmail.com';
const FIREBASE_JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const MAX_FIRESTORE_PAGES = 20;
const MAX_FIRESTORE_RETRIES = 3;

function jsonResponse(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' }
  });
}

function corsHeaders(origin, allowedOrigins) {
  if (!origin || !allowedOrigins.has(origin)) return null;
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
}

function decodeBase64Url(value) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  return Uint8Array.from(atob(base64), character => character.charCodeAt(0));
}

function decodeJwtPart(value) {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value)));
}

let cachedJwks;
let cachedJwksExpiresAt = 0;

async function getFirebaseSigningKey(kid) {
  if (!cachedJwks || Date.now() >= cachedJwksExpiresAt) {
    const response = await fetch(FIREBASE_JWKS_URL);
    if (!response.ok) throw new Error('No se pudieron consultar las claves de Firebase Authentication.');
    const cacheControl = response.headers.get('Cache-Control') || '';
    const maxAge = Number(cacheControl.match(/max-age=(\d+)/i)?.[1] || 3600);
    cachedJwks = await response.json();
    cachedJwksExpiresAt = Date.now() + Math.min(maxAge, 21600) * 1000;
  }
  const key = cachedJwks.keys?.find(item => item.kid === kid && item.kty === 'RSA');
  if (!key) {
    cachedJwksExpiresAt = 0;
    throw new Error('El token de Firebase usa una clave de firma desconocida.');
  }
  return crypto.subtle.importKey('jwk', key, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
}

async function verifyFirebaseAdminToken(token, projectId) {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('El token de Firebase no tiene un formato válido.');
  const header = decodeJwtPart(parts[0]);
  const claims = decodeJwtPart(parts[1]);
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new Error('El algoritmo del token no es válido.');
  const key = await getFirebaseSigningKey(header.kid);
  const signedContent = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const signatureValid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, decodeBase64Url(parts[2]), signedContent);
  const now = Math.floor(Date.now() / 1000);
  if (!signatureValid || claims.aud !== projectId ||
      claims.iss !== `https://securetoken.google.com/${projectId}` ||
      typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 128 ||
      !Number.isFinite(claims.exp) || claims.exp <= now ||
      !Number.isFinite(claims.iat) || claims.iat > now + 300 ||
      !Number.isFinite(claims.auth_time) || claims.auth_time > now + 300 ||
      (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > now))) {
    throw new Error('El token de Firebase no es válido o ha expirado.');
  }
  const customAdmin = claims.admin === true;
  const provider = claims.firebase?.sign_in_provider;
  const configuredAdmin = String(claims.email || '').toLowerCase() === ADMIN_EMAIL &&
    claims.email_verified === true && (provider === 'google.com' || provider === 'password');
  if (!customAdmin && !configuredAdmin) {
    const error = new Error('La cuenta no tiene permisos de administrador.');
    error.status = 403;
    throw error;
  }
  return claims;
}

export function getCloudinaryPublicId(value, cloudName) {
  if (typeof value !== 'string' || !value.trim()) return null;
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname !== 'res.cloudinary.com' ||
      url.username || url.password || url.port) return null;

  const segments = url.pathname.split('/').filter(Boolean);
  if (segments[0] !== cloudName || segments[1] !== 'image' || segments[2] !== 'upload') return null;
  const deliverySegments = segments.slice(3);
  const versionIndex = deliverySegments.findIndex(segment => /^v\d+$/.test(segment));
  let publicSegments;
  if (versionIndex >= 0) {
    publicSegments = deliverySegments.slice(versionIndex + 1);
  } else {
    publicSegments = [...deliverySegments];
    while (publicSegments.length && publicSegments[0].split(',').every(part => TRANSFORMATION.test(part))) {
      publicSegments.shift();
    }
  }
  if (!publicSegments.length) return null;
  try {
    const decoded = publicSegments.map(segment => decodeURIComponent(segment));
    decoded[decoded.length - 1] = decoded[decoded.length - 1].replace(
      /\.(?:jpg|jpeg|png|gif|webp|avif|bmp|tif|tiff|svg|ico)$/i, ''
    );
    const publicId = decoded.join('/');
    return publicId && !publicId.startsWith('/') ? publicId : null;
  } catch {
    return null;
  }
}

function collectPublicIds(value, cloudName, fieldName = '') {
  const ids = new Set();
  function visit(current, name) {
    if (typeof current?.stringValue === 'string') {
      if (IMAGE_FIELD.test(name)) {
        const publicId = getCloudinaryPublicId(current.stringValue, cloudName);
        if (publicId) ids.add(publicId);
      }
      return;
    }
    if (current?.arrayValue) {
      (current.arrayValue.values || []).forEach(item => visit(item, name));
      return;
    }
    if (current?.mapValue) {
      Object.entries(current.mapValue.fields || {}).forEach(([key, item]) => {
        const childName = IMAGE_FIELD.test(key)
          ? key
          : IMAGE_FIELD.test(name) && INHERITED_URL_FIELDS.has(key)
            ? name
            : key;
        visit(item, childName);
      });
    }
  }
  visit(value, fieldName);
  return ids;
}

function removeAssetReferences(value, publicId, cloudName, fieldName = '') {
  if (typeof value?.stringValue === 'string') {
    const matches = IMAGE_FIELD.test(fieldName) &&
      getCloudinaryPublicId(value.stringValue, cloudName) === publicId;
    return { value: matches ? { stringValue: '' } : value, changed: matches };
  }
  if (value?.arrayValue) {
    let changed = false;
    const values = [];
    for (const item of value.arrayValue.values || []) {
      const result = removeAssetReferences(item, publicId, cloudName, fieldName);
      changed ||= result.changed;
      if (!(result.changed && IMAGE_FIELD.test(fieldName) && result.value.stringValue === '')) values.push(result.value);
    }
    return { value: changed ? { ...value, arrayValue: { ...value.arrayValue, values } } : value, changed };
  }
  if (value?.mapValue) {
    let changed = false;
    const fields = {};
    for (const [key, item] of Object.entries(value.mapValue.fields || {})) {
      const childName = IMAGE_FIELD.test(key)
        ? key
        : IMAGE_FIELD.test(fieldName) && INHERITED_URL_FIELDS.has(key)
          ? fieldName
          : key;
      const result = removeAssetReferences(item, publicId, cloudName, childName);
      fields[key] = result.value;
      changed ||= result.changed;
    }
    return { value: changed ? { ...value, mapValue: { ...value.mapValue, fields } } : value, changed };
  }
  return { value, changed: false };
}

function fieldPath(key) {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ? key : `\`${key.replace(/\\/g, '\\\\').replace(/`/g, '\\`')}\``;
}

function firestoreDocumentUrl(projectId, path) {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/${path}`;
}

async function firestoreRequest(url, token, options = {}) {
  return fetch(url, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, ...(options.headers || {}) }
  });
}

async function fetchProduct(projectId, productId, token) {
  const url = firestoreDocumentUrl(projectId, `products/${encodeURIComponent(productId)}`);
  const response = await firestoreRequest(url, token);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Firestore no pudo consultar el producto (${response.status}).`);
  return response.json();
}

async function hasOtherProductReference(projectId, targetDocumentName, publicId, cloudName, token) {
  let pageToken = '';
  for (let page = 0; page < MAX_FIRESTORE_PAGES; page++) {
    const url = new URL(firestoreDocumentUrl(projectId, 'products'));
    url.searchParams.set('pageSize', '1000');
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    const response = await firestoreRequest(url, token);
    if (!response.ok) throw new Error(`Firestore no pudo revisar las fotos compartidas (${response.status}).`);
    const result = await response.json();
    for (const document of result.documents || []) {
      if (document.name === targetDocumentName) continue;
      if (collectPublicIds({ mapValue: { fields: document.fields || {} } }, cloudName).has(publicId)) return true;
    }
    pageToken = result.nextPageToken || '';
    if (!pageToken) return false;
  }
  throw new Error('El inventario supera el límite de verificación de fotos compartidas; no se borró ninguna imagen.');
}

async function destroyCloudinaryImage(publicId, env) {
  const timestamp = Math.floor(Date.now() / 1000);
  const canonical = `invalidate=true&public_id=${publicId}&timestamp=${timestamp}${env.CLOUDINARY_API_SECRET}`;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(canonical)));
  const signature = [...digest].map(value => value.toString(16).padStart(2, '0')).join('');
  const body = new URLSearchParams({
    public_id: publicId,
    invalidate: 'true',
    timestamp: String(timestamp),
    api_key: env.CLOUDINARY_API_KEY,
    signature
  });
  const response = await fetch(`https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/image/destroy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  });
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error('Cloudinary devolvió una respuesta inválida.');
  }
  if (!response.ok || !['ok', 'not found'].includes(result.result)) {
    throw new Error(result.error?.message || `Cloudinary no confirmó el borrado (${result.result || response.status}).`);
  }
  return result.result;
}

async function patchProductImageReferences(productId, publicId, cloudName, token, projectId) {
  let lastError;
  for (let attempt = 0; attempt < MAX_FIRESTORE_RETRIES; attempt++) {
    try {
      const document = await fetchProduct(projectId, productId, token);
      if (!document) throw new Error('El producto ya no existe en Firestore.');
      const changedFields = {};
      for (const [key, value] of Object.entries(document.fields || {})) {
        const result = removeAssetReferences(value, publicId, cloudName, key);
        if (result.changed) changedFields[key] = result.value;
      }
      const updateMask = Object.keys(changedFields);
      if (!updateMask.length) return false;
      const url = new URL(firestoreDocumentUrl(
        projectId, `products/${encodeURIComponent(productId)}`
      ));
      updateMask.forEach(path => url.searchParams.append('updateMask.fieldPaths', fieldPath(path)));
      url.searchParams.set('currentDocument.exists', 'true');
      const response = await firestoreRequest(url, token, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: changedFields })
      });
      if (response.ok) return true;
      const message = await response.text();
      lastError = new Error(`Firestore rechazó la actualización (${response.status}): ${message.slice(0, 300)}`);
    } catch (error) {
      lastError = error;
    }
    if (attempt < MAX_FIRESTORE_RETRIES - 1) {
      await new Promise(resolve => setTimeout(resolve, 200 * (2 ** attempt)));
    }
  }
  throw lastError || new Error('Firestore no pudo actualizar la referencia de la foto.');
}

async function deleteImage(request, env) {
  const authorization = request.headers.get('Authorization') || '';
  const tokenMatch = authorization.match(/^Bearer ([^\s]+)$/);
  if (!tokenMatch) return jsonResponse({ error: 'Se requiere una sesión de Firebase.' }, 401, {});
  try {
    await verifyFirebaseAdminToken(tokenMatch[1], env.FIREBASE_PROJECT_ID);
  } catch (error) {
    return jsonResponse({ error: error.message }, error.status || 401, {});
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'El cuerpo JSON no es válido.' }, 400, {});
  }
  const productId = body?.productId;
  const imageUrl = body?.imageUrl;
  if (typeof productId !== 'string' || !productId.trim() || productId.includes('/') || productId.length > 1500) {
    return jsonResponse({ error: 'El producto indicado no es válido.' }, 400, {});
  }
  const requestedPublicId = getCloudinaryPublicId(imageUrl, env.CLOUDINARY_CLOUD_NAME);
  if (!requestedPublicId) return jsonResponse({ error: 'La URL no pertenece a una imagen compatible de Cloudinary.' }, 400, {});

  let product;
  try {
    product = await fetchProduct(env.FIREBASE_PROJECT_ID, productId, tokenMatch[1]);
  } catch (error) {
    return jsonResponse({ error: error.message }, 502, {});
  }
  if (!product) return jsonResponse({ error: 'No se encontró el producto en Firestore.' }, 404, {});
  const targetDocumentName = product.name;
  const currentIds = collectPublicIds({ mapValue: { fields: product.fields || {} } }, env.CLOUDINARY_CLOUD_NAME);
  const publicId = [...currentIds].find(id => id === requestedPublicId);
  if (!publicId) {
    return jsonResponse({ removed: false, alreadyRemoved: true, cloudinaryDeleted: false }, 200, {});
  }

  let shared;
  try {
    shared = await hasOtherProductReference(
      env.FIREBASE_PROJECT_ID, targetDocumentName, publicId, env.CLOUDINARY_CLOUD_NAME, tokenMatch[1]
    );
  } catch (error) {
    return jsonResponse({ error: error.message }, 502, {});
  }

  let cloudinaryResult = 'shared';
  if (!shared) {
    try {
      cloudinaryResult = await destroyCloudinaryImage(publicId, env);
    } catch (error) {
      return jsonResponse({ error: error.message, firestoreKept: true, retryable: true }, 502, {});
    }
  }

  try {
    await patchProductImageReferences(productId, publicId, env.CLOUDINARY_CLOUD_NAME, tokenMatch[1], env.FIREBASE_PROJECT_ID);
  } catch (error) {
    return jsonResponse({
      error: `Cloudinary confirmó el borrado, pero Firestore conservó el registro para reintentar: ${error.message}`,
      cloudinaryDeleted: !shared,
      firestoreKept: true,
      retryable: true
    }, 503, {});
  }
  return jsonResponse({
    removed: true,
    cloudinaryDeleted: !shared,
    cloudinaryResult,
    sharedByAnotherProduct: shared
  }, 200, {});
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    const allowedOrigins = new Set(String(env.ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean));
    const headers = corsHeaders(origin, allowedOrigins);
    if (!headers) return jsonResponse({ error: 'Origen no autorizado.' }, 403, {});
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== 'POST' || new URL(request.url).pathname !== '/delete') {
      return jsonResponse({ error: 'Ruta no encontrada.' }, 404, headers);
    }
    if (!env.FIREBASE_PROJECT_ID || !env.CLOUDINARY_CLOUD_NAME ||
        !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET) {
      return jsonResponse({ error: 'El Worker no está configurado correctamente.' }, 503, headers);
    }
    const response = await deleteImage(request, env);
    const responseBody = await response.text();
    return new Response(responseBody, {
      status: response.status,
      headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' }
    });
  }
};

export { collectPublicIds, removeAssetReferences, verifyFirebaseAdminToken };
