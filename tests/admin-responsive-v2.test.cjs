const { readAdminSource } = require('./_helpers/page-source.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = name => fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8');
const admin = readAdminSource();
const css = read('admin-v2.css');
const desktop = css.slice(css.indexOf('@media(min-width:1024px)'), css.indexOf('@media(max-width:1023px)'));
const mobile = css.slice(css.indexOf('@media(max-width:1023px)'), css.indexOf('@media(max-width:540px)'));

test('Ver tienda y Cerrar sesión se muestran en horizontal, también con el menú contraído', () => {
  assert.match(admin, /<a href="\.\/index\.html"><i class="fa-solid fa-store" aria-hidden="true"><\/i><span>Ver tienda<\/span><\/a>/);
  assert.match(admin, /id="adminSidebarLogoutBtn"><i[^>]+><\/i><span>Cerrar sesión<\/span>/);
  assert.match(css, /\.admin-sidebar-footer button \{display:flex;flex-direction:row;[^}]*white-space:nowrap;writing-mode:horizontal-tb/);
  assert.doesNotMatch(css, /admin-v2-collapsed \.admin-sidebar-footer \{overflow-wrap:anywhere/);
  assert.match(desktop, /\.admin-v2-collapsed \.admin-sidebar-footer span \{display:none;\}|\.admin-v2-collapsed \.admin-sidebar-footer span[,{]/);
});

test('Escritorio: menú fijo visible, sin botón Menú ni capa oscura', () => {
  assert.match(desktop, /\.admin-sidebar \{position:sticky;[^}]*transform:none;[^}]*visibility:visible;/);
  assert.match(desktop, /\.admin-sidebar-backdrop,#adminView \.admin-shell\.admin-menu-open \.admin-sidebar-backdrop \{display:none;\}/);
  assert.match(desktop, /\.admin-sidebar-toggle \{display:none;\}/);
  assert.match(admin, /window\.matchMedia\('\(min-width: 1024px\)'\)/);
  assert.match(admin, /if \(desktopSidebarQuery\.matches\) closeAdminSidebar\(\)/);
});

test('Tablet y celular: menú deslizable con capa oscura solo mientras está abierto y se puede contraer', () => {
  assert.match(mobile, /\.admin-sidebar \{position:fixed;[^}]*transform:translateX\(-105%\);visibility:hidden;/);
  assert.match(mobile, /\.admin-shell\.admin-menu-open \.admin-sidebar \{transform:translateX\(0\);visibility:visible;\}/);
  assert.match(mobile, /\.admin-sidebar-backdrop \{display:none;/);
  assert.match(mobile, /\.admin-shell\.admin-menu-open \.admin-sidebar-backdrop \{display:block;\}/);
  assert.match(admin, /id="adminDesktopCollapse"/);
  assert.match(admin, /<script src="\.\/admin-v2\.js" defer><\/script>/);
});

test('Sin desbordamiento horizontal y tarjetas de diagnóstico adaptables', () => {
  assert.match(css, /#adminView \{overflow-x:clip;max-width:100vw;\}/);
  assert.match(css, /#adminView \.admin-main \.admin-mobile-toolbar \{[^}]*margin:0 0 18px;/);
  assert.match(css, /#crisDiagRows\{display:grid;grid-template-columns:repeat\(auto-fit,minmax\(min\(100%,240px\),1fr\)\)/);
  assert.match(css, /\.seller-panel-heading \{display:flex;flex-wrap:wrap;/);
  assert.match(admin, /id="crisDiagnostics"/);
  assert.match(admin, /<script src="\.\/system-diagnostics\.js" defer><\/script>/);
});

test('El cierre de sesión lateral no se ejecuta dos veces', () => {
  assert.doesNotMatch(admin, /adminSidebarLogoutBtn'\)\?\.addEventListener\('click', \(\) => document\.getElementById\('adminLogoutBtn'\)\?\.click\(\)\)/);
  assert.match(read('admin-access.js'), /sidebarLogoutBtn\.addEventListener\('click', handleLogout\)/);
});

test('Plan Spark: guardar o ajustar stock no relee toda la colección si el tiempo real está activo', () => {
  assert.match(admin, /if \(!force && productsRealtimeReady && realtimeUnsubscribers\.has\('products'\)\) \{\s*renderAdminProductViews\(\);\s*return;/);
  assert.match(admin, /if \(!snapshot\.metadata\?\.fromCache\) productsRealtimeReady = true;/);
  assert.match(admin, /productsRealtimeReady = false;\s*console\.error\('Error en la actualización de productos en tiempo real:'/);
});
