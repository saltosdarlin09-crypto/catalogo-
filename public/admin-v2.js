(() => {
  'use strict';
  const shell = document.querySelector('#adminView .admin-shell');
  const button = document.getElementById('adminDesktopCollapse');
  const key = 'cris_admin_sidebar_compact_v2';
  function setCollapsed(value) {
    shell?.classList.toggle('admin-v2-collapsed', value);
    button?.setAttribute('aria-expanded', String(!value));
    button?.setAttribute('aria-label', value ? 'Expandir menú lateral' : 'Contraer menú lateral');
  }
  try { setCollapsed(localStorage.getItem(key) === '1'); } catch (_) {}
  button?.addEventListener('click', () => {
    const value = !shell?.classList.contains('admin-v2-collapsed');
    setCollapsed(value);
    try { localStorage.setItem(key, value ? '1' : '0'); } catch (_) {}
  });
  document.getElementById('adminSidebar')?.addEventListener('click', event => {
    if (event.target.closest('[data-admin-submenu-toggle]') && shell?.classList.contains('admin-v2-collapsed')) {
      setCollapsed(false);
      try { localStorage.setItem(key,'0'); } catch (_) {}
    }
  }, true);
  document.getElementById('adminV2Search')?.addEventListener('submit', event => {
    event.preventDefault();
    if (!window.adminAccess?.require()) return;
    const query = document.getElementById('adminV2SearchInput')?.value || '';
    window.openAdminSection?.('inventory','inventory-list');
    window.resetInventoryFilters?.();
    const input = document.getElementById('inventorySearchInput');
    if (input) { input.value = query; input.dispatchEvent(new Event('input', {bubbles:true})); }
  });
})();
