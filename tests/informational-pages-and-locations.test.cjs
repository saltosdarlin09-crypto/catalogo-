const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const readPub = name => fs.readFileSync(path.join(root, 'public', name), 'utf8');

const LOCAL_1_MAPS = 'https://maps.app.goo.gl/rEkGrsqE12Lbjcky6';
const LOCAL_2_MAPS = 'https://maps.app.goo.gl/yWzAgPygqB73odz69';
const OFFICIAL_ADDRESS = 'Av. 9 de Octubre y Miguel Gamboa, 220150 Francisco de Orellana';
const OFFICIAL_HOURS = 'Lunes a Sábado: 9:00h a 20:00h · Domingo: 10:00h a 18:00h';
const LOCAL_1_PHONE = '+593 99 024 4939';
const LOCAL_2_PHONE = '+593 99 065 2654';

test('mergeStoreLocations conserva ambos locales oficiales sin duplicar entradas equivalentes de Firestore', async () => {
  const {
    OFFICIAL_STORE_LOCATIONS,
    mergeStoreLocations,
    normalizeStoreContactSettings,
    buildWhatsAppUrl,
    sanitizePublicWebUrl
  } = await import('../public/store-contact.js');

  assert.equal(OFFICIAL_STORE_LOCATIONS.length, 2);
  assert.equal(OFFICIAL_STORE_LOCATIONS[0].maps, LOCAL_1_MAPS);
  assert.equal(OFFICIAL_STORE_LOCATIONS[1].maps, LOCAL_2_MAPS);

  // Sin datos en Firestore -> devuelve ambos locales oficiales con dirección exacta verificada
  const defaults = mergeStoreLocations([]);
  assert.equal(defaults.length, 2);
  assert.equal(defaults[0].name, 'Cris Cosmetics');
  assert.equal(defaults[0].address, OFFICIAL_ADDRESS);
  assert.equal(defaults[0].hours, OFFICIAL_HOURS);
  assert.equal(defaults[0].phone, LOCAL_1_PHONE);
  assert.equal(defaults[0].whatsapp, 'https://wa.me/593990244939');
  assert.deepEqual(defaults[0].photos, ['./local-cris-cosmetics.jpg']);
  assert.equal(defaults[1].name, 'Cris Accesorios');
  assert.equal(defaults[1].address, OFFICIAL_ADDRESS);
  assert.equal(defaults[1].hours, OFFICIAL_HOURS);
  assert.equal(defaults[1].phone, LOCAL_2_PHONE);
  assert.equal(defaults[1].whatsapp, 'https://wa.me/593990652654');
  assert.deepEqual(defaults[1].photos, ['./local-cris-accesorios.jpg']);
  assert.equal(defaults[1].maps, LOCAL_2_MAPS);

  // Con locales equivalentes en Firestore -> enriquece sin duplicar y respeta un 3er local adicional
  const merged = mergeStoreLocations([
    {
      name: 'Cris Cosmetics',
      address: 'Dirección configurada en admin',
      hours: 'Lunes a sábado 09:00 - 18:00',
      maps: LOCAL_1_MAPS,
      photos: ['https://res.cloudinary.com/demo/image/upload/local1.jpg', 'javascript:alert(1)']
    },
    {
      name: 'Local 2',
      hours: 'Lunes a sábado 09:30 - 18:30',
      maps: LOCAL_2_MAPS
    },
    {
      name: 'Sucursal Norte',
      maps: 'https://maps.app.goo.gl/ejemplo3'
    }
  ]);

  assert.equal(merged.length, 3);
  assert.equal(merged[0].address, 'Dirección configurada en admin');
  assert.deepEqual(merged[0].photos, ['https://res.cloudinary.com/demo/image/upload/local1.jpg']);
  assert.equal(merged[1].address, OFFICIAL_ADDRESS);
  assert.equal(merged[1].hours, 'Lunes a sábado 09:30 - 18:30');
  assert.equal(merged[1].phone, LOCAL_2_PHONE);
  assert.equal(merged[1].whatsapp, 'https://wa.me/593990652654');
  assert.deepEqual(merged[1].photos, ['./local-cris-accesorios.jpg']);
  assert.equal(merged[2].name, 'Sucursal Norte');

  // Normalización de teléfonos por defecto incluye ambos locales sin duplicar
  const defaultContact = normalizeStoreContactSettings({}, {});
  assert.deepEqual(defaultContact.phones, [LOCAL_1_PHONE, LOCAL_2_PHONE]);
  assert.equal(defaultContact.hours, OFFICIAL_HOURS);

  // Normalización de teléfonos deduplicada y sanitización de enlaces
  const contact = normalizeStoreContactSettings({}, { telefonos: '099 024 4939 / 0990244939, 098 765 4321' });
  assert.equal(contact.phones.length, 2);
  assert.equal(buildWhatsAppUrl('099 024 4939', 'Hola'), 'https://wa.me/593990244939?text=Hola');
  assert.equal(sanitizePublicWebUrl('javascript:alert(1)'), '');
  assert.equal(sanitizePublicWebUrl('https://user:pass@example.com'), '');
});

