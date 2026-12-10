const { readStorefrontSource, readAdminSource } = require('./_helpers/page-source.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const content = readStorefrontSource();
const adminContent = readAdminSource();
test('la tienda sincroniza las marcas guardadas en Firestore', () => {
  assert.match(content, /Array\.isArray\(data\.brandLogos\)/);
  assert.match(content, /Array\.isArray\(data\.brandBannerExcluded\)/);
  assert.match(content, /data\.brandMarqueeSpeed/);
});
test('el carrusel incluye marcas configuradas y elimina repeticiones por clave', () => {
  assert.match(content, /new Set\(\[\.\.\.configuredByKey\.keys\(\), \.\.\.namesByKey\.keys\(\)\]\)/);
  assert.match(content, /const brandKeys = \[\.\.\.new Set/);
  assert.match(content, /const selectedKeys = Array\.isArray\(selection\)/);
  assert.match(content, /const brands = brandKeys\.map/);
});
test('el banner y las categorías mantienen sus identificadores para navegación', () => {
  for (const id of ['brandMarqueeTrack', 'subfamilyBar', 'desktopFamilyNav', 'searchInput', 'hamburgerMenuBtn']) assert.match(content, new RegExp('id="'+id+'"'));
  assert.match(content, /function renderBrandMarquee\(\)/);
});
test('el banner actualiza la versión de caché de las fotos de marca desde Firestore', () => {
  assert.match(content, /window\.AppState\.assetVersion = Number\(data\.assetVersion\)/);
  assert.match(content, /versionedUrl\.searchParams\.set\('v', String\(window\.AppState\.assetVersion\)\)/);
});
test('borrar o reemplazar una foto limpia las entradas duplicadas de la marca', () => {
  assert.match(adminContent, /entries\.forEach\(entry => \{\s*if \(entry\.name\.toLocaleLowerCase\('es'\) === normalizedName\) entry\.logo = '';/);
  assert.match(adminContent, /normalizedOriginalName/);
  assert.match(adminContent, /__brandEditorPhotoRemovedName/);
  assert.match(adminContent, /removedName === normalizedName && !file\) logo = ''/);
});
test('los logos del banner ocupan el espacio disponible sin deformarse ni recortarse', () => {
  assert.match(content, /#subfamilyBar \.brand-marquee-icon img \{[^}]*width: 100% !important;[^}]*height: 100% !important;[^}]*object-fit: contain !important;[^}]*padding: 0;/);
  assert.match(content, /#subfamilyBar \.brand-marquee-icon img \{ padding: 0; \}/);
});
