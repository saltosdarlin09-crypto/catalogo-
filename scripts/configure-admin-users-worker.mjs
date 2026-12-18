#!/usr/bin/env node
/**
 * Script local seguro para cargar los secretos de Firebase en `cloudflare-worker-admin-users`
 * mediante `wrangler secret put` sin imprimir ni almacenar claves privadas en consola o GitHub.
 *
 * Uso:
 *   node scripts/configure-admin-users-worker.mjs --service-account "C:\ruta\a\firebase-adminsdk.json" [--owner-uid "<UID>"] [--deploy]
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const workerDir = path.join(repoRoot, 'cloudflare-worker-admin-users');
const firebaseConfigPath = path.join(repoRoot, 'public', 'firebase-config.js');

function parseArgs(argv) {
  const args = { serviceAccount: '', ownerUid: '', deploy: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--service-account' && argv[i + 1]) args.serviceAccount = argv[++i];
    else if (a.startsWith('--service-account=')) args.serviceAccount = a.slice('--service-account='.length);
    else if (a === '--owner-uid' && argv[i + 1]) args.ownerUid = argv[++i];
    else if (a.startsWith('--owner-uid=')) args.ownerUid = a.slice('--owner-uid='.length);
    else if (a === '--deploy') args.deploy = true;
  }
  return args;
}

function readPublicFirebaseWebApiKey() {
  const content = fs.readFileSync(firebaseConfigPath, 'utf8');
  const match = content.match(/apiKey:\s*["']([^"']+)["']/);
  if (!match) throw new Error('No se encontró apiKey en public/firebase-config.js.');
  return match[1].trim();
}

function putWranglerSecret(name, value) {
  const cmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const res = spawnSync(cmd, ['--yes', 'wrangler', 'secret', 'put', name], {
    cwd: workerDir,
    input: String(value),
    encoding: 'utf8',
    shell: process.platform === 'win32',
    stdio: ['pipe', 'pipe', 'pipe']
  });
  if (res.status !== 0) {
    throw new Error(`Error al configurar el secreto ${name}: ${(res.stderr || res.stdout || '').trim()}`);
  }
  console.log(`✓ Secreto ${name} cargado en Cloudflare Workers (valor oculto).`);
}

function deployWorker() {
  const cmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const res = spawnSync(cmd, ['--yes', 'wrangler', 'deploy'], {
    cwd: workerDir,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    stdio: 'inherit'
  });
  if (res.status !== 0) {
    throw new Error('Falló el despliegue de cloudflare-worker-admin-users.');
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const saPath = args.serviceAccount || process.env.GOOGLE_APPLICATION_CREDENTIALS || '';
  if (!saPath || !fs.existsSync(saPath)) {
    console.error('Indica la ruta del JSON de cuenta de servicio con --service-account "<ruta>" o GOOGLE_APPLICATION_CREDENTIALS.');
    process.exit(1);
  }
  const sa = JSON.parse(fs.readFileSync(saPath, 'utf8'));
  if (sa.project_id !== 'cris-cosmeticos-accesorios') {
    throw new Error(`El archivo JSON pertenece al proyecto "${sa.project_id || 'desconocido'}", no a "cris-cosmeticos-accesorios".`);
  }
  if (!sa.client_email || !sa.private_key) {
    throw new Error('El JSON de cuenta de servicio no contiene client_email o private_key válidos.');
  }
  const webApiKey = readPublicFirebaseWebApiKey();

  if (args.deploy) {
    console.log('Desplegando versión inicial del Worker cris-admin-users...');
    deployWorker();
  }

  putWranglerSecret('FIREBASE_WEB_API_KEY', webApiKey);
  putWranglerSecret('FIREBASE_SERVICE_ACCOUNT_EMAIL', sa.client_email);
  putWranglerSecret('FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY', sa.private_key);
  if (args.ownerUid) {
    putWranglerSecret('OWNER_UID', args.ownerUid.trim());
  }

  console.log('Configuración segura completada sin exponer claves.');
}

try {
  main();
} catch (err) {
  console.error('Error:', err.message);
  process.exit(1);
}
