(() => {
  'use strict';
  /*
   * Centro de diagnóstico local del panel.
   * - Solo usa datos que el navegador ya tiene (estado de la aplicación y Performance API).
   * - No hace consultas nuevas a Firebase, Cloudinary ni Cloudflare, ni escrituras.
   * - Las cuotas y métricas globales no se pueden conocer desde aquí: se indica «No disponible»
   *   con un enlace a la consola oficial correspondiente.
   */
  const CONSOLES = {
    firebase: ['Abrir consola de Firebase', 'https://console.firebase.google.com/'],
    cloudinary: ['Abrir consola de Cloudinary', 'https://console.cloudinary.com/'],
    cloudflare: ['Abrir panel de Cloudflare', 'https://dash.cloudflare.com/']
  };
  const time = value => new Date(value).toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' });
  const kb = bytes => `${Math.round(bytes / 1024).toLocaleString('es-EC')} KB`;
  const isHost = (entry, host) => { try { return new URL(entry.name).hostname === host; } catch { return false; } };

  function buildRows() {
    const snapshot = window.crisDiagnosticSnapshot;
    const state = window.AppState || {};
    const products = Array.isArray(state.products) ? state.products : [];
    const summary = state.adminProductsLoaded && typeof window.classifyAdminProducts === 'function' ? window.classifyAdminProducts(products) : null;
    const navigation = performance.getEntriesByType('navigation')[0];
    const resources = performance.getEntriesByType('resource');
    const cloudImages = resources.filter(entry => isHost(entry, 'res.cloudinary.com'));
    const cloudBytes = cloudImages.reduce((sum, entry) => sum + (entry.transferSize || 0), 0);
    const user = window.adminAccess?.auth?.currentUser;
    const ordersLoadedAt = state.ordersLoadedAt;
    return [
      { name: 'Firebase Spark', value: snapshot ? `Productos recibidos a las ${time(snapshot.receivedAt)} (${snapshot.fromCache ? 'desde la caché' : 'desde el servidor'})` : 'Sin recepción registrada en esta sesión',
        note: 'Lecturas, escrituras y cuotas diarias: No disponible desde el navegador.', link: CONSOLES.firebase },
      { name: 'Pedidos', value: ordersLoadedAt ? `${(state.orders || []).length} registros cargados a las ${time(ordersLoadedAt)}` : 'Aún no cargados (se leen al abrir Pedidos)',
        note: 'Los filtros trabajan sobre estos datos; Actualizar vuelve a leerlos.' },
      { name: 'Cloudinary Free', value: cloudImages.length ? `${cloudImages.length} imágenes en esta sesión${cloudBytes ? ` · ${kb(cloudBytes)} transferidos` : ''}` : 'Sin imágenes descargadas en esta sesión',
        note: 'Almacenamiento, transformaciones y créditos mensuales: No disponible desde el navegador.', link: CONSOLES.cloudinary },
      { name: 'Cloudflare Workers Free', value: 'No disponible', note: 'Solicitudes y errores del Worker de eliminación se consultan en el panel de Cloudflare.', link: CONSOLES.cloudflare },
      { name: 'Seguridad', value: user ? `Sesión de administrador verificada (${user.emailVerified ? 'correo verificado' : 'correo sin verificar'})` : 'Sin sesión verificada',
        note: 'Las reglas de Firestore validan cada escritura en el servidor; este panel no las modifica.' },
      { name: 'Rendimiento', value: navigation?.loadEventEnd > 0 ? `Esta página cargó en ${(navigation.loadEventEnd / 1000).toFixed(2)} s` : 'Carga aún sin medir',
        note: 'Medición de este dispositivo; no es un promedio de clientes.' },
      { name: 'Integridad del catálogo', value: summary ? `${summary.total} productos · ${summary.nophoto} sin fotografías · ${summary.review} con datos por revisar` : 'Inventario aún no recibido',
        note: summary ? `${summary.visible} visibles en la tienda · ${summary.out} agotados · ${summary.low} con pocas unidades.` : 'Se calcula con los productos ya cargados, sin lecturas adicionales.',
        action: summary && summary.review ? ['Ver datos por revisar', () => window.openAdminView?.('inventory', 'inventory-list', 'review')] : null }
    ];
  }

  function refresh() {
    const target = document.getElementById('crisDiagRows');
    if (!target) return;
    target.replaceChildren();
    if (!window.adminAccess?.authenticated) return;
    for (const item of buildRows()) {
      const row = document.createElement('div');
      row.className = 'cris-diag-row';
      for (const [tag, text] of [['strong', item.name], ['span', item.value], ['small', item.note]]) {
        const element = document.createElement(tag);
        element.textContent = text;
        row.append(element);
      }
      if (item.link) {
        const link = document.createElement('a');
        link.href = item.link[1];
        link.textContent = item.link[0];
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.className = 'cris-diag-link';
        row.append(link);
      }
      if (item.action) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'cris-diag-link';
        button.textContent = item.action[0];
        button.addEventListener('click', item.action[1]);
        row.append(button);
      }
      target.append(row);
    }
  }
  window.CrisDiagnostics = { refresh };
  document.getElementById('crisDiagRefresh')?.addEventListener('click', refresh);
})();
