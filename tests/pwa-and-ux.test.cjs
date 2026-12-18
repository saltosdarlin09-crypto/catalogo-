const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const publicDir = path.join(root, 'public');
const read = name => fs.readFileSync(path.join(publicDir, name), 'utf8');

test('PWA incluye íconos locales 192x192 y 512x512 en manifest.webmanifest', () => {
  const manifest = JSON.parse(read('manifest.webmanifest'));
  const sizes = manifest.icons.map(i => i.sizes);
  assert.ok(sizes.includes('192x192'), 'falta icono 192x192');
  assert.ok(sizes.includes('512x512'), 'falta icono 512x512');
  const icon192 = fs.readFileSync(path.join(publicDir, 'icon-192.png'));
  assert.equal(icon192.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'icon-192.png es PNG válido');
  assert.equal(icon192.readUInt32BE(16), 192);
  assert.equal(icon192.readUInt32BE(20), 192);
});

test('Service Worker público tiene sintaxis válida, nunca intercepta /admin ni orígenes externos y usa no-cache', () => {
  const swPath = path.join(publicDir, 'sw.js');
  execFileSync(process.execPath, ['--check', swPath], { stdio: 'pipe' });
  const sw = read('sw.js');
  assert.match(sw, /if \(url\.origin !== self\.location\.origin\) return;/);
  assert.match(sw, /url\.pathname\.startsWith\('\/admin'\)/);
  assert.match(sw, /url\.pathname\.startsWith\('\/__\/'\)/);
  assert.doesNotMatch(sw, /firestore\.googleapis\.com|res\.cloudinary\.com/);

  const firebase = JSON.parse(fs.readFileSync(path.join(root, 'firebase.json'), 'utf8'));
  const swHeader = firebase.hosting.headers.find(rule => rule.source === '/sw.js');
  assert.ok(swHeader, 'firebase.json define cabecera no-cache para /sw.js');
  assert.match(swHeader.headers[0].value, /no-cache/);

  assert.match(read('storefront-app.js'), /navigator\.serviceWorker\.register\('\.\/sw\.js'/);
  assert.doesNotMatch(read('admin.html') + read('admin-app.js'), /serviceWorker\.register/);
});

test('compartir producto incluye ?talla=, restaura la talla al abrir y permite copiar enlace con toast', () => {
  const storefront = read('storefront-app.js');
  const html = read('index.html');
  assert.match(storefront, /if \(selectedSize\) url\.searchParams\.set\('talla', selectedSize\);/);
  assert.match(storefront, /const size = params\.get\('talla'\);/);
  assert.match(html, /id="productDetailCopyLinkBtn"/);
  assert.match(html, /id="crisStoreToast"/);
  assert.match(html, /id="installAppBtn"/);
  assert.match(storefront, /function showStoreToast\(message, tone = 'info'\)/);
  assert.match(storefront, /beforeinstallprompt/);
});

test('catalog-shared.js unifica búsqueda y escape HTML entre tienda y panel administrativo', () => {
  execFileSync(process.execPath, ['--check', path.join(publicDir, 'catalog-shared.js')], { stdio: 'pipe' });
  for (const file of ['storefront-app.js', 'admin-app.js']) {
    const src = read(file);
    assert.match(src, /from ["']\.\/catalog-shared\.js["'];/, file);
    assert.doesNotMatch(src, /^function matchesProductSearch\(/m, file);
    assert.doesNotMatch(src, /^function escapeHtml\(/m, file);
  }
});

test('encabezado fijo sin barra superior negra, títulos abren ficha y catálogo usa carga automática sin botón Mostrar más', () => {
  const css = read('storefront.css');
  const html = read('index.html');
  const adminHtml = read('admin.html');
  const storefront = read('storefront-app.js');
  assert.doesNotMatch(html + css + adminHtml, /storeTopbar|header-topbar|headerSocialLinks|Envíos seguros/i);
  assert.match(css, /#storeHeader\s*\{[^}]*position:\s*fixed;[^}]*top:\s*0;/);
  assert.match(css, /#storeHeader\s*\{\s*background:\s*#ffffff;/);
  assert.doesNotMatch(html, /id="crisCatalogMore"|Mostrar más productos/);
  assert.match(html, /id="crisCatalogSentinel"/);
  assert.match(storefront, /<h3[^>]*><button type="button" data-open-product="\$\{escapeHtml\(p\.id\)\}"/);
  assert.match(storefront, /brand-marquee-monogram/);
  assert.match(storefront, /replace\(\/,\?\\s\*\\by\\s\+y\\b\/gi, ' y'\)/);
});

test('el banner principal llena el ancho completo respetando la proporción sin deformarse', () => {
  const css = read('home-enhancements.css');
  assert.match(css, /#dailyProductsSection \.premium-hero-slide\{[^}]*height:auto!important/);
  assert.match(css, /#dailyProductsSection \.premium-hero-image\{[^}]*width:100%!important;height:auto!important;[^}]*object-fit:contain!important/);
});

test('el carrusel de marcas no muestra texto debajo de las tarjetas para ninguna marca', () => {
  const css = read('storefront.css');
  const storefront = read('storefront-app.js');
  assert.match(css, /#subfamilyBar \.brand-marquee-label \{ display: none !important; \}/);
  assert.doesNotMatch(storefront, /class="brand-marquee-label"/);
  assert.match(storefront, /data-brand="\$\{encodeURIComponent\(item\.name\)\}" aria-label="\$\{escapeHtml\(item\.name\)\}"/);
});

test('si varios tonos comparten una misma muestra genérica, cada círculo usa la foto propia del tono', () => {
  const storefront = read('storefront-app.js');
  const variantsJs = read('product-variants.js');
  assert.match(storefront, /const swatchImageCounts = new Map\(\);/);
  assert.match(storefront, /swatchRepeatedAcrossTones/);
  assert.match(variantsJs, /repeatedSwatch/);
});

test('Explora por categoría muestra tarjetas compactas estáticas en una línea con flechas manuales', () => {
  const storefront = read('storefront-app.js');
  const html = read('index.html');
  const css = read('home-enhancements.css');
  assert.match(html, /id="homeCategoriesPrev"/);
  assert.match(html, /id="homeCategoriesNext"/);
  assert.match(storefront, /b\.className=isActive \? 'cris-cat-card is-active' : 'cris-cat-card'/);
  assert.match(storefront, /if\(activeFamilyKey && normalizeBrandKey\(p\.family\)!==activeFamilyKey\)continue;/);
  assert.match(storefront, /circle\.className='cris-cat-circle'/);
  assert.match(storefront, /title\.className='cris-cat-title'/);
  assert.doesNotMatch(storefront, /homeCategoryRaf/);
  assert.match(css, /#homeCategories \.cris-category-list \{[^}]*display: flex;[^}]*flex-wrap: nowrap/);
  assert.match(css, /#homeCategories \.cris-cat-circle \{[^}]*border-radius: 9999px/);
  assert.match(css, /#homeCategories \.cris-category-list button\.cris-cat-card \{[^}]*background: #ffffff/);
});

test('Admin incluye apartado Logos de categorías y la tienda combina automático con logo personalizado', () => {
  const adminHtml = read('admin.html');
  const adminJs = read('admin-app.js');
  const storefront = read('storefront-app.js');
  const storage = read('cloudinary-image-storage.js');
  assert.match(adminHtml, /data-admin-target="settings-categories"/);
  assert.match(adminHtml, /id="settings-categories"/);
  assert.match(adminHtml, /id="categoryLogoAdminGrid"/);
  assert.match(adminJs, /function renderCategoryLogosAdmin\(\)/);
  assert.match(adminJs, /uploadImageToCloudinary\(file, 'category-logos'\)/);
  assert.match(adminJs, /categoryLogos: nextMap/);
  assert.match(storefront, /window\.AppState\.categoryLogos = data\.categoryLogos/);
  assert.match(storefront, /const customCategoryLogo = window\.AppState\.categoryLogos\?\.\[key\] \|\| ''/);
  assert.match(storefront, /getCategoryAutoLogoUri\(label, p\.family\)/);
  assert.match(adminJs, /getCategoryAutoLogoUri\(item\.label, item\.family\)/);
  assert.match(storage, /'category-logos'/);
});

test('todos los logos SVG generados por categoría son XML válidos sin atributos duplicados', async () => {
  const { getCategoryAutoLogoUri } = await import('../public/catalog-shared.js');
  const samples = [
    ['Pestañas', 'Cosméticos'], ['Lápices labiales', 'Cosméticos'], ['Labiales', 'Cosméticos'],
    ['Cejas', 'Cosméticos'], ['Cuidado capilar', 'Cosméticos'], ['Skincare', 'Cosméticos'],
    ['Bases', 'Cosméticos'], ['Accesorios de vestir', 'Accesorios'], ['Collares', 'Accesorios'],
    ['Carteras', 'Accesorios'], ['Perfumes', 'Cosméticos'], ['Uñas', 'Cosméticos'],
    ['Audífonos', 'Tecnología'], ['Novedades especiales', 'Otros']
  ];
  for (const [label, family] of samples) {
    const uri = getCategoryAutoLogoUri(label, family);
    assert.ok(uri.startsWith('data:image/svg+xml;charset=utf-8,'), label);
    const svg = decodeURIComponent(uri.slice('data:image/svg+xml;charset=utf-8,'.length));
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"[^>]*>[\s\S]*<\/svg>$/, label);
    // Verificar que ninguna etiqueta tenga atributos repetidos (error fatal en XML/SVG).
    for (const tagMatch of svg.matchAll(/<([a-zA-Z][\w:-]*)(\s[^>]*?)?\/?>/g)) {
      const attrText = tagMatch[2] || '';
      const seen = new Set();
      for (const attr of attrText.matchAll(/\s([a-zA-Z_:][\w:.-]*)=/g)) {
        assert.equal(seen.has(attr[1]), false, `${label}: atributo duplicado ${attr[1]} en <${tagMatch[1]}>`);
        seen.add(attr[1]);
      }
    }
  }
});

test('Admin usa toasts en vez de alert/prompt nativos y protege acciones delicadas', () => {
  const adminHtml = read('admin.html');
  const adminJs = read('admin-app.js');
  assert.doesNotMatch(adminJs, /\balert\(/);
  assert.doesNotMatch(adminJs, /\bwindow\.prompt\(/);
  assert.match(adminJs, /id = 'adminToastContainer'/);
  assert.match(adminHtml, /class="admin-danger-menu"/);
  assert.match(adminJs, /typed\.trim\(\)\.toUpperCase\(\) !== 'CONFIRMAR'/);
});

test('Admin ofrece edición masiva, edición inline de precio/stock, gestor de categorías, selector visual y aviso sin guardar', () => {
  const adminHtml = read('admin.html');
  const adminJs = read('admin-app.js');
  const storefront = read('storefront-app.js');
  // Edición masiva y edición rápida inline
  assert.match(adminHtml, /id="inventoryBulkBar"/);
  assert.match(adminJs, /async function applyInventoryBulkAction\(\)/);
  assert.match(adminJs, /window\.quickInlineEditField = function/);
  assert.match(adminJs, /data-inline-price=/);
  assert.match(adminJs, /data-inline-stock=/);
  // Gestor de categorías (renombrar + ordenar sincronizado con la tienda)
  assert.match(adminJs, /async function moveAdminCategoryOrder\(/);
  assert.match(adminJs, /async function renameAdminCategory\(/);
  assert.match(storefront, /window\.AppState\.categoryOrder = Array\.isArray\(data\.categoryOrder\)/);
  // Selector visual de destacados
  assert.match(adminHtml, /id="dayBannerVisualPicker"/);
  assert.match(adminJs, /function renderDayBannerVisualPicker\(\)/);
  // Aviso de cambios sin guardar, texto de seguridad y limpieza de HTML público heredado
  assert.match(adminHtml, /id="settingsUnsavedBadge"/);
  assert.match(adminJs, /function setAdminSettingsDirty\(/);
  assert.match(adminHtml, /correo y contraseña o cuenta Google autorizada/);
  assert.doesNotMatch(adminHtml, /id="cartDrawer"/);
  assert.doesNotMatch(adminHtml, /id="productDetailModal"/);
  assert.match(adminJs, /function updateCheckoutButton\(\) \{\s*const checkbox = document\.getElementById\('orderPolicyCheckbox'\);\s*const button = document\.getElementById\('checkoutSubmitBtn'\);\s*if \(!checkbox \|\| !button\) return;/);
});

test('Editor de productos y variantes en Admin incluye barra inteligente, creación masiva por fotos/texto y tarjetas colapsables', () => {
  const variantsJs = read('product-variants.js');
  const editorUx = read('admin-product-editor-ux.js');
  const adminCss = read('admin-v2.css');
  assert.match(variantsJs, /variant-smart-toolbar/);
  assert.match(variantsJs, /data-variants-batch-photos/);
  assert.match(variantsJs, /data-variants-batch-text/);
  assert.match(variantsJs, /data-duplicate-variant/);
  assert.match(variantsJs, /data-variant-move/);
  assert.match(variantsJs, /setCollapsed\(/);
  assert.match(editorUx, /admin-editor-step-nav/);
  assert.match(editorUx, /admin-editor-save-sticky/);
  assert.match(editorUx, /updateTabBadges/);
  assert.match(adminCss, /admin-variant-toggle-card/);
});

test('PWA incluye soporte completo para Apple iOS (apple-touch-icon 180x180, meta tags y guía de instalación)', () => {
  const indexHtml = read('index.html');
  const adminHtml = read('admin.html');
  const storefront = read('storefront-app.js');
  const manifest = JSON.parse(read('manifest.webmanifest'));
  const appleIcon = fs.readFileSync(path.join(publicDir, 'apple-touch-icon.png'));
  assert.equal(appleIcon.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.match(indexHtml, /<link rel="apple-touch-icon" sizes="180x180" href="\/apple-touch-icon\.png">/);
  assert.match(indexHtml, /<meta name="apple-mobile-web-app-capable" content="yes">/);
  assert.match(indexHtml, /<meta name="apple-mobile-web-app-title" content="Cris Cosmétics">/);
  assert.match(indexHtml, /id="iosInstallModal"/);
  assert.match(indexHtml, /id="iosInstallBanner"/);
  assert.match(adminHtml, /<link rel="apple-touch-icon" sizes="180x180" href="\/apple-touch-icon\.png">/);
  assert.match(adminHtml, /<meta name="apple-mobile-web-app-capable" content="yes">/);
  assert.equal(manifest.id, '/');
  assert.ok(manifest.icons.some(icon => icon.sizes === '180x180' && icon.src === '/apple-touch-icon.png'));
  assert.match(storefront, /function isAppleMobileDevice\(\)/);
  assert.match(storefront, /function isAndroidMobileDevice\(\)/);
  assert.match(storefront, /function detectMobileInstallPlatform\(\)/);
  assert.match(storefront, /function syncMobileInstallUi\(\)/);
  assert.match(storefront, /function openIosInstallModal\(/);
  assert.match(indexHtml, /id="iosInstallSteps"/);
  assert.match(indexHtml, /id="androidInstallSteps"/);
  assert.match(indexHtml, /id="installBannerSubtitle"/);
  for (const page of ['locales.html', 'contacto.html', 'nosotros.html', 'politicas.html', '404.html']) {
    const html = read(page);
    assert.match(html, /<link rel="apple-touch-icon" sizes="180x180" href="\/apple-touch-icon\.png">/, page);
    assert.match(html, /<meta name="apple-mobile-web-app-capable" content="yes">/, page);
  }
  assert.doesNotMatch(indexHtml, /crisMobileBottomNav|data-mobile-action/);
  assert.doesNotMatch(read('home-enhancements.css'), /crisMobileBottomNav/);
});
