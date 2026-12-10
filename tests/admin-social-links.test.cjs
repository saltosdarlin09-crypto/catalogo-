const { readAdminSource } = require('./_helpers/page-source.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const adminHtml = readAdminSource();

test('el enlace de TikTok secundario se guarda en las dos configuraciones de la tienda', () => {
  assert.match(adminHtml, /const tikTokSecondaryUrl = document\.getElementById\('settingSocialTikTokSecondaryUrl'\)\?\.value\?\.trim\(\) \|\| ''/);
  assert.match(adminHtml, /tiktokSecondary: \{ url: tikTokSecondaryUrl \}/);
  assert.match(adminHtml, /tiktokSecundario: nextSocialLinks\.tiktokSecondary\.url/);
});
