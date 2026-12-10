/* Única fuente: catalogConfig/storefront.logoUrl, confirmado por Firestore. */
(() => {
  'use strict';
  const ids = ['brandLogoImg', 'footerLogoImg'];
  const FALLBACK_ICON = 'favicon.png';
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
      else { img.setAttribute('data-logo-pending','true'); img.removeAttribute('src'); }
    }
    // favicon.png es el icono provisional hasta confirmar el logotipo administrativo.
    const favicon = document.getElementById('storeFavicon');
    if (favicon) {
      if (url) { favicon.removeAttribute('type'); favicon.setAttribute('href', url); }
      else { favicon.setAttribute('type', 'image/png'); favicon.setAttribute('href', FALLBACK_ICON); }
    }
    // Los metadatos estáticos (logotipo oficial vigente) se conservan para buscadores
    // que no ejecutan JavaScript; solo se actualizan cuando Firestore confirma otro logo.
    if (!url) return;
    for (const [attr, name] of [['property','og:image'],['name','twitter:image']]) {
      let meta = document.querySelector(`meta[${attr}="${name}"]`);
      if (!meta) { meta = document.createElement('meta'); meta.setAttribute(attr,name); document.head.appendChild(meta); }
      meta.content = url;
    }
    const structured = document.getElementById('storeStructuredData');
    if (structured) { try { const data = JSON.parse(structured.textContent); data.logo = url; data.image = url; structured.textContent = JSON.stringify(data); } catch (_) {} }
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
  window.CrisStoreLogo = {sync, resolve};
  try { localStorage.removeItem('aura_brand_logo'); } catch (_) {}
  sync('', 0);
})();
