#!/usr/bin/env node
/**
 * Herramienta controlada para auditar, verificar por SHA-256 binario acotado,
 * respaldar y (solo con confirmación explícita) retirar referencias de la
 * fotografía incorrecta de Google Drive en Firestore.
 *
 * Modo simulación / solo lectura (por defecto, cero escrituras):
 *   node scripts/cleanup-incorrect-photo.mjs
 *
 * Limpieza individual o selectiva (requiere token admin y confirmación explícita):
 *   FIREBASE_AUTH_TOKEN="<idToken>" node scripts/cleanup-incorrect-photo.mjs \
 *     --apply --products=02326,AC56,02688,01886 \
 *     --confirm=ELIMINAR_REFERENCIAS_1piFMo1EvU1hvLMtDI4ROY15LBO1nZyds
 *
 * Reglas de seguridad:
 * - Nunca elimina físicamente archivos en Cloudinary.
 * - Nunca modifica catalogConfig, configuracion, logotipos oficiales, encabezado ni footer.
 * - Nunca almacena ni imprime tokens administrativos.
 * - Exige precondición de versión (currentDocument.updateTime) en cada PATCH de Firestore.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  INCORRECT_PHOTO_DRIVE_ID,
  INCORRECT_PHOTO_SHA256,
  INCORRECT_PHOTO_URL,
  auditProductPhotoMatches,
  buildCleanedProductPhotoPatch,
  collectProductPhotoUrls
} from '../public/photo-reference-cleanup.js';

const PROJECT_ID = 'cris-cosmeticos-accesorios';
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
const CONFIRM_TOKEN = `ELIMINAR_REFERENCIAS_${INCORRECT_PHOTO_DRIVE_ID}`;

// Límites estrictos para la verificación binaria SHA-256 (sin descargar todo el catálogo indiscriminadamente).
const MAX_BINARY_DOWNLOADS = 60;
const MAX_BINARY_BYTES = 5 * 1024 * 1024;
const BINARY_CONCURRENCY = 4;
const DOWNLOAD_TIMEOUT_MS = 8000;

function decodeFirestoreValue(value) {
  if (!value || typeof value !== 'object') return value;
  if ('stringValue' in value) return value.stringValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('booleanValue' in value) return value.booleanValue;
  if ('nullValue' in value) return null;
  if ('timestampValue' in value) return value.timestampValue;
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(decodeFirestoreValue);
  if ('mapValue' in value) {
    const out = {};
    for (const [key, val] of Object.entries(value.mapValue.fields || {})) out[key] = decodeFirestoreValue(val);
    return out;
  }
  return value;
}

function encodeFirestoreValue(value) {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (typeof value === 'string') return { stringValue: value };
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map(encodeFirestoreValue) } };
  }
  if (typeof value === 'object') {
    const fields = {};
    for (const [key, val] of Object.entries(value)) {
      if (val !== undefined) fields[key] = encodeFirestoreValue(val);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

function decodeDocument(doc) {
  const id = doc.name.split('/').pop();
  const data = {};
  for (const [key, val] of Object.entries(doc.fields || {})) data[key] = decodeFirestoreValue(val);
  return {
    id,
    updateTime: doc.updateTime || '',
    data: { id, ...data }
  };
}

async function fetchAllProducts() {
  const docs = [];
  let pageToken = '';
  while (true) {
    const url = `${FIRESTORE_BASE}/products?pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Error al leer Firestore products: HTTP ${res.status}`);
    const payload = await res.json();
    for (const doc of payload.documents || []) {
      docs.push(decodeDocument(doc));
    }
    if (!payload.nextPageToken) break;
    pageToken = payload.nextPageToken;
  }
  return docs;
}

async function fetchSingleProduct(productId) {
  const url = `${FIRESTORE_BASE}/products/${encodeURIComponent(productId)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`No se pudo releer el producto ${productId}: HTTP ${res.status}`);
  return decodeDocument(await res.json());
}

async function runWithConcurrency(items, limit, worker) {
  let cursor = 0;
  const slots = Math.min(Math.max(1, limit), items.length);
  await Promise.all(Array.from({ length: slots }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx], idx);
    }
  }));
}

async function verifySingleBinaryUrl(url, targetSha256) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
  try {
    // No se envían credenciales ni encabezados privados a hosts externos.
    const res = await fetch(url, { method: 'GET', redirect: 'follow', signal: controller.signal });
    if (!res.ok) {
      return { url, status: 'pending_verification', reason: `HTTP ${res.status}` };
    }
    const contentLength = Number(res.headers.get('content-length') || 0);
    if (contentLength > MAX_BINARY_BYTES) {
      return { url, status: 'pending_verification', reason: `Tamaño superior al límite (${contentLength} bytes)` };
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BINARY_BYTES) {
      return { url, status: 'pending_verification', reason: `Descarga superior al límite (${buf.length} bytes)` };
    }
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    return {
      url,
      status: sha256 === targetSha256 ? 'matched_sha256' : 'verified_different',
      sha256,
      bytes: buf.length
    };
  } catch (error) {
    const reason = error?.name === 'AbortError' ? `Tiempo agotado (${DOWNLOAD_TIMEOUT_MS}ms)` : String(error?.message || 'Error de red');
    return { url, status: 'pending_verification', reason };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Preselecciona URLs candidatas para verificación binaria SHA-256:
 * - Todas las URLs fuera de res.cloudinary.com.
 * - Todas las URLs compartidas por más de un producto.
 * - Todas las URLs presentes en productos que ya presentan una coincidencia inicial.
 */
