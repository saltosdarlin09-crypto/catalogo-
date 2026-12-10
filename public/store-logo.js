/* Única fuente para encabezado/pie: catalogConfig/storefront.logoUrl confirmado por Firestore.
   El favicon cuadrado oficial (CC) y los metadatos de Google Search se conservan intactos. */
(() => {
  'use strict';
  const ids = ['brandLogoImg', 'footerLogoImg'];
  let generation = 0, lastKey = null;
  function resolve(value, version) {
    if (!String(value || '').trim()) return '';
    try {
      const url = new URL(String(value).trim(), location.href);
      if (url.username || url.password || !(url.protocol === 'https:' || (url.protocol === 'http:' && url.origin === location.origin))) return '';
      if ((url.origin === location.origin || url.hostname === 'res.cloudinary.com') && Number.isFinite(Number(version)) && Number(version) > 0) url.searchParams.set('v', String(version));
      return url.href;
    } catch (_) { return ''; }
  }
  function display(url) {
    for (const id of ids) {
      const img = document.getElementById(id);
      if (!img) continue;
      if (url) { if (img.src !== url) img.src = url; img.removeAttribute('data-logo-pending'); }
      else { img.setAttribute('data-logo-pending', 'true'); img.removeAttribute('src'); }
    }
  }
  function sync(value, version) {
    const url = resolve(value, version);
    if (url === lastKey) return;
    lastKey = url;
    const token = ++generation;
    display('');
    if (!url) return;
    const probe = new Image();
    probe.onload = () => { if (token === generation) display(url); };
    probe.onerror = () => { if (token === generation) lastKey = null; };
    probe.src = url;
  }
  window.CrisStoreLogo = { sync, resolve };
  try { localStorage.removeItem('aura_brand_logo'); } catch (_) {}
  sync('', 0);
})();
