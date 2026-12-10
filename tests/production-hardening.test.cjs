const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const publicDir = path.join(root, 'public');
const readPublic = name => fs.readFileSync(path.join(publicDir, name), 'utf8');

test('firebase.json incluye cabeceras de seguridad compatibles con Google Sign-In', () => {
  const firebase = JSON.parse(fs.readFileSync(path.join(root, 'firebase.json'), 'utf8'));
  const globalRule = firebase.hosting.headers.find(rule => rule.source === '**');
  assert.ok(globalRule, 'regla global de cabeceras presente');
  const map = Object.fromEntries(globalRule.headers.map(h => [h.key, h.value]));
  assert.equal(map['X-Content-Type-Options'], 'nosniff');
  assert.equal(map['X-Frame-Options'], 'SAMEORIGIN');
  assert.equal(map['Referrer-Policy'], 'strict-origin-when-cross-origin');
  assert.ok(map['Permissions-Policy']);
  // No usar COOP estricto para no romper signInWithPopup en el panel admin.
  assert.equal(map['Cross-Origin-Opener-Policy'], undefined);
});

test('public/404.html existe en español con noindex y retorno a la tienda', () => {
  const html = readPublic('404.html');
  assert.match(html, /<html lang="es">/);
  assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
  assert.match(html, /href="\.\/index\.html"/);
  assert.match(html, /href="\.\/tailwind\.css"/);
});

test('robots.txt bloquea el panel administrativo y mantiene el sitemap', () => {
  const robots = readPublic('robots.txt');
  assert.match(robots, /Allow: \//);
  assert.match(robots, /Disallow: \/admin\b/);
  assert.match(robots, /Sitemap: https:\/\/cris-cosmeticos-accesorios\.web\.app\/sitemap\.xml/);
});

test('manifest.webmanifest es válido, usa ícono local y está enlazado en páginas públicas', () => {
  const manifest = JSON.parse(readPublic('manifest.webmanifest'));
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.display, 'standalone');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0);
  for (const icon of manifest.icons) {
    assert.ok(icon.src.startsWith('/'), 'el icono PWA debe ser local (sin gastar Cloudinary)');
    assert.ok(fs.existsSync(path.join(publicDir, icon.src.replace(/^\//, ''))));
  }
  for (const page of ['index.html', 'contacto.html', 'nosotros.html', 'politicas.html', 'locales.html', '404.html']) {
    const html = readPublic(page);
    assert.match(html, /rel="manifest" href="(?:\.\/|\/)?manifest\.webmanifest"/, page);
    assert.match(html, /rel="apple-touch-icon"[^>]*href="(?:\.|\/)?(?:apple-touch-icon|icon-192|favicon)\.png/, page);
  }
});

test('páginas informativas incluyen metadatos Open Graph para compartir enlaces', () => {
  for (const page of ['contacto.html', 'nosotros.html', 'politicas.html', 'locales.html']) {
    const html = readPublic(page);
    assert.match(html, /<meta property="og:title" content="[^"]+">/, page);
    assert.match(html, /<meta property="og:description" content="[^"]+">/, page);
    assert.match(html, /<meta property="og:image" content="https:\/\/cris-cosmeticos-accesorios\.web\.app\/favicon\.png">/, page);
  }
});

test('admin.html y admin-app.js protegen los recursos CDN externos con integridad SRI', () => {
  const admin = readPublic('admin.html');
  const adminApp = readPublic('admin-app.js');
  assert.match(admin, /cdnjs\.cloudflare\.com\/ajax\/libs\/font-awesome\/6\.4\.0\/css\/all\.min\.css"[^>]*integrity="sha384-[A-Za-z0-9+/=]+"[^>]*crossorigin="anonymous"/);
  assert.match(adminApp, /script\.src = 'https:\/\/cdn\.jsdelivr\.net\/npm\/xlsx@0\.18\.5\/dist\/xlsx\.full\.min\.js';[\s\S]*?script\.integrity = 'sha384-[A-Za-z0-9+/=]+';[\s\S]*?script\.crossOrigin = 'anonymous';/);
});

test('limpieza básica: Logo Inicial.png duplicado fue retirado y existe README.md', () => {
  assert.equal(fs.existsSync(path.join(publicDir, 'Logo Inicial.png')), false);
  assert.equal(fs.existsSync(path.join(root, 'README.md')), true);
});