async function verifyPreselectedBinaryCandidates(productDocs, baseCriteria) {
  const urlOwners = new Map();
  const candidateUrls = new Set();
  const initiallyAffectedIds = new Set();

  for (const doc of productDocs) {
    const initialMatches = auditProductPhotoMatches(doc.data, baseCriteria);
    if (initialMatches.length) initiallyAffectedIds.add(doc.id);
    for (const { url } of collectProductPhotoUrls(doc.data)) {
      if (!urlOwners.has(url)) urlOwners.set(url, new Set());
      urlOwners.get(url).add(doc.id);
      if (!url.includes('res.cloudinary.com')) candidateUrls.add(url);
    }
  }
  for (const [url, owners] of urlOwners) {
    if (owners.size > 1) candidateUrls.add(url);
  }
  for (const doc of productDocs) {
    if (!initiallyAffectedIds.has(doc.id)) continue;
    for (const { url } of collectProductPhotoUrls(doc.data)) {
      candidateUrls.add(url);
    }
  }

  const allCandidates = [...candidateUrls];
  const toVerify = allCandidates.slice(0, MAX_BINARY_DOWNLOADS);
  const overflow = allCandidates.slice(MAX_BINARY_DOWNLOADS);

  const matchedUrls = new Set();
  const verifiedDifferent = [];
  const pendingVerification = overflow.map(url => ({
    url,
    status: 'pending_verification',
    reason: `Límite de descargas alcanzado (${MAX_BINARY_DOWNLOADS})`
  }));

  await runWithConcurrency(toVerify, BINARY_CONCURRENCY, async url => {
    const result = await verifySingleBinaryUrl(url, baseCriteria.targetSha256);
    if (result.status === 'matched_sha256') matchedUrls.add(url);
    else if (result.status === 'verified_different') verifiedDifferent.push(result);
    else pendingVerification.push(result);
  });

  return {
    totalCandidates: allCandidates.length,
    checkedCount: toVerify.length,
    matchedUrls,
    verifiedDifferentCount: verifiedDifferent.length,
    pendingVerification
  };
}

