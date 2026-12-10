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

export {
  normalizeBrandKey,
  normalizeSearchValue,
  matchesProductSearch,
  escapeHtml,
  getDefaultSubfamilies
};
