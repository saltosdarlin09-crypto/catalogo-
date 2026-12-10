const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const result = spawnSync(process.execPath, [
  '--test',
  'tests/admin-access.test.cjs',
  'tests/firestore-rules.test.cjs'
], { cwd: root, stdio: 'inherit' });

if (result.error) {
  console.error(`No se pudo ejecutar la verificación local: ${result.error.message}`);
  process.exitCode = 1;
} else {
  process.exitCode = result.status === null ? 1 : result.status;
}
