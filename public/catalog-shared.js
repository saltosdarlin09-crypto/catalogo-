// Utilidades compartidas entre la tienda pública y el panel administrativo.

function normalizeBrandKey(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es');
}

function normalizeSearchValue(value) {
  return normalizeBrandKey(value);
}

// Coincidencias tolerantes a errores: acentos, nombres parciales y un par de letras equivocadas.
// Se compara cada palabra (no cadenas enteras) y se exige coincidencia de TODOS los términos.
function matchesProductSearch(product, query) {
  function searchWordDistance(a, b, limit) {
    if (Math.abs(a.length - b.length) > limit) return limit + 1;
    let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      let minimum = next[0];
      for (let j = 1; j <= b.length; j++) {
        next[j] = Math.min(previous[j] + 1, next[j - 1] + 1,
          previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        minimum = Math.min(minimum, next[j]);
      }
      if (minimum > limit) return limit + 1;
      previous = next;
    }
    return previous[b.length];
  }
  const terms = normalizeBrandKey(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const searchText = [product.name, product.code, product.brand, product.family, product.subfamily].map(normalizeBrandKey).join(' ');
  const words = searchText.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return terms.every(term => {
    if (searchText.includes(term)) return true;
    if (term.length < 5) return false; // Evitar falsos positivos con palabras cortas.
    const tolerance = term.length >= 9 ? 2 : 1;
    return words.some(word => word.startsWith(term) ||
      Math.abs(word.length - term.length) <= tolerance &&
      searchWordDistance(term, word, tolerance) <= tolerance);
  });
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[character]));
}

function getDefaultSubfamilies() {
  return {
    'Cosméticos': ['Bases', 'Correctores', 'Polvos', 'Labiales', 'Sombras', 'Pestañinas', 'Cuidado Facial'],
    'Accesorios': ['Collares', 'Aretes', 'Pulseras', 'Anillos', 'Relojes', 'Carteras', 'Cabello'],
    'Tecnología': ['Smartwatches', 'Audífonos', 'Parlantes', 'Cables & Cargadores', 'Soportes & Fundas', 'Gadgets']
  };
}

