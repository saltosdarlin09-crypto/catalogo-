const { readStorefrontSource, readAdminSource } = require('./_helpers/page-source.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = readStorefrontSource();
const admin = readAdminSource();
test('desplazamiento continuo sin animacion CSS contradictoria', () => {
  assert.match(html, /requestAnimationFrame\(tick\)/);
  assert.match(html, /brandMarqueeSingleWidth/);
  // Avance fraccional acumulado: evita perder subpíxeles y mantiene el ciclo continuo con módulo.
  assert.match(html, /brandMarqueeFraction \+= elapsed \* brandMarqueeSingleWidth/);
  assert.match(html, /marquee\.scrollLeft = \(\(marquee\.scrollLeft\+step\*direction\)%brandMarqueeSingleWidth/);
  assert.match(html, /animation: none !important/);
});
test('respeta marcas seleccionadas y preferencias de movimiento', () => {
  assert.match(html, /new Set\(selection\.map\(normalizeBrandKey\)/);
  assert.match(html, /brandMarqueeAutoplay !== false/);
  assert.match(html, /prefers-reduced-motion: reduce/);
  assert.match(admin, /id="settingBrandMarqueeAutoplay"/);
  assert.match(admin, /brandMarqueeSpeed,/);
  assert.match(admin, /brandMarqueeAutoplay,/);
});
test('soporta flechas y navegacion tactil', () => {
  assert.match(html, /brandMarqueePrev/);
  assert.match(html, /brandMarqueeNext/);
  assert.match(html, /touch-action: pan-x/);
  assert.match(html, /brandMarqueePauseUntil/);
});
