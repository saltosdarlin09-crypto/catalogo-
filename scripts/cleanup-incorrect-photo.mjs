#!/usr/bin/env node
/**
 * Herramienta controlada para auditar, respaldar y (solo con confirmación explícita)
 * retirar referencias de la fotografía incorrecta de Google Drive en Firestore.
 *
 * Uso seguro (solo lectura + respaldo JSON + reporte):
 *   node scripts/cleanup-incorrect-photo.mjs
 *
 * Aplicación controlada (requiere token admin de Firebase + confirmación explícita):
 *   FIREBASE_AUTH_TOKEN="<idToken>" node scripts/cleanup-incorrect-photo.mjs --apply --confirm=ELIMINAR_REFERENCIAS_1piFMo1EvU1hvLMtDI4ROY15LBO1nZyds
 *
 * Nunca modifica catalogConfig, configuracion, logotipos oficiales, encabezado ni footer.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  INCORRECT_PHOTO_DRIVE_ID,
  INCORRECT_PHOTO_SHA256,
  INCORRECT_PHOTO_URL,
  buildCleanedProductPhotoPatch
} from '../public/photo-reference-cleanup.js';

const PROJECT_ID = 'cris-cosmeticos-accesorios';
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
const CONFIRM_TOKEN = `ELIMINAR_REFERENCIAS_${INCORRECT_PHOTO_DRIVE_ID}`;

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

async function fetchAllProducts() {
  const docs = [];
  let pageToken = '';
  while (true) {
    const url = `${FIRESTORE_BASE}/products?pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Error al leer Firestore products: HTTP ${res.status}`);
    const payload = await res.json();
    for (const doc of payload.documents || []) {
      const id = doc.name.split('/').pop();
      const data = {};
      for (const [key, val] of Object.entries(doc.fields || {})) data[key] = decodeFirestoreValue(val);
      docs.push({ id, ...data });
    }
    if (!payload.nextPageToken) break;
    pageToken = payload.nextPageToken;
  }
  return docs;
}

async function applyPatchToProduct(productId, patch, authToken) {
  const fieldPaths = Object.keys(patch);
  const maskQuery = fieldPaths.map(field => `updateMask.fieldPaths=${encodeURIComponent(field)}`).join('&');
  const url = `${FIRESTORE_BASE}/products/${encodeURIComponent(productId)}?${maskQuery}`;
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
    throw new Error(`PATCH falló en producto ${productId}: HTTP ${res.status} ${text}`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const confirmArg = args.find(arg => arg.startsWith('--confirm='))?.slice('--confirm='.length) || '';
  const backupPath = path.resolve(process.cwd(), `auditoria/respaldo-imagen-${INCORRECT_PHOTO_DRIVE_ID}.json`);

  const products = await fetchAllProducts();
  const criteria = {
    targetUrl: INCORRECT_PHOTO_URL,
    targetDriveId: INCORRECT_PHOTO_DRIVE_ID,
    targetSha256: INCORRECT_PHOTO_SHA256
  };

  const affected = [];
  for (const product of products) {
    const result = buildCleanedProductPhotoPatch(product, criteria);
    if (result.changed) {
      affected.push({ product, result });
    }
  }

  fs.mkdirSync(path.dirname(backupPath), { recursive: true });
  const backupPayload = {
    generatedAt: new Date().toISOString(),
    projectId: PROJECT_ID,
    criteria,
    totalProductsScanned: products.length,
    affectedCount: affected.length,
    records: affected.map(({ product, result }) => ({
      id: product.id,
      code: result.summary.code,
      name: result.summary.name,
      matches: result.matches,
      proposedPatch: result.patch,
      originalRecord: product
    }))
  };
  fs.writeFileSync(backupPath, JSON.stringify(backupPayload, null, 2), 'utf8');

  console.log(`Productos escaneados: ${products.length}`);
  console.log(`Productos afectados: ${affected.length}`);
  console.log(`Respaldo guardado en: ${backupPath}`);
  for (const { result } of affected) {
    console.log(`- [${result.summary.code}] ${result.summary.name} (${result.summary.id}): ${result.summary.removedReferences} ref(s) -> nueva portada: ${result.summary.nextCover || '(sin foto)'}`);
  }

  if (!apply) {
    console.log('\nModo simulación (sin cambios en Firestore). Para aplicar tras revisar el respaldo:');
    console.log(`  FIREBASE_AUTH_TOKEN="<token>" node scripts/cleanup-incorrect-photo.mjs --apply --confirm=${CONFIRM_TOKEN}`);
    return;
  }

  if (confirmArg !== CONFIRM_TOKEN) {
    throw new Error(`Confirmación inválida. Usa --confirm=${CONFIRM_TOKEN}`);
  }
  const authToken = String(process.env.FIREBASE_AUTH_TOKEN || '').trim();
  if (!authToken) {
    throw new Error('Falta FIREBASE_AUTH_TOKEN (token ID de administrador autenticado en Firebase).');
  }

  for (const { product, result } of affected) {
    await applyPatchToProduct(product.id, { ...result.patch, updatedAt: new Date().toISOString() }, authToken);
    console.log(`OK actualizado: ${result.summary.code} (${product.id})`);
  }
  console.log(`Limpieza completada en ${affected.length} productos. Respaldo intacto en ${backupPath}.`);
}

main().catch(err => {
  console.error(err.message || err);
  process.exit(1);
});
