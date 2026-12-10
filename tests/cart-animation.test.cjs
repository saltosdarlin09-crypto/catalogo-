const { readStorefrontSource } = require('./_helpers/page-source.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = readStorefrontSource();

test('la animación de agregar al carrito muestra la foto completa durante 900 ms', () => {
  assert.match(html, /\.cart-fly-item\s*\{[^}]*width:\s*64px;[^}]*height:\s*64px;/s);
  assert.match(html, /\.cart-fly-item img\s*\{[^}]*object-fit:\s*contain;/s);
  assert.match(html, /duration:\s*900/);
  assert.match(html, /animateProductToCart\(id,\s*sourceElement\)/);
});

test('la trayectoria respeta movimiento reducido y anima desde tarjeta o detalle', () => {
  assert.match(html, /prefers-reduced-motion:\s*reduce/);
  assert.match(html, /closest\('#productDetailModal'\)/);
  assert.match(html, /closest\('\[data-product-card-slider\]'\)/);
  assert.match(html, /animation\.onfinish/);
  assert.match(html, /animation\.oncancel/);
});
