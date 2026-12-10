const { readAdminSource } = require('./_helpers/page-source.cjs');
// Fotos del banner principal: el borrador debe guardarse en Firebase y el botón debe verse como botón.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = name => fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8');
const admin = readAdminSource();
const css = read('admin-settings.css');

test('el botón «Guardar orden y selección» tiene estilo de botón principal', () => {
  assert.match(admin, /class="settings-primary" id="heroPhotoSave"/);
  assert.match(css, /#adminTabSettings \.settings-primary \{[^}]*background: #be185d/);
});

test('guardar el banner elimina repetidas y actualiza la tienda', () => {
  assert.match(admin, /const images=\[\.\.\.new Set\(heroPhotoDraft\)\]\.slice\(0,6\)/);
  assert.match(admin, /setDoc\(doc\(db,'catalogConfig','storefront'\),\{dayBannerCustomImages:images,/);
});

test('«Guardar Cambios» también guarda el borrador pendiente del banner', () => {
  assert.match(admin, /if \(window\.hasPendingHeroPhotos\?\.\(\)\) await window\.saveHeroPhotoDraft\(\);/);
});

test('avisa claramente cuando hay fotos del banner sin guardar', () => {
  assert.match(admin, /aún NO se ven en la tienda/);
  assert.match(admin, /Cambios del banner sin guardar/);
  assert.match(css, /#heroPhotoStatus\[data-pending="true"\]/);
});
