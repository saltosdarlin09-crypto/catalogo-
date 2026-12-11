const { readStorefrontSource, readAdminSource } = require('./_helpers/page-source.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { isProductNew, productNewnessDate, parseProductDate, DAYS_15_MS } = require('../public/product-newness.js');
const html = readStorefrontSource();
const admin = readAdminSource();
const now = Date.parse('2026-11-10T12:00:00Z');
test('nuevo durante 15 días y nunca permanentemente', () => {
  assert.equal(isProductNew({createdAt: new Date(now - 14*86400000).toISOString()},now),true);
  assert.equal(isProductNew({createdAt: new Date(now - DAYS_15_MS).toISOString()},now),false);
  assert.equal(isProductNew({createdAt: new Date(now - 20*86400000).toISOString()},now),false);
  assert.equal(isProductNew({createdAt: new Date(now + 3600000).toISOString()},now),false);
  assert.equal(isProductNew({createdAt:'n/a'},now),false);
  assert.equal(isProductNew({},now),false);
});
test('reabastecer activa nuevo y reconoce fechas Firestore', () => {
  assert.equal(isProductNew({createdAt:'2020-01-01',lastRestockedAt:new Date(now-86400000).toISOString()},now),true);
  assert.equal(parseProductDate({_seconds:now/1000}),now);
  assert.equal(parseProductDate({seconds:now/1000}),now);
  assert.equal(productNewnessDate({createdAt:'2020-01-01',newAt:new Date(now).toISOString()}),now);
});
test('tienda mantiene las tarjetas, marcas, imagenes y carrito', () => {
  for(const marker of ['brandMarqueeTrack','brandMarqueePrev','brandMarqueeNext','featuredProductsTrack','premium-hero-slide','window.isProductNew(p)','Agregar al carrito','fa-bag-shopping','data-cart-product','renderNewArrivals','product-newness.js']) assert.ok(html.includes(marker),marker);
});
test('administracion registra fecha al crear y al aumentar existencias', () => {
  assert.ok(admin.includes('newAt: enteredAt'));
  assert.ok(admin.includes('lastRestockedAt: new Date().toISOString()'));
});