test('locales.html y contacto.html muestran ambos locales con enlaces oficiales de Google Maps y sin iframe abreviado', () => {
  const locales = readPub('locales.html');
  const contacto = readPub('contacto.html');
  const nosotros = readPub('nosotros.html');

  for (const [name, html] of [['locales.html', locales], ['contacto.html', contacto], ['nosotros.html', nosotros]]) {
    assert.ok(html.includes(LOCAL_1_MAPS), `${name} debe incluir el enlace oficial del Local 1`);
    assert.ok(html.includes(LOCAL_2_MAPS), `${name} debe incluir el enlace oficial del Local 2`);
    assert.ok(html.includes(OFFICIAL_ADDRESS), `${name} debe incluir la dirección oficial exacta`);
    assert.ok(html.includes(OFFICIAL_HOURS), `${name} debe incluir el horario oficial de atención`);
    assert.ok(html.includes(LOCAL_1_PHONE), `${name} debe incluir el teléfono de Cris Cosmetics`);
    assert.ok(html.includes(LOCAL_2_PHONE), `${name} debe incluir el teléfono de Cris Accesorios`);
    assert.ok(html.includes('./local-cris-cosmetics.jpg'), `${name} debe incluir la fotografía oficial de Local 1`);
    assert.ok(html.includes('./local-cris-accesorios.jpg'), `${name} debe incluir la fotografía oficial de Local 2`);
    assert.doesNotMatch(html, /<iframe\b/i, `${name} no debe depender de iframes de Google Maps`);
  }

  assert.match(contacto, /href="\.\/locales\.html"/);
  assert.match(contacto, /id="storeWhatsAppLink"/);
  assert.match(contacto, /id="contactSocialLinks"/);
  assert.match(contacto, /id="contactLocationsGrid"/);
});

test('las 4 páginas informativas comparten identidad visual unificada, navegación completa y SEO válido', () => {
  const pages = ['locales.html', 'contacto.html', 'nosotros.html', 'politicas.html'];
  for (const page of pages) {
    const html = readPub(page);
    assert.match(html, /<link rel="stylesheet" href="\.\/info-pages\.css">/, page);
    assert.match(html, /class="cris-info-page"/, page);
    assert.match(html, /class="cris-info-header"/, page);
    assert.match(html, /class="cris-info-footer"/, page);
    assert.match(html, /href="\.\/nosotros\.html"/, page);
    assert.match(html, /href="\.\/locales\.html"/, page);
    assert.match(html, /href="\.\/contacto\.html"/, page);
    assert.match(html, /href="\.\/politicas\.html"/, page);
    assert.match(html, /href="\.\/index\.html"/, page);
    // Todos los enlaces target="_blank" llevan rel="noopener noreferrer"
    for (const match of html.matchAll(/<a\b[^>]*target="_blank"[^>]*>/g)) {
      assert.match(match[0], /rel="noopener noreferrer"/, `${page}: enlace externo inseguro`);
    }
  }
});

