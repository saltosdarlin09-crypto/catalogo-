/**
 * CRIS Cosmétics y Accesorios — Worker protegido de Usuarios, Roles y Permisos.
 *
 * Arquitectura de costo $0/mes compatible con Firebase Spark + Cloudflare Workers Free:
 * - No expone contraseñas ni directorio de empleados al navegador.
 * - Resuelve `usuario + contraseña` en servidor sobre `staffUsernames/{username}` (colección privada).
 * - Valida credenciales con Firebase Identity Toolkit y emite Custom Token oficial para `signInWithCustomToken`.
 * - Protege todas las operaciones de gestión exclusivamente al Propietario autenticado.
 * - Permite a empleados autenticados cambiar su propia contraseña (sin tocar al propietario ni su rol).
 */

const FIREBASE_JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const GOOGLE_TOKEN_URI = 'https://oauth2.googleapis.com/token';
const CUSTOM_TOKEN_AUD = 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit';
const INTERNAL_STAFF_EMAIL_DOMAIN = 'staff.criscosmetics.internal';
const DEFAULT_OWNER_EMAIL = 'saltosdarlin09@gmail.com';
const GENERIC_LOGIN_ERROR = 'Usuario o contraseña incorrectos.';

const RESERVED_USERNAMES = new Set([
  'root', 'system', 'admin', 'administrator', 'administrador',
  'owner', 'propietario', 'superadmin', 'superuser', 'support',
  'soporte', 'cris', 'criscosmetics', 'criscosmeticos', 'firebase',
  'security', 'seguridad', 'staff', 'empleado', 'empleados',
  'null', 'undefined', 'anonymous', 'guest', 'invitado',
  'test', 'api', 'auth', 'login', 'logout', 'me'
]);

const ALLOWED_EMPLOYEE_ROLES = new Set(['ops_admin', 'catalog_editor', 'inventory', 'sales', 'custom']);
const PERMISSION_ACTIONS = ['view', 'create', 'edit', 'delete', 'export'];
const MODULE_ALLOWED_ACTIONS = {
  dashboard: ['view'],
  products: ['view', 'create', 'edit', 'delete', 'export'],
  inventory: ['view', 'create', 'edit', 'delete', 'export'],
  orders: ['view', 'create', 'edit', 'delete', 'export'],
  storeDesign: ['view', 'edit'],
  reports: ['view', 'export'],
  users: [], // Exclusivo del propietario
  settings: ['view', 'edit'],
  tools: ['view', 'edit', 'delete', 'export']
};

// Rate limit en memoria por instancia del Worker (y soporte opcional para KV distribuido).
const memoryRateLimits = new Map();

function base64UrlEncodeBytes(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlEncodeJson(obj) {
  return base64UrlEncodeBytes(new TextEncoder().encode(JSON.stringify(obj)));
}

function decodeBase64Url(value) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  return Uint8Array.from(atob(base64), ch => ch.charCodeAt(0));
}

function decodeJwtPart(value) {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value)));
}

function pemToArrayBuffer(pem) {
  const cleaned = String(pem || '')
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN [A-Z ]+-----/g, '')
    .replace(/-----END [A-Z ]+-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function jsonResponse(body, status, cors) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...(cors || {}),
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

function buildCorsHeaders(origin, allowedOrigins) {
  if (!origin || !allowedOrigins.has(origin)) return null;
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
}

export function validateUsername(raw) {
  const username = String(raw || '').trim().toLowerCase();
  if (!username || username.includes('@') || username.length < 3 || username.length > 30) {
    return { valid: false, username, error: 'El usuario debe tener entre 3 y 30 caracteres y no llevar @.' };
  }
  if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username) || /\.\./.test(username) || /[._-]$/.test(username)) {
    return { valid: false, username, error: 'Usa solo letras minúsculas, números, punto, guion o guion bajo.' };
  }
  if (RESERVED_USERNAMES.has(username)) {
    return { valid: false, username, error: `El nombre de usuario «${username}» está reservado.` };
  }
  return { valid: true, username, error: '' };
}

