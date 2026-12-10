const { readAdminSource } = require('./_helpers/page-source.cjs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const html=readAdminSource();
test('sidebar groups expand and collapse their options',()=>{
 assert.match(html,/const section = button\.dataset\.adminSubmenuToggle;/);
 assert.match(html,/toggleAdminSubmenu\(section\);/);
 for (const group of ['Products','Stock','Orders','Design','Config','Tools']) assert.match(html,new RegExp(`id="adminSubmenu${group}"`));
});
test('sidebar child navigation still opens destination',()=>{
 assert.match(html,/window\.openAdminSection = function\(tab, sectionId\)/);
 assert.match(html,/showAdminTab\(tab\);/);
 assert.match(html,/window\.openAdminView = function\(tab, sectionId = '', filter\)/);
 assert.match(html,/const item = event\.target\.closest\('\[data-admin-go\]'\);/);
});
test('el menú agrupa las funciones reales y conserva Ver tienda y Cerrar sesión',()=>{
 const nav=html.match(/<nav class="admin-sidebar-nav">[\s\S]*?<\/nav>/)[0];
 for (const label of ['Inicio','Productos','Inventario','Pedidos','Diseño de tienda','Reportes','Configuración','Herramientas avanzadas']) assert.match(nav,new RegExp(`<span>${label}</span>`));
 // Cada destino del menú existe en el documento: no hay opciones vacías.
 const targets=[...nav.matchAll(/data-admin-target="([^"]+)"/g)].map(m=>m[1]);
 assert.ok(targets.length>10);
 for (const id of new Set(targets)) assert.match(html,new RegExp(`id="${id}"`),`falta la sección ${id}`);
 assert.match(html,/<span>Ver tienda<\/span>/);
 assert.match(html,/<span>Cerrar sesión<\/span>/);
});
