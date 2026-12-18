const { readStorefrontSource, readAdminSource } = require('./_helpers/page-source.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = n => fs.readFileSync(path.join(__dirname, '..', n), 'utf8');
test('herramientas administrativas de fotos y respaldo disponibles', () => {
  const html=readAdminSource();
  for(const id of ['auditImagesBtn','backupCatalogBtn','catalogMaintenanceStatus']) assert.match(html,new RegExp(id));
  assert.match(html,/window\.auditCatalogImages\s*=/);
  assert.match(html,/window\.downloadCatalogBackup\s*=/);
});
test('diagnóstico sin cambios en Firestore y sin sustituir fotos', () => {
 const html=readAdminSource();
 const section=html.slice(html.indexOf('window.auditCatalogImages ='), html.indexOf('function subscribeProductsRealtime()'));
 assert.doesNotMatch(section,/\b(updateDoc|setDoc|deleteDoc|addDoc|writeBatch)\s*\(/);
 assert.match(section,/url_principal_repetida/);
 assert.match(section,/unavailableUrls/);
});
test('el respaldo exporta productos y configuración al equipo', () => {
 const html=readAdminSource();
 assert.match(html,/schema: 'cris-catalog-backup-v1'/);
 assert.match(html,/downloadLocalJson\(`cris-catalogo-respaldo-/);
});
test('checkout genera solicitudes nuevas sin autenticación de cliente', () => {
 const html=readStorefrontSource();
 assert.match(html,/const code = `SOL-\$\{dateToken\}-\$\{randomToken\(\)\}`/);
 assert.doesNotMatch(html,/signInAnonymously|clientUid|cris_pending_whatsapp_order/);
 const rules=read('firestore.rules');
 assert.match(rules,/allow create: if \(request\.auth == null \|\| isAdmin\(\) \|\| staffCan\('orders', 'create'\)\)/);
 assert.doesNotMatch(rules,/clientUid|sign_in_provider.*anonymous/);
 assert.match(rules,/allow get, list: if isAdmin\(\) \|\| staffCan\('orders', 'view'\);/);
 assert.match(rules,/allow update: if isAdmin\(\) \|\| staffCan\('orders', 'edit'\);/);
 assert.match(rules,/allow delete: if isAdmin\(\) \|\| staffCan\('orders', 'delete'\);/);
});
