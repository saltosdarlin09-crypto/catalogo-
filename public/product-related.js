(function (global) {
  'use strict';

  const normalize = value => String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('es')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

  const firstValue = (product, fields) => {
    for (const field of fields) {
      const value = product?.[field];
      if (typeof value === 'string' && value.trim()) return value;
      if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    }
    return '';
  };

  function isPubliclyEligible(product) {
    if (!product || typeof product !== 'object') return false;
    const disabledFlags = [
      'active', 'isActive', 'visible', 'isVisible', 'published', 'isPublished',
      'storefrontVisible', 'isStorefrontVisible', 'visibleInStore', 'showInStore',
      'storefrontEnabled', 'enabled', 'isEnabled'
    ];
    if (disabledFlags.some(field => product[field] === false)) return false;
    if (['isDeleted', 'deleted', 'isArchived', 'archived', 'isMerged', 'merged', 'disabled',
      'isDisabled', 'isDuplicateDisabled', 'duplicateDisabled'].some(field => product[field] === true)) return false;
    if (['deletedAt', 'archivedAt', 'mergedAt'].some(field => product[field])) return false;
    if (['mergedInto', 'mergedIntoId', 'mergedIntoProductId', 'duplicateOf', 'duplicateOfId', '_mergedInto']
      .some(field => product[field])) return false;

    const status = normalize(product.status || product.state || product.visibility || product.storefrontStatus);
    return !['inactive', 'inactivo', 'hidden', 'oculto', 'unpublished', 'draft', 'borrador',
      'archived', 'archivado', 'deleted', 'eliminado', 'merged', 'fusionado', 'disabled', 'deshabilitado']
      .includes(status);
  }

  function getRelatedProducts(currentProduct, allProducts, limit = 8) {
    if (!currentProduct || !Array.isArray(allProducts)) return [];
    const currentId = String(currentProduct.id ?? '');
    const category = normalize(firstValue(currentProduct, ['category', 'categoryName', 'categoria']));
    const subfamily = normalize(firstValue(currentProduct, ['subfamily', 'subFamily', 'subcategoria']));
    const family = normalize(firstValue(currentProduct, ['family', 'categoryFamily', 'familia']));
    const brand = normalize(firstValue(currentProduct, ['brand', 'marca']));
    const stopWords = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'para', 'con', 'por', 'y']);
    const nameTokens = new Set(normalize(currentProduct.name).split(' ')
      .filter(token => token.length > 2 && !stopWords.has(token)));
    const seenIds = new Set();
    const ranked = [];

    for (let index = 0; index < allProducts.length; index += 1) {
      const product = allProducts[index];
      if (!isPubliclyEligible(product)) continue;
      const id = String(product.id ?? '');
      if (!id || id === currentId || seenIds.has(id)) continue;
      seenIds.add(id);

      const productCategory = normalize(firstValue(product, ['category', 'categoryName', 'categoria']));
      const productSubfamily = normalize(firstValue(product, ['subfamily', 'subFamily', 'subcategoria']));
      const productFamily = normalize(firstValue(product, ['family', 'categoryFamily', 'familia']));
      const productBrand = normalize(firstValue(product, ['brand', 'marca']));
      let score = 0;
      if (category && productCategory === category) score += 120;
      if (subfamily && productSubfamily === subfamily) score += 100;
      if (brand && productBrand === brand) score += 45;
      if (family && productFamily === family) score += 35;

      const productName = normalize(product.name);
      let nameMatches = 0;
      for (const token of nameTokens) {
        if (productName.split(' ').some(part => part.includes(token) || token.includes(part) && part.length > 2)) {
          nameMatches += 1;
        }
      }
      score += Math.min(nameMatches * 8, 24);
      ranked.push({ product, score, index });
    }

    const maximum = Math.max(0, Math.min(16, Number(limit) || 8));
    return ranked.sort((left, right) => right.score - left.score || left.index - right.index)
      .slice(0, maximum)
      .map(item => item.product);
  }

  global.getRelatedProducts = getRelatedProducts;
  global.isPubliclyEligibleRelatedProduct = isPubliclyEligible;
})(typeof window !== 'undefined' ? window : globalThis);
