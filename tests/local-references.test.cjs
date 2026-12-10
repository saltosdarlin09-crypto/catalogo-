// Evita errores 404: todo recurso local referenciado por las páginas publicadas debe existir.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const publicDir = path.join(__dirname, '..', 'public');
const files = (function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : /\.(html|css|js)$/.test(entry.name) ? [full] : [];
  });
})(publicDir);

const pattern = /(?:\bsrc|\bhref)\s*=\s*["']([^"'#]+)["']|\bimport\s+(?:[^'"]*?\bfrom\s+)?["']([^"']+)["']|url\(\s*["']([^"')]+)["']\s*\)/g;

test('las referencias locales de HTML, CSS y JS existen en public/', () => {
  const missing = [];
  let checked = 0;
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const match of text.matchAll(pattern)) {
      let ref = match.slice(1).find(Boolean);
      if (/^(?:[a-z]+:|\/\/|#)/i.test(ref) || ref.includes('${') || ref.includes("'") || ref.includes('+')) continue;
      ref = decodeURIComponent(ref.split('?')[0]);
      if (!ref || ref === '/' || ref === './') continue;
      const target = ref.startsWith('/') ? path.join(publicDir, ref) : path.resolve(path.dirname(file), ref);
      checked++;
      // cleanUrls de Firebase: /contacto sirve contacto.html
      if (!fs.existsSync(target) && !fs.existsSync(`${target}.html`)) missing.push(`${path.relative(publicDir, file)} -> ${ref}`);
    }
  }
  assert.ok(checked > 50, `se comprobaron ${checked} referencias`);
  assert.deepEqual(missing, []);
});

test('no se publican archivos de sistema de OneDrive ni plantillas vacías', () => {
  const firebase = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'firebase.json'), 'utf8'));
  assert.ok(firebase.hosting.ignore.includes('**/desktop.ini'));
  assert.equal(fs.existsSync(path.join(__dirname, '..', 'remoteconfig.template.json')), false);
});
