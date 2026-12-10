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

  window.createProductVariantEditor = function ({ checkboxId, listId, addButtonId }) {
    const checkbox = document.getElementById(checkboxId);
    const list = document.getElementById(listId);
    const addButton = document.getElementById(addButtonId);
    if (!checkbox || !list || !addButton) return null;
    let nextId = 0;

    function add(value = {}) {
      const variant = normalizeVariant(value);
      const id = `tone-photo-${++nextId}`;
      const row = document.createElement('section');
      row.className = 'variant-editor-row';
      row.draggable = true;
      row.innerHTML = `
        <div class="variant-editor-top">
          <span class="variant-drag-handle" title="Arrastra para ordenar"><i class="fa-solid fa-grip-vertical" aria-hidden="true"></i><span>Arrastrar para ordenar</span></span>
          <span data-variant-preview class="variant-color-dot" aria-label="Vista previa del tono"></span>
          <button data-remove-variant type="button" class="variant-delete" aria-label="Eliminar tono"><i class="fa-solid fa-trash-can" aria-hidden="true"></i><span>Eliminar tono</span></button>
        </div>
        <div class="variant-editor-main">
          <div class="variant-editor-identity">
            <label class="variant-field">Nombre del tono o modelo<input data-variant-name type="text" placeholder="Ej.: Rosa nude" autocomplete="off"></label>
            <div class="variant-field variant-tone-color-field">
              <span>Círculo del tono (opcional)</span>
              <div class="variant-tone-color-controls">
                <input data-variant-hex type="color" title="Elegir color si no subes una foto" aria-label="Elegir color del tono">
                <button type="button" data-variant-upload-swatch class="variant-swatch-upload"><i class="fa-regular fa-image" aria-hidden="true"></i> Subir imagen del tono</button>
                <input data-variant-swatch-file type="file" accept="image/*" class="variant-file-input" aria-label="Subir imagen del círculo del tono">
              </div>
              <span data-variant-swatch-label class="variant-swatch-label">${SWATCH_HINT}</span>
            </div>
          </div>
          <div class="variant-editor-photo-area">
            <label class="variant-photo-label" for="${id}">Foto del tono o modelo (también se muestra en el círculo)</label>
            <div class="variant-photo-drop" data-variant-drop tabindex="0" role="button" aria-label="Seleccionar o arrastrar varias fotografías del tono">
              <div class="variant-photo-actions">
                <span class="variant-photo-primary"><i class="fa-solid fa-cloud-arrow-up" aria-hidden="true"></i> Agregar fotografías</span>
                <span class="variant-photo-hint">Selecciona varias o arrástralas aquí. Las nuevas se agregan sin reemplazar las existentes.</span>
                <span data-variant-file-label class="variant-file-label"></span>
              </div>
            </div>
            <input id="${id}" data-variant-product-file type="file" accept="image/*" multiple class="variant-file-input" aria-label="Agregar fotografías a la galería de este tono">
            <div class="variant-url-add">
              <input data-variant-url type="url" inputmode="url" placeholder="O pega el enlace HTTPS de la foto" aria-label="Enlace HTTPS de la fotografía del tono" autocomplete="off">
              <button data-variant-url-add type="button"><i class="fa-regular fa-image" aria-hidden="true"></i> Agregar enlace</button>
            </div>
            <input data-variant-image type="hidden" aria-hidden="true">
            <p data-variant-gallery-count class="variant-gallery-count" aria-live="polite"></p>
            <div data-variant-product-preview class="variant-gallery-preview" aria-label="Vista previa de la galería del tono"></div>
            <p class="variant-photo-hint">Las fotografías anteriores se conservan. Puedes seleccionar varias o agregarlas después.</p>
            <p data-variant-warning class="variant-photo-warning">Este tono utilizará la galería general mientras no tenga fotografías propias.</p>
            <p data-variant-unresolved class="variant-photo-warning" hidden>Hay referencias fotográficas antiguas que no se pudieron identificar; se conservarán sin cambios al guardar.</p>
          </div>
        </div>
        <details class="variant-editor-extra"><summary><i class="fa-solid fa-sliders" aria-hidden="true"></i> Opcional (normalmente no hace falta): precio, stock y código propios del tono</summary>
          <p class="variant-photo-hint">Si los dejas vacíos, el tono usa el precio base y el stock general del producto.</p>
          <div class="variant-extra-fields">
            <label class="variant-field">Precio opcional ($)<input data-variant-price type="number" min="0" step="0.01" placeholder="Usar precio base"></label>
            <label class="variant-field">SKU del tono<input data-variant-sku type="text" placeholder="Ej.: LAB-NUDE-01"></label>
            <label class="variant-field">Stock del tono<input data-variant-stock type="number" min="0" step="1" placeholder="Usar stock general"></label>
            <label class="variant-field variant-stock-status"><input data-variant-sold-out type="checkbox"> Marcar esta variante como agotada</label>
          </div>
        </details>`;
      const get = selector => row.querySelector(selector);
      row.variantOriginal = variant;
      get('[data-variant-name]').value = variant.name;
      get('[data-variant-hex]').value = variant.hex;
      get('[data-variant-image]').value = variant.image;
      get('[data-variant-price]').value = variant.price ?? '';
      get('[data-variant-sku]').value = variant.sku;
      get('[data-variant-stock]').value = variant.stock ?? '';
      get('[data-variant-sold-out]').checked = variant.stock === 0;
      get('[data-variant-stock]').disabled = variant.stock === 0;
      get('[data-variant-stock]').closest('details').open = variant.stock !== null;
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
          img.alt = `Fotografía ${position + 1} del tono ${variant.name}`;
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
          ? `${savedCount} fotografías guardadas · ${pendingCount} nuevas pendientes`
          : `${savedCount} fotografía${savedCount === 1 ? '' : 's'} guardada${savedCount === 1 ? '' : 's'}`;
        get('[data-variant-warning]').classList.toggle('hidden', Boolean(galleryItems.length));
        get('[data-variant-file-label]').textContent = pendingCount
          ? `${pendingCount} fotografía(s) nuevas listas para agregar`
          : '';
        refreshSwatchPreview();
      }
      // Enlace pegado: solo direcciones HTTPS públicas; se guarda tal cual, sin subirlo de nuevo.
      const urlInput = get('[data-variant-url]');
      function addPastedUrl() {
        const raw = urlInput.value.trim();
        if (!raw) return;
        const url = safeImageUrl(raw);
        if (!url || !url.startsWith('https://')) {
          alert('Pega un enlace de imagen que empiece por https://');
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
      });
      stockInput.addEventListener('input', () => {
        soldOutInput.checked = stockInput.value !== '' && Number(stockInput.value) === 0;
        stockInput.disabled = soldOutInput.checked;
      });
      function addFiles(files) {
        [...files].forEach(file => {
          if (!file.type.startsWith('image/')) {
            alert(`El archivo ${file.name} no es una imagen y no se agregó.`);
            return;
          }
          galleryItems.push({kind: 'pending', file, previewUrl: URL.createObjectURL(file)});
        });
        renderGallery();
      }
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
          alert('Selecciona una imagen válida para el círculo del tono.');
          return;
        }
        if (swatchPreviewUrl) URL.revokeObjectURL(swatchPreviewUrl);
        swatchPreviewUrl = file ? URL.createObjectURL(file) : '';
        swatchLabel.textContent = file
          ? `${file.name}. La imagen anterior se conservará en el historial.`
          : SWATCH_HINT;
        refreshSwatchPreview();
      });
      refreshSwatchPreview();
      renderGallery();
      row.addEventListener('dragstart', e => {
        if (e.target.closest('.variant-gallery-preview')) return;
        if (e.target.closest('input, button, .variant-photo-drop')) { e.preventDefault(); return; }
        row.classList.add('is-dragging');
      });
      row.addEventListener('dragend', () => row.classList.remove('is-dragging'));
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
      get('[data-remove-variant]').addEventListener('click', () => { dispose(); row.remove(); });
      list.appendChild(row);
      renderGallery();
      return row;
    }

    const syncVisibility = () => {
      list.parentElement.classList.toggle('hidden', !checkbox.checked);
      if (checkbox.checked && !list.children.length) add();
    };
    checkbox.addEventListener('change', syncVisibility);
    addButton.addEventListener('click', () => add());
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
          const swatchFile = row.querySelector('[data-variant-swatch-file]').files?.[0];
          const galleryItems = row._getGalleryItems?.() || [];
          const images = uniqueImageReferences(await Promise.all(galleryItems.map(async item => {
            if (item.kind === 'saved') return item.reference;
            if (!item.uploadedUrl) item.uploadedUrl = await uploadFile(item.file, 'variant-products');
            return item.uploadedUrl;
          })));
          const oldSwatchImage = row.variantOriginal?.swatchImage || '';
          const swatchImage = swatchFile && uploadFile ? await uploadFile(swatchFile, 'variant-swatches') : oldSwatchImage;
          // Never store object URLs or base64 previews in Firestore.
          return readRow(row, images, swatchImage);
        }))).filter(item => item.name);
      },
      set(values) {
        [...list.querySelectorAll('.variant-editor-row')].forEach(row => row.disposeVariantPreviews?.());
        const variants = window.normalizeProductVariants(values);
        list.replaceChildren(); checkbox.checked = variants.length > 0;
        variants.forEach(add); syncVisibility();
      },
      reset() {
        [...list.querySelectorAll('.variant-editor-row')].forEach(row => row.disposeVariantPreviews?.());
        list.replaceChildren(); checkbox.checked = false; syncVisibility();
      }
    };
  };
})();
