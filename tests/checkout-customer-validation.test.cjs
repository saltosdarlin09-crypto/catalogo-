const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.resolve(__dirname, '..');
const indexHtml = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
const storefrontJs = fs.readFileSync(path.join(root, 'public', 'storefront-app.js'), 'utf8');
const adminHtml = fs.readFileSync(path.join(root, 'public', 'admin.html'), 'utf8');
const adminJs = fs.readFileSync(path.join(root, 'public', 'admin-app.js'), 'utf8');
const rulesText = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');

async function loadContactModule() {
  return import(pathToFileURL(path.join(root, 'public', 'store-contact.js')).href);
}

test('validateCustomerName rechaza vacíos, espacios, números y símbolos puros, y admite tildes y apóstrofos', async () => {
  const { validateCustomerName, CUSTOMER_NAME_ERROR_MESSAGE } = await loadContactModule();

  for (const invalid of ['', '   ', 'A', '123456', '0990244939', '!!!', '---', "'''", '123-456!', 'María 123', '<script>alert(1)</script>', 'a'.repeat(101)]) {
    const res = validateCustomerName(invalid);
    assert.equal(res.valid, false, `Debería rechazar nombre inválido: ${JSON.stringify(invalid)}`);
    assert.equal(res.error, CUSTOMER_NAME_ERROR_MESSAGE);
  }

  for (const [raw, expected] of [
    ['María José Pérez', 'María José Pérez'],
    ["Ana Sofía O'Connor", "Ana Sofía O'Connor"],
    ['Jean-Luc D’Ávila', 'Jean-Luc D’Ávila'],
    ['  Ángel   Ñúñez  ', 'Ángel Ñúñez'],
    ['José Luis Sr.', 'José Luis Sr.'],
    ['Al', 'Al']
  ]) {
    const res = validateCustomerName(raw);
    assert.equal(res.valid, true, `Debería aceptar nombre válido: ${JSON.stringify(raw)}`);
    assert.equal(res.value, expected);
    assert.equal(res.error, '');
  }
});

test('validateCustomerWhatsApp valida formatos telefónicos reales y rechaza valores inválidos', async () => {
  const { validateCustomerWhatsApp, CUSTOMER_PHONE_ERROR_MESSAGE } = await loadContactModule();

  for (const invalid of ['', '   ', '12345', 'abcdefghij', '0990244939x', '--------', '() () ()', '+593 1234567890123456']) {
    const res = validateCustomerWhatsApp(invalid);
    assert.equal(res.valid, false, `Debería rechazar teléfono inválido: ${JSON.stringify(invalid)}`);
    assert.equal(res.error, CUSTOMER_PHONE_ERROR_MESSAGE);
  }

  for (const valid of ['0990244939', '099 024 4939', '+593 99 024 4939', '(099) 024-4939']) {
    const res = validateCustomerWhatsApp(valid);
    assert.equal(res.valid, true, `Debería aceptar teléfono válido: ${JSON.stringify(valid)}`);
    assert.equal(res.error, '');
    assert.ok(res.normalized.length >= 8);
  }
});

test('validateCustomerCheckoutData valida primero el nombre y después el número de WhatsApp', async () => {
  const {
    validateCustomerCheckoutData,
    CUSTOMER_NAME_ERROR_MESSAGE,
    CUSTOMER_PHONE_ERROR_MESSAGE
  } = await loadContactModule();

  const bothEmpty = validateCustomerCheckoutData('', '');
  assert.equal(bothEmpty.valid, false);
  assert.equal(bothEmpty.field, 'name');
  assert.equal(bothEmpty.error, CUSTOMER_NAME_ERROR_MESSAGE);

  const badNameGoodPhone = validateCustomerCheckoutData('12345', '0990244939');
  assert.equal(badNameGoodPhone.valid, false);
  assert.equal(badNameGoodPhone.field, 'name');
  assert.equal(badNameGoodPhone.error, CUSTOMER_NAME_ERROR_MESSAGE);

  const goodNameBadPhone = validateCustomerCheckoutData('María José', '123');
  assert.equal(goodNameBadPhone.valid, false);
  assert.equal(goodNameBadPhone.field, 'phone');
  assert.equal(goodNameBadPhone.error, CUSTOMER_PHONE_ERROR_MESSAGE);

  const bothValid = validateCustomerCheckoutData("  María José O'Connor ", '099 024 4939');
  assert.equal(bothValid.valid, true);
  assert.equal(bothValid.name, "María José O'Connor");
  assert.equal(bothValid.phone, '099 024 4939');
});