export function validatePassword(raw, username = '') {
  const value = String(raw || '');
  if (value.length < 8 || value.length > 128) {
    return { valid: false, error: 'La contraseña debe tener entre 8 y 128 caracteres.' };
  }
  if (!/[A-Za-z]/.test(value) || !/[0-9]/.test(value)) {
    return { valid: false, error: 'La contraseña debe incluir al menos una letra y un número.' };
  }
  const cleanUser = String(username || '').trim().toLowerCase();
  if (cleanUser && value.toLowerCase().includes(cleanUser)) {
    return { valid: false, error: 'La contraseña no puede contener el nombre de usuario.' };
  }
  return { valid: true, error: '' };
}

export function normalizeEmployeePermissions(rawPermissions = {}) {
  const result = {};
  for (const [mod, allowed] of Object.entries(MODULE_ALLOWED_ACTIONS)) {
    const input = rawPermissions && typeof rawPermissions[mod] === 'object' ? rawPermissions[mod] : {};
    const entry = {};
    for (const action of PERMISSION_ACTIONS) {
      entry[action] = Boolean(allowed.includes(action) && input[action]);
    }
    if (allowed.length > 0 && (entry.create || entry.edit || entry.delete || entry.export)) {
      entry.view = true;
    }
    result[mod] = entry;
  }
  return result;
}

// Conversores Firestore REST <-> JS
function toFirestoreValue(value) {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (typeof value === 'string') return { stringValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(toFirestoreValue) } };
  if (typeof value === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

function fromFirestoreValue(val) {
  if (!val || typeof val !== 'object') return null;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('stringValue' in val) return val.stringValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) return (val.arrayValue.values || []).map(fromFirestoreValue);
  if ('mapValue' in val) {
    const out = {};
    for (const [k, v] of Object.entries(val.mapValue.fields || {})) out[k] = fromFirestoreValue(v);
    return out;
  }
  return null;
}

function fromFirestoreDoc(doc) {
  if (!doc || !doc.fields) return null;
  const out = {};
  for (const [k, v] of Object.entries(doc.fields)) out[k] = fromFirestoreValue(v);
  return out;
}

function toFirestoreFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v !== undefined) fields[k] = toFirestoreValue(v);
  }
  return fields;
}

