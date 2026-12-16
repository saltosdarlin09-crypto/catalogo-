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

// Mapa centralizado de iconos Lucide Icons (SVG inline ligero, compartido entre tienda y panel administrativo).
const LUCIDE_ICON_PATHS = {
  house: '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  heart: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
  'shopping-cart': '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
  'shopping-bag': '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
  'share-2': '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" x2="15.42" y1="13.51" y2="17.49"/><line x1="15.41" x2="8.59" y1="6.51" y2="10.49"/>',
  'link-2': '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  'layout-grid': '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
  'map-pin': '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
  'circle-help': '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  pencil: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  'trash-2': '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>',
  image: '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  boxes: '<path d="M2.97 12.92A2 2 0 0 0 2 14.63v3.24a2 2 0 0 0 .97 1.71l3 1.8a2 2 0 0 0 2.06 0L12 19v-5.5l-5-3-4.03 2.42Z"/><path d="m7 16.5-4.74-2.85"/><path d="m7 16.5 5-3"/><path d="M7 16.5v5.17"/><path d="M12 13.5V19l3.97 2.38a2 2 0 0 0 2.06 0l3-1.8a2 2 0 0 0 .97-1.71v-3.24a2 2 0 0 0-.97-1.71L17 10.5l-5 3Z"/><path d="m17 16.5-5-3"/><path d="m17 16.5 4.74-2.85"/><path d="M17 16.5v5.17"/><path d="M7.97 4.42A2 2 0 0 0 7 6.13v4.37l5 3 5-3V6.13a2 2 0 0 0-.97-1.71l-3-1.8a2 2 0 0 0-2.06 0l-3 1.8Z"/><path d="M12 8 7.26 5.15"/><path d="m12 8 4.74-2.85"/><path d="M12 13.5V8"/>',
  'package-check': '<path d="m16 16 2 2 4-4"/><path d="M21 10V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l2-1.14"/><path d="m7.5 4.27 9 5.15"/><polyline points="3.29 7 12 12 20.71 7"/><line x1="12" x2="12" y1="22" y2="12"/>',
  'zoom-in': '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/><path d="M11 8v6"/><path d="M8 11h6"/>',
  'zoom-out': '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/><path d="M8 11h6"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  'chevron-left': '<path d="m15 18-6-6 6-6"/>',
  'chevron-right': '<path d="m9 18 6-6-6-6"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  sparkles: '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/><path d="M4 17v2"/><path d="M5 18H3"/>',
  gem: '<path d="M6 3h12l4 6-10 13L2 9Z"/><path d="M11 3 8 9l4 13 4-13-3-6"/><path d="M2 9h20"/>',
  laptop: '<path d="M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9m16 0H4m16 0 1.28 2.55a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45L4 16"/>',
  phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>',
  tag: '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/>'
};