// Genera automáticamente un logo SVG minimalista y profesional en la paleta rosa de la tienda.
function getCategoryAutoLogoUri(label, family = '') {
  const cleanLabel = String(label || '').trim();
  const key = normalizeBrandKey(`${cleanLabel} ${family}`);
  // Paleta estrictamente alineada con los tonos de Cris Cosmétics (rosa pastel, pétalo y fucsia elegante).
  const palettes = [
    ['#fff7fa', '#fce7f3', '#be185d', '#f9a8d4'],
    ['#fdf2f8', '#fbcfe8', '#9d174d', '#f472b6'],
    ['#fff5f9', '#fae4f0', '#be185d', '#f5b5d4']
  ];
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = ((hash << 5) - hash + key.charCodeAt(i)) | 0;
  const [bg1, bg2, stroke, soft] = palettes[Math.abs(hash) % palettes.length];
  const line = (w = 2.6) => `fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"`;

  let art = '';
  if (/lapiz|lapices|delinead|perfilad/.test(key)) {
    // Delineador / lápiz labial fino minimalista
    art = `<g transform="rotate(-35 60 60)"><rect x="52" y="24" width="16" height="54" rx="3" fill="${soft}" fill-opacity=".35" stroke="${stroke}" stroke-width="2.5"/><path d="M52 78l8 18 8-18" ${line(2.5)}/><path d="M56.5 88h7L60 96Z" fill="${stroke}"/><line x1="52" y1="36" x2="68" y2="36" ${line(2.5)}/></g>`;
  } else if (/labial|gloss|lip|tinta|balsamo/.test(key)) {
    // Labial estilizado de líneas finas
    art = `<rect x="46" y="64" width="28" height="30" rx="5" fill="${soft}" fill-opacity=".38" stroke="${stroke}" stroke-width="2.5"/><rect x="50" y="52" width="20" height="12" rx="2" fill="#fff" stroke="${stroke}" stroke-width="2.5"/><path d="M52 52V35c0-6 16-12 16-4v21" fill="${stroke}" fill-opacity=".85" stroke="${stroke}" stroke-width="2.2"/><path d="M56 36c3-2 6-2 8-1" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".8"/>`;
  } else if (/pestana|pestanina|rimel|mascara/.test(key)) {
    // Pestaña elegante curva minimalista
    art = `<path d="M26 67c18-18 50-18 68 0" ${line(3.2)}/><path d="M35 60l-6-13M47 55l-3-15M60 53v-16M73 55l3-15M85 60l6-13" ${line(2.6)}/><path d="M38 74c14 6 30 6 44 0" stroke="${soft}" stroke-width="2.4" stroke-linecap="round" fill="none"/>`;
  } else if (/ceja|brocha|pincel/.test(key)) {
    // Brocha / cepillo de cejas minimalista
    art = `<path d="M28 48c16-12 40-12 64-2-18 3-40 4-64 2Z" fill="${stroke}" fill-opacity=".85"/><line x1="34" y1="84" x2="82" y2="62" ${line(3)}/><path d="M74 58l14 4M78 55l12 3M82 65l10 2" ${line(2.2)}/>`;
  } else if (/capilar|cabello|shampoo|acondicionador|mascarilla|tratamiento/.test(key)) {
    // Frasco botánico capilar minimalista
    art = `<rect x="37" y="49" width="46" height="40" rx="10" fill="${soft}" fill-opacity=".35" stroke="${stroke}" stroke-width="2.5"/><rect x="34" y="38" width="52" height="11" rx="5.5" fill="#fff" stroke="${stroke}" stroke-width="2.5"/><path d="M60 77c-9-5-10-14 0-19 10 5 9 14 0 19Z" fill="${soft}" stroke="${stroke}" stroke-width="2.2"/><line x1="60" y1="62" x2="60" y2="77" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round"/>`;
  } else if (/facial|skincare|serum|crema|protector|limpiador|tonico/.test(key)) {
    // Gotero sérum skincare minimalista
    art = `<rect x="44" y="52" width="32" height="40" rx="9" fill="${soft}" fill-opacity=".35" stroke="${stroke}" stroke-width="2.5"/><rect x="52" y="40" width="16" height="12" rx="3" fill="#fff" stroke="${stroke}" stroke-width="2.4"/><path d="M56 40v-9a4 4 0 0 1 8 0v9" ${line(2.5)}/><path d="M60 63c5 6 7 10 7 13a7 7 0 1 1-14 0c0-3 2-7 7-13Z" fill="${stroke}" fill-opacity=".85"/>`;
  } else if (/base|polvo|rubor|sombra|paleta|corrector|contorno|iluminador/.test(key)) {
    // Estuche compacto de maquillaje
    art = `<circle cx="60" cy="62" r="28" fill="${soft}" fill-opacity=".32" stroke="${stroke}" stroke-width="2.5"/><circle cx="60" cy="62" r="18" fill="#fff" stroke="${stroke}" stroke-width="2.2"/><path d="M49 56c5-5 15-6 21-1" stroke="${soft}" stroke-width="3" stroke-linecap="round" fill="none"/>`;
  } else if (/vestir|lenceria|ropa|faja|top|brasier|prenda/.test(key)) {
    // Prenda / accesorio de vestir boutique minimalista
    art = `<path d="M38 35v18M82 35v18" ${line(2.5)}/><path d="M30 62c0-11 13-15 30-5 17-10 30-6 30 5 0 14-13 23-30 18-17 5-30-4-30-18Z" fill="${soft}" fill-opacity=".42" stroke="${stroke}" stroke-width="2.5"/><circle cx="60" cy="61" r="3" fill="${stroke}"/>`;
  } else if (/collar|arete|pulsera|anillo|joya|reloj|accesorio/.test(key)) {
    // Diamante / joya de líneas finas
    art = `<polygon points="60,30 86,52 60,90 34,52" fill="${soft}" fill-opacity=".35" stroke="${stroke}" stroke-width="2.5" stroke-linejoin="round"/><polyline points="34,52 86,52" ${line(2.4)}/><polyline points="48,30 46,52 60,90 74,52 72,30" ${line(2)}/>`;
  } else if (/cartera|bolso|mochila|billetera/.test(key)) {
    // Bolso boutique minimalista
    art = `<path d="M46 47v-7a14 14 0 0 1 28 0v7" ${line(2.8)}/><rect x="32" y="47" width="56" height="40" rx="10" fill="${soft}" fill-opacity=".35" stroke="${stroke}" stroke-width="2.5"/><path d="M32 61h56" ${line(2)}/><rect x="54" y="57" width="12" height="8" rx="3" fill="#fff" stroke="${stroke}" stroke-width="2.2"/>`;
  } else if (/perfume|fragancia|splash|colonia/.test(key)) {
    // Frasco de perfume minimalista
    art = `<rect x="51" y="28" width="18" height="11" rx="3" fill="#fff" stroke="${stroke}" stroke-width="2.4"/><line x1="60" y1="39" x2="60" y2="47" ${line(2.4)}/><rect x="37" y="47" width="46" height="42" rx="12" fill="${soft}" fill-opacity=".35" stroke="${stroke}" stroke-width="2.5"/><rect x="47" y="58" width="26" height="18" rx="4" fill="#fff" stroke="${stroke}" stroke-width="2"/>`;
  } else if (/una|esmalte|manicure|pedicure/.test(key)) {
    // Esmalte de uñas minimalista
    art = `<rect x="53" y="26" width="14" height="24" rx="3" fill="${stroke}" fill-opacity=".85"/><rect x="40" y="50" width="40" height="38" rx="9" fill="${soft}" fill-opacity=".42" stroke="${stroke}" stroke-width="2.5"/><line x1="49" y1="60" x2="49" y2="76" stroke="#fff" stroke-width="3" stroke-linecap="round"/>`;
  } else if (/tecnolog|audifono|parlante|smartwatch|cable|cargador|funda|gadget/.test(key)) {
    // Audífonos minimalistas en tono rosa de la tienda
    art = `<path d="M34 64v-4a26 26 0 0 1 52 0v4" ${line(3)}/><rect x="28" y="60" width="13" height="24" rx="6.5" fill="${soft}" fill-opacity=".5" stroke="${stroke}" stroke-width="2.5"/><rect x="79" y="60" width="13" height="24" rx="6.5" fill="${soft}" fill-opacity=".5" stroke="${stroke}" stroke-width="2.5"/>`;
  } else {
    // Monograma editorial elegante para cualquier categoría nueva
    const words = cleanLabel.split(/\s+/).filter(Boolean);
    const initials = (words.length >= 2 ? words[0][0] + words[1][0] : cleanLabel.slice(0, 2)).toUpperCase() || 'CC';
    art = `<circle cx="60" cy="60" r="36" fill="none" stroke="${soft}" stroke-width="1.8" stroke-dasharray="3 4"/><text x="60" y="70" fill="${stroke}" font-family="Georgia,serif" font-size="34" font-weight="700" letter-spacing="1" text-anchor="middle">${escapeHtml(initials)}</text>`;
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bg1}"/><stop offset="100%" stop-color="${bg2}"/></linearGradient></defs><circle cx="60" cy="60" r="58" fill="url(#g)"/>${art}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

// ---------- Ordenamiento estratégico del catálogo (100% en memoria, 0 lecturas extra a Firestore) ----------
function parseProductPriority(product) {
  const raw = product?.prioridad ?? product?.priority;
  if (raw === '' || raw === null || raw === undefined) return null;
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function isProductFeatured(product) {
  return Boolean(product?.destacado === true || product?.featured === true);
}

function isValidHttpDisplayUrl(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith('data:image/svg+xml')) return false;
  if (/product-placeholder\.svg/i.test(trimmed)) return false;
  try {
    const url = new URL(trimmed);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

function hasValidDisplayPhoto(product, brokenImageIds) {
  if (!product || typeof product !== 'object') return false;
  const id = String(product.id || '');
  if (id && brokenImageIds && typeof brokenImageIds.has === 'function' && brokenImageIds.has(id)) {
    return false;
  }
  const images = Array.isArray(product.images) ? product.images : [];
  if (images.some(item => isValidHttpDisplayUrl(typeof item === 'string' ? item : item?.url))) {
    return true;
  }
  return isValidHttpDisplayUrl(product.image);
}

function defaultProductTimestamp(product) {
  const candidates = [product?.createdAt, product?.newAt, product?.lastRestockedAt];
  let best = 0;
  for (const val of candidates) {
    if (!val) continue;
    let ms = NaN;
    if (typeof val === 'number') ms = val > 1e11 ? val : val * 1000;
    else if (val instanceof Date) ms = val.getTime();
    else if (typeof val === 'string') ms = Date.parse(val);
    else if (typeof val.toDate === 'function') ms = val.toDate().getTime();
    else if (typeof val.seconds === 'number') ms = val.seconds * 1000;
    else if (typeof val._seconds === 'number') ms = val._seconds * 1000;
    if (Number.isFinite(ms) && ms > best) best = ms;
  }
  return best;
}

// Intercala suavemente por familia Y por subfamilia dentro de cada familia
// para que la vitrina se vea variada desde la primera fila sin juntar bloques repetidos.
function interleaveCatalogProducts(items) {
  if (!Array.isArray(items) || items.length <= 2) return Array.isArray(items) ? [...items] : [];

  // 1) Agrupar por familia -> subfamilia conservando el orden interno (más recientes primero).
  const familyMap = new Map();
  for (const product of items) {
    const familyKey = normalizeBrandKey(product?.family || 'general') || 'general';
    const subKey = normalizeBrandKey(product?.subfamily || 'general') || 'general';
    if (!familyMap.has(familyKey)) familyMap.set(familyKey, new Map());
    const subMap = familyMap.get(familyKey);
    if (!subMap.has(subKey)) subMap.set(subKey, []);
    subMap.get(subKey).push(product);
  }

  // 2) Dentro de cada familia, repartir proporcionalmente por subfamilias
  //    para evitar que la subfamilia más numerosa se amontone al final.
  const familyQueues = [];
  for (const [familyKey, subMap] of familyMap.entries()) {
    const subQueues = [...subMap.entries()].map(([subKey, arr]) => ({
      subKey,
      items: arr,
      total: arr.length,
      picked: 0
    }));
    const familyTotal = subQueues.reduce((sum, q) => sum + q.total, 0);
    const mergedFamily = [];
    let lastSubKey = '';
    while (mergedFamily.length < familyTotal) {
      let bestSub = null;
      let bestScore = Number.POSITIVE_INFINITY;
      for (const q of subQueues) {
        if (q.picked >= q.total) continue;
        let score = q.picked / q.total;
        if (q.subKey === lastSubKey) score += 0.0001;
        if (score < bestScore) {
          bestScore = score;
          bestSub = q;
        }
      }
      if (!bestSub) break;
      mergedFamily.push(bestSub.items[bestSub.picked]);
      bestSub.picked++;
      lastSubKey = bestSub.subKey;
    }
    familyQueues.push({
      familyKey,
      items: mergedFamily,
      total: mergedFamily.length,
      picked: 0
    });
  }

  if (familyQueues.length <= 1) return familyQueues[0]?.items || [];

  // 3) Repartir proporcionalmente entre familias desde la posición 0:
  //    cada familia aparece pronto en las primeras filas y sus productos se espacian uniformemente
  //    (nunca todos los de una familia al principio y el resto al final).
  const result = [];
  const totalCount = items.length;
  let lastFamilyKey = '';
  while (result.length < totalCount) {
    let bestQueue = null;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const q of familyQueues) {
      if (q.picked >= q.total) continue;
      // Progreso normalizado (picked / total): la familia menos avanzada en su proporción va primero.
      // Penalización leve si coincide con la familia inmediatamente anterior para evitar adyacentes.
      let score = q.picked / q.total;
      if (q.familyKey === lastFamilyKey) score += 0.0001;
      if (score < bestScore) {
        bestScore = score;
        bestQueue = q;
      }
    }
    if (!bestQueue) break;
    result.push(bestQueue.items[bestQueue.picked]);
    bestQueue.picked++;
    lastFamilyKey = bestQueue.familyKey;
  }
  return result;
}

function sortCatalogProductsStrategically(products, options = {}) {
  const list = Array.isArray(products) ? products : [];
  if (list.length <= 1) return [...list];

  const {
    brokenImageIds = null,
    isNewFn = null,
    getDateFn = defaultProductTimestamp,
    interleave = true,
    now = Date.now()
  } = options;

  const FIFTEEN_DAYS_MS = 15 * 24 * 60 * 60 * 1000;
  const checkIsNew = product => {
    if (typeof isNewFn === 'function') return Boolean(isNewFn(product, now));
    const ts = getDateFn(product);
    return ts > 0 && ts <= now && now - ts < FIFTEEN_DAYS_MS;
  };
  const compareFreshness = (a, b) => {
    const stockA = Number(a?.stock || 0) > 0 ? 1 : 0;
    const stockB = Number(b?.stock || 0) > 0 ? 1 : 0;
    if (stockA !== stockB) return stockB - stockA;
    const dateDiff = (getDateFn(b) || 0) - (getDateFn(a) || 0);
    if (dateDiff !== 0) return dateDiff;
    return String(a?.name || '').localeCompare(String(b?.name || ''), 'es');
  };

  const withPhoto = [];
  const withoutPhoto = [];
  for (const product of list) {
    if (hasValidDisplayPhoto(product, brokenImageIds)) withPhoto.push(product);
    else withoutPhoto.push(product);
  }

  // Jerarquía dentro de productos con foto válida:
  // 1) Destacados con prioridad numérica fija (orden estricto 1, 2, 3...)
  // 2) Destacados sin prioridad fija (intercalados para mantener variedad)
  // 3) Ingresos nuevos (< 15 días), ordenados recientes primero e intercalados
  // 4) Resto del catálogo con foto, disponibles primero, recientes primero e intercalados
  const pinnedFeatured = [];
  const flexFeatured = [];
  const recentNew = [];
  const regular = [];

  for (const product of withPhoto) {
    const featured = isProductFeatured(product);
    const priority = parseProductPriority(product);
    if (featured && priority !== null) pinnedFeatured.push(product);
    else if (featured) flexFeatured.push(product);
    else if (checkIsNew(product)) recentNew.push(product);
    else regular.push(product);
  }

  pinnedFeatured.sort((a, b) => {
    const prioDiff = parseProductPriority(a) - parseProductPriority(b);
    if (prioDiff !== 0) return prioDiff;
    return compareFreshness(a, b);
  });

  flexFeatured.sort(compareFreshness);
  recentNew.sort(compareFreshness);
  regular.sort(compareFreshness);
  withoutPhoto.sort((a, b) => {
    const featDiff = (isProductFeatured(b) ? 1 : 0) - (isProductFeatured(a) ? 1 : 0);
    if (featDiff !== 0) return featDiff;
    return compareFreshness(a, b);
  });

  const orderedFlexFeatured = interleave ? interleaveCatalogProducts(flexFeatured) : flexFeatured;
  const orderedRecentNew = interleave ? interleaveCatalogProducts(recentNew) : recentNew;
  const orderedRegular = interleave ? interleaveCatalogProducts(regular) : regular;

  return [
    ...pinnedFeatured,
    ...orderedFlexFeatured,
    ...orderedRecentNew,
    ...orderedRegular,
    ...withoutPhoto
  ];
}

export {
  normalizeBrandKey,
  normalizeSearchValue,
  matchesProductSearch,
  escapeHtml,
  getDefaultSubfamilies,
  getCategoryAutoLogoUri,
  hasValidDisplayPhoto,
  parseProductPriority,
  isProductFeatured,
  interleaveCatalogProducts,
  sortCatalogProductsStrategically
};