async function applyPatchWithPrecondition(productId, expectedUpdateTime, patch, authToken) {
  if (!expectedUpdateTime) {
    throw new Error(`Falta precondición updateTime para el producto ${productId}.`);
  }
  const fieldPaths = Object.keys(patch);
  const params = new URLSearchParams();
  for (const field of fieldPaths) params.append('updateMask.fieldPaths', field);
  params.set('currentDocument.updateTime', expectedUpdateTime);

  const url = `${FIRESTORE_BASE}/products/${encodeURIComponent(productId)}?${params.toString()}`;
  const fields = {};
  for (const [key, val] of Object.entries(patch)) fields[key] = encodeFirestoreValue(val);
  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${authToken}`
    },
    body: JSON.stringify({ fields })
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`PATCH rechazado en producto ${productId}: HTTP ${res.status} ${text.slice(0, 200)}`);
  }
}

function parseSelectedProducts(args) {
  const single = args.find(arg => arg.startsWith('--product='))?.slice('--product='.length) || '';
  const multi = args.find(arg => arg.startsWith('--products='))?.slice('--products='.length) || '';
  const raw = [single, multi].filter(Boolean).join(',');
  if (!raw.trim()) return null;
  return new Set(raw.split(',').map(v => v.trim().toUpperCase()).filter(Boolean));
}

async function resolveAdminBearerToken() {
  const directToken = String(process.env.FIREBASE_AUTH_TOKEN || '').trim();
  if (directToken) return { token: directToken, source: 'FIREBASE_AUTH_TOKEN' };

  const saPath = String(process.env.GOOGLE_APPLICATION_CREDENTIALS || '').trim();
  if (saPath) {
    if (!fs.existsSync(saPath)) {
      throw new Error(`No existe el archivo indicado en GOOGLE_APPLICATION_CREDENTIALS.`);
    }
    const sa = JSON.parse(fs.readFileSync(saPath, 'utf8'));
    if (!sa?.client_email || !sa?.private_key) {
      throw new Error('El archivo GOOGLE_APPLICATION_CREDENTIALS no contiene client_email y private_key válidos.');
    }
    const now = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const claim = Buffer.from(JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/datastore',
      aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600
    })).toString('base64url');
    const unsigned = `${header}.${claim}`;
    const signature = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
    const tokenRes = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${unsigned}.${signature}`
      })
    });
    if (!tokenRes.ok) {
      throw new Error(`No se pudo obtener token OAuth2 mediante GOOGLE_APPLICATION_CREDENTIALS (HTTP ${tokenRes.status}).`);
    }
    const tokenPayload = await tokenRes.json();
    if (!tokenPayload?.access_token) {
      throw new Error('OAuth2 no devolvió access_token válido.');
    }
    return { token: tokenPayload.access_token, source: 'GOOGLE_APPLICATION_CREDENTIALS' };
  }

  return null;
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const skipBinary = args.includes('--skip-binary');
  const excludePendingPhoto = args.includes('--exclude-pending-photo');
  const confirmArg = args.find(arg => arg.startsWith('--confirm='))?.slice('--confirm='.length) || '';
  const selectedFilter = parseSelectedProducts(args);

  const productDocs = await fetchAllProducts();
  const baseCriteria = {
    targetUrl: INCORRECT_PHOTO_URL,
    targetDriveId: INCORRECT_PHOTO_DRIVE_ID,
    targetSha256: INCORRECT_PHOTO_SHA256
  };

  const binaryReport = skipBinary
    ? { totalCandidates: 0, checkedCount: 0, matchedUrls: new Set(), verifiedDifferentCount: 0, pendingVerification: [] }
    : await verifyPreselectedBinaryCandidates(productDocs, baseCriteria);

  const criteria = {
    ...baseCriteria,
    targetMatchedUrls: [...binaryReport.matchedUrls]
  };

  const affected = [];
  for (const doc of productDocs) {
    const result = buildCleanedProductPhotoPatch(doc.data, criteria);
    if (result.changed) {
      affected.push({ doc, result });
    }
  }

  const timestampTag = new Date().toISOString().replace(/[:.]/g, '-');
  const localBackupsDir = path.resolve(process.cwd(), 'auditoria/respaldos-locales');
  const timestampedBackupPath = path.join(localBackupsDir, `respaldo-imagen-${INCORRECT_PHOTO_DRIVE_ID}-${timestampTag}.json`);
  fs.mkdirSync(localBackupsDir, { recursive: true });

  const backupPayload = {
    generatedAt: new Date().toISOString(),
    projectId: PROJECT_ID,
    mode: apply ? 'apply' : 'dry-run',
    criteria,
    totalProductsScanned: productDocs.length,
    binaryVerification: {
      totalCandidates: binaryReport.totalCandidates,
      checkedCount: binaryReport.checkedCount,
      matchedByBinarySha256: [...binaryReport.matchedUrls],
      verifiedDifferentCount: binaryReport.verifiedDifferentCount,
      pendingVerification: binaryReport.pendingVerification
    },
    affectedCount: affected.length,
    records: affected.map(({ doc, result }) => ({
      id: doc.id,
      updateTime: doc.updateTime,
      code: result.summary.code,
      name: result.summary.name,
      coverPreserved: result.summary.coverPreserved,
      coverChanged: result.summary.coverChanged,
      pendingCorrectPhoto: result.summary.pendingCorrectPhoto,
      validVariantPhotoCount: result.summary.validVariantPhotoCount,
      matches: result.matches,
      proposedPatch: result.patch,
      originalRecord: doc.data
    }))
  };

  // Guarda siempre copia histórica local con fecha y hora (fuera de Git, sin sobrescribir respaldos anteriores).
  fs.writeFileSync(timestampedBackupPath, JSON.stringify(backupPayload, null, 2), 'utf8');

  console.log(`Productos escaneados: ${productDocs.length}`);
  console.log(`Verificación binaria SHA-256: ${binaryReport.checkedCount}/${binaryReport.totalCandidates} candidatas comprobadas · ${binaryReport.matchedUrls.size} coincidencia(s) · ${binaryReport.pendingVerification.length} pendiente(s) de verificación`);
  console.log(`Productos afectados: ${affected.length}`);
  console.log(`Respaldo histórico local guardado en: ${timestampedBackupPath}`);
  for (const { doc, result } of affected) {
    const s = result.summary;
    const statusFlags = [
      s.coverPreserved ? 'portada conservada' : (s.pendingCorrectPhoto ? 'PENDIENTE DE FOTOGRAFÍA CORRECTA' : 'nueva portada promovida'),
      s.validVariantPhotoCount > 0 ? `${s.validVariantPhotoCount} fotos válidas de tonos (sin reasignación automática)` : ''
    ].filter(Boolean).join(' · ');
    console.log(`- [${s.code}] ${s.name} (${doc.id} · v=${doc.updateTime}): ${s.removedReferences} ref(s) -> ${statusFlags} · portada: ${s.nextCover || '(sin foto)'}`);
  }

  if (!apply) {
    console.log('\nModo simulación (0 escrituras en Firestore). Para aplicar de forma selectiva tras confirmar:');
    console.log(`  FIREBASE_AUTH_TOKEN="<token>" node scripts/cleanup-incorrect-photo.mjs --apply --products=02326,AC56,02688,01886 --confirm=${CONFIRM_TOKEN}`);
    return;
  }

  if (confirmArg !== CONFIRM_TOKEN) {
    throw new Error(`Confirmación inválida. Usa --confirm=${CONFIRM_TOKEN}`);
  }
  const auth = await resolveAdminBearerToken();
  if (!auth?.token) {
    throw new Error('No hay credenciales administrativas disponibles en el entorno local (configura GOOGLE_APPLICATION_CREDENTIALS o FIREBASE_AUTH_TOKEN). Operación detenida sin escrituras.');
  }
  const authToken = auth.token;

  const execution = { updated: [], skipped: [], failed: [] };
  for (const { doc, result } of affected) {
    const codeUpper = String(result.summary.code || '').toUpperCase();
    const idUpper = String(doc.id || '').toUpperCase();
    if (selectedFilter && !selectedFilter.has(codeUpper) && !selectedFilter.has(idUpper)) {
      execution.skipped.push({ id: doc.id, code: result.summary.code, reason: 'no_seleccionado_en_filtro' });
      continue;
    }
    if (excludePendingPhoto && result.summary.pendingCorrectPhoto) {
      execution.skipped.push({ id: doc.id, code: result.summary.code, reason: 'pendiente_de_fotografia_correcta' });
      continue;
    }
    try {
      // Comprobar modificaciones concurrentes antes de escribir.
      const liveDoc = await fetchSingleProduct(doc.id);
      if (liveDoc.updateTime !== doc.updateTime) {
        execution.skipped.push({
          id: doc.id,
          code: result.summary.code,
          reason: `modificacion_concurrente (esperado=${doc.updateTime}, actual=${liveDoc.updateTime})`
        });
        continue;
      }
      const rechecked = buildCleanedProductPhotoPatch(liveDoc.data, criteria);
      if (!rechecked.changed || !rechecked.patch) {
        execution.skipped.push({ id: doc.id, code: result.summary.code, reason: 'ya_limpio_idempotente' });
        continue;
      }
      await applyPatchWithPrecondition(
        doc.id,
        liveDoc.updateTime,
        { ...rechecked.patch, updatedAt: new Date().toISOString() },
        authToken
      );
      execution.updated.push({ id: doc.id, code: result.summary.code, removedReferences: rechecked.matches.length });
    } catch (error) {
      execution.failed.push({ id: doc.id, code: result.summary.code, error: String(error?.message || 'Error desconocido') });
    }
  }

  console.log(`\nResumen controlado: ${execution.updated.length} actualizado(s), ${execution.skipped.length} omitido(s), ${execution.failed.length} fallido(s).`);
  console.log(`Respaldo histórico inmutable: ${timestampedBackupPath}`);
  if (execution.failed.length) process.exitCode = 1;
}

main().catch(err => {
  console.error(err?.message || err);
  process.exit(1);
});