function lucideIconMarkup(name, extraClass = '') {
  const path = LUCIDE_ICON_PATHS[name] || '';
  return `<svg class="cris-lucide${extraClass ? ` ${extraClass}` : ''}" viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
}

// Identidad canónica de iconos para categorías principales (encabezado, menú móvil, pie de página).
function getFamilyLucideIconName(family) {
  const normalized = normalizeBrandKey(family);
  if (!normalized || normalized === 'all' || normalized === 'todos' || normalized === 'todos los productos') return 'layout-grid';
  if (/\b(cosmet\w*|belleza|maquill\w*)\b/.test(normalized)) return 'sparkles';
  if (/\b(accesor\w*|joya\w*|joyeria\w*|bisuteria\w*)\b/.test(normalized)) return 'gem';
  if (/\b(tecnolog\w*|electr\w*)\b/.test(normalized)) return 'laptop';
  return 'tag';
}

// Genera automáticamente un logo SVG minimalista y canónico por concepto en la paleta rosa de la tienda.
// Mantiene exactamente el mismo símbolo y color para categorías semánticamente equivalentes sin depender de mayúsculas, acentos ni familia.
function resolveCanonicalCategoryConcept(label, family = '') {
  const labelKey = normalizeBrandKey(label);
  const familyKey = normalizeBrandKey(family);

  const conceptMatchers = [
    ['lapiz-labial', /\b(lapiz|lapices|delinead\w*|perfilad\w*)\b/],
    ['labiales', /\b(labial\w*|gloss\w*|lip\w*|tinta\w*|balsamo\w*)\b/],
    ['pestanas', /\b(pestana\w*|pestanina\w*|rimel\w*|mascara\w*)\b/],
    ['cejas-brochas', /\b(ceja\w*|brocha\w*|pincel\w*|esponja\w*|herramienta\w*)\b/],
    ['capilar', /\b(capilar\w*|cabello\w*|shampoo\w*|champu\w*|acondicionador\w*|mascarilla\w*|tratamiento\w*)\b/],
    ['skincare', /\b(facial\w*|skincare|serum\w*|crema\w*|protector\w*|limpiador\w*|tonico\w*|hidratante\w*)\b/],
    ['rostro', /\b(base\w*|polvo\w*|rubor\w*|blush|sombra\w*|paleta\w*|corrector\w*|contorno\w*|iluminador\w*|maquillaje\w*)\b/],
    ['calzado', /\b(calzado\w*|sandalia\w*|zapato\w*|zapatilla\w*|tacon\w*|bota\w*)\b/],
    ['vestir', /\b(vestir|lenceria\w*|ropa\w*|faja\w*|top\w*|brasier\w*|prenda\w*|pijama\w*)\b/],
    ['bolsos', /\b(cartera\w*|bolso\w*|mochila\w*|billetera\w*|cosmetiquera\w*)\b/],
    ['joyeria', /\b(collar\w*|arete\w*|pulsera\w*|anillo\w*|joya\w*|joyeria\w*|reloj\w*|bisuteria\w*)\b/],
    ['perfumes', /\b(perfume\w*|fragancia\w*|splash\w*|colonia\w*|body\s*mist)\b/],
    ['unas', /\b(una|unas|esmalte\w*|manicure\w*|pedicure\w*|acrilic\w*)\b/],
    ['audio', /\b(audifono\w*|auricular\w*|parlante\w*|bocina\w*|speaker\w*)\b/],
    ['carga-cables', /\b(cable\w*|cargador\w*|adaptador\w*|power\s*bank|bateria\w*|soporte\w*|funda\w*)\b/],
    ['hogar-smart', /\b(hogar|inteligente\w*|smart\w*|gadget\w*|lampara\w*|humidificador\w*)\b/]
  ];

  for (const [conceptId, regex] of conceptMatchers) {
    if (regex.test(labelKey)) return { conceptId, normalizedKey: labelKey };
  }

  // Solo si la etiqueta es genérica o coincide directamente con la familia principal, usar el símbolo canónico de familia.
  if (!labelKey || /^(general|otros|varios|cosmeticos|accesorios|tecnologia)$/.test(labelKey)) {
    const scope = labelKey && !/^(general|otros|varios)$/.test(labelKey) ? labelKey : familyKey;
    if (/\b(cosmet\w*|belleza|maquill\w*)\b/.test(scope)) return { conceptId: 'rostro', normalizedKey: 'cosmeticos' };
    if (/\b(accesor\w*|joya\w*)\b/.test(scope)) return { conceptId: 'joyeria', normalizedKey: 'accesorios' };
    if (/\b(tecnolog\w*|electr\w*)\b/.test(scope)) return { conceptId: 'hogar-smart', normalizedKey: 'tecnologia' };
  }

  return { conceptId: 'monogram', normalizedKey: labelKey || 'cc' };
}

function getCategoryAutoLogoUri(label, family = '') {
  const cleanLabel = String(label || '').trim();
  const { conceptId, normalizedKey } = resolveCanonicalCategoryConcept(cleanLabel, family);
  // Paleta fija por concepto canónico (alineada con los tonos de Cris Cosmétics, sin variar por familia ni acentos).
  const palettes = [
    ['#fff7fa', '#fce7f3', '#be185d', '#f9a8d4'],
    ['#fdf2f8', '#fbcfe8', '#9d174d', '#f472b6'],
    ['#fff5f9', '#fae4f0', '#be185d', '#f5b5d4']
  ];
  const conceptPaletteIndex = {
    'lapiz-labial': 0,
    labiales: 1,
    pestanas: 2,
    'cejas-brochas': 0,
    capilar: 1,
    skincare: 2,
    rostro: 0,
    calzado: 1,
    vestir: 2,
    joyeria: 0,
    bolsos: 1,
    perfumes: 2,
    unas: 0,
    audio: 1,
    'carga-cables': 2,
    'hogar-smart': 0
  };
  let paletteIdx = conceptPaletteIndex[conceptId];
  if (paletteIdx === undefined) {
    let hash = 0;
    for (let i = 0; i < normalizedKey.length; i++) hash = ((hash << 5) - hash + normalizedKey.charCodeAt(i)) | 0;
    paletteIdx = Math.abs(hash) % palettes.length;
  }
  const [bg1, bg2, stroke, soft] = palettes[paletteIdx];
  const line = (w = 2.6) => `fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"`;

  let art = '';
  if (conceptId === 'lapiz-labial') {
    art = `<g transform="rotate(-35 60 60)"><rect x="52" y="24" width="16" height="54" rx="3" fill="${soft}" fill-opacity=".35" stroke="${stroke}" stroke-width="2.5"/><path d="M52 78l8 18 8-18" ${line(2.5)}/><path d="M56.5 88h7L60 96Z" fill="${stroke}"/><line x1="52" y1="36" x2="68" y2="36" ${line(2.5)}/></g>`;
  } else if (conceptId === 'labiales') {
    art = `<rect x="46" y="64" width="28" height="30" rx="5" fill="${soft}" fill-opacity=".38" stroke="${stroke}" stroke-width="2.5"/><rect x="50" y="52" width="20" height="12" rx="2" fill="#fff" stroke="${stroke}" stroke-width="2.5"/><path d="M52 52V35c0-6 16-12 16-4v21" fill="${stroke}" fill-opacity=".85" stroke="${stroke}" stroke-width="2.2"/><path d="M56 36c3-2 6-2 8-1" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".8"/>`;
  } else if (conceptId === 'pestanas') {
    art = `<path d="M26 67c18-18 50-18 68 0" ${line(3.2)}/><path d="M35 60l-6-13M47 55l-3-15M60 53v-16M73 55l3-15M85 60l6-13" ${line(2.6)}/><path d="M38 74c14 6 30 6 44 0" stroke="${soft}" stroke-width="2.4" stroke-linecap="round" fill="none"/>`;
  } else if (conceptId === 'cejas-brochas') {
    art = `<path d="M28 48c16-12 40-12 64-2-18 3-40 4-64 2Z" fill="${stroke}" fill-opacity=".85"/><line x1="34" y1="84" x2="82" y2="62" ${line(3)}/><path d="M74 58l14 4M78 55l12 3M82 65l10 2" ${line(2.2)}/>`;
  } else if (conceptId === 'capilar') {
    art = `<rect x="37" y="49" width="46" height="40" rx="10" fill="${soft}" fill-opacity=".35" stroke="${stroke}" stroke-width="2.5"/><rect x="34" y="38" width="52" height="11" rx="5.5" fill="#fff" stroke="${stroke}" stroke-width="2.5"/><path d="M60 77c-9-5-10-14 0-19 10 5 9 14 0 19Z" fill="${soft}" stroke="${stroke}" stroke-width="2.2"/><line x1="60" y1="62" x2="60" y2="77" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round"/>`;
  } else if (conceptId === 'skincare') {
    art = `<rect x="44" y="52" width="32" height="40" rx="9" fill="${soft}" fill-opacity=".35" stroke="${stroke}" stroke-width="2.5"/><rect x="52" y="40" width="16" height="12" rx="3" fill="#fff" stroke="${stroke}" stroke-width="2.4"/><path d="M56 40v-9a4 4 0 0 1 8 0v9" ${line(2.5)}/><path d="M60 63c5 6 7 10 7 13a7 7 0 1 1-14 0c0-3 2-7 7-13Z" fill="${stroke}" fill-opacity=".85"/>`;
  } else if (conceptId === 'rostro') {
    art = `<circle cx="60" cy="62" r="28" fill="${soft}" fill-opacity=".32" stroke="${stroke}" stroke-width="2.5"/><circle cx="60" cy="62" r="18" fill="#fff" stroke="${stroke}" stroke-width="2.2"/><path d="M49 56c5-5 15-6 21-1" stroke="${soft}" stroke-width="3" stroke-linecap="round" fill="none"/>`;
  } else if (conceptId === 'calzado') {
    art = `<path d="M28 74c8-2 14-12 20-26 6 12 16 18 32 18 7 0 12 4 12 10H28v-2Z" fill="${soft}" fill-opacity=".42" stroke="${stroke}" stroke-width="2.5" stroke-linejoin="round"/><line x1="34" y1="76" x2="34" y2="88" ${line(2.8)}/><line x1="28" y1="88" x2="92" y2="88" stroke="${soft}" stroke-width="2.2" stroke-linecap="round"/>`;
  } else if (conceptId === 'vestir') {
    art = `<path d="M38 35v18M82 35v18" ${line(2.5)}/><path d="M30 62c0-11 13-15 30-5 17-10 30-6 30 5 0 14-13 23-30 18-17 5-30-4-30-18Z" fill="${soft}" fill-opacity=".42" stroke="${stroke}" stroke-width="2.5"/><circle cx="60" cy="61" r="3" fill="${stroke}"/>`;
  } else if (conceptId === 'joyeria') {
    art = `<polygon points="60,30 86,52 60,90 34,52" fill="${soft}" fill-opacity=".35" stroke="${stroke}" stroke-width="2.5" stroke-linejoin="round"/><polyline points="34,52 86,52" ${line(2.4)}/><polyline points="48,30 46,52 60,90 74,52 72,30" ${line(2)}/>`;
  } else if (conceptId === 'bolsos') {
    art = `<path d="M46 47v-7a14 14 0 0 1 28 0v7" ${line(2.8)}/><rect x="32" y="47" width="56" height="40" rx="10" fill="${soft}" fill-opacity=".35" stroke="${stroke}" stroke-width="2.5"/><path d="M32 61h56" ${line(2)}/><rect x="54" y="57" width="12" height="8" rx="3" fill="#fff" stroke="${stroke}" stroke-width="2.2"/>`;
  } else if (conceptId === 'perfumes') {
    art = `<rect x="51" y="28" width="18" height="11" rx="3" fill="#fff" stroke="${stroke}" stroke-width="2.4"/><line x1="60" y1="39" x2="60" y2="47" ${line(2.4)}/><rect x="37" y="47" width="46" height="42" rx="12" fill="${soft}" fill-opacity=".35" stroke="${stroke}" stroke-width="2.5"/><rect x="47" y="58" width="26" height="18" rx="4" fill="#fff" stroke="${stroke}" stroke-width="2"/>`;
  } else if (conceptId === 'unas') {
    art = `<rect x="53" y="26" width="14" height="24" rx="3" fill="${stroke}" fill-opacity=".85"/><rect x="40" y="50" width="40" height="38" rx="9" fill="${soft}" fill-opacity=".42" stroke="${stroke}" stroke-width="2.5"/><line x1="49" y1="60" x2="49" y2="76" stroke="#fff" stroke-width="3" stroke-linecap="round"/>`;
  } else if (conceptId === 'audio') {
    art = `<path d="M34 64v-4a26 26 0 0 1 52 0v4" ${line(3)}/><rect x="28" y="60" width="13" height="24" rx="6.5" fill="${soft}" fill-opacity=".5" stroke="${stroke}" stroke-width="2.5"/><rect x="79" y="60" width="13" height="24" rx="6.5" fill="${soft}" fill-opacity=".5" stroke="${stroke}" stroke-width="2.5"/>`;
  } else if (conceptId === 'carga-cables') {
    art = `<rect x="44" y="34" width="32" height="26" rx="6" fill="${soft}" fill-opacity=".4" stroke="${stroke}" stroke-width="2.5"/><line x1="53" y1="24" x2="53" y2="34" ${line(2.6)}/><line x1="67" y1="24" x2="67" y2="34" ${line(2.6)}/><path d="M60 60v14c0 8-12 10-12 18" ${line(2.8)}/><path d="M62 41l-5 8h6l-4 7" ${line(2.2)}/>`;
  } else if (conceptId === 'hogar-smart') {
    art = `<rect x="33" y="36" width="54" height="36" rx="7" fill="${soft}" fill-opacity=".35" stroke="${stroke}" stroke-width="2.5"/><line x1="25" y1="80" x2="95" y2="80" ${line(3)}/><circle cx="60" cy="54" r="7" fill="#fff" stroke="${stroke}" stroke-width="2.2"/><path d="M60 44v3M60 61v3M50 54h3M67 54h3" ${line(2)}/>`;
  } else {
    const words = normalizedKey.split(/\s+/).filter(Boolean);
    const initials = (words.length >= 2 ? words[0][0] + words[1][0] : normalizedKey.slice(0, 2)).toUpperCase() || 'CC';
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
  LUCIDE_ICON_PATHS,
  lucideIconMarkup,
  getFamilyLucideIconName,
  resolveCanonicalCategoryConcept,
  getCategoryAutoLogoUri,
  hasValidDisplayPhoto,
  parseProductPriority,
  isProductFeatured,
  interleaveCatalogProducts,
  sortCatalogProductsStrategically
};
