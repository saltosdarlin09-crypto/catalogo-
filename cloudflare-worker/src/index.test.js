import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createSign } from 'node:crypto';
import worker, { getCloudinaryPublicId } from './index.js';

const CLOUD_NAME = 'c0jrtlzu';
const IMAGE_URL = `https://res.cloudinary.com/${CLOUD_NAME}/image/upload/f_auto,q_auto/v123/products/face.webp`;
const PUBLIC_ID = 'products/face';
const ORIGIN = 'https://cris-cosmeticos-accesorios.web.app';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'worker-test-key', alg: 'RS256', use: 'sig' };
const originalFetch = globalThis.fetch;
const env = {
  FIREBASE_PROJECT_ID: 'cris-cosmeticos-accesorios',
  CLOUDINARY_CLOUD_NAME: CLOUD_NAME,
  CLOUDINARY_API_KEY: 'test-api-key',
  CLOUDINARY_API_SECRET: 'test-api-secret',
  ALLOWED_ORIGINS: ORIGIN
};

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function tokenFor(claimOverrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = encode({ alg: 'RS256', typ: 'JWT', kid: jwk.kid });
  const claims = encode({
    aud: env.FIREBASE_PROJECT_ID,
    iss: `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`,
    sub: 'firebase-user-id',
    iat: now,
    exp: now + 3600,
    auth_time: now,
    email: 'saltosdarlin09@gmail.com',
    email_verified: true,
    firebase: { sign_in_provider: 'google.com' },
    ...claimOverrides
  });
  const signature = createSign('RSA-SHA256').update(`${header}.${claims}`).sign(privateKey).toString('base64url');
  return `${header}.${claims}.${signature}`;
}

function productDocument(id = 'product-1', imageUrl = IMAGE_URL) {
  return {
    name: `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/products/${id}`,
    fields: {
      image: { stringValue: imageUrl },
      images: { arrayValue: { values: [{ stringValue: imageUrl }] } },
      name: { stringValue: 'Producto de prueba' }
    }
  };
}

function authorizedRequest(overrides = {}) {
  return new Request('https://worker.example/delete', {
    method: 'POST',
    headers: {
      Origin: ORIGIN,
      Authorization: `Bearer ${tokenFor()}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ productId: 'product-1', imageUrl: IMAGE_URL, ...overrides })
  });
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function mockFirestoreAndCloudinary({ shared = false, cloudinaryStatus = 200, patchFailures = 0 } = {}) {
  const calls = [];
  let patchCount = 0;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    calls.push({ url: url.href, method: init.method || 'GET', body: init.body });
    if (url.href === 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com') {
      return jsonResponse({ keys: [jwk] });
    }
    if (url.hostname === 'firestore.googleapis.com') {
      if (url.pathname.endsWith('/documents/products/product-1') && (init.method || 'GET') === 'GET') {
        return jsonResponse(productDocument());
      }
      if (url.pathname.endsWith('/documents/products') && (init.method || 'GET') === 'GET') {
        const documents = [productDocument()];
        if (shared) documents.push(productDocument('another-product'));
        return jsonResponse({ documents });
      }
      if (url.pathname.endsWith('/documents/products/product-1') && init.method === 'PATCH') {
        patchCount++;
        if (patchCount <= patchFailures) return jsonResponse({ error: { message: 'temporary Firestore failure' } }, 503);
        return jsonResponse(productDocument('product-1', ''));
      }
    }
    if (url.hostname === 'api.cloudinary.com') {
      if (cloudinaryStatus !== 200) return jsonResponse({ result: 'error', error: { message: 'Cloudinary unavailable' } }, cloudinaryStatus);
      return jsonResponse({ result: 'ok' });
    }
    throw new Error(`Unexpected request: ${url.href}`);
  };
  return calls;
}

test('obtiene el public_id de URLs transformadas, antiguas y nuevas', () => {
  assert.equal(getCloudinaryPublicId(IMAGE_URL, CLOUD_NAME), PUBLIC_ID);
  assert.equal(getCloudinaryPublicId(
    `https://res.cloudinary.com/${CLOUD_NAME}/image/upload/catalog/old-photo.jpg`, CLOUD_NAME
  ), 'catalog/old-photo');
  assert.equal(getCloudinaryPublicId('https://example.com/image.jpg', CLOUD_NAME), null);
});

