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

// Genera automáticamente un logo SVG único y limpio por categoría (sin repetir fotos de productos).
function getCategoryAutoLogoUri(label, family = '') {
  const cleanLabel = String(label || '').trim();
  const key = normalizeBrandKey(`${cleanLabel} ${family}`);
  const palettes = [
    ['#fff0f6', '#fbcfe8', '#be185d', '#f472b6'],
    ['#fdf2f8', '#f5d0fe', '#9d174d', '#e879f9'],
    ['#fff7ed', '#fed7aa', '#c2410c', '#fb923c'],
    ['#f5f3ff', '#ddd6fe', '#6d28d9', '#a78bfa'],
    ['#ecfdf5', '#a7f3d0', '#047857', '#34d399'],
    ['#fff1f2', '#fecdd3', '#be123c', '#fb7185']
  ];
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = ((hash << 5) - hash + key.charCodeAt(i)) | 0;
  const [bg1, bg2, fg, accent] = palettes[Math.abs(hash) % palettes.length];

  let art = '';
  if (/lapiz|lapices|delinead|perfilad/.test(key)) {
    art = `<g transform="rotate(-32 60 60)"><rect x="44" y="24" width="11" height="58" rx="3" fill="${fg}"/><polygon points="44,82 55,82 49.5,95" fill="#fde68a"/><polygon points="47.5,90 51.5,90 49.5,95" fill="${fg}"/><rect x="44" y="24" width="11" height="10" rx="2" fill="${accent}"/><rect x="64" y="28" width="11" height="54" rx="3" fill="#334155"/><polygon points="64,82 75,82 69.5,94" fill="#fde68a"/><polygon points="67.5,89 71.5,89 69.5,94" fill="#be185d"/><rect x="64" y="28" width="11" height="10" rx="2" fill="${accent}"/></g>`;
  } else if (/labial|gloss|lip|tinta|balsamo/.test(key)) {
    art = `<rect x="46" y="64" width="28" height="34" rx="5" fill="#1f2937"/><rect x="50" y="54" width="20" height="14" rx="3" fill="#f59e0b"/><path d="M52 54V33c0-5 16-12 16-3v24Z" fill="${fg}"/><path d="M56 35c3-2 7-2 9 0" stroke="#fff" stroke-width="2.5" stroke-linecap="round" opacity=".65"/>`;
  } else if (/pestana|pestanina|rimel|mascara/.test(key)) {
    art = `<path d="M26 68c16-22 52-22 68 0" fill="none" stroke="${fg}" stroke-width="5.5" stroke-linecap="round"/><path d="M36 58l-7-14M48 52l-4-16M60 50v-17M72 52l4-16M84 58l7-14" stroke="${fg}" stroke-width="4" stroke-linecap="round"/><circle cx="88" cy="34" r="3.5" fill="${accent}"/>`;
  } else if (/ceja|brocha|pincel/.test(key)) {
    art = `<path d="M26 52c14-14 36-15 68-2-18 2-40 4-68 2Z" fill="${fg}"/><line x1="34" y1="84" x2="86" y2="62" stroke="#334155" stroke-width="5" stroke-linecap="round"/><ellipse cx="86" cy="62" rx="9" ry="4.5" transform="rotate(-23 86 62)" fill="${accent}"/>`;
  } else if (/capilar|cabello|shampoo|acondicionador|mascarilla|tratamiento/.test(key)) {
    art = `<rect x="36" y="48" width="48" height="42" rx="10" fill="${fg}"/><rect x="33" y="38" width="54" height="13" rx="6" fill="#1f2937"/><rect x="44" y="59" width="32" height="19" rx="5" fill="#fff" opacity=".92"/><path d="M60 74c-6-4-7-10-1-13 5 3 6 9 1 13Z" fill="${accent}"/>`;
  } else if (/facial|skincare|serum|crema|protector|limpiador|tonico/.test(key)) {
    art = `<rect x="44" y="50" width="32" height="44" rx="10" fill="${fg}"/><rect x="52" y="38" width="16" height="14" rx="3" fill="#1f2937"/><rect x="56" y="25" width="8" height="15" rx="4" fill="${accent}"/><path d="M60 62c6 8 9 12 9 16a9 9 0 1 1-18 0c0-4 3-8 9-16Z" fill="#fff" opacity=".9"/>`;
  } else if (/base|polvo|rubor|sombra|paleta|corrector|contorno|iluminador/.test(key)) {
    art = `<rect x="28" y="34" width="64" height="52" rx="12" fill="#1f2937"/><circle cx="46" cy="52" r="10" fill="${fg}"/><circle cx="74" cy="52" r="10" fill="${accent}"/><circle cx="46" cy="72" r="7" fill="#fbcfe8"/><circle cx="74" cy="72" r="7" fill="#fde68a"/>`;
  } else if (/vestir|lenceria|ropa|faja|top|brasier|prenda/.test(key)) {
    art = `<path d="M36 34v18c0 12 10 22 24 22s24-10 24-22V34" fill="none" stroke="${fg}" stroke-width="5" stroke-linecap="round"/><path d="M32 56c0-10 14-14 28-4 14-10 28-6 28 4 0 16-14 26-28 22-14 4-28-6-28-22Z" fill="${fg}"/><circle cx="60" cy="58" r="4" fill="#fff"/>`;
  } else if (/collar|arete|pulsera|anillo|joya|reloj|accesorio/.test(key)) {
    art = `<polygon points="60,28 86,50 60,92 34,50" fill="${fg}"/><polygon points="60,28 74,50 60,92 46,50" fill="${accent}" opacity=".65"/><line x1="34" y1="50" x2="86" y2="50" stroke="#fff" stroke-width="2.5" opacity=".75"/>`;
  } else if (/cartera|bolso|mochila|billetera/.test(key)) {
    art = `<path d="M46 46v-8a14 14 0 0 1 28 0v8" fill="none" stroke="${fg}" stroke-width="5.5" stroke-linecap="round"/><rect x="30" y="46" width="60" height="44" rx="12" fill="${fg}"/><rect x="52" y="60" width="16" height="9" rx="4" fill="#fff" opacity=".9"/>`;
  } else if (/perfume|fragancia|splash|colonia/.test(key)) {
    art = `<rect x="51" y="26" width="18" height="12" rx="3" fill="#1f2937"/><rect x="55" y="38" width="10" height="8" fill="${accent}"/><rect x="36" y="46" width="48" height="44" rx="14" fill="${fg}"/><rect x="46" y="58" width="28" height="20" rx="4" fill="#fff" opacity=".9"/>`;
  } else if (/una|esmalte|manicure|pedicure/.test(key)) {
    art = `<rect x="52" y="24" width="16" height="26" rx="4" fill="#1f2937"/><rect x="39" y="50" width="42" height="40" rx="10" fill="${fg}"/><rect x="48" y="60" width="10" height="20" rx="5" fill="#fff" opacity=".4"/>`;
  } else if (/tecnolog|audifono|parlante|smartwatch|cable|cargador|funda|gadget/.test(key)) {
    art = `<path d="M32 66v-6a28 28 0 0 1 56 0v6" fill="none" stroke="${fg}" stroke-width="6" stroke-linecap="round"/><rect x="26" y="60" width="14" height="26" rx="7" fill="${fg}"/><rect x="80" y="60" width="14" height="26" rx="7" fill="${fg}"/>`;
  } else {
    const words = cleanLabel.split(/\s+/).filter(Boolean);
    const initials = (words.length >= 2 ? words[0][0] + words[1][0] : cleanLabel.slice(0, 2)).toUpperCase() || 'CC';
    art = `<text x="60" y="71" fill="${fg}" font-family="Arial,sans-serif" font-size="38" font-weight="800" text-anchor="middle">${escapeHtml(initials)}</text>`;
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bg1}"/><stop offset="100%" stop-color="${bg2}"/></linearGradient></defs><circle cx="60" cy="60" r="58" fill="url(#g)"/><circle cx="92" cy="28" r="5" fill="#fff" opacity=".7"/>${art}</svg>`;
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
