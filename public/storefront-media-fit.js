// Ajuste inteligente NO destructivo: examina los márgenes claros/transparentes
// de una miniatura y amplía sólo cuando existe espacio vacío real.
// Si el servidor no permite leer píxeles (CORS), conserva object-fit:contain.
// Recorte visual del margen blanco/transparente del logo del encabezado.
// Nunca modifica la imagen original ni las referencias de Cloudinary.
(function setupStoreLogoFit() {
  function start() {
    for (const img of document.querySelectorAll('#brandLogoImg, #footerLogoImg, #loaderLogoImg')) setup(img);
  }
  const logoBoundsInflight = new Map();
  // Márgenes ya calculados por dirección: el análisis de píxeles y la sonda CORS se hacen una sola vez por logo.
  const logoBoundsCache = new Map();
  function setup(img) {
    let bounds = null, generation = 0;
    function apply() {
      img.style.removeProperty('transform');
      if (!bounds || !img.naturalWidth || !img.naturalHeight) return;
      const w = img.clientWidth, h = img.clientHeight;
      if (!w || !h) return;
      const ratio = Math.min(w / img.naturalWidth, h / img.naturalHeight);
      const iw = img.naturalWidth * ratio, ih = img.naturalHeight * ratio;
      const bw = (bounds.r - bounds.l) * iw, bh = (bounds.b - bounds.t) * ih;
      if (!bw || !bh) return;
      // Preserve all detected logo content; crop only surrounding blank space.
      const scale = Math.max(1, Math.min(4, (w * .94) / bw, (h * .92) / bh));
      const dx = (.5 - (bounds.l + bounds.r) / 2) * iw * scale;
      const dy = (.5 - (bounds.t + bounds.b) / 2) * ih * scale;
      img.style.transform = `translate(${dx}px, ${dy}px) scale(${scale})`;
    }
    function inspect(source, token) {
      if (token !== generation || !source.naturalWidth || !source.naturalHeight) return false;
      try {
        const canvas = document.createElement('canvas');
        const ratio = Math.min(1, 1024 / Math.max(source.naturalWidth, source.naturalHeight));
        const w = canvas.width = Math.max(1, Math.round(source.naturalWidth * ratio));
        const h = canvas.height = Math.max(1, Math.round(source.naturalHeight * ratio));
        const ctx = canvas.getContext('2d', {willReadFrequently:true});
        ctx.drawImage(source, 0, 0, w, h);
        const p = ctx.getImageData(0, 0, w, h).data;
        let l=w, r=-1, t=h, b=-1, count=0;
        for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
          const i=(y*w+x)*4;
          if(p[i+3] < 8 || (p[i]>250 && p[i+1]>250 && p[i+2]>250)) continue;
          l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);count++;
        }
        if(count>=12 && r>=l && b>=t) {
          bounds={l:Math.max(0,l-4)/w,r:Math.min(w,r+5)/w,t:Math.max(0,t-4)/h,b:Math.min(h,b+5)/h};
          apply();
        }
        return true;
      } catch (_) { return false; }
    }
    function refresh() {
      const token=++generation;
      bounds=null; apply();
      if (!img.complete || !img.naturalWidth) return;
      const key=img.currentSrc || img.src;
      if (logoBoundsCache.has(key)) { bounds=logoBoundsCache.get(key); apply(); return; }
      if (inspect(img,token)) { logoBoundsCache.set(key,bounds); return; }
      const pending = logoBoundsInflight.get(key);
      if (pending) {
        pending.push(() => { if (token === generation && logoBoundsCache.has(key)) { bounds = logoBoundsCache.get(key); apply(); } });
        return;
      }
      const waiters = [];
      logoBoundsInflight.set(key, waiters);
      const probe=new Image();
      probe.crossOrigin='anonymous';
      probe.onload=()=>{ if (inspect(probe,token)) logoBoundsCache.set(key,bounds); };
      probe.addEventListener('load', () => { logoBoundsInflight.delete(key); waiters.forEach(fn => fn()); });
      probe.onerror=()=>{ logoBoundsInflight.delete(key); };
      probe.src=key;
    }
    img.addEventListener('load',refresh);
    new MutationObserver(refresh).observe(img,{attributes:true,attributeFilter:['src']});
    if ('ResizeObserver' in window) new ResizeObserver(apply).observe(img);
    else window.addEventListener('resize',apply);
    refresh();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();
(function setupCrisSmartFit() {
  const seen = new WeakMap();
  const selectors = '#subfamilyBar .brand-marquee-icon img, #mainProductsGrid .cris-product-photo';
  function fit(img) {
    if (!img?.naturalWidth || !img.naturalHeight || img.dataset.imageFailed) return;
    const url = img.currentSrc || img.src;
    if (seen.get(img) === url) return;
    seen.set(img,url);
    if (/^(data:|blob:)/i.test(url)) return;
    const sample = document.createElement('canvas');
    const ratio = Math.min(1, 140 / Math.max(img.naturalWidth,img.naturalHeight));
    sample.width=Math.max(2,Math.round(img.naturalWidth*ratio));
    sample.height=Math.max(2,Math.round(img.naturalHeight*ratio));
    try {
      const ctx=sample.getContext('2d',{willReadFrequently:true});
      ctx.drawImage(img,0,0,sample.width,sample.height);
      const pixels=ctx.getImageData(0,0,sample.width,sample.height).data;
      let left=sample.width, right=-1, top=sample.height, bottom=-1;
      let colored=0;
      for(let y=0;y<sample.height;y+=2) for(let x=0;x<sample.width;x+=2){
        const k=(y*sample.width+x)*4, alpha=pixels[k+3];
        const white=pixels[k]>242 && pixels[k+1]>242 && pixels[k+2]>242;
        if(alpha>35 && !white){left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);colored++;}
      }
      if(colored<12 || right<left || bottom<top) return;
      const bw=(right-left+2)/sample.width, bh=(bottom-top+2)/sample.height;
      if(bw>.94 && bh>.94) return;
      const factor=Math.min(img.closest('.brand-marquee-icon')?1.32:img.closest('.premium-hero-image-wrap')?1.20:1.36, .94/Math.max(bw,bh));
      if(factor<1.045) return;
      // La traslación contrarresta márgenes desiguales, sin cambiar proporciones.
      const xOffset=(sample.width-(left+right+1))/sample.width*50;
      const yOffset=(sample.height-(top+bottom+1))/sample.height*50;
      img.style.setProperty('transform',`translate(${xOffset.toFixed(2)}%, ${yOffset.toFixed(2)}%) scale(${factor.toFixed(3)})`,'important');
      img.style.setProperty('transform-origin','center center','important');
      img.dataset.crisSmartFit='true';
    } catch(_) { /* Una imagen externa sin permiso de lectura no se fuerza ni se recorta. */ }
  }
  const lazyFit = 'IntersectionObserver' in window ? new IntersectionObserver(entries=>{
    for(const entry of entries) if(entry.isIntersecting) {
      const img=entry.target;
      if(img.complete) fit(img); else img.addEventListener('load',()=>fit(img),{once:true});
      lazyFit.unobserve(img);
    }
  },{rootMargin:'160px'}) : null;
  function scan(){
    document.querySelectorAll(selectors).forEach(img=>{
      if(img.dataset.crisFitObserved === 'true') return;
      img.dataset.crisFitObserved='true';
      if(lazyFit) lazyFit.observe(img);
      else if(img.complete) fit(img);
      else img.addEventListener('load',()=>fit(img),{once:true});
    });
  }
  const mutationObserver=new MutationObserver(mutations=>{
    for(const item of mutations) {
      if(item.type==='attributes' && item.target instanceof HTMLImageElement){
        const img=item.target;
        if(img.matches(selectors)) {
          img.style.removeProperty('transform');
          img.dataset.crisFitObserved='false';
          if(img.complete) fit(img); else img.addEventListener('load',()=>fit(img),{once:true});
        }
      }
    }
    scan();
  });
  function start(){scan();mutationObserver.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['src']});}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();
