/* Firestore duplicate diagnostics with confirmed manual and exact-match bulk merges. */
(function (global) {
  'use strict';

  const normalizeCode = value => String(value == null ? '' : value).trim().toUpperCase();
  const normalizeName = value => String(value == null ? '' : value).trim().replace(/\s+/g, ' ').toLocaleLowerCase('es');
  const normalizeAutomaticCode = value => normalizeCode(value).replace(/\s+/g, '');
  const photoField = key => /image|photo|gallery|foto|imagen|public_id|content_hash/i.test(key);
  const productFieldKeys = new Set([
    'code', 'productcode', 'name', 'brand', 'family', 'subfamily', 'price', 'stock',
    'variants', 'description', 'id'
  ]);
  const volatileField = key => /^(?:created|updated|modified|lastmodified|timestamp|lastseen)/i.test(key);
  const productCode = product => {
    const code = product?.code;
    return String(code == null || !String(code).trim() ? product?.productCode ?? '' : code).trim();
  };

  function normalizeNumeric(value) {
    if (value == null || String(value).trim() === '') return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : undefined;
  }

  function canonicalExactValue(value, key = '') {
    if (value == null) return value;
    if (/^(?:price|stock|quantity|qty)$/i.test(key)) {
      const number = normalizeNumeric(value);
      return number === undefined ? String(value).trim() : number;
    }
    if (typeof value === 'string') return normalizeName(value);
    if (typeof value === 'number' || typeof value === 'boolean') return value;
    if (Array.isArray(value)) return value.map(item => canonicalExactValue(item));
    if (typeof value === 'object') {
      const result = {};
      for (const [nestedKey, nestedValue] of Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) {
        if (photoField(nestedKey)) continue;
        result[nestedKey.toLowerCase()] = canonicalExactValue(nestedValue, nestedKey);
      }
      return result;
    }
    return String(value);
  }

  function variantSignatures(product) {
    const variants = Array.isArray(product?.variants) ? product.variants : [];
    const signatures = variants.map(variant => variantSignature(variant));
    if (new Set(signatures).size !== signatures.length) return null;
    return signatures.sort();
  }

  function variantSignature(variant) {
    return stableSerialize(canonicalExactValue(variant));
  }

  function automaticCoreKey(product) {
    const code = normalizeAutomaticCode(productCode(product));
    const name = normalizeName(product?.name);
    const price = normalizeNumeric(product?.price);
    const stock = normalizeNumeric(product?.stock);
    const variants = variantSignatures(product);
    if (!code || !name || price === null || price === undefined || price < 0 ||
        !Number.isSafeInteger(stock) || stock < 0 || !variants) {
      return null;
    }
    return stableSerialize({
      code,
      name,
      brand: normalizeName(product?.brand),
      family: normalizeName(product?.family),
      subfamily: normalizeName(product?.subfamily),
      price,
      stock,
      variants
    });
  }

  function isEmptyValue(value) {
    if (value == null || typeof value === 'string' && !value.trim()) return true;
    if (Array.isArray(value)) return value.length === 0;
    if (typeof value === 'object') return Object.keys(value).length === 0;
    return false;
  }

  function mergeCompatibleProductFields(products) {
    if (!Array.isArray(products) || products.length < 2) {
      return { compatible: false, reason: 'Se necesitan al menos dos registros.' };
    }
    const coreKey = automaticCoreKey(products[0]);
    if (!coreKey || products.some(product => automaticCoreKey(product) !== coreKey)) {
      return { compatible: false, reason: 'Código, nombre, marca, categoría, precio, stock o variantes no coinciden exactamente.' };
    }

    const descriptions = products.map(product => String(product.description || '').trim());
    const normalizedDescriptions = descriptions.map(normalizeName).filter(Boolean);
    if (normalizedDescriptions.some(description =>
      !normalizedDescriptions.every(other => description.includes(other) || other.includes(description))
    )) {
      return { compatible: false, reason: 'Las descripciones contienen información diferente.' };
    }

    const keys = new Set(products.flatMap(product => Object.keys(product || {})));
    const fields = {};
    for (const key of keys) {
      const normalizedKey = key.toLowerCase();
      if (productFieldKeys.has(normalizedKey) || photoField(key) || volatileField(key)) continue;
      const values = products.map(product => product?.[key]).filter(value => !isEmptyValue(value));
      const signatures = new Set(values.map(value => stableSerialize(canonicalExactValue(value, key))));
      if (signatures.size > 1) {
        return { compatible: false, reason: `El campo «${key}» contiene datos diferentes.` };
      }
      if (values.length) fields[key] = values[0];
    }

    const description = descriptions
      .sort((a, b) => b.length - a.length)[0] || '';
    if (description) fields.description = description;
    return { compatible: true, fields };
  }

  function countProductOrderReferences(productId, orders) {
    let count = 0;
    for (const order of orders || []) {
      const data = typeof order?.data === 'function' ? order.data() : order;
      const items = Array.isArray(data?.items) ? data.items : [];
      count += items.filter(item =>
        item && ['id', 'productId', 'product_id'].some(field => String(item[field] || '') === productId)
      ).length;
    }
    return count;
  }

  function productInformationCount(product) {
    let count = 0;
    for (const [key, value] of Object.entries(product || {})) {
      if (productFieldKeys.has(key.toLowerCase()) || photoField(key) || volatileField(key) || isEmptyValue(value)) continue;
      count++;
    }
    return count;
  }

  function analyzeAutomaticMerges(products, orders, isValidImageUrl, canonicalImageKey, getCloudinaryPublicId) {
    const automaticGroups = [];
    const reviewGroups = [];
    const groupsByCode = new Map();
    for (const product of products || []) {
      const key = normalizeAutomaticCode(productCode(product));
      if (!key) continue;
      if (!groupsByCode.has(key)) groupsByCode.set(key, { key, code: productCode(product), products: [] });
      groupsByCode.get(key).products.push(product);
    }
    for (const duplicateGroup of [...groupsByCode.values()]
      .filter(group => group.products.length > 1)
      .sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true, sensitivity: 'base' }))) {
      const buckets = new Map();
      for (const product of duplicateGroup.products) {
        const key = automaticCoreKey(product);
        if (!key) continue;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(product);
      }
      const eligibleGroups = [];
      for (const bucket of buckets.values()) {
        const clusters = [];
        for (const product of bucket.sort((a, b) => String(a.id).localeCompare(String(b.id)))) {
          const cluster = clusters.find(candidate =>
            mergeCompatibleProductFields([...candidate, product]).compatible
          );
          if (cluster) cluster.push(product);
          else clusters.push([product]);
        }
        for (const cluster of clusters.filter(items => items.length > 1)) {
          const mergedFields = mergeCompatibleProductFields(cluster);
          const ranked = cluster.map(product => ({
            product,
            information: productInformationCount(product),
            orders: countProductOrderReferences(product.id, orders),
            photos: uniquePhotoUrls(
              collectPhotoUrls(product, isValidImageUrl),
              canonicalImageKey,
              getCloudinaryPublicId
            ).length,
            description: String(product.description || '').trim().length
          })).sort((a, b) =>
            b.information - a.information ||
            b.orders - a.orders ||
            b.photos - a.photos ||
            b.description - a.description ||
            String(a.product.id).localeCompare(String(b.product.id))
          );
          eligibleGroups.push({
            key: duplicateGroup.key,
            code: duplicateGroup.code,
            products: cluster,
            primary: ranked[0].product,
            duplicates: cluster.filter(product => product.id !== ranked[0].product.id),
            fields: mergedFields.fields,
            stock: normalizeNumeric(ranked[0].product.stock)
          });
        }
      }
      const automaticIds = new Set(eligibleGroups.flatMap(group => group.products.map(product => product.id)));
      const reviewProducts = duplicateGroup.products.filter(product => !automaticIds.has(product.id));
      automaticGroups.push(...eligibleGroups);
      if (reviewProducts.length) {
        reviewGroups.push({
          ...duplicateGroup,
          products: reviewProducts,
          reason: 'Hay diferencias importantes o no se pudieron verificar todos los campos.'
        });
      }
    }
    return { automaticGroups, reviewGroups };
  }

  function findDuplicateGroups(products) {
    const groups = new Map();
    for (const product of products || []) {
      const code = productCode(product);
      const key = normalizeCode(code);
      if (!key) continue;
      if (!groups.has(key)) groups.set(key, { key, code, products: [] });
      groups.get(key).products.push(product);
    }
    return [...groups.values()]
      .filter(group => group.products.length > 1)
      .map(group => {
        const names = new Map();
        for (const product of group.products) {
          const nameKey = normalizeName(product.name);
          if (!names.has(nameKey)) names.set(nameKey, []);
          names.get(nameKey).push(product);
        }
        return {
          ...group,
          sameNameGroups: [...names.values()].filter(items => items.length > 1),
          hasDifferentNames: names.size > 1
        };
      })
      .sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true, sensitivity: 'base' }));
  }

  // Posibles duplicados con códigos distintos: mismo nombre y marca ignorando tildes, signos y mayúsculas.
  // Solo informativo: nunca se fusionan ni se modifican automáticamente.
  const looseText = value => String(value == null ? '' : value)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('es').replace(/[^a-z0-9]+/g, ' ').trim();
  function findNameDuplicateGroups(products) {
    const groups = new Map();
    for (const product of products || []) {
      const name = looseText(product?.name);
      if (name.length < 4) continue;
      const key = `${name}|${looseText(product?.brand)}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(product);
    }
    return [...groups.values()]
      .filter(items => new Set(items.map(item => normalizeCode(productCode(item)))).size > 1)
      .map(items => ({ name: String(items[0].name || ''), brand: String(items[0].brand || ''), products: items }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
  }

  function collectPhotoUrls(product, isValidImageUrl) {
    const urls = new Set();
    const imageField = /image|photo|gallery|foto|imagen/i;
    function visit(value, field = '') {
      if (typeof value === 'string') {
        if (!imageField.test(field)) return;
        const parts = value.trim().startsWith('[')
          ? (() => { try { return JSON.parse(value); } catch { return [value]; } })()
          : [value];
        for (const part of parts) {
          if (typeof part === 'string' && isValidImageUrl(part)) urls.add(part.trim());
        }
        return;
      }
      if (Array.isArray(value)) {
        value.forEach(item => visit(item, field));
        return;
      }
      if (value && typeof value === 'object') {
        for (const [key, nested] of Object.entries(value)) {
          const childField = imageField.test(key)
            ? key
            : imageField.test(field) && ['url', 'src', 'secure_url'].includes(key)
              ? field
              : key;
          visit(nested, childField);
        }
      }
    }
    visit(product);
    return [...urls];
  }

  function uniquePhotoUrls(urls, canonicalImageKey, getCloudinaryPublicId) {
    const seen = new Set();
    const result = [];
    for (const url of urls || []) {
      const value = String(url || '').trim();
      if (!value) continue;
      const publicId = getCloudinaryPublicId?.(value);
      const key = publicId ? `cloudinary:${publicId}` : `url:${canonicalImageKey(value)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(value);
    }
    return result;
  }

  function mergeImageAssetMetadata(urls, products, isValidImageUrl, canonicalImageKey, getCloudinaryPublicId) {
    const metadata = new Map();
    function collect(value, inAssets = false) {
      if (Array.isArray(value)) {
        value.forEach(item => collect(item, inAssets));
        return;
      }
      if (!value || typeof value !== 'object') return;
      if (inAssets && typeof value.url === 'string' && isValidImageUrl(value.url)) {
        const key = canonicalImageKey(value.url);
        const previous = metadata.get(key) || {};
        metadata.set(key, {
          ...previous,
          ...value,
          url: value.url,
          public_id: previous.public_id || previous.publicId || value.public_id || value.publicId || '',
          content_hash: previous.content_hash || previous.contentHash || value.content_hash || value.contentHash || ''
        });
      }
      for (const [key, nested] of Object.entries(value)) {
        collect(nested, inAssets || /^imageAssets$/i.test(key));
      }
    }
    for (const product of products || []) collect(product);
    return (urls || []).map(url => {
      const old = metadata.get(canonicalImageKey(url)) || {};
      return {
        ...old,
        url,
        public_id: String(old.public_id || old.publicId || getCloudinaryPublicId?.(url) || ''),
        content_hash: String(old.content_hash || old.contentHash || '')
      };
    });
  }

  function mergeVariantPhotos(primary, products, isValidImageUrl, canonicalImageKey, getCloudinaryPublicId) {
    const variants = Array.isArray(primary?.variants) ? primary.variants : [];
    return variants.map((variant, index) => {
      if (!variant || typeof variant !== 'object') return variant;
      const signature = variantSignature(variant);
      const occurrence = variants.slice(0, index)
        .filter(candidate => variantSignature(candidate) === signature).length;
      const sources = (products || []).map(product =>
        (Array.isArray(product.variants) ? product.variants : [])
          .filter(candidate => variantSignature(candidate) === signature)[occurrence]
      ).filter(Boolean);
      const urls = uniquePhotoUrls(
        sources.flatMap(source => collectPhotoUrls(source, isValidImageUrl)),
        canonicalImageKey,
        getCloudinaryPublicId
      );
      if (!urls.length) return variant;
      const primaryUrls = collectPhotoUrls(variant, isValidImageUrl);
      return {
        ...variant,
        image: primaryUrls[0] || urls[0],
        images: urls,
        imageAssets: mergeImageAssetMetadata(
          urls,
          sources,
          isValidImageUrl,
          canonicalImageKey,
          getCloudinaryPublicId
        )
      };
    });
  }

  function remapOrderItems(data, duplicateIds, primaryId) {
    if (!Array.isArray(data?.items)) return null;
    let changed = false;
    const items = data.items.map(item => {
      if (!item || typeof item !== 'object') return item;
      const next = { ...item };
      for (const field of ['id', 'productId', 'product_id']) {
        if (typeof next[field] === 'string' && duplicateIds.has(next[field])) {
          next[field] = primaryId;
          changed = true;
        }
      }
      return next;
    });
    return changed ? items : null;
  }

  function stableSerialize(value) {
    if (Array.isArray(value)) return `[${value.map(stableSerialize).join(',')}]`;
    if (value && typeof value === 'object') {
      const entries = Object.keys(value).sort().map(key =>
        `${JSON.stringify(key)}:${stableSerialize(value[key])}`
      );
      return `{${entries.join(',')}}`;
    }
    return JSON.stringify(value);
  }

  function referencedItems(snapshot, duplicateIds) {
    const data = snapshot.data();
    const items = Array.isArray(data.items) ? data.items : [];
    return items.filter(item =>
      item && ['id', 'productId', 'product_id'].some(field => duplicateIds.has(String(item[field] || '')))
    );
  }

  function findReferenceIssues(primary, duplicateIds, orders, requests) {
    const variants = Array.isArray(primary.variants) ? primary.variants : [];
    const variantNames = new Set(variants.map(variant => normalizeName(variant?.name)));
    const issues = [];
    for (const [kind, snapshots] of [['pedido', orders], ['solicitud pendiente', requests]]) {
      for (const snapshot of snapshots) {
        const data = snapshot.data();
        if (kind === 'solicitud pendiente' && data.status !== 'Pendiente') continue;
        for (const item of referencedItems(snapshot, duplicateIds)) {
          // «Rosa · Talla: M» se compara solo por el tono; la talla no es una variante.
          const selectedTone = typeof global.splitSelectedOption === 'function'
            ? global.splitSelectedOption(item.selectedTone, variants).tone
            : String(item.selectedTone || '');
          if (selectedTone && !variantNames.has(normalizeName(selectedTone))) {
            issues.push(`${kind} ${data.code || snapshot.id}: la variante «${selectedTone}» no existe en el registro principal.`);
          } else if (variants.length && !selectedTone) {
            issues.push(`${kind} ${data.code || snapshot.id}: falta el tono requerido por el registro principal.`);
          } else if (kind === 'solicitud pendiente') {
            const variant = variants.find(candidate => normalizeName(candidate.name) === normalizeName(selectedTone));
            const currentPrice = Number(variant?.price ?? primary.price);
            if (!Number.isFinite(currentPrice) || Math.abs(currentPrice - Number(item.price)) > 0.001) {
              issues.push(`${kind} ${data.code || snapshot.id}: el precio pendiente no coincide con el registro principal.`);
            }
          }
        }
      }
    }
    return issues;
  }

  function buildReferenceReport(group, duplicateIds, orders, requests, storefront) {
    const orderRefs = orders.filter(snapshot => referencedItems(snapshot, duplicateIds).length);
    const requestRefs = requests.filter(snapshot => referencedItems(snapshot, duplicateIds).length);
    const bannerIds = Array.isArray(storefront?.dayBannerSelection) ? storefront.dayBannerSelection : [];
    const bannerRefs = bannerIds.filter(id => duplicateIds.has(String(id)));
    return { orderRefs, requestRefs, bannerRefs };
  }

  function getRemainingReferenceIds(data, duplicateIds) {
    const remaining = new Set();
    for (const snapshot of [...data.orders, ...data.requests]) {
      for (const item of referencedItems(snapshot, duplicateIds)) {
        for (const field of ['id', 'productId', 'product_id']) {
          const id = String(item[field] || '');
          if (duplicateIds.has(id)) remaining.add(id);
        }
      }
    }
    const bannerIds = Array.isArray(data.storefront?.dayBannerSelection) ? data.storefront.dayBannerSelection : [];
    bannerIds.forEach(id => {
      if (duplicateIds.has(String(id))) remaining.add(String(id));
    });
    return remaining;
  }

  global.ProductDuplicateTools = Object.freeze({
    normalizeCode,
    normalizeName,
    normalizeAutomaticCode,
    variantSignature,
    findDuplicateGroups,
    findNameDuplicateGroups,
    collectPhotoUrls,
    uniquePhotoUrls,
    mergeImageAssetMetadata,
    mergeVariantPhotos,
    mergeCompatibleProductFields,
    analyzeAutomaticMerges,
    remapOrderItems,
    stableSerialize,
    findReferenceIssues,
    buildReferenceReport,
    getRemainingReferenceIds
  });

  global.initializeProductDuplicateManager = function initializeProductDuplicateManager(deps) {
    const byId = id => document.getElementById(id);
    const analyzeButton = byId('productDuplicatesAnalyze');
    const autoMergeButton = byId('productDuplicatesAutoMerge');
    const reviewManualButton = byId('productDuplicatesReviewManual');
    const autoExactCount = byId('productDuplicatesAutoExactCount');
    const autoExactGroups = byId('productDuplicatesAutoExactGroups');
    const autoReviewCount = byId('productDuplicatesAutoReviewCount');
    const autoProgress = byId('productDuplicatesAutoProgress');
    const autoProgressTrack = byId('productDuplicatesAutoProgressTrack');
    const autoProgressBar = byId('productDuplicatesAutoProgressBar');
    const autoProgressText = byId('productDuplicatesAutoProgressText');
    const autoReport = byId('productDuplicatesAutoReport');
    const status = byId('productDuplicatesStatus');
    const results = byId('productDuplicatesResults');
    const summary = byId('productDuplicatesSummary');
    if (!analyzeButton || !results) return;

    let groups = [];
    let dataset = null;
    let busy = false;
    let groupStates = new Map();
    let autoPlan = { automaticGroups: [], reviewGroups: [] };

    function setStatus(message) {
      status.textContent = message;
    }

    function updateAutoCounts(plan = autoPlan) {
      const productCount = plan.automaticGroups.reduce((count, group) => count + group.duplicates.length, 0);
      autoExactCount.textContent = String(productCount);
      autoExactGroups.textContent = `${plan.automaticGroups.length} grupo(s) · se conservará el stock una sola vez`;
      autoReviewCount.textContent = String(plan.reviewGroups.length);
      reviewManualButton.disabled = busy || plan.reviewGroups.length === 0;
    }

    function setAutoProgress(percent, message) {
      const value = Math.max(0, Math.min(100, Math.round(percent)));
      autoProgress.hidden = false;
      autoProgressTrack.setAttribute('aria-valuenow', String(value));
      autoProgressBar.style.width = `${value}%`;
      autoProgressText.textContent = message;
    }

    function requireAdmin() {
      if (deps.requireAdmin()) return true;
      setStatus('Inicia sesión con una cuenta administradora para analizar o modificar el inventario.');
      return false;
    }

    async function readDataset() {
      const [productsSnap, ordersSnap, requestsSnap, storefrontSnap] = await Promise.all([
        deps.getDocs(deps.collection(deps.db, 'products')),
        deps.getDocs(deps.collection(deps.db, 'orders')),
        deps.getDocs(deps.collection(deps.db, 'orderRequests')),
        deps.getDoc(deps.doc(deps.db, 'catalogConfig', 'storefront'))
      ]);
      return {
        products: productsSnap.docs.map(snapshot => ({ ...snapshot.data(), id: snapshot.id })),
        productDocs: productsSnap.docs,
        orders: ordersSnap.docs.filter(snapshot => snapshot.id !== 'orderSequence'),
        requests: requestsSnap.docs,
        storefront: storefrontSnap.exists() ? storefrontSnap.data() : null,
        storefrontExists: storefrontSnap.exists(),
        storefrontRef: deps.doc(deps.db, 'catalogConfig', 'storefront')
      };
    }

    function fingerprint(data) {
      return global.ProductDuplicateTools.stableSerialize({
        products: data.productDocs.map(snapshot => [snapshot.id, snapshot.data()]),
        orders: data.orders.map(snapshot => [snapshot.id, snapshot.data()]),
        requests: data.requests.map(snapshot => [snapshot.id, snapshot.data()]),
        storefront: data.storefront
      });
    }

    function getGroupState(group) {
      if (groupStates.has(group.key)) return groupStates.get(group.key);
      const primary = group.products[0];
      const state = {
        primaryId: primary.id,
        duplicateIds: new Set(),
        stockValue: String(Number.isSafeInteger(Number(primary.stock)) ? Number(primary.stock) : 0),
        prepared: null,
        backupConfirmed: false,
        message: ''
      };
      groupStates.set(group.key, state);
      return state;
    }

    function invalidatePrepared(state) {
      state.prepared = null;
      state.backupConfirmed = false;
      state.message = 'La selección cambió. Genera un respaldo nuevo antes de continuar.';
    }

    function photosFor(product) {
      return global.ProductDuplicateTools.collectPhotoUrls(product, deps.isValidImageUrl);
    }

    function makeImageMetadata(urls, products) {
      return global.ProductDuplicateTools.mergeImageAssetMetadata(
        urls,
        products,
        deps.isValidImageUrl,
        deps.canonicalImageKey,
        deps.getCloudinaryPublicId
      );
    }

    function getSelectedDuplicates(group, state) {
      return group.products.filter(product => product.id !== state.primaryId && state.duplicateIds.has(product.id));
    }

    function appendText(parent, tag, className, value) {
      const node = document.createElement(tag);
      if (className) node.className = className;
      node.textContent = String(value == null ? '' : value);
      parent.appendChild(node);
      return node;
    }

    function renderProductCard(group, product, state) {
      const card = document.createElement('article');
      card.className = 'product-duplicate-record';
      const head = document.createElement('div');
      head.className = 'product-duplicate-record-head';
      const primaryLabel = document.createElement('label');
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = `duplicate-primary-${group.key}`;
      radio.checked = state.primaryId === product.id;
      radio.disabled = busy;
      radio.addEventListener('change', () => {
        if (!radio.checked) return;
        state.primaryId = product.id;
        state.duplicateIds.delete(product.id);
        state.stockValue = String(Number.isSafeInteger(Number(product.stock)) ? Number(product.stock) : 0);
        invalidatePrepared(state);
        renderGroups();
      });
      primaryLabel.append(radio, document.createTextNode('Registro principal'));
      head.appendChild(primaryLabel);

      if (state.primaryId !== product.id) {
        const removeLabel = document.createElement('label');
        removeLabel.className = 'product-duplicate-remove-choice';
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = state.duplicateIds.has(product.id);
        checkbox.disabled = busy;
        checkbox.addEventListener('change', () => {
          if (checkbox.checked) state.duplicateIds.add(product.id);
          else state.duplicateIds.delete(product.id);
          invalidatePrepared(state);
          renderGroups();
        });
        removeLabel.append(checkbox, document.createTextNode('Fusionar datos indicados y eliminar este registro'));
        head.appendChild(removeLabel);
      }
      card.appendChild(head);

      const detailGrid = document.createElement('dl');
      detailGrid.className = 'product-duplicate-facts';
      const facts = [
        ['ID Firestore', product.id],
        ['Código', String(product.code ?? product.productCode ?? '')],
        ['Nombre', product.name || '—'],
        ['Marca', product.brand || '—'],
        ['Categoría', product.family || '—'],
        ['Subcategoría', product.subfamily || '—'],
        ['Precio', product.price != null && Number.isFinite(Number(product.price)) ? `$${Number(product.price).toFixed(2)}` : '—'],
        ['Stock', product.stock != null && Number.isFinite(Number(product.stock)) ? String(product.stock) : '—'],
        ['Variantes', (Array.isArray(product.variants) ? product.variants : [])
          .map(variant => `${variant.name || 'Sin nombre'} (stock ${variant.stock ?? '—'})`).join(', ') || 'Ninguna']
      ];
      for (const [label, value] of facts) {
        const wrapper = document.createElement('div');
        appendText(wrapper, 'dt', '', label);
        appendText(wrapper, 'dd', '', value);
        detailGrid.appendChild(wrapper);
      }
      card.appendChild(detailGrid);

      const photos = photosFor(product);
      const photoArea = document.createElement('div');
      photoArea.className = 'product-duplicate-photos';
      appendText(photoArea, 'strong', '', `Fotografías (${photos.length})`);
      const photoList = document.createElement('div');
      photoList.className = 'product-duplicate-photo-list';
      for (const url of photos) {
        const link = document.createElement('a');
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.title = url;
        const image = document.createElement('img');
        image.src = url;
        image.alt = `Fotografía de ${product.name || product.code || product.id}`;
        image.loading = 'lazy';
        link.appendChild(image);
        photoList.appendChild(link);
      }
      photoArea.appendChild(photoList);
      card.appendChild(photoArea);
      return card;
    }

    function renderGroups() {
      results.replaceChildren();
      updateAutoCounts();
      autoMergeButton.disabled = busy;
      analyzeButton.disabled = busy;
      summary.textContent = groups.length
        ? `${dataset?.products.length || 0} productos analizados · ${groups.length} grupos con código repetido`
        : dataset ? `${dataset.products.length} productos analizados · no se encontraron códigos repetidos` : '';
      for (const group of groups) {
        const state = getGroupState(group);
        const duplicateIds = new Set(state.duplicateIds);
        const refs = dataset
          ? global.ProductDuplicateTools.buildReferenceReport(group, duplicateIds, dataset.orders, dataset.requests, dataset.storefront)
          : { orderRefs: [], requestRefs: [], bannerRefs: [] };
        const issues = dataset
          ? global.ProductDuplicateTools.findReferenceIssues(
            group.products.find(product => product.id === state.primaryId) || {},
            duplicateIds,
            dataset.orders,
            dataset.requests
          )
          : [];

        const details = document.createElement('details');
        details.className = 'product-duplicate-group';
        const heading = document.createElement('summary');
        const name = group.products.length > 1
          ? [...new Set(group.products.map(product => String(product.name || 'Sin nombre')))].join(' · ')
          : '';
        heading.textContent = `Código ${group.code} · ${group.products.length} registros · ${group.sameNameGroups.reduce((sum, items) => sum + items.length, 0)} con mismo código y nombre${name ? ` · ${name}` : ''}`;
        details.appendChild(heading);
        if (group.hasDifferentNames) {
          appendText(details, 'p', 'product-duplicate-warning',
            'Este código aparece con nombres diferentes. Puede ser legítimo, especialmente en Accesorios. No selecciones ningún registro para eliminar salvo que hayas confirmado que es un duplicado real.');
        }
        appendText(details, 'p', 'product-duplicate-reference-summary',
          `Referencias detectadas: ${refs.orderRefs.length} pedidos, ${refs.requestRefs.length} solicitudes y ${refs.bannerRefs.length} selecciones del banner.`);
        if (issues.length) {
          const warning = appendText(details, 'p', 'product-duplicate-blocker',
            `No se puede fusionar todavía: ${issues.slice(0, 3).join(' ')}`);
          if (issues.length > 3) warning.textContent += ` Y ${issues.length - 3} incompatibilidad(es) más.`;
        }

        const records = document.createElement('div');
        records.className = 'product-duplicate-records';
        for (const product of group.products) records.appendChild(renderProductCard(group, product, state));
        details.appendChild(records);

        const controls = document.createElement('div');
        controls.className = 'product-duplicate-controls';
        const stockLabel = document.createElement('label');
        stockLabel.className = 'product-duplicate-stock-field';
        stockLabel.appendChild(document.createTextNode('Stock final del registro principal (no se suma automáticamente)'));
        const stockInput = document.createElement('input');
        stockInput.type = 'number';
        stockInput.min = '0';
        stockInput.step = '1';
        stockInput.value = state.stockValue;
        stockInput.disabled = busy;
        stockInput.addEventListener('input', () => {
          state.stockValue = stockInput.value;
          invalidatePrepared(state);
          setStatus(state.message);
          backupButton.textContent = 'Descargar respaldo y preparar';
          backupButton.disabled = busy || !getSelectedDuplicates(group, state).length ||
            !Number.isSafeInteger(Number(state.stockValue)) || Number(state.stockValue) < 0;
          backupCheck.disabled = true;
          mergeButton.disabled = true;
          backupCheck.checked = false;
        });
        stockLabel.appendChild(stockInput);
        controls.appendChild(stockLabel);

        appendText(controls, 'p', 'product-duplicate-photo-choice',
          'Las fotografías únicas seleccionadas se fusionarán automáticamente. No se borrarán fotografías de Cloudinary durante esta operación.');

        const buttons = document.createElement('div');
        buttons.className = 'product-duplicate-buttons';
        const backupButton = document.createElement('button');
        backupButton.type = 'button';
        backupButton.className = 'product-duplicate-button is-secondary';
        backupButton.textContent = state.prepared ? 'Generar respaldo actualizado' : 'Descargar respaldo y preparar';
        backupButton.disabled = busy || !getSelectedDuplicates(group, state).length ||
          !Number.isSafeInteger(Number(state.stockValue)) || Number(state.stockValue) < 0;
        backupButton.addEventListener('click', () => prepareMerge(group, state));
        buttons.appendChild(backupButton);

        const confirmLabel = document.createElement('label');
        confirmLabel.className = 'product-duplicate-backup-confirm';
        const backupCheck = document.createElement('input');
        backupCheck.type = 'checkbox';
        backupCheck.checked = state.backupConfirmed;
        backupCheck.disabled = busy || !state.prepared;
        backupCheck.addEventListener('change', () => {
          state.backupConfirmed = backupCheck.checked;
          mergeButton.disabled = busy || !state.prepared || !state.backupConfirmed;
        });
        confirmLabel.append(backupCheck, document.createTextNode('Confirmo que descargué y guardé el respaldo antes de modificar.'));
        buttons.appendChild(confirmLabel);

        const mergeButton = document.createElement('button');
        mergeButton.type = 'button';
        mergeButton.className = 'product-duplicate-button is-danger';
        mergeButton.textContent = `Fusionar y eliminar ${getSelectedDuplicates(group, state).length} duplicado(s)`;
        mergeButton.disabled = busy || !state.prepared || !state.backupConfirmed;
        mergeButton.addEventListener('click', () => mergeSelected(group, state));
        buttons.appendChild(mergeButton);
        controls.appendChild(buttons);
        if (state.message) appendText(controls, 'p', 'product-duplicate-state-message', state.message);
        details.appendChild(controls);
        results.appendChild(details);
      }
    }

    function signatureForOperation(group, state) {
      return global.ProductDuplicateTools.stableSerialize({
        code: group.key,
        primaryId: state.primaryId,
        duplicateIds: [...state.duplicateIds].sort(),
        stock: state.stockValue
      });
    }

    function findCurrentGroup(data, group, state) {
      const currentGroups = global.ProductDuplicateTools.findDuplicateGroups(data.products);
      const current = currentGroups.find(candidate => candidate.key === group.key);
      if (!current) throw new Error('El grupo duplicado ya no existe; vuelve a analizar el inventario.');
      const selectedIds = [state.primaryId, ...state.duplicateIds];
      if (selectedIds.some(id => !current.products.some(product => product.id === id))) {
        throw new Error('Un registro cambió o desapareció desde el diagnóstico. Vuelve a analizar.');
      }
      return current;
    }

    async function prepareMerge(group, state) {
      if (busy || !requireAdmin()) return;
      const duplicates = getSelectedDuplicates(group, state);
      const stock = Number(state.stockValue);
      if (!duplicates.length || !Number.isSafeInteger(stock) || stock < 0) {
        setStatus('Selecciona al menos un duplicado y un stock final entero, no negativo.');
        return;
      }
      busy = true;
      setStatus('Generando respaldo completo del inventario y revisando referencias…');
      renderGroups();
      try {
        const data = await readDataset();
        const currentGroup = findCurrentGroup(data, group, state);
        const primary = currentGroup.products.find(product => product.id === state.primaryId);
        const selectedIds = new Set(duplicates.map(product => product.id));
        const orders = data.orders.filter(snapshot => referencedItems(snapshot, selectedIds).length);
        const requests = data.requests.filter(snapshot => referencedItems(snapshot, selectedIds).length);
        const issues = global.ProductDuplicateTools.findReferenceIssues(primary, selectedIds, orders, requests);
        if (issues.length) {
          throw new Error(`Las referencias no se pueden trasladar sin alterar variantes o solicitudes: ${issues.slice(0, 4).join(' ')}`);
        }
        const backup = {
          schema: 'cris-products-duplicate-merge-backup-v1',
          generatedAt: new Date().toISOString(),
          projectId: 'cris-cosmeticos-accesorios',
          operation: {
            code: group.code,
            primaryId: state.primaryId,
            duplicateIds: [...selectedIds],
            selectedStock: stock
          },
          products: data.productDocs.map(snapshot => ({ ...snapshot.data(), id: snapshot.id })),
          affectedOrders: orders.map(snapshot => ({ ...snapshot.data(), id: snapshot.id })),
          affectedOrderRequests: requests.map(snapshot => ({ ...snapshot.data(), id: snapshot.id })),
          catalogConfig: data.storefrontExists ? { storefront: data.storefront } : null
        };
        const date = new Date().toISOString().replace(/[:.]/g, '-');
        deps.downloadJson(`cris-respaldo-duplicados-${date}.json`, backup);
        state.prepared = {
          fingerprint: fingerprint(data),
          operationSignature: signatureForOperation(group, state),
          duplicateIds: [...selectedIds],
          preparedAt: new Date().toISOString()
        };
        state.backupConfirmed = false;
        state.message = `Respaldo generado: ${backup.products.length} productos y ${orders.length + requests.length} documentos referenciados.`;
        setStatus(`${state.message} Revisa que el archivo se haya descargado y confirma la casilla del grupo.`);
      } catch (error) {
        state.prepared = null;
        state.backupConfirmed = false;
        state.message = error.message || 'No se pudo preparar la operación.';
        setStatus(state.message);
        console.error('[PRODUCTOS DUPLICADOS] No se pudo preparar respaldo:', error);
      } finally {
        busy = false;
        renderGroups();
      }
    }

    function currentImagePayload(primary, duplicates) {
      const products = [primary, ...duplicates];
      const allUrls = products.flatMap(photosFor);
      const urls = global.ProductDuplicateTools.uniquePhotoUrls(
        allUrls,
        deps.canonicalImageKey,
        deps.getCloudinaryPublicId
      );
      return {
        images: urls,
        image: urls[0] || '',
        imageAssets: makeImageMetadata(urls, products),
        imageUrl: '',
        imageURL: '',
        photos: [],
        gallery: [],
        fotos: [],
        imagen: '',
        imagenes: [],
        imageSources: [],
        ...(Array.isArray(primary.variants) ? {
          variants: global.ProductDuplicateTools.mergeVariantPhotos(
            primary,
            products,
            deps.isValidImageUrl,
            deps.canonicalImageKey,
            deps.getCloudinaryPublicId
          )
        } : {})
      };
    }

    function ordersBatchData(snapshot, duplicateIds, primaryId) {
      const items = global.ProductDuplicateTools.remapOrderItems(snapshot.data(), duplicateIds, primaryId);
      return items ? { items } : null;
    }

    async function commitReferenceRemaps(data, duplicateIds, primaryId) {
      for (const [collectionName, snapshots] of [
        ['orders', data.orders],
        ['orderRequests', data.requests]
      ]) {
        const candidates = snapshots.filter(snapshot => referencedItems(snapshot, duplicateIds).length);
        for (let offset = 0; offset < candidates.length; offset += 300) {
          const chunk = candidates.slice(offset, offset + 300);
          await deps.runTransaction(deps.db, async transaction => {
            const refs = chunk.map(snapshot => deps.doc(deps.db, collectionName, snapshot.id));
            const currentSnapshots = [];
            for (const reference of refs) currentSnapshots.push(await transaction.get(reference));
            const updates = currentSnapshots.map(snapshot =>
              snapshot.exists() ? ordersBatchData(snapshot, duplicateIds, primaryId) : null
            );
            updates.forEach((items, index) => {
              if (items) transaction.update(refs[index], { items });
            });
          });
        }
      }
      const storefrontRef = data.storefrontRef;
      await deps.runTransaction(deps.db, async transaction => {
        const storefrontSnapshot = await transaction.get(storefrontRef);
        if (!storefrontSnapshot.exists()) return;
        const storefront = storefrontSnapshot.data();
        const bannerIds = Array.isArray(storefront.dayBannerSelection) ? storefront.dayBannerSelection : [];
        const remappedBanners = [...new Set(bannerIds.map(id =>
          duplicateIds.has(String(id)) ? primaryId : String(id)
        ))];
        if (stableSerialize(bannerIds) !== stableSerialize(remappedBanners)) {
          transaction.update(storefrontRef, { dayBannerSelection: remappedBanners, updatedAt: new Date().toISOString() });
        }
      });
    }

    async function verifyReferencesRemapped(duplicateIds) {
      const data = await readDataset();
      const remaining = global.ProductDuplicateTools.getRemainingReferenceIds(data, duplicateIds);
      if (remaining.size) {
        throw new Error(
          `No se eliminaron registros: aún quedan referencias a ${remaining.size} producto(s) duplicado(s).`
        );
      }
    }

    async function transferProductData(data, group, primary, duplicates, stock, additionalFields = {}) {
      const duplicateIds = new Set(duplicates.map(product => product.id));
      const issues = global.ProductDuplicateTools.findReferenceIssues(
        primary,
        duplicateIds,
        data.orders,
        data.requests
      );
      if (issues.length) throw new Error(`La fusión no es segura: ${issues.slice(0, 4).join(' ')}`);
      const photoPayload = currentImagePayload(primary, duplicates);
      let expectedPatch;
      await deps.runTransaction(deps.db, async transaction => {
        const mainRef = deps.doc(deps.db, 'products', primary.id);
        const duplicateRefs = duplicates.map(product => deps.doc(deps.db, 'products', product.id));
        const mainSnapshot = await transaction.get(mainRef);
        const duplicateSnapshots = [];
        for (const reference of duplicateRefs) duplicateSnapshots.push(await transaction.get(reference));
        if (!mainSnapshot.exists() || duplicateSnapshots.some(snapshot => !snapshot.exists())) {
          throw new Error('Un producto cambió antes de fusionarse. No se eliminó ningún registro.');
        }
        const mainData = mainSnapshot.data();
        if (normalizeAutomaticCode(productCode(mainData)) !== normalizeAutomaticCode(group.key)) {
          throw new Error('El código del registro principal cambió. Vuelve a analizar.');
        }
        const expectedMainData = { ...primary };
        delete expectedMainData.id;
        if (stableSerialize(mainData) !== stableSerialize(expectedMainData)) {
          throw new Error('El registro principal cambió después del análisis. Genera un respaldo actualizado.');
        }
        for (const snapshot of duplicateSnapshots) {
          const duplicate = snapshot.data();
          if (normalizeAutomaticCode(productCode(duplicate)) !== normalizeAutomaticCode(group.key)) {
            throw new Error('El código de un duplicado cambió. No se eliminó ningún registro.');
          }
          const expectedDuplicate = duplicates.find(product => product.id === snapshot.id);
          if (!expectedDuplicate) throw new Error(`No se puede verificar el registro ${snapshot.id}.`);
          const expectedData = { ...expectedDuplicate };
          delete expectedData.id;
          if (stableSerialize(duplicate) !== stableSerialize(expectedData)) {
            throw new Error(`El registro ${snapshot.id} cambió después del análisis. Genera un respaldo actualizado.`);
          }
        }
        expectedPatch = { stock, updatedAt: new Date().toISOString(), ...photoPayload, ...additionalFields };
        transaction.update(mainRef, expectedPatch);
      });
      return expectedPatch;
    }

    async function deleteDuplicateDocs(primary, duplicates, expectedMainPatch = null) {
      const ids = duplicates.map(product => product.id);
      for (let offset = 0; offset < ids.length; offset += 300) {
        const chunk = ids.slice(offset, offset + 300);
        await deps.runTransaction(deps.db, async transaction => {
          const primaryRef = deps.doc(deps.db, 'products', primary.id);
          const primarySnapshot = await transaction.get(primaryRef);
          if (!primarySnapshot.exists()) throw new Error('El registro principal ya no existe.');
          const primaryData = primarySnapshot.data();
          for (const [field, expectedValue] of Object.entries(expectedMainPatch || {})) {
            if (stableSerialize(primaryData[field]) !== stableSerialize(expectedValue)) {
              throw new Error(`No se verificó la transferencia del campo «${field}»; se conservaron los duplicados.`);
            }
          }
          const refs = chunk.map(id => deps.doc(deps.db, 'products', id));
          const snapshots = [];
          for (const reference of refs) snapshots.push(await transaction.get(reference));
          for (let index = 0; index < refs.length; index++) {
            if (!snapshots[index].exists()) continue;
            const duplicate = snapshots[index].data();
            if (normalizeAutomaticCode(productCode(duplicate)) !== normalizeAutomaticCode(productCode(primaryData))) {
              throw new Error(`El código de ${refs[index].id} cambió; no se eliminó.`);
            }
            const expected = duplicates.find(product => product.id === refs[index].id);
            if (!expected) throw new Error(`No se puede verificar el registro ${refs[index].id}.`);
            const expectedData = { ...expected };
            delete expectedData.id;
            if (stableSerialize(duplicate) !== stableSerialize(expectedData)) {
              throw new Error(`El registro ${refs[index].id} cambió antes de eliminarse; no se eliminó.`);
            }
          }
          refs.forEach((reference, index) => {
            if (snapshots[index].exists()) transaction.delete(reference);
          });
        });
      }
    }

    async function mergeSelected(group, state) {
      if (busy || !requireAdmin()) return;
      const duplicates = getSelectedDuplicates(group, state);
      const stock = Number(state.stockValue);
      if (!duplicates.length || !Number.isSafeInteger(stock) || stock < 0) {
        setStatus('Selecciona registros duplicados y un stock final entero no negativo.');
        return;
      }
      if (!state.prepared || !state.backupConfirmed ||
          state.prepared.operationSignature !== signatureForOperation(group, state)) {
        setStatus('Primero descarga y confirma un respaldo actualizado.');
        return;
      }
      const primary = group.products.find(product => product.id === state.primaryId);
      const duplicateIds = new Set(duplicates.map(product => product.id));
      if (!primary) {
        setStatus('No se encuentra el registro principal. Vuelve a analizar el inventario.');
        return;
      }
      const accepted = global.confirm(
        `Se conservará ${primary.name || primary.id} (${primary.id}) con stock ${stock}. ` +
        `Se fusionarán las fotografías únicas y las referencias ` +
        `existentes en pedidos/configuración. Variantes, precio, marca y categoría serán las del principal. ` +
        `Se eliminarán ${duplicates.length} documento(s) duplicado(s). ¿Confirmas?`
      );
      if (!accepted) return;

      busy = true;
      analyzeButton.disabled = true;
      setStatus('Verificando que el respaldo siga vigente…');
      renderGroups();
      try {
        const data = await readDataset();
        if (fingerprint(data) !== state.prepared.fingerprint) {
          state.prepared = null;
          state.backupConfirmed = false;
          throw new Error('El inventario o sus referencias cambiaron después del respaldo. Descarga un respaldo nuevo antes de continuar.');
        }
        if (state.prepared.operationSignature !== signatureForOperation(group, state)) {
          state.prepared = null;
          state.backupConfirmed = false;
          throw new Error('La selección cambió después del respaldo. Descarga uno nuevo antes de continuar.');
        }
        const currentGroup = findCurrentGroup(data, group, state);
        const currentPrimary = currentGroup.products.find(product => product.id === state.primaryId);
        const currentDuplicates = state.prepared.duplicateIds
          .map(id => currentGroup.products.find(product => product.id === id))
          .filter(Boolean);
        if (!currentPrimary || currentDuplicates.length !== state.prepared.duplicateIds.length) {
          throw new Error('Los registros seleccionados cambiaron; vuelve a analizar el inventario.');
        }
        setStatus('Fusionando fotografías y protegiendo las referencias…');
        const expectedMainPatch = await transferProductData(data, group, currentPrimary, currentDuplicates, stock);
        await commitReferenceRemaps(data, duplicateIds, currentPrimary.id);
        setStatus('Verificando que ya no queden referencias a los duplicados…');
        await verifyReferencesRemapped(duplicateIds);
        setStatus('Eliminando registros duplicados confirmados…');
        await deleteDuplicateDocs(currentPrimary, currentDuplicates, expectedMainPatch);
        await deps.loadProducts();
        state.prepared = null;
        state.backupConfirmed = false;
        state.message = `${currentDuplicates.length} registros fusionados y eliminados. El stock final conservado es ${stock}.`;
        setStatus(state.message);
        busy = false;
        await analyzeInventory();
      } catch (error) {
        console.error('[PRODUCTOS DUPLICADOS] No se completó la fusión:', error);
        state.prepared = null;
        state.backupConfirmed = false;
        state.message = error?.message || 'No se completó la fusión.';
        setStatus(`${state.message} Los registros que no se eliminaron permanecen en Firestore.`);
      } finally {
        busy = false;
        analyzeButton.disabled = false;
        renderGroups();
      }
    }

    function automaticPlanSignature(plan) {
      return global.ProductDuplicateTools.stableSerialize(plan.map(group => ({
        key: group.key,
        primaryId: group.primary.id,
        duplicateIds: group.duplicates.map(product => product.id).sort(),
        stock: group.stock,
        fields: group.fields
      })));
    }

    function makeAutomaticBackup(data, plan) {
      return {
        schema: 'cris-products-automatic-merge-backup-v1',
        generatedAt: new Date().toISOString(),
        projectId: 'cris-cosmeticos-accesorios',
        operation: {
          groups: plan.map(group => ({
            code: group.code,
            primaryId: group.primary.id,
            duplicateIds: group.duplicates.map(product => product.id),
            stockPreserved: group.stock
          }))
        },
        products: data.productDocs.map(snapshot => ({ ...snapshot.data(), id: snapshot.id })),
        orders: data.orders.map(snapshot => ({ ...snapshot.data(), id: snapshot.id })),
        orderRequests: data.requests.map(snapshot => ({ ...snapshot.data(), id: snapshot.id })),
        catalogConfig: data.storefrontExists ? { storefront: data.storefront } : null
      };
    }

    function updateReviewPlan(data) {
      groups = global.ProductDuplicateTools.findDuplicateGroups(data.products);
      autoPlan = global.ProductDuplicateTools.analyzeAutomaticMerges(
        data.products,
        data.orders,
        deps.isValidImageUrl,
        deps.canonicalImageKey,
        deps.getCloudinaryPublicId
      );
      groupStates = new Map();
      renderGroups();
      renderNameDuplicates(global.ProductDuplicateTools.findNameDuplicateGroups(data.products));
    }

    function renderNameDuplicates(nameGroups) {
      let panel = document.getElementById('productDuplicatesByName');
      const summaryElement = document.getElementById('productDuplicatesSummary');
      if (!panel) {
        panel = document.createElement('details');
        panel.id = 'productDuplicatesByName';
        panel.className = 'product-duplicate-name-panel';
        summaryElement?.closest('div')?.insertAdjacentElement('afterend', panel);
      }
      if (!panel.isConnected) return;
      const title = document.createElement('summary');
      title.textContent = nameGroups.length
        ? `Posibles duplicados por nombre con códigos distintos: ${nameGroups.length} grupos (solo revisión manual)`
        : 'No se encontraron posibles duplicados por nombre con códigos distintos.';
      const note = document.createElement('p');
      note.className = 'text-xs text-slate-600';
      note.textContent = 'Coinciden nombre y marca sin tener en cuenta tildes, signos ni mayúsculas. Pueden ser productos distintos (por ejemplo, tamaños o tonos): no se fusionan ni se modifican.';
      const list = document.createElement('ul');
      list.className = 'product-duplicate-name-list';
      nameGroups.slice(0, 200).forEach(group => {
        const item = document.createElement('li');
        const heading = document.createElement('strong');
        heading.textContent = group.brand ? `${group.name} · ${group.brand}` : group.name;
        const codes = document.createElement('span');
        codes.textContent = group.products.map(product => `${productCode(product) || 'sin código'} (stock ${Number(product.stock) || 0}, $${Number(product.price || 0).toFixed(2)})`).join(' · ');
        item.append(heading, codes);
        list.append(item);
      });
      panel.replaceChildren(title, note, list);
    }

    async function mergeAllAutomatic() {
      if (busy || !requireAdmin()) return;
      busy = true;
      autoReport.textContent = '';
      setAutoProgress(0, 'Analizando productos y referencias…');
      setStatus('Analizando todo el inventario antes de preparar la fusión…');
      renderGroups();
      const failures = [];
      const transferredGroups = [];
      const referenceReadyGroups = [];
      let mutationsStarted = false;
      try {
        dataset = await readDataset();
        updateReviewPlan(dataset);
        const plan = autoPlan.automaticGroups;
        const productCount = plan.reduce((count, group) => count + group.duplicates.length, 0);
        setStatus(
          `Análisis completo: ${productCount} producto(s) fusionable(s) en ${plan.length} grupo(s); ` +
          `${autoPlan.reviewGroups.length} grupo(s) requieren revisión manual.`
        );
        setAutoProgress(0, `${productCount} producto(s) listos para fusionar · ${autoPlan.reviewGroups.length} grupo(s) manuales.`);
        await new Promise(resolve => global.setTimeout(resolve, 0));
        if (!plan.length) {
          autoReport.textContent = 'No hay coincidencias exactas elegibles. No se generó respaldo ni se modificó el inventario.';
          return;
        }

        const backup = makeAutomaticBackup(dataset, plan);
        const date = new Date().toISOString().replace(/[:.]/g, '-');
        deps.downloadJson(`cris-respaldo-fusion-automatica-${date}.json`, backup);
        const accepted = global.confirm(
          `Se encontraron ${productCount} documento(s) duplicado(s) en ${plan.length} grupo(s). ` +
          `Se descargó un respaldo completo de productos, pedidos, solicitudes y configuración. ` +
          `Se conservará el stock existente una sola vez y no se borrará ninguna foto de Cloudinary. ` +
          `¿Confirmas la fusión automática de todas las coincidencias exactas?`
        );
        if (!accepted) {
          autoReport.textContent = 'Operación cancelada. El respaldo se descargó y no se modificó el inventario.';
          setAutoProgress(0, 'Cancelada por el administrador.');
          return;
        }

        const currentData = await readDataset();
        if (fingerprint(currentData) !== fingerprint(dataset)) {
          throw new Error('El inventario cambió después del respaldo. No se aplicaron fusiones; vuelve a analizar y genera otro respaldo.');
        }
        updateReviewPlan(currentData);
        if (automaticPlanSignature(autoPlan.automaticGroups) !== automaticPlanSignature(plan)) {
          throw new Error('La selección automática cambió después del respaldo. No se aplicaron fusiones.');
        }
        const currentPlan = autoPlan.automaticGroups;
        const total = currentPlan.length;

        for (let index = 0; index < total; index++) {
          const group = currentPlan[index];
          const duplicateIds = new Set(group.duplicates.map(product => product.id));
          setAutoProgress(5 + (index / total) * 35, `Transfiriendo información ${index + 1} de ${total}: ${group.code}…`);
          mutationsStarted = true;
          try {
            group.expectedMainPatch = await transferProductData(
              currentData,
              group,
              group.primary,
              group.duplicates,
              group.stock,
              group.fields
            );
            transferredGroups.push(group);
          } catch (error) {
            failures.push({ code: group.code, ids: [...duplicateIds], phase: 'transferencia', error: error.message });
          }
        }

        for (let index = 0; index < transferredGroups.length; index++) {
          const group = transferredGroups[index];
          setAutoProgress(
            40 + ((index + 1) / transferredGroups.length) * 20,
            `Verificando y remapeando referencias ${index + 1} de ${transferredGroups.length}: ${group.code}…`
          );
          try {
            const duplicateIds = new Set(group.duplicates.map(product => product.id));
            await commitReferenceRemaps(currentData, duplicateIds, group.primary.id);
            referenceReadyGroups.push(group);
          } catch (error) {
            failures.push({
              code: group.code,
              ids: group.duplicates.map(product => product.id),
              phase: 'referencias',
              error: error.message
            });
          }
        }

        let remainingReferences = new Set();
        if (referenceReadyGroups.length) {
          setAutoProgress(63, 'Verificando pedidos, solicitudes y selecciones antes de eliminar documentos…');
          const verificationData = await readDataset();
          const idsToVerify = new Set(referenceReadyGroups.flatMap(group => group.duplicates.map(product => product.id)));
          remainingReferences = global.ProductDuplicateTools.getRemainingReferenceIds(verificationData, idsToVerify);
        }

        const deletionReadyGroups = referenceReadyGroups.filter(group => {
          const ids = group.duplicates.map(product => product.id);
          const blockedIds = ids.filter(id => remainingReferences.has(id));
          if (blockedIds.length) {
            failures.push({
              code: group.code,
              ids: blockedIds,
              phase: 'verificación',
              error: 'Todavía existen referencias; se conservaron los documentos para protegerlas.'
            });
            return false;
          }
          return true;
        });

        let removedDocuments = 0;
        for (let index = 0; index < deletionReadyGroups.length; index++) {
          const group = deletionReadyGroups[index];
          setAutoProgress(
            65 + ((index + 1) / deletionReadyGroups.length) * 35,
            `Eliminando duplicados verificados ${index + 1} de ${deletionReadyGroups.length}: ${group.code}…`
          );
          try {
            await deleteDuplicateDocs(group.primary, group.duplicates, group.expectedMainPatch);
          } catch (error) {
            failures.push({
              code: group.code,
              ids: group.duplicates.map(product => product.id),
              phase: 'eliminación',
              error: error.message
            });
          }
        }

        await deps.loadProducts();
        dataset = await readDataset();
        updateReviewPlan(dataset);
        const remainingProductIds = new Set(dataset.products.map(product => product.id));
        const selectedGroups = transferredGroups;
        const selectedIds = selectedGroups.flatMap(group => group.duplicates.map(product => product.id));
        removedDocuments = selectedIds.filter(id => !remainingProductIds.has(id)).length;
        const completedGroups = selectedGroups.filter(group =>
          group.duplicates.every(product => !remainingProductIds.has(product.id))
        ).length;
        const failureSummary = failures.slice(0, 5).map(failure =>
          `${failure.code} (${failure.phase}): ${failure.error}`
        );
        const report = [
          `Finalizado: ${completedGroups} de ${transferredGroups.length} grupo(s) transferidos y completados; ${removedDocuments} documento(s) eliminados.`,
          `${failures.length} problema(s) requieren revisión o reintento.`,
          failureSummary.join(' · ')
        ].filter(Boolean).join(' ');
        autoReport.textContent = report;
        setStatus(report);
        setAutoProgress(100, 'Proceso terminado. Revisa el informe y los grupos que permanecen.');
      } catch (error) {
        console.error('[PRODUCTOS DUPLICADOS] Falló la fusión automática:', error);
        const recoveryMessage = mutationsStarted
          ? ' Puede haber transferencias ya aplicadas; los documentos no verificados permanecen para recuperación.'
          : ' No se completó ninguna fusión.';
        autoReport.textContent = `${error.message || 'No se completó la operación.'}${recoveryMessage}`;
        setStatus(autoReport.textContent);
        setAutoProgress(100, 'Proceso detenido; revisa el informe antes de reintentar.');
      } finally {
        busy = false;
        analyzeButton.disabled = false;
        autoMergeButton.disabled = false;
        updateAutoCounts();
        renderGroups();
      }
    }

    async function analyzeInventory() {
      if (busy || !requireAdmin()) return;
      busy = true;
      analyzeButton.disabled = true;
      setStatus('Leyendo inventario y referencias de Firestore…');
      results.replaceChildren();
      summary.textContent = '';
      try {
        dataset = await readDataset();
        updateReviewPlan(dataset);
        const repeatedNames = groups.reduce((count, group) =>
          count + group.sameNameGroups.reduce((sum, sameName) => sum + sameName.length, 0), 0);
        setStatus(groups.length
          ? `Diagnóstico completado: ${groups.length} códigos repetidos; ${repeatedNames} registros están en grupos con el mismo código y nombre. No se modificó ningún documento.`
          : `Diagnóstico completado: ${dataset.products.length} productos y ningún código repetido. No se modificó ningún documento.`);
      } catch (error) {
        console.error('[PRODUCTOS DUPLICADOS] Error al analizar:', error);
        setStatus(`No se pudo analizar el inventario: ${error.message || 'error de Firestore'}. No se realizaron cambios.`);
      } finally {
        busy = false;
        analyzeButton.disabled = false;
        renderGroups();
      }
    }

    analyzeButton.addEventListener('click', analyzeInventory);
    autoMergeButton.addEventListener('click', mergeAllAutomatic);
    reviewManualButton.addEventListener('click', () => {
      results.querySelectorAll('details').forEach(details => { details.open = true; });
      results.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };
})(window);
