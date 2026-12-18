/* Bulk photo selection, matching, review, and storage. No spreadsheet input is used here. */
(function (global) {
  'use strict';

  const MAX_FILE_SIZE = 8 * 1024 * 1024;
  const PAGE_SIZE = 40;
  const UPLOAD_CONCURRENCY = 3;
  const ALLOWED_TYPES = new Map([
    ['webp', 'image/webp'],
    ['jpg', 'image/jpeg'],
    ['jpeg', 'image/jpeg'],
    ['png', 'image/png']
  ]);
  const normalizeCode = value => String(value == null ? '' : value).trim().toUpperCase();
  const unique = values => [...new Set(values)];

  function normalizeFilename(filename) {
    return String(filename || '').replace(/\\/g, '/').split('/').pop().trim();
  }

  function parseFilename(filename) {
    const basename = normalizeFilename(filename);
    const dot = basename.lastIndexOf('.');
    const stem = (dot > 0 ? basename.slice(0, dot) : basename).trim();
    const suffix = stem.match(/^(.*)_([0-9]+)$/);
    return {
      filename: basename,
      stem,
      exactCode: normalizeCode(stem),
      baseCode: suffix ? normalizeCode(suffix[1]) : '',
      order: suffix ? Number(suffix[2]) : 0,
      hasNumericSuffix: Boolean(suffix)
    };
  }

  function normalizeProductCodes(product) {
    return unique([product.code, product.productCode, product.sku, product.id]
      .map(normalizeCode).filter(Boolean));
  }

  function buildProductIndex(products) {
    const index = new Map();
    for (const product of products || []) {
      if (!product || !product.id) continue;
      for (const code of normalizeProductCodes(product)) {
        if (!index.has(code)) index.set(code, []);
        if (!index.get(code).some(candidate => candidate.id === product.id)) index.get(code).push(product);
      }
    }
    return index;
  }

  function resolveProductMatch(parsedFilename, index) {
    const exact = index.get(normalizeCode(parsedFilename.exactCode)) || [];
    if (exact.length) return { candidates: exact, matchCode: parsedFilename.exactCode, source: 'exact' };
    if (parsedFilename.hasNumericSuffix && parsedFilename.baseCode) {
      const base = index.get(normalizeCode(parsedFilename.baseCode)) || [];
      if (base.length) return { candidates: base, matchCode: parsedFilename.baseCode, source: 'suffix' };
    }
    return { candidates: [], matchCode: '', source: 'none' };
  }

  function sortPhotoRecords(records) {
    return [...records].sort((a, b) =>
      normalizeCode(a.product?.code || a.codeValue).localeCompare(normalizeCode(b.product?.code || b.codeValue)) ||
      a.order - b.order ||
      String(a.file?.name || '').localeCompare(String(b.file?.name || ''), undefined, { numeric: true, sensitivity: 'base' })
    );
  }

  async function hashFile(file) {
    const cryptoApi = global.crypto;
    if (!cryptoApi?.subtle || typeof file?.arrayBuffer !== 'function') {
      throw new Error('Este navegador no permite identificar fotografías mediante SHA-256.');
    }
    const digest = await cryptoApi.subtle.digest('SHA-256', await file.arrayBuffer());
    return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  }

  function isSupportedImage(file) {
    const name = normalizeFilename(file?.name);
    const extension = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';
    const expectedType = ALLOWED_TYPES.get(extension);
    if (!expectedType) return false;
    const type = String(file.type || '').toLowerCase();
    return !type || type === expectedType || type === 'application/octet-stream' ||
      (extension === 'jpg' && type === 'image/pjpeg');
  }

  function assetFrom(value, deps) {
    const url = typeof value === 'string' ? value : String(value?.url || value?.secure_url || '');
    if (!url || !deps.isValidImageUrl(url)) return null;
    const publicId = typeof value === 'object' && typeof value.public_id === 'string'
      ? value.public_id.trim()
      : '';
    const hash = typeof value === 'object' && /^[a-f0-9]{64}$/i.test(String(value.content_hash || ''))
      ? String(value.content_hash).toLowerCase()
      : '';
    return {
      url,
      public_id: publicId || deps.getCloudinaryPublicId?.(url) || '',
      content_hash: hash
    };
  }

  function assetKey(assetOrUrl, deps) {
    const asset = assetFrom(assetOrUrl, deps);
    if (!asset) return '';
    return asset.public_id ? `cloudinary:${asset.public_id}` : `url:${asset.url}`;
  }

  function uniqueImageUrls(urls, deps) {
    const valid = (urls || []).filter(url => typeof url === 'string' && deps.isValidImageUrl(url));
    const cleaned = deps.getCatalogImageUrls({ images: valid }, deps.isValidImageUrl, url => url);
    const seen = new Set();
    return cleaned.filter(url => {
      const key = assetKey(url, deps);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function imageUrlsForProduct(data, deps) {
    const topLevelReferences = [
      data.images,
      data.image,
      data.imageUrl,
      data.imageURL,
      data.photos,
      data.gallery,
      data.fotos,
      data.imagen,
      data.imagenes,
      data.imageSources,
      ...(Array.isArray(data.imageAssets) ? data.imageAssets.map(asset => asset?.url) : [])
    ];
    return uniqueImageUrls(
      deps.getCatalogImageUrls({ images: topLevelReferences }, deps.isValidImageUrl, url => url),
      deps
    );
  }

  function imageAssetsForUrls(urls, sources, deps) {
    const sourceAssets = (sources || []).map(value => assetFrom(value, deps)).filter(Boolean);
    const byKey = new Map();
    for (const asset of sourceAssets) {
      const key = assetKey(asset, deps);
      if (key && !byKey.has(key)) byKey.set(key, asset);
    }
    return urls.map(url => {
      const key = assetKey(url, deps);
      const source = byKey.get(key);
      const parsed = assetFrom(url, deps);
      return {
        url,
        public_id: source?.public_id || parsed?.public_id || '',
        content_hash: source?.content_hash || ''
      };
    });
  }

  function productMatchesEntries(data, productId, entries) {
    const currentCodes = new Set(normalizeProductCodes({ ...data, id: productId }));
    return entries.every(entry => {
      if (entry.product.id !== productId) return false;
      if (entry.manualProductId === productId) return true;
      return currentCodes.has(normalizeCode(entry.matchCode || entry.codeValue));
    });
  }

  function buildProductScopedHashKey(productId, hash) {
    const pid = String(productId || '').trim();
    const digest = String(hash || '').trim().toLowerCase();
    return pid && digest ? `${pid}:${digest}` : '';
  }

  function runWithConcurrency(items, limit, callback) {
    let cursor = 0;
    const count = Math.min(Math.max(1, limit), items.length);
    return Promise.all(Array.from({ length: count }, async () => {
      while (cursor < items.length) {
        const index = cursor++;
        await callback(items[index], index);
      }
    }));
  }

  global.initializeBulkPhotoImport = function initializeBulkPhotoImport(deps) {
    const byId = id => document.getElementById(id);
    const inputFolder = byId('bulkPhotoFolder');
    const inputFiles = byId('bulkPhotoFiles');
    const dropZone = byId('bulkPhotoDropZone');
    const preview = byId('bulkPhotoPreview');
    const productOptions = byId('bulkPhotoProductOptions');
    const status = byId('bulkPhotoStatus');
    const analyzeButton = byId('bulkPhotoAnalyze');
    const resetButton = byId('bulkPhotoReset');
    const selectAllButton = byId('bulkPhotoSelectAll');
    const saveButton = byId('bulkPhotoSave');
    const confirmInput = byId('bulkPhotoConfirm');
    const modeInput = byId('bulkPhotoMode');
    const progressLabel = byId('bulkPhotoProgress');
    const progressBar = byId('bulkPhotoProgressBar');
    const pagination = byId('bulkPhotoPagination');
    if (!inputFolder || !inputFiles || !dropZone || !preview) return;

    let pendingFiles = [];
    let analyzedFiles = new Set();
    let records = [];
    let page = 0;
    let busy = false;
    let previewUrls = [];
    const sessionAssetsByHash = new Map();
    let allProducts = [];
    let productIndex = new Map();
    let productChoiceMap = new Map();
    let existingAssetsByHash = new Map();
    let cancelRequested = false;
    const stopButton = document.createElement('button');
    stopButton.type = 'button';
    stopButton.id = 'bulkPhotoStop';
    stopButton.hidden = true;
    stopButton.className = 'rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-sm font-bold text-red-700';
    stopButton.textContent = 'Detener subida';
    stopButton.addEventListener('click', () => {
      cancelRequested = true;
      stopButton.disabled = true;
      stopButton.textContent = 'Deteniendo…';
    });

    const setStatus = message => { status.textContent = message; };
    const setProgress = (complete, total, message) => {
      const percentage = total ? Math.min(100, Math.round(complete * 100 / total)) : 0;
      progressBar.style.width = `${percentage}%`;
      progressBar.setAttribute('aria-valuenow', String(percentage));
      progressLabel.textContent = message || '';
    };
    const requireAdmin = () => {
      if (!deps.requireAdmin()) {
        setStatus('Inicia sesión con una cuenta administradora para analizar o guardar fotografías.');
        return false;
      }
      return true;
    };
    const getPrimaryCode = product =>
      String(product.code || product.productCode || product.sku || product.id || '').trim();
    const productLabel = product =>
      `${getPrimaryCode(product)} — ${String(product.name || 'Producto sin nombre')} [${product.id}]`;

    function releasePreviews() {
      for (const url of previewUrls) URL.revokeObjectURL(url);
      previewUrls = [];
    }

    function buildExistingHashIndex() {
      // Deduplicación estrictamente acotada al mismo producto: nunca reutilizar activos de otros artículos.
      const byProductHash = new Map();
      for (const product of deps.getProducts() || []) {
        if (!product?.id) continue;
        for (const rawAsset of Array.isArray(product.imageAssets) ? product.imageAssets : []) {
          const asset = assetFrom(rawAsset, deps);
          const scopedKey = buildProductScopedHashKey(product.id, asset?.content_hash);
          if (scopedKey && !byProductHash.has(scopedKey)) byProductHash.set(scopedKey, asset);
        }
      }
      existingAssetsByHash = byProductHash;
    }

    function matchRecord(record) {
      if (record.manualProductId) {
        const manuallySelected = allProducts.find(product => product.id === record.manualProductId);
        if (manuallySelected) {
          record.product = manuallySelected;
          record.matchCode = getPrimaryCode(manuallySelected);
          record.matchSource = 'manual';
          record.candidates = [manuallySelected];
          return;
        }
        record.manualProductId = '';
      }
      const parsed = parseFilename(record.codeValue);
      const match = resolveProductMatch(parsed, productIndex);
      record.candidates = match.candidates;
      record.matchCode = match.matchCode;
      record.matchSource = match.source;
      record.product = match.candidates.length === 1 ? match.candidates[0] : null;
    }

    function refreshMatches() {
      allProducts = (deps.getProducts() || []).filter(product => product && product.id);
      productIndex = buildProductIndex(allProducts);
      for (const record of records) {
        matchRecord(record);
        if (!record.error && !record.hash) record.error = 'No se pudo identificar el archivo.';
        record.valid = Boolean(record.product && record.hash && !record.error);
        if (!record.valid || record.completed) record.selected = false;
      }
    }

    function refreshDuplicateFlags() {
      const groups = new Map();
      for (const record of records) {
        record.duplicate = false;
        record.duplicateReason = '';
        const scopedKey = record.product?.id && record.hash
          ? buildProductScopedHashKey(record.product.id, record.hash)
          : '';
        record.knownAsset = scopedKey
          ? existingAssetsByHash.get(scopedKey) || sessionAssetsByHash.get(scopedKey) || null
          : null;
        if (!scopedKey) continue;
        if (!groups.has(scopedKey)) groups.set(scopedKey, []);
        groups.get(scopedKey).push(record);
      }
      for (const [scopedKey, group] of groups) {
        if (existingAssetsByHash.has(scopedKey) || sessionAssetsByHash.has(scopedKey)) {
          for (const record of group) {
            record.duplicate = true;
            record.duplicateReason = 'El contenido ya existe en este mismo producto.';
          }
        } else if (group.length > 1) {
          for (const record of group) {
            record.duplicate = true;
            record.duplicateReason = 'Mismo contenido SHA-256 seleccionado más de una vez para este producto.';
          }
        }
      }
    }

    function updateCounters() {
      const identified = records.filter(record => record.product).length;
      const duplicates = records.filter(record => record.duplicate).length;
      const products = new Set(records.filter(record => record.product).map(record => record.product.id));
      byId('bulkPhotoCountSelected').textContent = String(pendingFiles.length);
      byId('bulkPhotoCountIdentified').textContent = String(identified);
      byId('bulkPhotoCountUnmatched').textContent = String(records.length - identified);
      byId('bulkPhotoCountDuplicates').textContent = String(duplicates);
      byId('bulkPhotoCountProducts').textContent = String(products.size);
    }

    function updateProductOptions() {
      productChoiceMap = new Map();
      productOptions.replaceChildren();
      for (const product of allProducts) {
        const value = productLabel(product);
        productChoiceMap.set(value, product);
        const option = document.createElement('option');
        option.value = value;
        productOptions.appendChild(option);
      }
    }

    function setSaveAvailability() {
      const hasSelection = records.some(record => record.valid && record.selected && !record.completed);
      saveButton.disabled = busy || !confirmInput.checked || !hasSelection;
    }

    function render() {
      releasePreviews();
      refreshMatches();
      refreshDuplicateFlags();
      updateCounters();
      updateProductOptions();
      preview.replaceChildren();
      const visibleRecords = sortPhotoRecords(records);
      const pageCount = Math.ceil(visibleRecords.length / PAGE_SIZE);
      page = Math.max(0, Math.min(page, Math.max(0, pageCount - 1)));
      const pageRecords = visibleRecords.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

      if (!records.length) {
        const empty = document.createElement('p');
        empty.className = 'bulk-photo-empty';
        empty.textContent = 'Selecciona una carpeta o fotografías para comenzar.';
        preview.appendChild(empty);
      }

      for (const record of pageRecords) {
        const card = document.createElement('article');
        card.className = 'bulk-photo-card';
        card.dataset.state = record.completed ? 'done' : record.error || !record.product ? 'error' : 'ready';

        const top = document.createElement('div');
        top.className = 'bulk-photo-card-top';
        const selection = document.createElement('label');
        selection.className = 'bulk-photo-check';
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = Boolean(record.selected && !record.completed);
        checkbox.disabled = busy || !record.valid || record.completed;
        checkbox.setAttribute('aria-label', `Seleccionar ${record.file.name}`);
        checkbox.addEventListener('change', () => {
          record.selected = checkbox.checked;
          confirmInput.checked = false;
          render();
        });
        selection.append(checkbox, document.createTextNode(record.completed ? 'Guardada' : 'Incluir'));
        const badge = document.createElement('span');
        badge.className = `bulk-photo-badge ${record.completed ? 'is-done' : record.error || !record.product ? 'is-error' : 'is-ready'}`;
        badge.textContent = record.completed
          ? 'Guardada'
          : record.error
            ? record.error
            : record.candidates.length > 1
              ? 'Coincidencia ambigua'
              : record.matchSource === 'suffix'
                ? 'Código base'
                : record.matchSource === 'manual'
                  ? 'Asignación manual'
                  : 'Coincidencia exacta';
        top.append(selection, badge);
        card.appendChild(top);

        const content = document.createElement('div');
        content.className = 'bulk-photo-card-content';
        const imageFrame = document.createElement('div');
        imageFrame.className = 'bulk-photo-image-frame';
        if (record.hash && record.file.size <= MAX_FILE_SIZE && typeof URL.createObjectURL === 'function') {
          const image = document.createElement('img');
          const objectUrl = URL.createObjectURL(record.file);
          previewUrls.push(objectUrl);
          image.src = objectUrl;
          image.alt = `Vista previa: ${record.file.name}`;
          image.loading = 'lazy';
          imageFrame.appendChild(image);
        } else {
          const placeholder = document.createElement('span');
          placeholder.textContent = 'Sin vista previa';
          imageFrame.appendChild(placeholder);
        }

        const details = document.createElement('div');
        details.className = 'bulk-photo-card-details';
        const filename = document.createElement('strong');
        filename.className = 'bulk-photo-filename';
        filename.textContent = record.file.name;
        const fileSize = document.createElement('small');
        fileSize.textContent = record.file.size < 1024 * 1024
          ? `${Math.max(1, Math.round(record.file.size / 1024))} KB`
          : `${(record.file.size / (1024 * 1024)).toFixed(2)} MB`;
        details.append(filename, fileSize);

        const codeLabel = document.createElement('label');
        codeLabel.className = 'bulk-photo-field';
        codeLabel.appendChild(document.createTextNode('Código de producto'));
        const codeInput = document.createElement('input');
        codeInput.type = 'text';
        codeInput.value = record.codeValue;
        codeInput.maxLength = 120;
        codeInput.disabled = busy || record.completed;
        codeInput.addEventListener('change', () => {
          record.codeValue = codeInput.value.trim();
          record.manualProductId = '';
          record.error = '';
          matchRecord(record);
          record.valid = Boolean(record.product && record.hash);
          if (!record.valid) record.selected = false;
          confirmInput.checked = false;
          render();
        });
        codeLabel.appendChild(codeInput);
        details.appendChild(codeLabel);

        const productLabelNode = document.createElement('label');
        productLabelNode.className = 'bulk-photo-field';
        productLabelNode.appendChild(document.createTextNode('Producto asignado'));
        const productInput = document.createElement('input');
        productInput.type = 'text';
        productInput.setAttribute('list', 'bulkPhotoProductOptions');
        productInput.placeholder = 'Buscar código o nombre para corregir';
        productInput.value = record.product ? productLabel(record.product) : '';
        productInput.disabled = busy || record.completed;
        productInput.addEventListener('change', () => {
          const choice = productChoiceMap.get(productInput.value.trim());
          if (choice) {
            record.manualProductId = choice.id;
            record.codeValue = getPrimaryCode(choice);
            record.error = '';
          } else {
            record.manualProductId = '';
            record.codeValue = productInput.value.trim() || record.codeValue;
            record.error = '';
          }
          matchRecord(record);
          record.valid = Boolean(record.product && record.hash);
          if (!record.valid) record.selected = false;
          confirmInput.checked = false;
          render();
        });
        productLabelNode.appendChild(productInput);
        const productName = document.createElement('small');
        productName.className = 'bulk-photo-assignment';
        productName.textContent = record.product
          ? `${record.product.name || 'Producto'} · ${getPrimaryCode(record.product)}`
          : record.candidates.length > 1
            ? `${record.candidates.length} productos posibles; elige una asignación manual.`
            : 'No se encontró un producto. Corrige el código o asígnalo manualmente.';
        details.append(productLabelNode, productName);

        if (record.duplicate) {
          const duplicate = document.createElement('small');
          duplicate.className = 'bulk-photo-duplicate';
          duplicate.textContent = `Duplicada por contenido: ${record.duplicateReason}`;
          details.appendChild(duplicate);
        }
        if (record.uploadError) {
          const uploadError = document.createElement('small');
          uploadError.className = 'bulk-photo-error';
          uploadError.textContent = `Error de carga: ${record.uploadError}`;
          details.appendChild(uploadError);
        }
        if (record.saveError) {
          const saveError = document.createElement('small');
          saveError.className = 'bulk-photo-error';
          saveError.textContent = `Error de guardado: ${record.saveError}`;
          details.appendChild(saveError);
        }
        if (record.error && record.error !== 'No se pudo identificar el archivo.') {
          const fileError = document.createElement('small');
          fileError.className = 'bulk-photo-error';
          fileError.textContent = record.error;
          details.appendChild(fileError);
        }

        content.append(imageFrame, details);
        card.appendChild(content);
        preview.appendChild(card);
      }

      pagination.replaceChildren();
      if (pageCount > 1) {
        const previous = document.createElement('button');
        previous.type = 'button';
        previous.className = 'bulk-photo-outline';
        previous.textContent = 'Anterior';
        previous.disabled = busy || page === 0;
        previous.addEventListener('click', () => { page--; render(); });
        const indicator = document.createElement('span');
        indicator.textContent = `Página ${page + 1} de ${pageCount} · ${records.length} fotografías`;
        const next = document.createElement('button');
        next.type = 'button';
        next.className = 'bulk-photo-outline';
        next.textContent = 'Siguiente';
        next.disabled = busy || page >= pageCount - 1;
        next.addEventListener('click', () => { page++; render(); });
        pagination.append(previous, indicator, next);
      } else if (records.length) {
        const indicator = document.createElement('span');
        indicator.textContent = `${records.length} fotografías`;
        pagination.appendChild(indicator);
      }

      const validCount = records.filter(record => record.valid && !record.completed).length;
      confirmInput.disabled = busy || !validCount;
      selectAllButton.disabled = busy || !validCount;
      if (!validCount) confirmInput.checked = false;
      setSaveAvailability();
    }

    function addFiles(fileList) {
      if (busy) return;
      pendingFiles.push(...Array.from(fileList || []));
      updateCounters();
      if (pendingFiles.length > analyzedFiles.size) {
        analyzeButton.disabled = false;
        analyzeButton.textContent = records.length ? 'Analizar nuevas fotografías' : 'Analizar fotografías';
        setStatus(`${pendingFiles.length - analyzedFiles.size} archivo(s) pendiente(s) de análisis.`);
      }
    }

    async function analyzeFiles() {
      if (busy || !requireAdmin()) return;
      const toAnalyze = pendingFiles.filter(file => !analyzedFiles.has(file));
      if (!toAnalyze.length) {
        setStatus('Selecciona una carpeta o fotografías nuevas antes de analizar.');
        return;
      }
      busy = true;
      analyzeButton.disabled = true;
      resetButton.disabled = true;
      setStatus('Analizando nombres y comparando el contenido de las fotografías…');
      setProgress(0, toAnalyze.length, `Identificando 0 de ${toAnalyze.length} archivos`);
      let completed = false;
      try {
        buildExistingHashIndex();
        const index = buildProductIndex(deps.getProducts() || []);
        for (let position = 0; position < toAnalyze.length; position++) {
          const file = toAnalyze[position];
          analyzedFiles.add(file);
          const parsed = parseFilename(file.name);
          const record = {
            file,
            filename: parsed.filename,
            order: parsed.order,
            codeValue: parsed.baseCode || parsed.exactCode,
            hash: '',
            selected: true,
            completed: false,
            error: '',
            uploadError: '',
            saveError: '',
            asset: null,
            manualProductId: '',
            candidates: [],
            product: null,
            matchCode: '',
            matchSource: 'none'
          };
          if (!isSupportedImage(file)) {
            record.error = 'Formato no compatible. Usa WEBP, JPG, JPEG o PNG.';
          } else if (!Number.isFinite(file.size) || file.size <= 0) {
            record.error = 'El archivo está vacío o no se pudo leer.';
          } else if (file.size > MAX_FILE_SIZE) {
            record.error = 'Supera 8 MB; para mantener la calidad original no se comprimió.';
          } else {
            try {
              record.hash = await hashFile(file);
            } catch (error) {
              record.error = error.message || 'No se pudo calcular SHA-256.';
              console.error('[CARGA MASIVA DE FOTOGRAFÍAS] No se pudo calcular el hash:', error);
            }
          }
          const parsedMatch = resolveProductMatch(parsed, index);
          record.candidates = parsedMatch.candidates;
          record.matchCode = parsedMatch.matchCode;
          record.matchSource = parsedMatch.source;
          record.product = parsedMatch.candidates.length === 1 ? parsedMatch.candidates[0] : null;
          record.valid = Boolean(record.hash && record.product && !record.error);
          if (!record.product) record.selected = false;
          records.push(record);
          setProgress(position + 1, toAnalyze.length, `Identificando ${position + 1} de ${toAnalyze.length} archivos`);
        }
        completed = true;
      } catch (error) {
        console.error('[CARGA MASIVA DE FOTOGRAFÍAS] Falló el análisis:', error);
        setStatus(`No se pudo completar el análisis: ${error?.message || 'error inesperado'}. Puedes analizar los archivos pendientes otra vez.`);
      } finally {
        busy = false;
        resetButton.disabled = false;
        analyzeButton.disabled = pendingFiles.every(file => analyzedFiles.has(file));
        analyzeButton.textContent = 'Analizar fotografías';
        refreshMatches();
        refreshDuplicateFlags();
        render();
      }
      if (completed) {
        const identified = records.filter(record => record.product).length;
        const duplicates = records.filter(record => record.duplicate).length;
        setStatus(`Análisis listo: ${records.length} fotografías, ${identified} identificadas, ${records.length - identified} sin coincidencia y ${duplicates} duplicadas por contenido.`);
        setProgress(0, 0, 'Revisa las asignaciones antes de confirmar.');
      } else {
        setProgress(0, 0, 'Corrige el error y vuelve a analizar los archivos pendientes.');
      }
    }

    function getUploadGroups(selected) {
      // Cada producto recibe su propia subida independiente aunque dos productos distintos compartan nombre o bytes idénticos.
      const groups = new Map();
      for (const record of selected) {
        const scopedKey = buildProductScopedHashKey(record.product?.id, record.hash) ||
          `${record.product?.id || 'unassigned'}:${record.file?.name || ''}:${groups.size}`;
        if (!groups.has(scopedKey)) groups.set(scopedKey, []);
        groups.get(scopedKey).push(record);
      }
      const tasks = [];
      for (const [scopedKey, group] of groups) {
        const product = group[0].product;
        const reusable = existingAssetsByHash.get(scopedKey) || sessionAssetsByHash.get(scopedKey) ||
          group.find(record => record.asset)?.asset || null;
        if (reusable) {
          group.forEach(record => {
            record.asset = reusable;
            record.uploadError = '';
          });
        } else {
          tasks.push({
            scopedKey,
            hash: group[0].hash,
            product,
            productCode: getPrimaryCode(product),
            group,
            file: group[0].file
          });
        }
      }
      return tasks;
    }

    async function uploadHashGroup(task) {
      // Detener: las subidas en curso terminan; las pendientes no se inician y quedan marcadas para reintentar.
      if (cancelRequested) {
        for (const record of task.group) record.uploadError = 'Subida detenida por el administrador. Puedes volver a guardar para continuar.';
        return;
      }
      try {
        const response = await deps.uploadOriginalImageToCloudinary(task.file, 'products', {
          productCode: task.productCode
        });
        const asset = assetFrom(response, deps);
        if (!asset?.url || !asset.public_id) {
          throw new Error('Cloudinary no devolvió una URL y public_id válidos.');
        }
        asset.content_hash = task.hash;
        if (task.scopedKey) sessionAssetsByHash.set(task.scopedKey, asset);
        for (const record of task.group) {
          record.asset = asset;
          record.uploadError = '';
        }
      } catch (error) {
        const message = error?.message || 'Error desconocido al subir a Cloudinary.';
        for (const record of task.group) record.uploadError = message;
        console.error('[CARGA MASIVA DE FOTOGRAFÍAS] Error al subir:', message);
      }
    }

    function assertProductMatch(data, productId, entries) {
      if (!productMatchesEntries(data, productId, entries)) {
        throw new Error('El producto o su código cambió desde que revisaste las fotografías.');
      }
    }

    async function writeAppend(productId, entries) {
      await deps.runTransaction(deps.db, async transaction => {
        const reference = deps.doc(deps.db, 'products', productId);
        const snapshot = await transaction.get(reference);
        if (!snapshot.exists()) throw new Error('El producto ya no existe.');
        const data = snapshot.data();
        assertProductMatch(data, productId, entries);
        const currentImages = imageUrlsForProduct(data, deps);
        const images = uniqueImageUrls([...currentImages, ...entries.map(entry => entry.asset.url)], deps);
        const sourceAssets = [
          ...(Array.isArray(data.imageAssets) ? data.imageAssets : []),
          ...entries.map(entry => entry.asset)
        ];
        transaction.update(reference, {
          images,
          image: images[0] || '',
          imageAssets: imageAssetsForUrls(images, sourceAssets, deps),
          updatedAt: new Date().toISOString()
        });
      });
    }

    async function writeReplace(productId, entries) {
      const desiredAssets = [];
      const desiredKeys = new Set();
      for (const entry of entries) {
        const key = assetKey(entry.asset, deps);
        if (!key || desiredKeys.has(key)) continue;
        desiredKeys.add(key);
        desiredAssets.push(entry.asset);
      }
      const desiredImages = uniqueImageUrls(desiredAssets.map(asset => asset.url), deps);
      const stage = await deps.runTransaction(deps.db, async transaction => {
        const reference = deps.doc(deps.db, 'products', productId);
        const snapshot = await transaction.get(reference);
        if (!snapshot.exists()) throw new Error('El producto ya no existe.');
        const data = snapshot.data();
        assertProductMatch(data, productId, entries);
        const oldImages = imageUrlsForProduct(data, deps);
        const stagedImages = uniqueImageUrls([...oldImages, ...desiredImages], deps);
        const sources = [
          ...(Array.isArray(data.imageAssets) ? data.imageAssets : []),
          ...desiredAssets
        ];
        transaction.update(reference, {
          images: stagedImages,
          image: stagedImages[0] || '',
          imageAssets: imageAssetsForUrls(stagedImages, sources, deps),
          updatedAt: new Date().toISOString()
        });
        const obsolete = oldImages
          .filter(url => deps.getCloudinaryPublicId?.(url))
          .filter(url => !desiredKeys.has(assetKey(url, deps)));
        return { stagedKeys: new Set(stagedImages.map(url => assetKey(url, deps))), obsolete };
      });

      for (const imageUrl of stage.obsolete) {
        if (!deps.deleteImagePermanently) {
          throw new Error('No está disponible el Worker seguro para eliminar las fotografías anteriores.');
        }
        await deps.deleteImagePermanently(productId, imageUrl);
      }

      await deps.runTransaction(deps.db, async transaction => {
        const reference = deps.doc(deps.db, 'products', productId);
        const snapshot = await transaction.get(reference);
        if (!snapshot.exists()) throw new Error('El producto ya no existe.');
        const data = snapshot.data();
        assertProductMatch(data, productId, entries);
        const currentImages = imageUrlsForProduct(data, deps);
        if (currentImages.some(url => !stage.stagedKeys.has(assetKey(url, deps)))) {
          throw new Error('El producto cambió mientras se reemplazaban sus fotografías. Revisa las imágenes y reintenta.');
        }
        transaction.update(reference, {
          images: desiredImages,
          image: desiredImages[0] || '',
          imageAssets: imageAssetsForUrls(desiredImages, desiredAssets, deps),
          imageUrl: '',
          imageURL: '',
          photos: [],
          gallery: [],
          fotos: [],
          imagen: '',
          imagenes: [],
          imageSources: [],
          updatedAt: new Date().toISOString()
        });
      });
    }

    async function saveConfirmed() {
      if (busy || !requireAdmin() || !confirmInput.checked) return;
      refreshMatches();
      refreshDuplicateFlags();
      const selected = records.filter(record => record.selected && record.valid && !record.completed);
      if (!selected.length) {
        setStatus('No hay fotografías válidas marcadas para guardar.');
        return;
      }
      const groups = new Map();
      for (const record of selected) {
        if (!groups.has(record.product.id)) groups.set(record.product.id, []);
        groups.get(record.product.id).push(record);
      }
      const replacing = modeInput.value === 'replace';
      const modeLabel = replacing ? 'REEMPLAZAR' : 'AGREGAR';
      if (!window.confirm(`Vas a ${modeLabel} ${selected.length} fotografías en ${groups.size} productos. ${replacing
        ? 'Primero se guardarán las nuevas y luego el Worker seguro retirará las anteriores.'
        : 'Las fotografías actuales se conservarán.'} ¿Confirmas?`)) return;

      busy = true;
      saveButton.disabled = true;
      analyzeButton.disabled = true;
      resetButton.disabled = true;
      selectAllButton.disabled = true;
      confirmInput.disabled = true;
      const uploadTasks = getUploadGroups(selected);
      cancelRequested = false;
      if (!stopButton.isConnected) saveButton.insertAdjacentElement('afterend', stopButton);
      stopButton.hidden = !uploadTasks.length;
      stopButton.disabled = false;
      stopButton.textContent = 'Detener subida';
      const failedRecords = new Set();
      const committedRecords = new Set();
      let uploadedCount = 0;
      let linkedCount = 0;
      let progressComplete = 0;
      const progressTotal = uploadTasks.length + groups.size;
      setProgress(progressComplete, progressTotal, `Subiendo 0 de ${uploadTasks.length} fotografías nuevas`);
      setStatus('Subiendo originales a Cloudinary y guardando referencias en Firestore…');

      await runWithConcurrency(uploadTasks, UPLOAD_CONCURRENCY, async (task, index) => {
        await uploadHashGroup(task);
        if (!task.group[0].uploadError) uploadedCount++;
        progressComplete++;
        setProgress(progressComplete, progressTotal, `Subiendo ${index + 1} de ${uploadTasks.length} fotografías nuevas`);
      });
      stopButton.hidden = true;

      for (const [productId, allEntries] of groups) {
        for (const record of allEntries) record.saveError = '';
        const failedUploads = allEntries.filter(record => record.uploadError);
        if (replacing && failedUploads.length) {
          for (const record of allEntries) {
            record.saveError = record.uploadError
              ? 'No se reemplazó el producto porque una de sus fotos falló.'
              : 'No se reemplazó el producto porque otra de sus fotos falló.';
            failedRecords.add(record);
          }
          progressComplete++;
          setProgress(progressComplete, progressTotal, `Revisando producto ${progressComplete - uploadTasks.length} de ${groups.size}`);
          continue;
        }
        const entries = allEntries.filter(record => !record.uploadError && record.asset);
        for (const record of failedUploads) failedRecords.add(record);
        if (!entries.length) {
          progressComplete++;
          continue;
        }
        const orderedEntries = sortPhotoRecords(entries);
        const productName = orderedEntries[0].product.name || orderedEntries[0].product.code || productId;
        try {
          setProgress(progressComplete, progressTotal, `${replacing ? 'Reemplazando' : 'Guardando'} fotos de ${productName}`);
          if (replacing) await writeReplace(productId, orderedEntries);
          else await writeAppend(productId, orderedEntries);
          for (const record of orderedEntries) {
            record.completed = true;
            record.selected = false;
            record.uploadError = '';
            record.saveError = '';
            committedRecords.add(record);
          }
          linkedCount += orderedEntries.length;
        } catch (error) {
          for (const record of orderedEntries) {
            record.saveError = error?.message || 'No se pudo actualizar el producto.';
            failedRecords.add(record);
          }
          console.error('[CARGA MASIVA DE FOTOGRAFÍAS] Error al guardar producto:', productId, error);
        }
        progressComplete++;
        setProgress(progressComplete, progressTotal, `Productos procesados: ${progressComplete - uploadTasks.length} de ${groups.size}`);
      }

      for (const record of selected) {
        if (record.uploadError || record.saveError) failedRecords.add(record);
      }
      busy = false;
      confirmInput.checked = false;
      resetButton.disabled = false;
      selectAllButton.disabled = false;
      analyzeButton.disabled = pendingFiles.every(file => analyzedFiles.has(file));
      render();
      const omittedCount = records.filter(record => !record.completed && !record.selected).length +
        selected.filter(record => !committedRecords.has(record) && !failedRecords.has(record)).length;
      const failureCount = failedRecords.size;
      setStatus(`Proceso finalizado: ${linkedCount} fotos vinculadas, ${omittedCount} omitidas y ${failureCount} fallidas. ${uploadedCount} archivos nuevos se subieron a Cloudinary.${failureCount ? ' Corrige el problema y confirma de nuevo para reintentar solo las pendientes.' : ''}`);
      setProgress(progressTotal, progressTotal, `Resumen: ${linkedCount} cargadas/vinculadas · ${omittedCount} omitidas · ${failureCount} fallidas`);
    }

    function clearSelection() {
      if (busy) return;
      releasePreviews();
      pendingFiles = [];
      analyzedFiles = new Set();
      records = [];
      page = 0;
      confirmInput.checked = false;
      inputFolder.value = '';
      inputFiles.value = '';
      analyzeButton.disabled = true;
      analyzeButton.textContent = 'Analizar fotografías';
      resetButton.disabled = false;
      selectAllButton.disabled = true;
      setProgress(0, 0, '');
      setStatus('Selección vaciada.');
      render();
    }

    inputFolder.addEventListener('change', () => {
      addFiles(inputFolder.files);
      inputFolder.value = '';
    });
    inputFiles.addEventListener('change', () => {
      addFiles(inputFiles.files);
      inputFiles.value = '';
    });
    dropZone.addEventListener('dragover', event => {
      event.preventDefault();
      dropZone.classList.add('is-dragover');
    });
    dropZone.addEventListener('dragleave', event => {
      if (!dropZone.contains(event.relatedTarget)) dropZone.classList.remove('is-dragover');
    });
    dropZone.addEventListener('drop', event => {
      event.preventDefault();
      dropZone.classList.remove('is-dragover');
      addFiles(event.dataTransfer?.files);
    });
    analyzeButton.addEventListener('click', analyzeFiles);
    resetButton.addEventListener('click', clearSelection);
    selectAllButton.addEventListener('click', () => {
      if (busy) return;
      for (const record of records) {
        record.selected = Boolean(record.valid && !record.completed);
      }
      confirmInput.checked = false;
      render();
    });
    confirmInput.addEventListener('change', setSaveAvailability);
    modeInput.addEventListener('change', () => {
      confirmInput.checked = false;
      setSaveAvailability();
    });
    saveButton.addEventListener('click', saveConfirmed);

    analyzeButton.disabled = true;
    selectAllButton.disabled = true;
    setProgress(0, 0, '');
    render();
  };

  global.CrisBulkPhotoTools = Object.freeze({
    normalizeCode,
    parseFilename,
    buildProductIndex,
    resolveProductMatch,
    sortPhotoRecords,
    hashFile,
    isSupportedImage,
    buildProductScopedHashKey
  });
})(window);