export function createAdminUsersWorker(overrides = {}) {
  const fetchFn = overrides.fetch || globalThis.fetch.bind(globalThis);
  const nowFn = overrides.now || (() => Date.now());
  let cachedJwks = null;
  let cachedJwksExp = 0;
  let cachedServiceToken = null;
  let cachedServiceTokenExp = 0;

  async function importPrivateKey(pem) {
    return crypto.subtle.importKey(
      'pkcs8',
      pemToArrayBuffer(pem),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign']
    );
  }

  async function signJwtRs256(payload, privateKeyPem) {
    const header = { alg: 'RS256', typ: 'JWT' };
    const encoded = `${base64UrlEncodeJson(header)}.${base64UrlEncodeJson(payload)}`;
    const key = await importPrivateKey(privateKeyPem);
    const sig = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      key,
      new TextEncoder().encode(encoded)
    );
    return `${encoded}.${base64UrlEncodeBytes(new Uint8Array(sig))}`;
  }

  async function getServiceAccessToken(env) {
    const nowSec = Math.floor(nowFn() / 1000);
    if (cachedServiceToken && cachedServiceTokenExp > nowSec + 60) {
      return cachedServiceToken;
    }
    const email = env.FIREBASE_SERVICE_ACCOUNT_EMAIL;
    const keyPem = env.FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY;
    if (!email || !keyPem) {
      throw new Error('Faltan credenciales de cuenta de servicio en el Worker.');
    }
    const assertion = await signJwtRs256({
      iss: email,
      sub: email,
      aud: GOOGLE_TOKEN_URI,
      scope: 'https://www.googleapis.com/auth/cloud-platform https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit',
      iat: nowSec,
      exp: nowSec + 3600
    }, keyPem);
    const res = await fetchFn(GOOGLE_TOKEN_URI, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${encodeURIComponent(assertion)}`
    });
    const data = await res.json();
    if (!res.ok || !data.access_token) {
      throw new Error('No se pudo obtener token OAuth2 de cuenta de servicio.');
    }
    cachedServiceToken = data.access_token;
    cachedServiceTokenExp = nowSec + Number(data.expires_in || 3600);
    return cachedServiceToken;
  }

  async function mintFirebaseCustomToken(uid, claims, env) {
    const nowSec = Math.floor(nowFn() / 1000);
    const email = env.FIREBASE_SERVICE_ACCOUNT_EMAIL;
    const keyPem = env.FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY;
    return signJwtRs256({
      iss: email,
      sub: email,
      aud: CUSTOM_TOKEN_AUD,
      iat: nowSec,
      exp: nowSec + 3600,
      uid: String(uid),
      claims
    }, keyPem);
  }

  async function getFirebaseSigningKey(kid) {
    if (overrides.verifyKeyForKid) return overrides.verifyKeyForKid(kid);
    if (!cachedJwks || nowFn() >= cachedJwksExp) {
      const response = await fetchFn(FIREBASE_JWKS_URL);
      if (!response.ok) throw new Error('No se pudieron obtener claves públicas de Firebase Auth.');
      const cacheControl = response.headers?.get?.('Cache-Control') || '';
      const maxAge = Number(cacheControl.match(/max-age=(\d+)/i)?.[1] || 3600);
      cachedJwks = await response.json();
      cachedJwksExp = nowFn() + Math.min(maxAge, 21600) * 1000;
    }
    const jwk = cachedJwks.keys?.find(k => k.kid === kid && k.kty === 'RSA');
    if (!jwk) {
      cachedJwksExp = 0;
      throw new Error('Clave de firma del token desconocida.');
    }
    return crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  }

  async function verifyFirebaseIdToken(token, projectId) {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) throw new Error('Token inválido.');
    const header = decodeJwtPart(parts[0]);
    const claims = decodeJwtPart(parts[1]);
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') {
      throw new Error('Algoritmo de token no admitido.');
    }
    const key = await getFirebaseSigningKey(header.kid);
    const ok = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      decodeBase64Url(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
    const nowSec = Math.floor(nowFn() / 1000);
    if (!ok || claims.aud !== projectId ||
      claims.iss !== `https://securetoken.google.com/${projectId}` ||
      typeof claims.sub !== 'string' || !claims.sub ||
      !Number.isFinite(claims.exp) || claims.exp <= nowSec) {
      throw new Error('Sesión expirada o token inválido.');
    }
    return claims;
  }

  function isOwnerClaims(claims, env) {
    if (!claims || claims.staff === true) return false;
    const ownerUid = String(env.OWNER_UID || '').trim();
    if (ownerUid) {
      return claims.sub === ownerUid;
    }
    const ownerEmail = String(env.OWNER_EMAIL || DEFAULT_OWNER_EMAIL).trim().toLowerCase();
    const provider = claims.firebase?.sign_in_provider;
    return (
      claims.owner === true ||
      claims.admin === true ||
      (String(claims.email || '').trim().toLowerCase() === ownerEmail &&
        claims.email_verified === true &&
        (provider === 'google.com' || provider === 'password'))
    );
  }

  function firestoreDocUrl(projectId, docPath) {
    return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/${docPath}`;
  }

  async function fsGet(projectId, docPath, accessToken) {
    const res = await fetchFn(firestoreDocUrl(projectId, docPath), {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Error leyendo Firestore (${res.status}).`);
    return fromFirestoreDoc(await res.json());
  }

  async function fsSet(projectId, docPath, data, accessToken) {
    const res = await fetchFn(firestoreDocUrl(projectId, docPath), {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: toFirestoreFields(data) })
    });
    if (!res.ok) throw new Error(`Error guardando en Firestore (${res.status}).`);
    return fromFirestoreDoc(await res.json());
  }

  async function fsDelete(projectId, docPath, accessToken) {
    const res = await fetchFn(firestoreDocUrl(projectId, docPath), {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (res.status === 404) return true;
    if (!res.ok) throw new Error(`Error eliminando en Firestore (${res.status}).`);
    return true;
  }

  async function fsListCollection(projectId, collectionName, accessToken) {
    const docs = [];
    let pageToken = '';
    for (let page = 0; page < 10; page += 1) {
      const suffix = pageToken ? `?pageSize=100&pageToken=${encodeURIComponent(pageToken)}` : '?pageSize=100';
      const res = await fetchFn(`${firestoreDocUrl(projectId, collectionName)}${suffix}`, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      if (!res.ok) throw new Error(`Error listando ${collectionName} (${res.status}).`);
      const body = await res.json();
      for (const item of body.documents || []) {
        const uid = String(item.name || '').split('/').pop();
        const data = fromFirestoreDoc(item);
        if (data) docs.push({ uid, ...data });
      }
      if (!body.nextPageToken) break;
      pageToken = body.nextPageToken;
    }
    return docs;
  }

  async function checkRateLimit(env, key) {
    const maxAttempts = Number(env.RATE_LIMIT_MAX_ATTEMPTS || 8);
    const windowMs = Number(env.RATE_LIMIT_WINDOW_MS || 15 * 60 * 1000);
    const now = nowFn();

    if (env.RATE_LIMIT_KV && typeof env.RATE_LIMIT_KV.get === 'function') {
      const raw = await env.RATE_LIMIT_KV.get(key);
      const parsed = raw ? JSON.parse(raw) : { count: 0, resetAt: now + windowMs };
      if (now >= parsed.resetAt) return { allowed: true, count: 0, retryAfter: 0 };
      if (parsed.count >= maxAttempts) {
        return { allowed: false, count: parsed.count, retryAfter: Math.ceil((parsed.resetAt - now) / 1000) };
      }
      return { allowed: true, count: parsed.count, retryAfter: 0 };
    }

    const rec = memoryRateLimits.get(key);
    if (!rec || now >= rec.resetAt) return { allowed: true, count: 0, retryAfter: 0 };
    if (rec.count >= maxAttempts) {
      return { allowed: false, count: rec.count, retryAfter: Math.ceil((rec.resetAt - now) / 1000) };
    }
    return { allowed: true, count: rec.count, retryAfter: 0 };
  }

  async function recordFailedAttempt(env, key) {
    const windowMs = Number(env.RATE_LIMIT_WINDOW_MS || 15 * 60 * 1000);
    const now = nowFn();
    if (env.RATE_LIMIT_KV && typeof env.RATE_LIMIT_KV.get === 'function') {
      const raw = await env.RATE_LIMIT_KV.get(key);
      const parsed = raw ? JSON.parse(raw) : { count: 0, resetAt: now + windowMs };
      const next = now >= parsed.resetAt ? { count: 1, resetAt: now + windowMs } : { count: parsed.count + 1, resetAt: parsed.resetAt };
      await env.RATE_LIMIT_KV.put(key, JSON.stringify(next), { expirationTtl: Math.ceil(windowMs / 1000) });
      return;
    }
    const rec = memoryRateLimits.get(key);
    if (!rec || now >= rec.resetAt) {
      memoryRateLimits.set(key, { count: 1, resetAt: now + windowMs });
    } else {
      rec.count += 1;
    }
  }

  async function clearRateLimit(env, key) {
    if (env.RATE_LIMIT_KV && typeof env.RATE_LIMIT_KV.delete === 'function') {
      await env.RATE_LIMIT_KV.delete(key);
    }
    memoryRateLimits.delete(key);
  }

  function sanitizeProfileForClient(profile) {
    if (!profile) return null;
    return {
      uid: String(profile.uid || ''),
      username: String(profile.username || ''),
      displayName: String(profile.displayName || profile.username || ''),
      role: ALLOWED_EMPLOYEE_ROLES.has(profile.role) ? profile.role : 'custom',
      active: profile.active !== false,
      mustChangePassword: Boolean(profile.mustChangePassword),
      permissions: normalizeEmployeePermissions(profile.permissions || {}),
      createdAt: profile.createdAt || null,
      updatedAt: profile.updatedAt || null,
      lastLoginAt: profile.lastLoginAt || null
    };
  }

  async function verifyEmployeePasswordViaIdentityToolkit(internalEmail, password, env) {
    const apiKey = env.FIREBASE_WEB_API_KEY;
    if (!apiKey) throw new Error('Falta FIREBASE_WEB_API_KEY en el Worker.');
    const res = await fetchFn(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: internalEmail, password, returnSecureToken: false })
      }
    );
    return res.ok;
  }

  async function adminCreateAuthUser(projectId, internalEmail, password, displayName, accessToken) {
    const res = await fetchFn(
      `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: internalEmail,
          password,
          displayName,
          emailVerified: true,
          disabled: false
        })
      }
    );
    const data = await res.json();
    if (!res.ok || !data.localId) {
      throw new Error(data.error?.message || 'No se pudo crear la cuenta en Firebase Authentication.');
    }
    return data.localId;
  }

  async function adminUpdateAuthUser(projectId, uid, patch, accessToken) {
    const res = await fetchFn(
      `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts:update`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ localId: uid, ...patch })
      }
    );
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error?.message || 'No se pudo actualizar la cuenta en Firebase Authentication.');
    }
    return data;
  }

  async function adminDeleteAuthUser(projectId, uid, accessToken) {
    const res = await fetchFn(
      `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts:delete`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ localId: uid })
      }
    );
    if (!res.ok && res.status !== 404) {
      throw new Error('No se pudo eliminar la cuenta en Firebase Authentication.');
    }
  }

  function extractBearer(request) {
    const auth = request.headers.get('Authorization') || '';
    const match = auth.match(/^Bearer\s+(.+)$/i);
    return match ? match[1].trim() : '';
  }

  return {
    async fetch(request, env = {}) {
      const projectId = env.FIREBASE_PROJECT_ID || 'cris-cosmeticos-accesorios';
      const allowedOrigins = new Set(
        String(env.ALLOWED_ORIGINS || 'https://cris-cosmeticos-accesorios.web.app,https://cris-cosmeticos-accesorios.firebaseapp.com')
          .split(',')
          .map(s => s.trim())
          .filter(Boolean)
      );
      const origin = request.headers.get('Origin') || '';
      const cors = origin ? buildCorsHeaders(origin, allowedOrigins) : {};

      if (origin && !cors) {
        return jsonResponse({ error: 'Origen no autorizado.' }, 403, {});
      }
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: cors || {} });
      }

      const url = new URL(request.url);
      const pathname = url.pathname.replace(/\/+$/, '') || '/';

      try {
        if (request.method === 'GET' && pathname === '/health') {
          return jsonResponse({ ok: true, service: 'cris-admin-users' }, 200, cors);
        }

        // ==================== LOGIN DE EMPLEADO (USUARIO + CONTRASEÑA) ====================
        if (request.method === 'POST' && pathname === '/auth/username-login') {
          const body = await request.json().catch(() => ({}));
          const rawUser = String(body.username || '').trim().toLowerCase();
          const password = String(body.password || '');
          const clientIp = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'unknown';
          const ipKey = `rl:ip:${clientIp}`;
          const userKey = `rl:user:${rawUser || 'empty'}`;

          const [ipCheck, userCheck] = await Promise.all([checkRateLimit(env, ipKey), checkRateLimit(env, userKey)]);
          if (!ipCheck.allowed || !userCheck.allowed) {
            return jsonResponse(
              { error: 'Demasiados intentos fallidos. Espera unos minutos antes de intentar nuevamente.' },
              429,
              { ...(cors || {}), 'Retry-After': String(Math.max(ipCheck.retryAfter, userCheck.retryAfter, 60)) }
            );
          }

          const check = validateUsername(rawUser);
          if (!check.valid || !password) {
            await Promise.all([recordFailedAttempt(env, ipKey), recordFailedAttempt(env, userKey)]);
            return jsonResponse({ error: GENERIC_LOGIN_ERROR }, 401, cors);
          }

          const serviceToken = await getServiceAccessToken(env);
          const lookup = await fsGet(projectId, `staffUsernames/${encodeURIComponent(check.username)}`, serviceToken);
          if (!lookup || !lookup.uid || !lookup.internalEmail) {
            await Promise.all([recordFailedAttempt(env, ipKey), recordFailedAttempt(env, userKey)]);
            return jsonResponse({ error: GENERIC_LOGIN_ERROR }, 401, cors);
          }

          const profile = await fsGet(projectId, `staffProfiles/${encodeURIComponent(lookup.uid)}`, serviceToken);
          if (!profile || profile.active !== true || profile.role === 'owner') {
            await Promise.all([recordFailedAttempt(env, ipKey), recordFailedAttempt(env, userKey)]);
            return jsonResponse({ error: GENERIC_LOGIN_ERROR }, 401, cors);
          }

          const passwordOk = await verifyEmployeePasswordViaIdentityToolkit(lookup.internalEmail, password, env);
          if (!passwordOk) {
            await Promise.all([recordFailedAttempt(env, ipKey), recordFailedAttempt(env, userKey)]);
            return jsonResponse({ error: GENERIC_LOGIN_ERROR }, 401, cors);
          }

          await Promise.all([clearRateLimit(env, ipKey), clearRateLimit(env, userKey)]);
          const nowIso = new Date(nowFn()).toISOString();
          const updatedProfile = {
            ...profile,
            uid: lookup.uid,
            lastLoginAt: nowIso
          };
          await fsSet(projectId, `staffProfiles/${encodeURIComponent(lookup.uid)}`, updatedProfile, serviceToken);

          const customToken = await mintFirebaseCustomToken(
            lookup.uid,
            {
              staff: true,
              role: ALLOWED_EMPLOYEE_ROLES.has(profile.role) ? profile.role : 'custom',
              username: check.username,
              active: true
            },
            env
          );

          return jsonResponse({
            customToken,
            profile: sanitizeProfileForClient(updatedProfile)
          }, 200, cors);
        }

        // ==================== TODAS LAS DEMÁS RUTAS REQUIEREN FIREBASE ID TOKEN ====================
        const bearer = extractBearer(request);
        if (!bearer) {
          return jsonResponse({ error: 'Autenticación requerida.' }, 401, cors);
        }
        const claims = await verifyFirebaseIdToken(bearer, projectId);
        const owner = isOwnerClaims(claims, env);

        // ==================== CAMBIO DE CONTRASEÑA PROPIA DEL EMPLEADO ====================
        if (request.method === 'POST' && pathname === '/staff/me/password') {
          if (owner) {
            return jsonResponse({ error: 'El propietario gestiona su contraseña directamente en Firebase Authentication o Google.' }, 400, cors);
          }
          const body = await request.json().catch(() => ({}));
          const currentPassword = String(body.currentPassword || '');
          const newPassword = String(body.newPassword || '');
          const serviceToken = await getServiceAccessToken(env);
          const profile = await fsGet(projectId, `staffProfiles/${encodeURIComponent(claims.sub)}`, serviceToken);
          if (!profile || profile.active !== true || profile.role === 'owner') {
            return jsonResponse({ error: 'Tu cuenta de empleado no está activa.' }, 403, cors);
          }
          const pwdCheck = validatePassword(newPassword, profile.username);
          if (!pwdCheck.valid) {
            return jsonResponse({ error: pwdCheck.error }, 400, cors);
          }
          const lookup = await fsGet(projectId, `staffUsernames/${encodeURIComponent(profile.username)}`, serviceToken);
          if (!lookup?.internalEmail) {
            return jsonResponse({ error: 'No se encontró la referencia segura de tu cuenta.' }, 404, cors);
          }
          const verified = await verifyEmployeePasswordViaIdentityToolkit(lookup.internalEmail, currentPassword, env);
          if (!verified) {
            return jsonResponse({ error: 'La contraseña actual no es correcta.' }, 401, cors);
          }
          await adminUpdateAuthUser(projectId, claims.sub, { password: newPassword }, serviceToken);
          const nowIso = new Date(nowFn()).toISOString();
          await fsSet(projectId, `staffProfiles/${encodeURIComponent(claims.sub)}`, {
            ...profile,
            mustChangePassword: false,
            updatedAt: nowIso
          }, serviceToken);
          return jsonResponse({ ok: true }, 200, cors);
        }

        // ==================== OPERACIONES EXCLUSIVAS DEL PROPIETARIO ====================
        if (!owner) {
          return jsonResponse({ error: 'Solo el propietario de CRIS Cosmétics puede administrar usuarios y permisos.' }, 403, cors);
        }

        const serviceToken = await getServiceAccessToken(env);

        // Listar empleados
        if (request.method === 'GET' && pathname === '/staff') {
          const items = await fsListCollection(projectId, 'staffProfiles', serviceToken);
          return jsonResponse({
            users: items
              .filter(item => item.role !== 'owner' && item.uid !== claims.sub)
              .map(sanitizeProfileForClient)
          }, 200, cors);
        }

        // Crear empleado
        if (request.method === 'POST' && pathname === '/staff') {
          const body = await request.json().catch(() => ({}));
          const displayName = String(body.displayName || '').trim();
          const role = String(body.role || 'custom').trim().toLowerCase();
          const active = body.active !== false;
          const password = String(body.password || '');

          if (!displayName || displayName.length < 2 || displayName.length > 80) {
            return jsonResponse({ error: 'Ingresa un nombre visible válido (2 a 80 caracteres).' }, 400, cors);
          }
          const userCheck = validateUsername(body.username);
          if (!userCheck.valid) {
            return jsonResponse({ error: userCheck.error }, 400, cors);
          }
          if (!ALLOWED_EMPLOYEE_ROLES.has(role)) {
            return jsonResponse({ error: 'No se permite asignar el rol de propietario a un empleado.' }, 400, cors);
          }
          const pwdCheck = validatePassword(password, userCheck.username);
          if (!pwdCheck.valid) {
            return jsonResponse({ error: pwdCheck.error }, 400, cors);
          }

          const existing = await fsGet(projectId, `staffUsernames/${encodeURIComponent(userCheck.username)}`, serviceToken);
          if (existing) {
            return jsonResponse({ error: `El nombre de usuario «${userCheck.username}» ya existe.` }, 409, cors);
          }

          const internalEmail = `${userCheck.username}.${crypto.randomUUID().slice(0, 8)}@${INTERNAL_STAFF_EMAIL_DOMAIN}`;
          const uid = await adminCreateAuthUser(projectId, internalEmail, password, displayName, serviceToken);
          const nowIso = new Date(nowFn()).toISOString();
          const permissions = normalizeEmployeePermissions(body.permissions || {});
          const profile = {
            uid,
            username: userCheck.username,
            displayName,
            role,
            active,
            mustChangePassword: true,
            permissions,
            createdAt: nowIso,
            updatedAt: nowIso,
            createdBy: claims.sub,
            lastLoginAt: null
          };

          try {
            if (!active) {
              await adminUpdateAuthUser(projectId, uid, { disableUser: true }, serviceToken);
            }
            await fsSet(projectId, `staffUsernames/${encodeURIComponent(userCheck.username)}`, {
              username: userCheck.username,
              uid,
              internalEmail,
              createdAt: nowIso
            }, serviceToken);
            await fsSet(projectId, `staffProfiles/${encodeURIComponent(uid)}`, profile, serviceToken);
          } catch (writeErr) {
            // Rollback limpio si falla una escritura posterior
            await fsDelete(projectId, `staffUsernames/${encodeURIComponent(userCheck.username)}`, serviceToken).catch(() => {});
            await fsDelete(projectId, `staffProfiles/${encodeURIComponent(uid)}`, serviceToken).catch(() => {});
            await adminDeleteAuthUser(projectId, uid, serviceToken).catch(() => {});
            throw writeErr;
          }

          return jsonResponse({ user: sanitizeProfileForClient(profile) }, 201, cors);
        }

        // Rutas sobre empleado específico: /staff/:uid[/action]
        const staffMatch = pathname.match(/^\/staff\/([^/]+)(?:\/(reset-password|revoke))?$/);
        if (staffMatch) {
          const targetUid = decodeURIComponent(staffMatch[1]);
          const action = staffMatch[2] || '';
          const ownerUid = String(env.OWNER_UID || '').trim();
          if (!targetUid || targetUid === claims.sub || (ownerUid && targetUid === ownerUid)) {
            return jsonResponse({ error: 'La cuenta del propietario está protegida y no puede modificarse desde esta ruta.' }, 403, cors);
          }

          const existingProfile = await fsGet(projectId, `staffProfiles/${encodeURIComponent(targetUid)}`, serviceToken);
          if (!existingProfile || existingProfile.role === 'owner') {
            return jsonResponse({ error: 'Empleado no encontrado.' }, 404, cors);
          }

          if (request.method === 'PATCH' && !action) {
            const body = await request.json().catch(() => ({}));
            const nextDisplayName = body.displayName !== undefined ? String(body.displayName).trim() : existingProfile.displayName;
            const nextRole = body.role !== undefined ? String(body.role).trim().toLowerCase() : existingProfile.role;
            const nextActive = body.active !== undefined ? Boolean(body.active) : existingProfile.active !== false;
            const nextPermissions = body.permissions !== undefined
              ? normalizeEmployeePermissions(body.permissions)
              : normalizeEmployeePermissions(existingProfile.permissions);

            if (!nextDisplayName || nextDisplayName.length < 2 || nextDisplayName.length > 80) {
              return jsonResponse({ error: 'Nombre visible inválido.' }, 400, cors);
            }
            if (!ALLOWED_EMPLOYEE_ROLES.has(nextRole)) {
              return jsonResponse({ error: 'Rol inválido o no permitido para empleados.' }, 400, cors);
            }

            const authPatch = { displayName: nextDisplayName, disableUser: !nextActive };
            if (!nextActive) {
              authPatch.validSince = String(Math.floor(nowFn() / 1000));
            }
            await adminUpdateAuthUser(projectId, targetUid, authPatch, serviceToken);

            const updated = {
              ...existingProfile,
              uid: targetUid,
              displayName: nextDisplayName,
              role: nextRole,
              active: nextActive,
              permissions: nextPermissions,
              updatedAt: new Date(nowFn()).toISOString()
            };
            await fsSet(projectId, `staffProfiles/${encodeURIComponent(targetUid)}`, updated, serviceToken);
            return jsonResponse({ user: sanitizeProfileForClient(updated) }, 200, cors);
          }

          if (request.method === 'POST' && action === 'reset-password') {
            const body = await request.json().catch(() => ({}));
            const newPassword = String(body.newPassword || '');
            const pwdCheck = validatePassword(newPassword, existingProfile.username);
            if (!pwdCheck.valid) {
              return jsonResponse({ error: pwdCheck.error }, 400, cors);
            }
            await adminUpdateAuthUser(projectId, targetUid, {
              password: newPassword,
              validSince: String(Math.floor(nowFn() / 1000))
            }, serviceToken);
            const updated = {
              ...existingProfile,
              uid: targetUid,
              mustChangePassword: true,
              updatedAt: new Date(nowFn()).toISOString()
            };
            await fsSet(projectId, `staffProfiles/${encodeURIComponent(targetUid)}`, updated, serviceToken);
            return jsonResponse({ ok: true, user: sanitizeProfileForClient(updated) }, 200, cors);
          }

          if (request.method === 'POST' && action === 'revoke') {
            await adminUpdateAuthUser(projectId, targetUid, {
              validSince: String(Math.floor(nowFn() / 1000))
            }, serviceToken);
            return jsonResponse({ ok: true }, 200, cors);
          }

          if (request.method === 'DELETE' && !action) {
            if (existingProfile.username) {
              await fsDelete(projectId, `staffUsernames/${encodeURIComponent(existingProfile.username)}`, serviceToken);
            }
            await fsDelete(projectId, `staffProfiles/${encodeURIComponent(targetUid)}`, serviceToken);
            await adminDeleteAuthUser(projectId, targetUid, serviceToken);
            return jsonResponse({ ok: true }, 200, cors);
          }
        }

        return jsonResponse({ error: 'Ruta no encontrada.' }, 404, cors);
      } catch (err) {
        const status = Number(err?.status) || 500;
        const message = status >= 500 ? 'Error interno al procesar la solicitud segura.' : (err?.message || 'Solicitud rechazada.');
        return jsonResponse({ error: message }, status, cors);
      }
    }
  };
}

export default createAdminUsersWorker();
