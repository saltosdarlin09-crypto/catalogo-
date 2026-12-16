const fs = require('node:fs');
const path = require('node:path');

const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');

function readPublicFile(relPath) {
  return fs.readFileSync(path.join(PUBLIC_DIR, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function readStorefrontSource() {
  return [
    readPublicFile('index.html'),
    readPublicFile('storefront.css'),
    readPublicFile('storefront-media-fit.js'),
    readPublicFile('firebase-config.js'),
    readPublicFile('catalog-shared.js'),
    readPublicFile('storefront-app.js')
  ].join('\n');
}

function readAdminSource() {
  return [
    readPublicFile('admin.html'),
    readPublicFile('admin-core.css'),
    readPublicFile('firebase-config.js'),
    readPublicFile('catalog-shared.js'),
    readPublicFile('admin-app.js')
  ].join('\n');
}

module.exports = { readPublicFile, readStorefrontSource, readAdminSource };