test('nosotros.html incluye todas las secciones solicitadas y botones clave sin inventar fechas históricas', () => {
  const nosotros = readPub('nosotros.html');
  for (const heading of ['Nuestra misión', 'Cosméticos', 'Accesorios', 'Tecnología', 'Atención al cliente', 'Nuestros locales']) {
    assert.ok(nosotros.includes(heading), `Falta sección en nosotros.html: ${heading}`);
  }
  assert.match(nosotros, />Explorar productos</);
  assert.match(nosotros, />Nuestros locales</);
  assert.match(nosotros, />Contáctanos</);
  assert.match(nosotros, /id="storeDescription"/);
});

test('politicas.html cubre apartados clave de privacidad y compra sin marcadores vacíos ni promesas ficticias', () => {
  const politicas = readPub('politicas.html');
  for (const phrase of [
    'Responsable y canal de atención de privacidad',
    'Datos personales recopilados',
    'Finalidades, bases legitimadoras y conservación',
    'Servicios tecnológicos de terceros',
    'Derechos de los titulares',
    'Condiciones de pedidos, pagos, entregas y cambios'
  ]) {
    assert.ok(politicas.includes(phrase), `Falta apartado en politicas.html: ${phrase}`);
  }
  assert.doesNotMatch(politicas, /\[(?:COMPLETAR|PENDIENTE|RUC|CORREO|DIRECCIÓN)\]/i);
  assert.doesNotMatch(politicas, /cumple íntegramente con la LOPDP/i);
  assert.ok(politicas.includes('Crisbeautyecuador@gmail.com'), 'Debe incluir el canal de privacidad oficial');
  assert.ok(politicas.includes('7 días'), 'Debe incluir el plazo de 7 días');
  assert.ok(politicas.includes('delivery'), 'Debe mencionar delivery local en El Coca');
  assert.ok(politicas.includes('cooperativa') && politicas.includes('Servientrega'), 'Debe mencionar envíos nacionales por cooperativa y Servientrega');
  assert.ok(politicas.includes('efectivo') && politicas.includes('transferencia bancaria'), 'Debe mencionar efectivo y transferencia bancaria');
  assert.doesNotMatch(politicas, /orderRequests|staffProfiles|staffUsernames|catalogConfig|aura_cart|aura_favorites|Cloud Firestore|firestore\.rules/i);
});

test('index.html y storefront.css modernizan el menú informativo móvil con iconos Lucide y agregan Locales al footer', () => {
  const index = readPub('index.html');
  const css = readPub('storefront.css');

  // Footer Ayuda incluye Ubicación de nuestros locales conservando los demás enlaces
  assert.match(index, /id="footerAboutLink" href="\.\/nosotros\.html">Sobre nosotros<\/a>/);
  assert.match(index, /id="footerLocationsLink" href="\.\/locales\.html">Ubicación de nuestros locales<\/a>/);
  assert.match(index, /id="footerContactLink" href="\.\/contacto\.html">Contáctanos<\/a>/);
  assert.match(index, /id="footerPrivacyLink" href="\.\/politicas\.html">Políticas de privacidad<\/a>/);

  // Menú informativo móvil con 4 tarjetas compactas, iconos Lucide individuales y flecha derecha sin puntos idénticos
  const mobileNav = index.match(/<nav class="mobile-menu-secondary-nav[\s\S]*?<\/nav>/)?.[0] || '';
  assert.equal((mobileNav.match(/class="mobile-secondary-link"/g) || []).length, 4);
  assert.equal((mobileNav.match(/class="mobile-secondary-icon"/g) || []).length, 4);
  assert.equal((mobileNav.match(/mobile-secondary-chevron/g) || []).length, 4);
  assert.doesNotMatch(css, /\.mobile-secondary-link::before/);
});
