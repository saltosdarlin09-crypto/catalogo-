const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const adminHtml = fs.readFileSync(path.join(root, 'public', 'admin.html'), 'utf8');
const adminCss = fs.readFileSync(path.join(root, 'public', 'admin-settings.css'), 'utf8');

test('El botón de guardado de Firebase tiene un color visible y accesible', () => {
  assert.match(adminHtml, /id="saveProdBtn"[^>]*class="[^"]*admin-firestore-save-button/);
  assert.match(adminCss, /#saveProdBtn\s*\{[^}]*background:\s*#db2777;[^}]*color:\s*#ffffff;/s);
  assert.match(adminCss, /#saveProdBtn:hover\s*\{[^}]*background:\s*#be185d;/s);
  assert.match(adminCss, /#saveProdBtn:focus-visible\s*\{[^}]*outline:\s*3px solid #f9a8d4;/s);
});
