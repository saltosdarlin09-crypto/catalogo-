const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const firebase = JSON.parse(fs.readFileSync(path.join(root, 'firebase.json'), 'utf8'));
const workflowsDir = path.join(root, '.github', 'workflows');
const workflows = fs.readdirSync(workflowsDir).filter(name => /\.ya?ml$/.test(name))
  .map(name => ({ name, text: fs.readFileSync(path.join(workflowsDir, name), 'utf8') }));

test('Hosting excluye desktop.ini de OneDrive y archivos ocultos', () => {
  const ignore = firebase.hosting.ignore;
  for (const pattern of ['firebase.json', '**/.*', '**/node_modules/**', '**/desktop.ini']) assert.ok(ignore.includes(pattern), pattern);
});

test('Autenticación declara Google, el método usado por el panel administrativo', () => {
  assert.equal(typeof firebase.auth.providers.googleSignIn, 'object');
  assert.ok(firebase.auth.providers.googleSignIn.oAuthBrandDisplayName);
  const access = fs.readFileSync(path.join(root, 'public', 'admin-access.js'), 'utf8');
  assert.match(access, /new GoogleAuthProvider\(\)/);
});

test('Plan Spark: sin Cloud Functions ni carpeta functions', () => {
  assert.equal(firebase.functions, undefined);
  assert.equal(fs.existsSync(path.join(root, 'functions')), false);
});

test('Todo despliegue valida antes con npm ci, build y test', () => {
  const predeploy = firebase.hosting.predeploy.join('\n');
  for (const step of [' ci', ' run build', ' test']) assert.ok(predeploy.includes(step), step);
  for (const { name, text } of workflows) {
    if (!/action-hosting-deploy/.test(text)) continue;
    for (const step of ['npm ci', 'npm run build', 'npm test']) assert.ok(text.includes(`run: ${step}`), `${name}: ${step}`);
  }
});

test('Ningún workflow publica automáticamente', () => {
  for (const { name, text } of workflows) {
    if (!/action-hosting-deploy/.test(text)) continue;
    const trigger = text.slice(text.indexOf('\non:'), text.indexOf('\njobs:'));
    assert.match(trigger, /workflow_dispatch/, name);
    assert.doesNotMatch(trigger, /\b(push|pull_request|schedule|workflow_run)\b/, name);
  }
});