test('destruye Cloudinary con invalidate antes de quitar referencias Firestore y reintenta PATCH', async () => {
  const calls = mockFirestoreAndCloudinary({ patchFailures: 2 });
  const response = await worker.fetch(authorizedRequest(), env);
  const result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result));
  assert.equal(result.cloudinaryDeleted, true);
  const destroyCall = calls.find(call => call.url.includes('/image/destroy'));
  assert.ok(destroyCall);
  assert.equal(new URLSearchParams(destroyCall.body).get('invalidate'), 'true');
  assert.equal(new URLSearchParams(destroyCall.body).get('public_id'), PUBLIC_ID);
  assert.equal(new URLSearchParams(destroyCall.body).get('signature').length, 40);
  const destroyIndex = calls.findIndex(call => call.url.includes('/image/destroy'));
  const firstPatchIndex = calls.findIndex(call => call.method === 'PATCH');
  assert.ok(destroyIndex < firstPatchIndex);
  assert.equal(calls.filter(call => call.method === 'PATCH').length, 3);
  const patch = calls.find(call => call.method === 'PATCH');
  const patchBody = JSON.parse(patch.body);
  assert.equal(patchBody.fields.image.stringValue, '');
  assert.equal(patchBody.fields.images.arrayValue.values.length, 0);
});

test('si Cloudinary falla, conserva la referencia Firestore', async () => {
  const calls = mockFirestoreAndCloudinary({ cloudinaryStatus: 500 });
  const response = await worker.fetch(authorizedRequest(), env);
  const result = await response.json();
  assert.equal(response.status, 502, JSON.stringify(result));
  assert.equal(result.firestoreKept, true);
  assert.equal(calls.some(call => call.method === 'PATCH'), false);
});

test('si los reintentos de Firestore se agotan, conserva el registro y permite reintentar', async () => {
  const calls = mockFirestoreAndCloudinary({ patchFailures: 3 });
  const response = await worker.fetch(authorizedRequest(), env);
  const result = await response.json();
  assert.equal(response.status, 503);
  assert.equal(result.firestoreKept, true);
  assert.equal(result.retryable, true);
  assert.equal(calls.filter(call => call.method === 'PATCH').length, 3);
  assert.equal(calls.some(call => call.url.includes('/image/destroy')), true);
});

test('preserva el archivo compartido pero quita la referencia del producto actual', async () => {
  const calls = mockFirestoreAndCloudinary({ shared: true });
  const response = await worker.fetch(authorizedRequest(), env);
  const result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result));
  assert.equal(result.sharedByAnotherProduct, true);
  assert.equal(calls.some(call => call.url.includes('/image/destroy')), false);
  assert.equal(calls.some(call => call.method === 'PATCH'), true);
});

test('rechaza una cuenta Firebase no autorizada antes de consultar Firestore', async () => {
  const calls = mockFirestoreAndCloudinary();
  const request = new Request('https://worker.example/delete', {
    method: 'POST',
    headers: {
      Origin: ORIGIN,
      Authorization: `Bearer ${tokenFor({ email: 'other@example.com', email_verified: false })}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ productId: 'product-1', imageUrl: IMAGE_URL })
  });
  const response = await worker.fetch(request, env);
  assert.equal(response.status, 403);
  assert.equal(calls.some(call => call.url.includes('firestore.googleapis.com')), false);
});

test('permite cuenta administrativa verificada con correo y contraseña y rechaza sin verificar', async () => {
  mockFirestoreAndCloudinary();
  const verifiedReq = new Request('https://worker.example/delete', {
    method: 'POST',
    headers: {
      Origin: ORIGIN,
      Authorization: `Bearer ${tokenFor({ firebase: { sign_in_provider: 'password' }, email_verified: true })}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ productId: 'product-1', imageUrl: IMAGE_URL })
  });
  const okRes = await worker.fetch(verifiedReq, env);
  assert.equal(okRes.status, 200);

  const unverifiedReq = new Request('https://worker.example/delete', {
    method: 'POST',
    headers: {
      Origin: ORIGIN,
      Authorization: `Bearer ${tokenFor({ firebase: { sign_in_provider: 'password' }, email_verified: false })}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ productId: 'product-1', imageUrl: IMAGE_URL })
  });
  const deniedRes = await worker.fetch(unverifiedReq, env);
  assert.equal(deniedRes.status, 403);
});
