// Herramienta de diagnóstico visual para enlaces de fotos existentes. No escribe en Firebase.
(() => {
  const button = document.getElementById('inventoryReviewPhotosBtn');
  const panel = document.getElementById('inventoryPhotoDiagnostics');
  const status = document.getElementById('inventoryPhotoScanStatus');
  const results = document.getElementById('inventoryPhotoScanResults');
  const cancel = document.getElementById('inventoryPhotoScanCancel');
  if (!button || !panel || !status || !results || !cancel) return;
  let cancelled = false;
  let running = false;
  function testImage(url) {
    return new Promise(resolve => {
      if (!url || !/^https:\/\//i.test(url)) { resolve(false); return; }
      const image = new Image();
      let settled = false;
      const done = value => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        image.onload = image.onerror = null;
        image.removeAttribute('src');
        resolve(value);
      };
      const timeout = setTimeout(() => done(false), 6500);
      image.onload = () => done(true);
      image.onerror = () => done(false);
      image.src = url;
    });
  }
  function report(product, message) {
    const row = document.createElement('div');
    row.className = 'flex items-center justify-between gap-3 rounded-xl border border-pink-100 bg-white px-3 py-2';
    const info = document.createElement('div');
    info.className = 'min-w-0';
    const title = document.createElement('strong');
    title.className = 'block text-xs text-slate-800';
    title.textContent = product.name || product.code || 'Producto';
    const reason = document.createElement('p');
    reason.className = 'text-xs text-red-700 break-all';
    reason.textContent = message;
    info.append(title, reason);
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'shrink-0 rounded-lg bg-pink-600 px-3 py-2 text-xs font-bold text-white';
    edit.textContent = 'Editar';
    edit.addEventListener('click', () => window.editProduct?.(product.id));
    row.append(info, edit);
    results.append(row);
  }
  cancel.addEventListener('click', () => { cancelled = true; status.textContent = 'Deteniendo la revisión…'; });
  button.addEventListener('click', async () => {
    if (running) return;
    panel.classList.remove('hidden');
    results.replaceChildren();
    cancelled = false;
    running = true;
    button.disabled = true;
    const products = (window.AppState?.products || []).slice();
    if (!products.length) {
      status.textContent = 'No hay productos cargados. Intenta nuevamente cuando el inventario termine de cargar.';
      running = false;
      button.disabled = false;
      return;
    }
    let cursor = 0;
    let broken = 0;
    let done = 0;
    const worker = async () => {
      while (!cancelled && cursor < products.length) {
        const product = products[cursor++];
        const url = String(product.images?.[0] || product.image || '').trim();
        let issue = '';
        if (!url) issue = 'Sin fotografía principal.';
        else if (!(await testImage(url))) issue = 'La fotografía no cargó o tardó demasiado: ' + url;
        if (cancelled) break;
        if (issue) { broken++; report(product, issue); }
        done++;
        status.textContent = `Revisados ${done} de ${products.length}. Necesitan revisión: ${broken}.`;
      }
    };
    try { await Promise.all(Array.from({ length: Math.min(6, products.length) }, () => worker())); }
    finally {
      status.textContent = `${cancelled ? 'Revisión detenida' : 'Revisión terminada'}: ${done} productos comprobados; ${broken} por revisar. Un fallo temporal de conexión no implica que debas eliminar una imagen.`;
      running = false;
      button.disabled = false;
    }
  });
})();