test('index.html respeta el orden obligatorio: 1. Nombre -> 2. WhatsApp -> 3. Continuar por WhatsApp', () => {
  const nameIdx = indexHtml.indexOf('id="checkoutCustomerName"');
  const phoneIdx = indexHtml.indexOf('id="checkoutCustomerPhone"');
  const btnIdx = indexHtml.indexOf('id="checkoutSubmitBtn"');

  assert.ok(nameIdx > 0, 'Debe existir #checkoutCustomerName');
  assert.ok(phoneIdx > nameIdx, '#checkoutCustomerName debe aparecer siempre antes de #checkoutCustomerPhone');
  assert.ok(btnIdx > phoneIdx, '#checkoutCustomerPhone debe aparecer antes de #checkoutSubmitBtn');
  assert.match(indexHtml, /id="checkoutSubmitBtn"[^>]*disabled[^>]*aria-disabled="true"/);
  assert.match(indexHtml, /<span>Continuar por WhatsApp<\/span>/);
});

test('storefront-app.js bloquea Firestore y WhatsApp hasta validar ambos datos y persiste en localStorage', () => {
  assert.match(storefrontJs, /CUSTOMER_CHECKOUT_STORAGE_KEY\s*=\s*'cris_checkout_customer'/);
  assert.match(storefrontJs, /function autofillCheckoutCustomerInputs/);
  assert.match(storefrontJs, /function validateCheckoutCustomerFields/);
  assert.match(storefrontJs, /if \(result\.field === 'name'\) nameInput\?\.focus\(\)/);
  assert.match(storefrontJs, /const customerCheck = validateCheckoutCustomerFields\(\{ showFeedback: true, focusInvalid: true \}\);\s*updateCheckoutButton\(\);\s*if \(!customerCheck\.valid\) return;/);
  assert.match(storefrontJs, /customerName:\s*customerCheck\.name,\s*customerPhone:\s*customerCheck\.phone/);
  assert.match(storefrontJs, /Cliente: \$\{customerCheck\.name\}\\nWhatsApp: \$\{customerCheck\.phone\}/);
});

test('admin registra y muestra nombre y WhatsApp del cliente de forma segura en tabla, detalle e impresión', () => {
  assert.match(adminHtml, /<th class="px-6 py-3">Cliente<\/th>/);
  assert.match(adminHtml, /id="modalOrderCustomerName"/);
  assert.match(adminHtml, /id="modalOrderCustomerPhone"/);
  assert.match(adminJs, /customerName:\s*String\(request\.customerName \|\| ''\)\.trim\(\)/);
  assert.match(adminJs, /customerPhone:\s*String\(request\.customerPhone \|\| ''\)\.trim\(\)/);
  assert.match(adminJs, /customerNameEl\.textContent = customerNameText \|\| 'Sin datos'/);
  assert.match(adminJs, /if \(customerNameEl\) customerNameEl\.textContent = customerName \|\| 'No registrado'/);
  assert.match(adminJs, /printOrderCustomer'\)\.textContent = `Cliente:/);
  assert.match(adminJs, /printOrderPhone'\)\.textContent = `WhatsApp:/);
});

test('firestore.rules exige y valida customerName y customerPhone en orderRequests', () => {
  assert.match(rulesText, /function validCustomerName\(/);
  assert.match(rulesText, /function validCustomerPhone\(/);
  assert.match(rulesText, /match \/orderRequests\/\{requestId\}[\s\S]*?'customerName'[\s\S]*?'customerPhone'/);
  assert.match(rulesText, /validCustomerName\(request\.resource\.data\.customerName\)/);
  assert.match(rulesText, /validCustomerPhone\(request\.resource\.data\.customerPhone\)/);
});
