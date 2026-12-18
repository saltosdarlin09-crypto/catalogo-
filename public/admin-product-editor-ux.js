/*
 * Ficha de producto del panel administrativo: pestañas, vista previa, borradores locales
 * y aviso de cambios sin guardar.
 * - Los borradores se guardan solo en este navegador (localStorage), por usuario y producto.
 * - Nunca se escriben en Firestore ni se aplican solos: restaurar siempre es una acción manual.
 * - No cambia la validación ni el guardado existentes (handleProductSubmit).
 */
(() => {
  'use strict';
  const form = document.getElementById('productForm');
  if (!form) return;

  const DRAFT_PREFIX = 'cris_admin_draft_v1:';
  const DRAFT_MAX_AGE = 14 * 24 * 60 * 60 * 1000;
  const FIELDS = ['formProdName', 'formProdCode', 'formProdFamily', 'formProdSubfamily', 'formProdBrand', 'formProdDescription', 'formProdPrice', 'formProdStock', 'formProdPriority', 'formProdSizes'];
  const TABS = [
    ['general', 'Información general', 'fa-tag'],
    ['pricing', 'Precios', 'fa-dollar-sign'],
    ['inventory', 'Inventario', 'fa-boxes-stacked'],
    ['photos', 'Fotografías', 'fa-images'],
    ['variants', 'Variantes y tonos', 'fa-palette'],
    ['extra', 'Configuración adicional', 'fa-sliders'],
    ['preview', 'Vista previa', 'fa-eye']
  ];
  const state = { dirty: false, baseline: null, productId: '', saveTimer: 0, activeTab: 'general' };
  const byId = id => document.getElementById(id);

  // ---------- Pestañas (agrupan los campos existentes sin moverlos del formulario) ----------
  const wrapperOf = id => byId(id)?.closest('.admin-form-field--full, .admin-form-row');
  const priceStockRow = wrapperOf('formProdPrice');
  const priceCol = byId('formProdPrice')?.parentElement;
  const stockCol = byId('formProdStock')?.parentElement;
  const panels = {
    general: [wrapperOf('formProdName'), wrapperOf('formProdCode'), wrapperOf('formProdSubfamily'), wrapperOf('formProdDescription')],
    pricing: [priceCol && priceStockRow && priceCol !== priceStockRow ? priceCol : priceStockRow],
    inventory: [stockCol && priceStockRow && stockCol !== priceStockRow ? stockCol : priceStockRow],
    photos: [wrapperOf('formProdImageFiles')],
    variants: [wrapperOf('formProdVariantsEnabled'), wrapperOf('formProdSizes')],
    extra: [wrapperOf('formProdFeatured')]
  };
  Object.entries(panels).forEach(([panel, elements]) => elements.forEach(element => element?.setAttribute('data-editor-panel', panel)));

  const preview = document.createElement('section');
  preview.className = 'admin-form-field--full admin-editor-preview';
  preview.dataset.editorPanel = 'preview';
  preview.setAttribute('aria-live', 'polite');
  const saveWrapper = byId('saveProdBtn')?.closest('.admin-form-field--full');
  if (saveWrapper) saveWrapper.classList.add('admin-editor-save-sticky');
  form.insertBefore(preview, saveWrapper || null);

  const stepNav = document.createElement('div');
  stepNav.className = 'admin-form-field--full admin-editor-step-nav';
  const prevStepBtn = document.createElement('button');
  prevStepBtn.type = 'button';
  prevStepBtn.className = 'admin-step-btn';
  const nextStepBtn = document.createElement('button');
  nextStepBtn.type = 'button';
  nextStepBtn.className = 'admin-step-btn';
  stepNav.append(prevStepBtn, nextStepBtn);
  form.insertBefore(stepNav, saveWrapper || null);

  const tabBar = document.createElement('div');
  tabBar.className = 'admin-form-field--full admin-editor-tabs';
  tabBar.setAttribute('role', 'tablist');
  tabBar.setAttribute('aria-label', 'Secciones de la ficha del producto');
  TABS.forEach(([key, label, iconClass]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('role', 'tab');
    button.dataset.editorTab = key;
    const icon = document.createElement('i');
    icon.className = `fa-solid ${iconClass}`;
    icon.setAttribute('aria-hidden', 'true');
    const text = document.createElement('span');
    text.textContent = label;
    button.append(icon, text);
    if (key === 'variants' || key === 'photos') {
      const badge = document.createElement('span');
      badge.className = 'admin-tab-badge hidden';
      badge.dataset.tabBadge = key;
      button.append(badge);
    }
    button.addEventListener('click', () => showTab(key));
    tabBar.append(button);
  });

  function updateTabBadges() {
    const variantCount = form.querySelectorAll('#formProdVariantsList .variant-editor-row').length;
    const variantBadge = tabBar.querySelector('[data-tab-badge="variants"]');
    if (variantBadge) {
      variantBadge.textContent = String(variantCount);
      variantBadge.classList.toggle('hidden', !byId('formProdVariantsEnabled')?.checked || variantCount === 0);
    }
    const photoCount = form.querySelectorAll('[data-editor-panel="photos"] img[src^="https://"], [data-editor-panel="photos"] img[src^="blob:"]').length;
    const photoBadge = tabBar.querySelector('[data-tab-badge="photos"]');
    if (photoBadge) {
      photoBadge.textContent = String(photoCount);
      photoBadge.classList.toggle('hidden', photoCount === 0);
    }
  }
  const variantsHost = byId('formProdVariantsList');
  if (variantsHost && typeof MutationObserver === 'function') {
    new MutationObserver(updateTabBadges).observe(variantsHost, { childList: true });
  }
  byId('formProdVariantsEnabled')?.addEventListener('change', updateTabBadges);

  const notice = document.createElement('div');
  notice.className = 'admin-form-field--full admin-draft-notice hidden';
  notice.setAttribute('role', 'status');
  const hiddenId = byId('editProductId');
  form.insertBefore(notice, hiddenId ? hiddenId.nextSibling : form.firstChild);
  form.insertBefore(tabBar, notice);

  function showTab(key) {
    state.activeTab = key;
    tabBar.querySelectorAll('[data-editor-tab]').forEach(button => {
      const active = button.dataset.editorTab === key;
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
    });
    form.querySelectorAll('[data-editor-panel]').forEach(element => element.classList.toggle('admin-editor-hidden', element.dataset.editorPanel !== key));
    if (priceStockRow && priceCol && stockCol && priceCol !== priceStockRow) {
      priceStockRow.classList.toggle('admin-editor-hidden', key !== 'pricing' && key !== 'inventory');
    }
    const idx = TABS.findIndex(([k]) => k === key);
    prevStepBtn.disabled = idx <= 0;
    prevStepBtn.textContent = idx > 0 ? `← ${TABS[idx - 1][1]}` : '← Anterior';
    prevStepBtn.onclick = () => { if (idx > 0) showTab(TABS[idx - 1][0]); };
    nextStepBtn.disabled = idx < 0 || idx >= TABS.length - 1;
    nextStepBtn.textContent = idx >= 0 && idx < TABS.length - 1 ? `${TABS[idx + 1][1]} →` : 'Último paso';
    nextStepBtn.onclick = () => { if (idx >= 0 && idx < TABS.length - 1) showTab(TABS[idx + 1][0]); };
    updateTabBadges();
    if (key === 'preview') renderPreview();
  }
  tabBar.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    const keys = TABS.map(([key]) => key);
    const next = keys[(keys.indexOf(state.activeTab) + (event.key === 'ArrowRight' ? 1 : keys.length - 1)) % keys.length];
    showTab(next);
    tabBar.querySelector(`[data-editor-tab="${next}"]`)?.focus();
  });
  // Si un campo obligatorio está en otra pestaña, se muestra esa pestaña para que el navegador pueda señalarlo.
  form.addEventListener('invalid', event => {
    const panel = event.target.closest?.('[data-editor-panel]')?.dataset.editorPanel;
    if (panel && panel !== state.activeTab) showTab(panel);
  }, true);

  function renderPreview() {
    const values = readValues();
    const card = document.createElement('div');
    card.className = 'admin-preview-card';
    const photo = form.querySelector('[data-editor-panel="photos"] img[src^="https://"]');
    const media = document.createElement('div');
    media.className = 'admin-preview-media';
    if (photo) {
      const img = document.createElement('img');
      img.src = photo.src; img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
      media.append(img);
    } else {
      media.textContent = 'Sin fotografía: el producto no aparecerá en la tienda.';
    }
    const body = document.createElement('div');
    body.className = 'admin-preview-body';
    const add = (tag, text, className = '') => { const element = document.createElement(tag); element.textContent = text; if (className) element.className = className; body.append(element); };
    add('small', [values.formProdBrand || 'Sin marca', values.formProdFamily, values.formProdSubfamily].filter(Boolean).join(' · '));
    add('strong', values.formProdName || 'Nombre del producto');
    const price = Number(values.formProdPrice);
    add('span', Number.isFinite(price) && price > 0 ? `$${price.toFixed(2)}` : 'Precio pendiente', 'admin-preview-price');
    const stock = Number(values.formProdStock);
    add('span', Number.isFinite(stock) && stock > 0 ? `${stock} disponibles` : 'Agotado', stock > 0 ? 'admin-badge admin-badge-ok' : 'admin-badge admin-badge-danger');
    if (byId('formProdFeatured')?.checked) {
      const prio = values.formProdPriority ? ` · Prioridad #${values.formProdPriority}` : '';
      add('span', `★ Destacado en vitrina${prio}`, 'admin-preview-note');
    }
    const variantRows = form.querySelectorAll('[data-editor-panel="variants"] .variant-editor-row').length;
    if (byId('formProdVariantsEnabled')?.checked) add('span', variantRows ? `${variantRows} tonos: el cliente debe elegir uno` : 'Tonos habilitados', 'admin-preview-note');
    const sizes = window.normalizeProductSizes?.(values.formProdSizes) || [];
    if (sizes.length) add('span', `Tallas: ${sizes.join(' · ')}`, 'admin-preview-note');
    add('small', `Código: ${values.formProdCode || 'se generará al guardar'}`);
    card.append(media, body);
    const hint = document.createElement('p');
    hint.className = 'settings-help';
    hint.textContent = 'Vista aproximada; los cambios se publican solo al pulsar Guardar.';
    preview.replaceChildren(card, hint);
  }

  // ---------- Borradores locales ----------
  function readValues() {
    return Object.fromEntries(FIELDS.map(id => [id, String(byId(id)?.value ?? '')]));
  }
  function userKey() {
    try { return window.adminAccess?.auth?.currentUser?.uid || ''; } catch { return ''; }
  }
  function draftKey(productId = state.productId) {
    const uid = userKey();
    return uid ? `${DRAFT_PREFIX}${uid}:${productId || 'nuevo'}` : '';
  }
  function readDraft(productId) {
    const key = draftKey(productId);
    if (!key) return null;
    try {
      const draft = JSON.parse(localStorage.getItem(key) || 'null');
      if (!draft || typeof draft.values !== 'object' || Date.now() - Number(draft.savedAt || 0) > DRAFT_MAX_AGE) { localStorage.removeItem(key); return null; }
      return draft;
    } catch { return null; }
  }
  function removeDraft(productId = state.productId) {
    const key = draftKey(productId);
    if (key) try { localStorage.removeItem(key); } catch { /* almacenamiento no disponible */ }
  }
  function writeDraft() {
    const key = draftKey();
    if (!key || !state.dirty) return;
    const values = readValues();
    if (state.baseline && FIELDS.every(id => values[id] === state.baseline[id])) { removeDraft(); return; }
    try { localStorage.setItem(key, JSON.stringify({ values, base: state.baseline, savedAt: Date.now() })); } catch { /* cuota llena: se omite el borrador */ }
  }
  function pruneOldDrafts() {
    try {
      Object.keys(localStorage).filter(key => key.startsWith(DRAFT_PREFIX)).forEach(key => {
        const draft = JSON.parse(localStorage.getItem(key) || 'null');
        if (!draft || Date.now() - Number(draft.savedAt || 0) > DRAFT_MAX_AGE) localStorage.removeItem(key);
      });
    } catch { /* sin acceso a localStorage */ }
  }

  function hideNotice() { notice.classList.add('hidden'); notice.replaceChildren(); }
  function offerDraft() {
    hideNotice();
    const draft = readDraft(state.productId);
    if (!draft) return;
    const current = readValues();
    if (FIELDS.every(id => (draft.values[id] ?? '') === current[id])) { removeDraft(); return; }
    const changedRemotely = draft.base && FIELDS.some(id => (draft.base[id] ?? '') !== current[id]);
    const text = document.createElement('p');
    const date = new Date(draft.savedAt).toLocaleString('es-EC', { dateStyle: 'short', timeStyle: 'short' });
    text.textContent = changedRemotely
      ? `Hay un borrador local (${date}), pero el producto cambió después en Firebase. Revísalo antes de restaurarlo.`
      : `Hay un borrador local sin guardar (${date}).`;
    if (changedRemotely) notice.classList.add('admin-draft-warning'); else notice.classList.remove('admin-draft-warning');
    const restore = document.createElement('button');
    restore.type = 'button'; restore.textContent = 'Restaurar borrador';
    restore.addEventListener('click', () => {
      const family = byId('formProdFamily');
      if (family) { family.value = draft.values.formProdFamily ?? family.value; window.updateFormSubfamilies?.(); }
      FIELDS.filter(id => id !== 'formProdFamily').forEach(id => { const field = byId(id); if (field && draft.values[id] !== undefined) field.value = draft.values[id]; });
      state.dirty = true;
      hideNotice();
      window.showAdminToast?.('Borrador restaurado. Recuerda guardar para publicarlo.');
    });
    const discard = document.createElement('button');
    discard.type = 'button'; discard.textContent = 'Descartar';
    discard.addEventListener('click', () => { removeDraft(); hideNotice(); });
    notice.replaceChildren(text, restore, discard);
    notice.classList.remove('hidden');
  }

  function startEditing(productId) {
    state.productId = productId || '';
    state.dirty = false;
    // Se espera al siguiente ciclo para leer los valores ya cargados por editProduct/resetProductForm.
    setTimeout(() => {
      state.baseline = readValues();
      showTab('general');
      offerDraft();
    }, 0);
  }

  form.addEventListener('input', markDirty);
  form.addEventListener('change', markDirty);
  function markDirty(event) {
    if (!event.isTrusted || event.target.closest('.admin-editor-tabs, .admin-draft-notice')) return;
    state.dirty = true;
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(writeDraft, 600);
  }

  document.addEventListener('cris:product-saved', event => {
    clearTimeout(state.saveTimer);
    removeDraft(event.detail?.id ?? state.productId);
    state.dirty = false;
  });
  window.addEventListener('beforeunload', event => {
    if (!state.dirty) return;
    writeDraft();
    event.preventDefault();
    event.returnValue = '';
  });

  const confirmDiscard = () => !state.dirty || window.confirm('Hay cambios sin guardar en la ficha actual. Se conservarán como borrador local. ¿Continuar?');

  function install() {
    if (window.__crisEditorUxInstalled || typeof window.editProduct !== 'function' || typeof window.resetProductForm !== 'function') return false;
    window.__crisEditorUxInstalled = true;
    const originalEdit = window.editProduct;
    const originalReset = window.resetProductForm;
    window.editProduct = function(id, ...rest) {
      if (!confirmDiscard()) return;
      if (state.dirty) writeDraft();
      const result = originalEdit.call(this, id, ...rest);
      startEditing(String(id || ''));
      return result;
    };
    window.resetProductForm = function(...args) {
      if (!confirmDiscard()) return;
      if (state.dirty) writeDraft();
      const result = originalReset.apply(this, args);
      startEditing('');
      return result;
    };
    return true;
  }

  showTab('general');
  pruneOldDrafts();
  const tryInstall = () => { if (install()) startEditing(byId('editProductId')?.value || ''); };
  if (document.readyState === 'complete') tryInstall();
  else { document.addEventListener('DOMContentLoaded', tryInstall, { once: true }); window.addEventListener('load', tryInstall, { once: true }); }
  document.addEventListener('cris:admin-unlocked', () => { tryInstall(); if (!state.dirty) startEditing(byId('editProductId')?.value || ''); });
})();
