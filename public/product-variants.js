(function () {
  'use strict';

  function normalizeHex(value) {
    const raw = String(value || '').trim();
    if (!raw) return '#CCCCCC';
    const prefixed = raw.startsWith('#') ? raw : `#${raw}`;
    return /^#[0-9a-f]{6}$/i.test(prefixed) ? prefixed.toUpperCase() : '#CCCCCC';
  }

  function imageUrl(value) {
    if (typeof value === 'string') return value.trim();
    if (!value || typeof value !== 'object') return '';
    return String(value.url || value.secure_url || value.secureUrl || value.src || value.image || value.downloadURL || value.downloadUrl || '').trim();
  }

  function safeImageUrl(value) {
    if (typeof value !== 'string') return '';
    const raw = value.trim();
    if (/^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[a-z0-9+/=]+$/i.test(raw)) return raw;
    try {
      const url = new URL(raw);
      return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
    } catch {
      return '';
    }
  }

  const SWATCH_IMAGE_FIELDS = [
    'swatchImage', 'swatchImageReference', 'swatchImageUrl', 'swatch_image', 'swatchUrl', 'swatchURL',
    'colorImage', 'colorImageUrl', 'colorImageURL', 'colorSwatchImage', 'sampleImage'
  ];

  function swatchImageReference(value) {
    if (!value || typeof value !== 'object') return '';
    return SWATCH_IMAGE_FIELDS.map(field => value[field]).find(reference => imageUrl(reference)) || '';
  }

  function isRecognizableImageReference(value) {
    return Boolean(safeImageUrl(imageUrl(value)));
  }

  function imageReferences(value) {
    if (!value) return [];
    if (Array.isArray(value)) return value.flatMap(imageReferences);
    if (typeof value === 'string') {
      const text = value.trim();
      if (!text) return [];
      if (/^(?:https?:\/\/|data:image\/)/i.test(text)) return [text];
      if (text.startsWith('[')) {
        try { return imageReferences(JSON.parse(text)); } catch { return [text]; }
      }
      return text.split(/[\n,]/).map(item => item.trim()).filter(Boolean);
    }
    if (typeof value === 'object') {
      if (imageUrl(value)) return [value];
      if (Array.isArray(value.images)) return imageReferences(value.images);
      return [value];
    }
    return [];
  }

  function uniqueImageReferences(values) {
    const seen = new Map();
    const result = [];
    values.forEach(reference => {
      const url = imageUrl(reference);
      if (!url) return;
      if (!seen.has(url)) {
        seen.set(url, result.length);
        result.push(reference);
      } else {
        const index = seen.get(url);
        const previous = result[index];
        if (typeof previous === 'string' && reference && typeof reference === 'object') result[index] = reference;
      }
    });
    return result;
  }

  const VARIANT_IMAGE_FIELDS = [
    'images', 'gallery', 'photos', 'fotos', 'productImages', 'productPhotos', 'imageSources',
    'imageUrl', 'imageURL', 'galleryImages', 'variantImages', 'variantGallery', 'imagen', 'imagenes'
  ];

  function variantImageReferences(value) {
    if (!value || typeof value !== 'object') return [];
    const swatchUrl = imageUrl(swatchImageReference(value));
    const assetImages = imageReferences(value.imageAssets)
      .filter(reference => imageUrl(reference) && imageUrl(reference) !== swatchUrl);
    return uniqueImageReferences([
      ...imageReferences(value.image),
      ...VARIANT_IMAGE_FIELDS.flatMap(field => imageReferences(value[field])),
      ...assetImages
    ]);
  }

  function normalizeVariant(value) {
    if (typeof value === 'string') return { name: value.trim(), hex: '#CCCCCC', hasHex: false, swatchImage: '', image: '', images: [], price: null, sku: '', stock: null };
    const price = value && value.price !== '' && value.price !== null && value.price !== undefined ? Number(value.price) : null;
    const stock = value && value.stock !== '' && value.stock !== null && value.stock !== undefined ? Number(value.stock) : null;
    const colorHex = value?.colorHex || value?.hex || value?.hexColor || value?.swatchColor || '';
    const swatchReference = swatchImageReference(value);
    const references = variantImageReferences(value);
    const unresolvedImages = ['image', ...VARIANT_IMAGE_FIELDS, 'imageAssets']
      .flatMap(field => imageReferences(value?.[field]))
      .filter(reference => !isRecognizableImageReference(reference));
    return {
      ...value,
      name: String(value?.name || value?.tone || value?.color || '').trim(),
      hex: normalizeHex(colorHex),
      hasHex: value?.hasHex === false ? false : /^#?[0-9a-f]{6}$/i.test(String(colorHex || '').trim()),
      swatchImageReference: swatchReference,
      swatchImage: imageUrl(swatchReference),
      image: imageUrl(references[0] || value?.image || value?.imageUrl),
      images: references,
      unresolvedImages,
      price: Number.isFinite(price) && price >= 0 ? price : null,
      sku: String(value?.sku || value?.code || '').trim().toUpperCase(),
      stock: Number.isFinite(stock) && stock >= 0 ? stock : null
    };
  }
  window.normalizeProductVariants = function (values) {
    return (Array.isArray(values) ? values : []).map(normalizeVariant).filter(item => item.name);
  };

  // Tallas: lista simple de textos (sin precio, stock ni código propios). Acepta arreglo o «S, M, L».
  const MAX_SIZES = 30;
  const MAX_SIZE_LENGTH = 30;
  window.normalizeProductSizes = function (value) {
    const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,;\n]/) : [];
    const seen = new Set();
    const sizes = [];
    list.forEach(item => {
      const text = String(item ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_SIZE_LENGTH);
      const key = text.toLocaleLowerCase('es');
      if (!text || seen.has(key)) return;
      seen.add(key);
      sizes.push(text);
    });
    return sizes.slice(0, MAX_SIZES);
  };
  // Las reglas de Firestore solo admiten «selectedTone» en cada artículo de la solicitud, así que
  // el tono y la talla viajan juntos con un separador fijo: «Rosa nude · Talla: M» o «Talla: M».
  window.formatSelectedOption = function (tone, size) {
    const cleanTone = String(tone || '').trim();
    const cleanSize = String(size || '').trim();
    return [cleanTone, cleanSize ? `Talla: ${cleanSize}` : ''].filter(Boolean).join(' · ');
  };
  window.splitSelectedOption = function (value, variants = []) {
    const text = String(value || '').trim();
    if (!text) return { tone: '', size: '' };
    // Un tono que coincide exactamente con su nombre nunca se separa (pedidos anteriores).
    if ((Array.isArray(variants) ? variants : []).some(variant => String(variant?.name || '').trim() === text)) return { tone: text, size: '' };
    const match = text.match(/^(?:(.*) · )?Talla: (.+)$/);
    return match ? { tone: String(match[1] || '').trim(), size: match[2].trim() } : { tone: text, size: '' };
  };
  window.getProductVariantImageUrls = function (variant) {
    return variantImageReferences(variant).map(imageUrl).filter(Boolean);
  };
  window.appendProductVariantImages = function (variant, additions) {
    const current = variantImageReferences(variant);
    return uniqueImageReferences([...current, ...imageReferences(additions)]);
  };
  window.preserveProductVariantPhotos = function (previousValues, currentValues) {
    const previous = window.normalizeProductVariants(previousValues);
    const current = window.normalizeProductVariants(currentValues);
    const used = new Set();
    const merged = current.map(variant => {
      const key = variant.name.trim().toLocaleLowerCase();
      const sourceName = String(variant._sourceVariantName || variant.name).trim().toLocaleLowerCase();
      const oldIndex = previous.findIndex((candidate, index) =>
        !used.has(index) && (
          candidate.name.trim().toLocaleLowerCase() === sourceName ||
          candidate.name.trim().toLocaleLowerCase() === key ||
          (variant.sku && candidate.sku === variant.sku)
        )
      );
      if (oldIndex < 0) {
        const {_sourceVariantName, _galleryOrderChanged, ...newVariant} = variant;
        return newVariant;
      }
      used.add(oldIndex);
      const old = previous[oldIndex];
      const images = uniqueImageReferences(variant._galleryOrderChanged
        ? [...variant.images, ...old.images]
        : [...old.images, ...variant.images]);
      const assets = [...(Array.isArray(old.imageAssets) ? old.imageAssets : []), ...(Array.isArray(variant.imageAssets) ? variant.imageAssets : [])];
      const imageAssets = [];
      const assetKeys = new Set();
      assets.forEach(asset => {
        const key = imageUrl(asset) || String(asset?.public_id || asset?.publicId || '');
        if (!key || assetKeys.has(key)) return;
        assetKeys.add(key);
        imageAssets.push(asset);
      });
      const mergedVariant = {
        ...old,
        ...variant,
        swatchImage: variant.swatchImage || old.swatchImage,
        swatchImageReference: variant.swatchImageReference || old.swatchImageReference || old.swatchImage,
        image: imageUrl(images[0]) || variant.image || old.image,
        images,
        imageAssets,
        swatchImageHistory: uniqueImageReferences([
          ...imageReferences(old.swatchImageHistory),
          ...(old.swatchImage && old.swatchImage !== variant.swatchImage ? [old.swatchImage] : []),
          ...imageReferences(variant.swatchImageHistory)
        ])
      };
      delete mergedVariant._sourceVariantName;
      delete mergedVariant._galleryOrderChanged;
      return mergedVariant;
    });
    previous.forEach((variant, index) => {
      if (!used.has(index)) merged.push(variant);
    });
    return merged;
  };

  const SWATCH_HINT = 'Si no eliges color ni imagen, el círculo usará automáticamente la primera foto del tono.';

  function notifyVariantMessage(message, type = 'warning') {
    if (typeof window.showAdminToast === 'function') {
      window.showAdminToast(message, type);
    } else if (typeof alert === 'function') {
      alert(message);
    }
  }

  function formatToneNameFromFilename(filename) {
    return String(filename || '')
      .replace(/\.[^.]+$/, '')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  window.createProductVariantEditor = function ({ checkboxId, listId, addButtonId }) {
    const checkbox = document.getElementById(checkboxId);
    const list = document.getElementById(listId);
    const addButton = document.getElementById(addButtonId);
    if (!checkbox || !list || !addButton) return null;
    let nextId = 0;

    // Barra inteligente sobre la lista de tonos (solo Admin): buscar, crear varios por fotos o texto y expandir/contraer.
    const toolbar = document.createElement('div');
    toolbar.className = 'variant-smart-toolbar';
    toolbar.innerHTML = `
      <div class="variant-smart-top">
        <span data-variants-summary class="variant-smart-summary">0 tonos</span>
        <div class="variant-smart-search-wrap">
          <i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
          <input type="search" data-variants-search placeholder="Buscar tono por nombre..." aria-label="Buscar tono por nombre">
        </div>
        <div class="variant-smart-actions">
          <button type="button" data-variants-toggle-all class="variant-tool-btn"><span>▴ Contraer todos</span></button>
          <button type="button" data-variants-batch-photos-btn class="variant-tool-btn is-accent"><i class="fa-regular fa-image" aria-hidden="true"></i> Crear tonos desde fotos</button>
          <input type="file" data-variants-batch-photos accept="image/*" multiple class="variant-file-input" aria-label="Crear varios tonos a partir de fotografías">
          <button type="button" data-variants-batch-text-toggle class="variant-tool-btn"><span>＋ Varios por texto</span></button>
        </div>
      </div>
      <div data-variants-batch-text-panel class="variant-batch-text-panel" hidden>
        <label class="variant-batch-text-label">Escribe o pega varios tonos separados por comas o saltos de línea:</label>
        <div class="variant-batch-text-row">
          <textarea data-variants-batch-text rows="2" placeholder="Ej.: 01 Nude, 02 Rosa pétalo, 03 Terra Cotta"></textarea>
          <button type="button" data-variants-batch-text-apply class="variant-tool-btn is-primary">Crear tonos</button>
        </div>
      </div>`;
    list.parentElement.insertBefore(toolbar, list);

    const summaryEl = toolbar.querySelector('[data-variants-summary]');
    const searchEl = toolbar.querySelector('[data-variants-search]');
    const toggleAllBtn = toolbar.querySelector('[data-variants-toggle-all]');
    const batchPhotosBtn = toolbar.querySelector('[data-variants-batch-photos-btn]');
    const batchPhotosInput = toolbar.querySelector('[data-variants-batch-photos]');
    const batchTextToggle = toolbar.querySelector('[data-variants-batch-text-toggle]');
    const batchTextPanel = toolbar.querySelector('[data-variants-batch-text-panel]');
    const batchTextArea = toolbar.querySelector('[data-variants-batch-text]');
    const batchTextApply = toolbar.querySelector('[data-variants-batch-text-apply]');

    function refreshToolbarAndIndices() {
      const rows = [...list.querySelectorAll('.variant-editor-row')];
      let soldOutCount = 0;
      let noPhotoCount = 0;
      let expandedCount = 0;
      const query = String(searchEl.value || '').trim().toLocaleLowerCase('es');

      rows.forEach((row, index) => {
        const idxEl = row.querySelector('[data-variant-index]');
        if (idxEl) idxEl.textContent = `#${index + 1}`;
        const upBtn = row.querySelector('[data-variant-move="-1"]');
        const downBtn = row.querySelector('[data-variant-move="1"]');
        if (upBtn) upBtn.disabled = index === 0;
        if (downBtn) downBtn.disabled = index === rows.length - 1;
        const nameVal = (row.querySelector('[data-variant-name]')?.value || '').trim();
        const isSoldOut = Boolean(row.querySelector('[data-variant-sold-out]')?.checked);
        const photosCount = row._getGalleryItems?.().length || 0;
        if (isSoldOut) soldOutCount++;
        if (photosCount === 0) noPhotoCount++;
        if (!row.classList.contains('is-collapsed')) expandedCount++;
        const matches = !query || nameVal.toLocaleLowerCase('es').includes(query);
        row.hidden = !matches;
      });

      const parts = [`${rows.length} ${rows.length === 1 ? 'tono' : 'tonos'}`];
      if (soldOutCount) parts.push(`${soldOutCount} agotado${soldOutCount === 1 ? '' : 's'}`);
      if (noPhotoCount) parts.push(`${noPhotoCount} sin foto`);
      summaryEl.textContent = parts.join(' · ');

      const allCollapsed = rows.length > 0 && expandedCount === 0;
      toggleAllBtn.innerHTML = allCollapsed
        ? '<span>▾ Expandir todos</span>'
        : '<span>▴ Contraer todos</span>';
    }

    searchEl.addEventListener('input', refreshToolbarAndIndices);
    toggleAllBtn.addEventListener('click', () => {
      const rows = [...list.querySelectorAll('.variant-editor-row')];
      const shouldExpand = rows.every(row => row.classList.contains('is-collapsed'));
      rows.forEach(row => row._setCollapsed?.(!shouldExpand));
      refreshToolbarAndIndices();
    });
    batchPhotosBtn.addEventListener('click', () => batchPhotosInput.click());
    batchPhotosInput.addEventListener('change', () => {
      const files = [...(batchPhotosInput.files || [])].filter(f => f.type.startsWith('image/'));
      batchPhotosInput.value = '';
      if (!files.length) return;
      // Si hay una sola fila vacía inicial, la reemplazamos para no dejar un tono en blanco.
      const existingRows = [...list.querySelectorAll('.variant-editor-row')];
      if (existingRows.length === 1) {
        const only = existingRows[0];
        const hasName = Boolean((only.querySelector('[data-variant-name]')?.value || '').trim());
        const hasPhotos = (only._getGalleryItems?.().length || 0) > 0;
        if (!hasName && !hasPhotos) { only.disposeVariantPreviews?.(); only.remove(); }
      }
      files.forEach(file => {
        const toneName = formatToneNameFromFilename(file.name) || `Tono ${list.children.length + 1}`;
        const created = add({ name: toneName }, { collapsed: files.length >= 4 });
        created._addPendingFiles?.([file]);
      });
      refreshToolbarAndIndices();
      notifyVariantMessage(`Se crearon ${files.length} ${files.length === 1 ? 'tono' : 'tonos'} con sus fotos listas para guardar.`, 'success');
    });
    batchTextToggle.addEventListener('click', () => {
      batchTextPanel.hidden = !batchTextPanel.hidden;
      if (!batchTextPanel.hidden) batchTextArea.focus();
    });
    batchTextApply.addEventListener('click', () => {
      const names = String(batchTextArea.value || '')
        .split(/[,\n;]+/)
        .map(s => s.replace(/\s+/g, ' ').trim())
        .filter(Boolean);
      if (!names.length) {
        notifyVariantMessage('Escribe al menos un nombre de tono separado por comas.', 'warning');
        return;
      }
      const existingRows = [...list.querySelectorAll('.variant-editor-row')];
      if (existingRows.length === 1) {
        const only = existingRows[0];
        const hasName = Boolean((only.querySelector('[data-variant-name]')?.value || '').trim());
        const hasPhotos = (only._getGalleryItems?.().length || 0) > 0;
        if (!hasName && !hasPhotos) { only.disposeVariantPreviews?.(); only.remove(); }
      }
      names.forEach(name => add({ name }, { collapsed: names.length >= 4 }));
      batchTextArea.value = '';
      batchTextPanel.hidden = true;
      refreshToolbarAndIndices();
      notifyVariantMessage(`Se agregaron ${names.length} tonos nuevos.`, 'success');
    });

    function add(value = {}, options = {}) {
      const variant = normalizeVariant(value);
      const id = `tone-photo-${++nextId}`;
      const row = document.createElement('section');
      row.className = 'variant-editor-row';
      row.draggable = true;
      row.innerHTML = `
        <div class="variant-editor-top">
          <span class="variant-drag-handle" title="Arrastra para ordenar"><i class="fa-solid fa-grip-vertical" aria-hidden="true"></i><span data-variant-index class="variant-index-pill">#1</span></span>
          <span data-variant-preview class="variant-color-dot" aria-label="Vista previa del tono"></span>
          <button type="button" data-variant-collapse-toggle class="variant-header-summary" aria-expanded="true">
            <strong data-variant-header-name class="variant-header-name">Nuevo tono</strong>
            <span class="variant-header-badges">
              <span data-variant-photo-pill class="variant-pill is-warn">Sin foto</span>
              <span data-variant-soldout-pill class="variant-pill is-danger" hidden>Agotado</span>
            </span>
          </button>
          <div class="variant-header-controls">
            <button type="button" data-variant-move="-1" class="variant-icon-btn" title="Subir tono" aria-label="Subir tono">↑</button>
            <button type="button" data-variant-move="1" class="variant-icon-btn" title="Bajar tono" aria-label="Bajar tono">↓</button>
            <button type="button" data-duplicate-variant class="variant-icon-btn" title="Duplicar tono" aria-label="Duplicar tono">⧉</button>
            <button type="button" data-variant-chevron class="variant-icon-btn" title="Contraer o expandir" aria-label="Contraer o expandir tono">▴</button>
            <button data-remove-variant type="button" class="variant-delete" aria-label="Eliminar tono" title="Eliminar tono"><i class="fa-solid fa-trash-can" aria-hidden="true"></i><span class="variant-delete-label">Eliminar</span></button>
          </div>
        </div>
        <div data-variant-body class="variant-editor-body">
          <div class="variant-editor-main">
            <div class="variant-editor-identity">
              <label class="variant-field">Nombre del tono o modelo<input data-variant-name type="text" placeholder="Ej.: 06 Terra Cotta" autocomplete="off"></label>
              <label class="variant-soldout-toggle"><input data-variant-sold-out type="checkbox"> <span>Marcar este tono como <strong>agotado</strong></span></label>
              <details class="variant-swatch-details">
                <summary><i class="fa-solid fa-sliders" aria-hidden="true"></i> Personalizar círculo o enlace HTTPS (opcional)</summary>
                <div class="variant-field variant-tone-color-field mt-2">
                  <span>Círculo del tono (opcional)</span>
                  <div class="variant-tone-color-controls">
                    <input data-variant-hex type="color" title="Elegir color si no subes una foto" aria-label="Elegir color del tono">
                    <button type="button" data-variant-upload-swatch class="variant-swatch-upload"><i class="fa-regular fa-image" aria-hidden="true"></i> Subir imagen del tono</button>
                    <input data-variant-swatch-file type="file" accept="image/*" class="variant-file-input" aria-label="Subir imagen del círculo del tono">
                  </div>
                  <span data-variant-swatch-label class="variant-swatch-label">${SWATCH_HINT}</span>
                </div>
                <div class="variant-url-add">
                  <input data-variant-url type="url" inputmode="url" placeholder="O pega el enlace HTTPS de la foto" aria-label="Enlace HTTPS de la fotografía del tono" autocomplete="off">
                  <button data-variant-url-add type="button"><i class="fa-regular fa-image" aria-hidden="true"></i> Agregar enlace</button>
                </div>
              </details>
            </div>
            <div class="variant-editor-photo-area">
              <label class="variant-photo-label" for="${id}">Fotografías del tono (la primera también aparece en el círculo)</label>
              <div class="variant-photo-drop" data-variant-drop tabindex="0" role="button" aria-label="Seleccionar o arrastrar varias fotografías del tono">
                <div class="variant-photo-actions">
                  <span class="variant-photo-primary"><i class="fa-solid fa-cloud-arrow-up" aria-hidden="true"></i> Subir fotos del tono</span>
                  <span class="variant-photo-hint">Haz clic o arrastra una o varias fotos aquí. Las anteriores se conservan.</span>
                  <span data-variant-file-label class="variant-file-label"></span>
                </div>
              </div>
              <input id="${id}" data-variant-product-file type="file" accept="image/*" multiple class="variant-file-input" aria-label="Agregar fotografías a la galería de este tono">
              <input data-variant-image type="hidden" aria-hidden="true">
              <p data-variant-gallery-count class="variant-gallery-count" aria-live="polite"></p>
              <div data-variant-product-preview class="variant-gallery-preview" aria-label="Vista previa de la galería del tono"></div>
              <p data-variant-warning class="variant-photo-warning">Este tono utilizará la galería general mientras no tenga fotografías propias.</p>
              <p data-variant-unresolved class="variant-photo-warning" hidden>Hay referencias fotográficas antiguas que no se pudieron identificar; se conservarán sin cambios al guardar.</p>
            </div>
          </div>
          <details class="variant-editor-extra"><summary><i class="fa-solid fa-sliders" aria-hidden="true"></i> Precio, SKU y stock propios del tono (opcional)</summary>
            <p class="variant-photo-hint">Si los dejas vacíos, el tono usa el precio base y el stock general del producto.</p>
            <div class="variant-extra-fields">
              <label class="variant-field">Precio opcional ($)<input data-variant-price type="number" min="0" step="0.01" placeholder="Usar precio base"></label>
              <label class="variant-field">SKU del tono<input data-variant-sku type="text" placeholder="Ej.: LAB-NUDE-01"></label>
              <label class="variant-field">Stock del tono<input data-variant-stock type="number" min="0" step="1" placeholder="Usar stock general"></label>
            </div>
          </details>
        </div>`;
      const get = selector => row.querySelector(selector);
      row.variantOriginal = variant;
      const nameInput = get('[data-variant-name]');
      const headerName = get('[data-variant-header-name]');
      const photoPill = get('[data-variant-photo-pill]');
      const soldOutPill = get('[data-variant-soldout-pill]');
      const collapseToggle = get('[data-variant-collapse-toggle]');
      const chevronBtn = get('[data-variant-chevron]');
      const bodyEl = get('[data-variant-body]');

      nameInput.value = variant.name;
      get('[data-variant-hex]').value = variant.hex;
      get('[data-variant-image]').value = variant.image;
      get('[data-variant-price]').value = variant.price ?? '';
      get('[data-variant-sku]').value = variant.sku;
      get('[data-variant-stock]').value = variant.stock ?? '';
      get('[data-variant-sold-out]').checked = variant.stock === 0;
      get('[data-variant-stock]').disabled = variant.stock === 0;
      get('[data-variant-stock]').closest('details').open = variant.stock !== null && variant.stock !== 0;

      let galleryItems = variant.images.map(reference => ({kind: 'saved', reference}));
      let galleryOrderChanged = false;
      let swatchPreviewUrl = '';
      const productInput = get('[data-variant-product-file]');
      const swatchInput = get('[data-variant-swatch-file]');
      const previewBox = get('[data-variant-product-preview]');
      const drop = get('[data-variant-drop]');
      const stockInput = get('[data-variant-stock]');
      const soldOutInput = get('[data-variant-sold-out]');
      get('[data-variant-unresolved]').hidden = !variant.unresolvedImages.length;

      function setCollapsed(collapsed) {
        row.classList.toggle('is-collapsed', collapsed);
        bodyEl.hidden = collapsed;
        collapseToggle.setAttribute('aria-expanded', String(!collapsed));
        chevronBtn.textContent = collapsed ? '▾' : '▴';
      }
      row._setCollapsed = setCollapsed;
      const toggleCollapse = () => { setCollapsed(!row.classList.contains('is-collapsed')); refreshToolbarAndIndices(); };
      collapseToggle.addEventListener('click', toggleCollapse);
      chevronBtn.addEventListener('click', toggleCollapse);

      function syncHeaderMeta() {
        const label = nameInput.value.trim();
        headerName.textContent = label || 'Tono sin nombre';
        const totalPhotos = galleryItems.length;
        photoPill.textContent = totalPhotos ? `${totalPhotos} ${totalPhotos === 1 ? 'foto' : 'fotos'}` : 'Sin foto';
        photoPill.className = totalPhotos ? 'variant-pill is-ok' : 'variant-pill is-warn';
        soldOutPill.hidden = !soldOutInput.checked;
      }
      nameInput.addEventListener('input', () => { syncHeaderMeta(); refreshToolbarAndIndices(); });

      function refreshSwatchPreview() {
        const dot = get('[data-variant-preview]');
        dot.style.backgroundColor = get('[data-variant-hex]').value || '#CCCCCC';
        // Sin imagen propia del círculo (o si repite una muestra genérica compartida entre tonos),
        // se usa la primera foto subida del mismo tono (igual que en la tienda).
        const firstPhoto = galleryItems[0];
        const firstPhotoUrl = firstPhoto?.kind === 'pending' && String(firstPhoto.previewUrl || '').startsWith('blob:')
          ? firstPhoto.previewUrl : safeImageUrl(imageUrl(firstPhoto?.reference));
        const currentSwatch = safeImageUrl(variant.swatchImage);
        const repeatedSwatch = Boolean(currentSwatch && firstPhotoUrl &&
          Array.from(list.querySelectorAll('.variant-editor-row')).filter(other => safeImageUrl(other.variantOriginal?.swatchImage) === currentSwatch).length > 1);
        const image = swatchPreviewUrl.startsWith('blob:')
          ? swatchPreviewUrl : ((!repeatedSwatch && currentSwatch) || firstPhotoUrl);
        dot.style.backgroundImage = image ? `url("${image.replace(/["\\\n\r]/g, character => encodeURIComponent(character))}")` : '';
      }
      function renderGallery() {
        previewBox.replaceChildren();
        galleryItems.forEach((item, position) => {
          const card = document.createElement('div');
          card.className = 'variant-gallery-item';
          card.draggable = true;
          card.dataset.galleryIndex = String(position);
          const img = document.createElement('img');
          const imageSource = item.kind === 'pending' && typeof item.previewUrl === 'string' && item.previewUrl.startsWith('blob:')
            ? item.previewUrl : safeImageUrl(imageUrl(item.reference));
          if (imageSource) img.src = imageSource;
          else img.classList.add('is-broken');
          img.alt = `Fotografía ${position + 1} del tono ${nameInput.value || variant.name}`;
          img.onerror = () => { img.alt = 'No se pudo cargar la vista previa; la referencia se conserva'; };
          const primary = document.createElement('button');
          primary.type = 'button';
          primary.className = 'variant-gallery-primary';
          primary.textContent = position === 0 ? 'Principal' : 'Usar como principal';
          primary.disabled = position === 0;
          primary.setAttribute('aria-label', position === 0 ? 'Fotografía principal' : 'Seleccionar fotografía principal');
          primary.addEventListener('click', () => {
            const [selected] = galleryItems.splice(position, 1);
            galleryItems.unshift(selected);
            galleryOrderChanged = true;
            renderGallery();
          });
          const orderControls = document.createElement('div');
          orderControls.className = 'variant-gallery-order';
          [['↑', -1, 'Mover fotografía hacia arriba'], ['↓', 1, 'Mover fotografía hacia abajo']].forEach(([label, direction, ariaLabel]) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = label;
            button.setAttribute('aria-label', `${ariaLabel} (${position + 1})`);
            button.disabled = position + direction < 0 || position + direction >= galleryItems.length;
            button.addEventListener('click', () => {
              const target = position + direction;
              if (target < 0 || target >= galleryItems.length) return;
              const [moved] = galleryItems.splice(position, 1);
              galleryItems.splice(target, 0, moved);
              galleryOrderChanged = true;
              renderGallery();
            });
            orderControls.append(button);
          });
          if (item.kind === 'pending') {
            const removePendingBtn = document.createElement('button');
            removePendingBtn.type = 'button';
            removePendingBtn.className = 'variant-gallery-remove-pending';
            removePendingBtn.textContent = '×';
            removePendingBtn.title = 'Quitar foto pendiente';
            removePendingBtn.setAttribute('aria-label', 'Quitar foto pendiente');
            removePendingBtn.addEventListener('click', () => {
              if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
              galleryItems.splice(position, 1);
              renderGallery();
            });
            orderControls.append(removePendingBtn);
          }
          card.append(img, primary, orderControls);
          card.addEventListener('dragstart', event => {
            event.dataTransfer?.setData('text/plain', String(position));
            card.classList.add('is-gallery-dragging');
          });
          card.addEventListener('dragend', () => card.classList.remove('is-gallery-dragging'));
          card.addEventListener('dragover', event => {
            if (event.dataTransfer?.types?.includes('Files')) return;
            event.preventDefault();
          });
          card.addEventListener('drop', event => {
            const from = Number(event.dataTransfer?.getData('text/plain'));
            if (!Number.isInteger(from) || from === position || from < 0 || from >= galleryItems.length) return;
            event.preventDefault();
            const [moved] = galleryItems.splice(from, 1);
            galleryItems.splice(position, 0, moved);
            galleryOrderChanged = true;
            renderGallery();
          });
          previewBox.append(card);
        });
        get('[data-variant-image]').value = galleryItems[0]?.kind === 'saved' ? imageUrl(galleryItems[0].reference) : '';
        const savedCount = galleryItems.filter(item => item.kind === 'saved').length;
        const pendingCount = galleryItems.filter(item => item.kind === 'pending').length;
        get('[data-variant-gallery-count]').textContent = pendingCount
          ? `${savedCount} guardadas · ${pendingCount} nuevas pendientes`
          : `${savedCount} fotografía${savedCount === 1 ? '' : 's'} guardada${savedCount === 1 ? '' : 's'}`;
        get('[data-variant-warning]').classList.toggle('hidden', Boolean(galleryItems.length));
        get('[data-variant-file-label]').textContent = pendingCount
          ? `${pendingCount} fotografía(s) nuevas listas para guardar`
          : '';
        syncHeaderMeta();
        refreshSwatchPreview();
        refreshToolbarAndIndices();
      }
      // Enlace pegado: solo direcciones HTTPS públicas; se guarda tal cual, sin subirlo de nuevo.
      const urlInput = get('[data-variant-url]');
      function addPastedUrl() {
        const raw = urlInput.value.trim();
        if (!raw) return;
        const url = safeImageUrl(raw);
        if (!url || !url.startsWith('https://')) {
          notifyVariantMessage('Pega un enlace de imagen que empiece por https://', 'warning');
          urlInput.focus();
          return;
        }
        if (galleryItems.some(item => item.kind === 'saved' && imageUrl(item.reference) === url)) {
          urlInput.value = '';
          return;
        }
        galleryItems.push({kind: 'saved', reference: url});
        urlInput.value = '';
        renderGallery();
      }
      get('[data-variant-url-add]').addEventListener('click', addPastedUrl);
      urlInput.addEventListener('keydown', event => {
        if (event.key === 'Enter') { event.preventDefault(); addPastedUrl(); }
      });
      soldOutInput.addEventListener('change', () => {
        if (soldOutInput.checked) {
          stockInput.value = '0';
          stockInput.disabled = true;
        } else {
          if (stockInput.value === '0') stockInput.value = '';
          stockInput.disabled = false;
        }
        syncHeaderMeta();
        refreshToolbarAndIndices();
      });
      stockInput.addEventListener('input', () => {
        soldOutInput.checked = stockInput.value !== '' && Number(stockInput.value) === 0;
        stockInput.disabled = soldOutInput.checked;
        syncHeaderMeta();
        refreshToolbarAndIndices();
      });
      function addFiles(files) {
        [...files].forEach(file => {
          if (!file.type.startsWith('image/')) {
            notifyVariantMessage(`El archivo ${file.name} no es una imagen y no se agregó.`, 'warning');
            return;
          }
          galleryItems.push({kind: 'pending', file, previewUrl: URL.createObjectURL(file)});
        });
        renderGallery();
      }
      row._addPendingFiles = addFiles;
      productInput.addEventListener('change', e => {
        addFiles(e.target.files || []);
        productInput.value = '';
      });
      drop.addEventListener('click', () => productInput.click());
      drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); productInput.click(); } });
      ['dragenter', 'dragover'].forEach(name => drop.addEventListener(name, e => { e.preventDefault(); drop.classList.add('is-dragover'); }));
      ['dragleave', 'drop'].forEach(name => drop.addEventListener(name, e => { e.preventDefault(); drop.classList.remove('is-dragover'); }));
      drop.addEventListener('drop', e => addFiles(e.dataTransfer?.files || []));
      get('[data-variant-hex]').addEventListener('input', refreshSwatchPreview);
      const uploadSwatch = get('[data-variant-upload-swatch]');
      const swatchLabel = get('[data-variant-swatch-label]');
      uploadSwatch.addEventListener('click', () => swatchInput.click());
      swatchInput.addEventListener('change', event => {
        const file = event.target.files?.[0];
        if (file && !file.type.startsWith('image/')) {
          swatchInput.value = '';
          notifyVariantMessage('Selecciona una imagen válida para el círculo del tono.', 'warning');
          return;
        }
        if (swatchPreviewUrl) URL.revokeObjectURL(swatchPreviewUrl);
        swatchPreviewUrl = file ? URL.createObjectURL(file) : '';
        swatchLabel.textContent = file
          ? `${file.name}. La imagen anterior se conservará en el historial.`
          : SWATCH_HINT;
        refreshSwatchPreview();
      });
      row.querySelectorAll('[data-variant-move]').forEach(btn => btn.addEventListener('click', () => {
        const delta = Number(btn.dataset.variantMove);
        if (delta < 0 && row.previousElementSibling) list.insertBefore(row, row.previousElementSibling);
        else if (delta > 0 && row.nextElementSibling) list.insertBefore(row.nextElementSibling, row);
        refreshToolbarAndIndices();
      }));
      get('[data-duplicate-variant]').addEventListener('click', () => {
        const current = readRow(row, row._getGalleryEntries?.() || [], row.variantOriginal?.swatchImage || '');
        const clone = add({ ...current, name: current.name ? `${current.name} (copia)` : '', sku: '' }, { collapsed: false, focus: true });
        if (row.nextElementSibling) list.insertBefore(clone, row.nextElementSibling);
        refreshToolbarAndIndices();
      });
      row.addEventListener('dragstart', e => {
        if (e.target.closest('.variant-gallery-preview')) return;
        if (e.target.closest('input, button, .variant-photo-drop, details')) { e.preventDefault(); return; }
        row.classList.add('is-dragging');
      });
      row.addEventListener('dragend', () => { row.classList.remove('is-dragging'); refreshToolbarAndIndices(); });
      row.addEventListener('dragover', event => {
        if (event.dataTransfer?.types?.includes('Files')) return;
        event.preventDefault();
        const dragging = list.querySelector('.is-dragging');
        if (dragging && dragging !== row) list.insertBefore(dragging, row);
      });
      row._getGalleryEntries = () => galleryItems
        .filter(item => item.kind === 'saved')
        .map(item => item.reference);
      row._getGalleryItems = () => galleryItems;
      row._isGalleryOrderChanged = () => galleryOrderChanged;
      function dispose() {
        galleryItems.filter(item => item.kind === 'pending').forEach(item => URL.revokeObjectURL(item.previewUrl));
        if (swatchPreviewUrl) URL.revokeObjectURL(swatchPreviewUrl);
      }
      row.disposeVariantPreviews = dispose;
      get('[data-remove-variant]').addEventListener('click', () => { dispose(); row.remove(); refreshToolbarAndIndices(); });
      list.appendChild(row);
      setCollapsed(Boolean(options.collapsed));
      renderGallery();
      if (options.focus) nameInput.focus();
      return row;
    }

    const syncVisibility = () => {
      list.parentElement.classList.toggle('hidden', !checkbox.checked);
      if (checkbox.checked && !list.children.length) add({}, { collapsed: false });
      refreshToolbarAndIndices();
    };
    checkbox.addEventListener('change', syncVisibility);
    addButton.addEventListener('click', () => add({}, { collapsed: false, focus: true }));
    syncVisibility();

    function readRow(row, images, swatchImage) {
      const find = selector => row.querySelector(selector)?.value ?? '';
      const original = row.variantOriginal || {};
      const swatchImageHistory = uniqueImageReferences([
        ...imageReferences(original.swatchImageHistory),
        ...(original.swatchImageReference && imageUrl(original.swatchImageReference) !== swatchImage ? [original.swatchImageReference] : []),
        ...(original.swatchImage && original.swatchImage !== swatchImage ? [original.swatchImage] : [])
      ]);
      const hex = find('[data-variant-hex]');
      const hasHex = !(original.hasHex === false && hex === original.hex) && /^#?[0-9a-f]{6}$/i.test(hex);
      const result = normalizeVariant({ ...original, _sourceVariantName: original.name || '',
        name: find('[data-variant-name]'), hex, hasHex,
        swatchImage, swatchImageHistory, image: imageUrl(images[0]) || find('[data-variant-image]'),
        images, price: find('[data-variant-price]'), sku: find('[data-variant-sku]'), stock: find('[data-variant-stock]') });
      // El estado del orden vive en cada fila (antes se leía fuera de su alcance y fallaba al guardar).
      result._galleryOrderChanged = Boolean(row._isGalleryOrderChanged?.());
      return result;
    }
    return {
      add,
      collect() {
        if (!checkbox.checked) return [];
        return [...list.querySelectorAll('.variant-editor-row')].map(row => readRow(row,
          row._getGalleryEntries?.() || [], row.variantOriginal?.swatchImage || '')).filter(item => item.name);
      },
      async collectAsync(uploadFile) {
        if (!checkbox.checked) return [];
        const rows = [...list.querySelectorAll('.variant-editor-row')];
        return (await Promise.all(rows.map(async row => {
          const variantName = (row.querySelector('[data-variant-name]')?.value || '').trim();
          const swatchFile = row.querySelector('[data-variant-swatch-file]').files?.[0];
          const galleryItems = row._getGalleryItems?.() || [];
          const images = uniqueImageReferences(await Promise.all(galleryItems.map(async item => {
            if (item.kind === 'saved') return item.reference;
            if (!item.uploadedUrl) item.uploadedUrl = await uploadFile(item.file, 'variant-products', { variantName });
            return item.uploadedUrl;
          })));
          const oldSwatchImage = row.variantOriginal?.swatchImage || '';
          const swatchImage = swatchFile && uploadFile ? await uploadFile(swatchFile, 'variant-swatches', { variantName }) : oldSwatchImage;
          // Never store object URLs or base64 previews in Firestore.
          return readRow(row, images, swatchImage);
        }))).filter(item => item.name);
      },
      set(values) {
        [...list.querySelectorAll('.variant-editor-row')].forEach(row => row.disposeVariantPreviews?.());
        const variants = window.normalizeProductVariants(values);
        list.replaceChildren(); checkbox.checked = variants.length > 0;
        searchEl.value = '';
        const collapseByDefault = variants.length >= 4;
        variants.forEach(item => add(item, { collapsed: collapseByDefault }));
        syncVisibility();
      },
      reset() {
        [...list.querySelectorAll('.variant-editor-row')].forEach(row => row.disposeVariantPreviews?.());
        list.replaceChildren(); checkbox.checked = false;
        searchEl.value = '';
        batchTextPanel.hidden = true;
        syncVisibility();
      }
    };
  };
})();
