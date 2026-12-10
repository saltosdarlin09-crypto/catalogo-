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
  const s = `fill="none" stroke="${stroke}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"`;

  let art = '';
  if (/lapiz|lapices|delinead|perfilad/.test(key)) {
    // Delineador / lápiz labial fino minimalista
    art = `<g transform="rotate(-35 60 60)"><rect x="52" y="24" width="16" height="54" rx="3" fill="${soft}" fill-opacity=".35" stroke="${stroke}" stroke-width="2.5"/><path d="M52 78l8 18 8-18" ${s}/><path d="M56.5 88h7L60 96Z" fill="${stroke}"/><line x1="52" y1="36" x2="68" y2="36" ${s}/></g>`;
  } else if (/labial|gloss|lip|tinta|balsamo/.test(key)) {
    // Labial estilizado de líneas finas
    art = `<rect x="46" y="64" width="28" height="30" rx="5" fill="${soft}" fill-opacity=".38" stroke="${stroke}" stroke-width="2.5"/><rect x="50" y="52" width="20" height="12" rx="2" fill="#fff" stroke="${stroke}" stroke-width="2.5"/><path d="M52 52V35c0-6 16-12 16-4v21" fill="${stroke}" fill-opacity=".85" stroke="${stroke}" stroke-width="2.2"/><path d="M56 36c3-2 6-2 8-1" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".8"/>`;
  } else if (/pestana|pestanina|rimel|mascara/.test(key)) {
    // Pestaña elegante curva minimalista
    art = `<path d="M26 67c18-18 50-18 68 0" ${s} stroke-width="3.2"/><path d="M35 60l-6-13M47 55l-3-15M60 53v-16M73 55l3-15M85 60l6-13" ${s} stroke-width="2.6"/><path d="M38 74c14 6 30 6 44 0" stroke="${soft}" stroke-width="2.4" stroke-linecap="round" fill="none"/>`;
  } else if (/ceja|brocha|pincel/.test(key)) {
    // Brocha / cepillo de cejas minimalista
    art = `<path d="M28 48c16-12 40-12 64-2-18 3-40 4-64 2Z" fill="${stroke}" fill-opacity=".85"/><line x1="34" y1="84" x2="82" y2="62" ${s} stroke-width="3"/><path d="M74 58l14 4M78 55l12 3M82 65l10 2" ${s} stroke-width="2.2"/>`;
  } else if (/capilar|cabello|shampoo|acondicionador|mascarilla|tratamiento/.test(key)) {
    // Frasco botánico capilar minimalista
    art = `<rect x="37" y="49" width="46" height="40" rx="10" fill="${soft}" fill-opacity=".35" stroke="${stroke}" stroke-width="2.5"/><rect x="34" y="38" width="52" height="11" rx="5.5" fill="#fff" stroke="${stroke}" stroke-width="2.5"/><path d="M60 77c-9-5-10-14 0-19 10 5 9 14 0 19Z" fill="${soft}" stroke="${stroke}" stroke-width="2.2"/><line x1="60" y1="62" x2="60" y2="77" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round"/>`;
  } else if (/facial|skincare|serum|crema|protector|limpiador|tonico/.test(key)) {
    // Gotero sérum skincare minimalista
    art = `<rect x="44" y="52" width="32" height="40" rx="9" fill="${soft}" fill-opacity=".35" stroke="${stroke}" stroke-width="2.5"/><rect x="52" y="40" width="16" height="12" rx="3" fill="#fff" stroke="${stroke}" stroke-width="2.4"/><path d="M56 40v-9a4 4 0 0 1 8 0v9" ${s}/><path d="M60 63c5 6 7 10 7 13a7 7 0 1 1-14 0c0-3 2-7 7-13Z" fill="${stroke}" fill-opacity=".85"/>`;
  } else if (/base|polvo|rubor|sombra|paleta|corrector|contorno|iluminador/.test(key)) {
    // Estuche compacto de maquillaje
    art = `<circle cx="60" cy="62" r="28" fill="${soft}" fill-opacity=".32" stroke="${stroke}" stroke-width="2.5"/><circle cx="60" cy="62" r="18" fill="#fff" stroke="${stroke}" stroke-width="2.2"/><path d="M49 56c5-5 15-6 21-1" stroke="${soft}" stroke-width="3" stroke-linecap="round" fill="none"/>`;
  } else if (/vestir|lenceria|ropa|faja|top|brasier|prenda/.test(key)) {
    // Prenda / accesorio de vestir boutique minimalista
    art = `<path d="M38 35v18M82 35v18" ${s}/><path d="M30 62c0-11 13-15 30-5 17-10 30-6 30 5 0 14-13 23-30 18-17 5-30-4-30-18Z" fill="${soft}" fill-opacity=".42" stroke="${stroke}" stroke-width="2.5"/><circle cx="60" cy="61" r="3" fill="${stroke}"/>`;
  } else if (/collar|arete|pulsera|anillo|joya|reloj|accesorio/.test(key)) {
    // Diamante / joya de líneas finas
    art = `<polygon points="60,30 86,52 60,90 34,52" fill="${soft}" fill-opacity=".35" stroke="${stroke}" stroke-width="2.5" stroke-linejoin="round"/><polyline points="34,52 86,52" ${s}/><polyline points="48,30 46,52 60,90 74,52 72,30" ${s} stroke-width="2"/>`;
  } else if (/cartera|bolso|mochila|billetera/.test(key)) {
    // Bolso boutique minimalista
    art = `<path d="M46 47v-7a14 14 0 0 1 28 0v7" ${s} stroke-width="2.8"/><rect x="32" y="47" width="56" height="40" rx="10" fill="${soft}" fill-opacity=".35" stroke="${stroke}" stroke-width="2.5"/><path d="M32 61h56" ${s} stroke-width="2"/><rect x="54" y="57" width="12" height="8" rx="3" fill="#fff" stroke="${stroke}" stroke-width="2.2"/>`;
  } else if (/perfume|fragancia|splash|colonia/.test(key)) {
    // Frasco de perfume minimalista
    art = `<rect x="51" y="28" width="18" height="11" rx="3" fill="#fff" stroke="${stroke}" stroke-width="2.4"/><line x1="60" y1="39" x2="60" y2="47" ${s}/><rect x="37" y="47" width="46" height="42" rx="12" fill="${soft}" fill-opacity=".35" stroke="${stroke}" stroke-width="2.5"/><rect x="47" y="58" width="26" height="18" rx="4" fill="#fff" stroke="${stroke}" stroke-width="2"/>`;
  } else if (/una|esmalte|manicure|pedicure/.test(key)) {
    // Esmalte de uñas minimalista
    art = `<rect x="53" y="26" width="14" height="24" rx="3" fill="${stroke}" fill-opacity=".85"/><rect x="40" y="50" width="40" height="38" rx="9" fill="${soft}" fill-opacity=".42" stroke="${stroke}" stroke-width="2.5"/><line x1="49" y1="60" x2="49" y2="76" stroke="#fff" stroke-width="3" stroke-linecap="round"/>`;
  } else if (/tecnolog|audifono|parlante|smartwatch|cable|cargador|funda|gadget/.test(key)) {
    // Audífonos minimalistas en tono rosa de la tienda
    art = `<path d="M34 64v-4a26 26 0 0 1 52 0v4" ${s} stroke-width="3"/><rect x="28" y="60" width="13" height="24" rx="6.5" fill="${soft}" fill-opacity=".5" stroke="${stroke}" stroke-width="2.5"/><rect x="79" y="60" width="13" height="24" rx="6.5" fill="${soft}" fill-opacity=".5" stroke="${stroke}" stroke-width="2.5"/>`;
  } else {
    // Monograma editorial elegante para cualquier categoría nueva
    const words = cleanLabel.split(/\s+/).filter(Boolean);
    const initials = (words.length >= 2 ? words[0][0] + words[1][0] : cleanLabel.slice(0, 2)).toUpperCase() || 'CC';
    art = `<circle cx="60" cy="60" r="36" fill="none" stroke="${soft}" stroke-width="1.8" stroke-dasharray="3 4"/><text x="60" y="70" fill="${stroke}" font-family="Georgia,serif" font-size="34" font-weight="700" letter-spacing="1" text-anchor="middle">${escapeHtml(initials)}</text>`;
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bg1}"/><stop offset="100%" stop-color="${bg2}"/></linearGradient></defs><circle cx="60" cy="60" r="58" fill="url(#g)"/>${art}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export {
  normalizeBrandKey,
  normalizeSearchValue,
  matchesProductSearch,
  escapeHtml,
  getDefaultSubfamilies,
  getCategoryAutoLogoUri
};
