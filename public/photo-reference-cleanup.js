// Limpieza controlada de referencias de fotografías incorrectas por producto.
// Módulo puro: no ejecuta escrituras por sí solo ni modifica configuraciones de marca/logotipos.

export const INCORRECT_PHOTO_DRIVE_ID = '1piFMo1EvU1hvLMtDI4ROY15LBO1nZyds';
export const INCORRECT_PHOTO_URL = `https://lh3.googleusercontent.com/d/${INCORRECT_PHOTO_DRIVE_ID}`;
export const INCORRECT_PHOTO_SHA256 = '54dd1d072e5ce94d7dd0a07dd2acdc97e3bd9675c9403c4e39447985a0e1ec39';

const LEGACY_STRING_IMAGE_FIELDS = Object.freeze(['imageUrl', 'imageURL', 'imagen']);
const LEGACY_ARRAY_IMAGE_FIELDS = Object.freeze(['photos', 'gallery', 'fotos', 'imagenes', 'imageSources']);

export function extractGoogleDriveFileId(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    const isGoogleDriveHost =
      host === 'drive.google.com' ||
      host === 'docs.google.com' ||
      host === 'drive.usercontent.google.com' ||
      host.endsWith('.googleusercontent.com');
    if (!isGoogleDriveHost) return '';

    const pathMatch = url.pathname.match(/\/d\/([a-zA-Z0-9_-]{15,})/);
    if (pathMatch) return pathMatch[1];

    const queryId = url.searchParams.get('id');
    if (queryId && /^[a-zA-Z0-9_-]{15,}$/.test(queryId.trim())) {
      return queryId.trim();
    }
  } catch {
    return '';
  }
  return '';
}

function isSafeHttpsUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function normalizeCleanupCriteria(criteria = {}) {
  const targetUrl = String(criteria.targetUrl || INCORRECT_PHOTO_URL).trim();
  const targetDriveId = String(
    criteria.targetDriveId || extractGoogleDriveFileId(targetUrl) || INCORRECT_PHOTO_DRIVE_ID
  ).trim();
  const targetSha256 = String(criteria.targetSha256 ?? '').trim().toLowerCase();
  const rawMatched = criteria.targetMatchedUrls instanceof Set
    ? [...criteria.targetMatchedUrls]
    : Array.isArray(criteria.targetMatchedUrls)
      ? criteria.targetMatchedUrls
      : [];
  const targetMatchedUrls = new Set(
    rawMatched.map(item => String(item || '').trim()).filter(Boolean)
  );
  return { targetUrl, targetDriveId, targetSha256, targetMatchedUrls };
}

export function matchesTargetPhotoReference(value, criteria = {}) {
  const normalized = normalizeCleanupCriteria(criteria);
  const { targetUrl, targetDriveId, targetSha256, targetMatchedUrls } = normalized;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return false;
    if (targetUrl && trimmed === targetUrl) return true;
    if (targetMatchedUrls.size && targetMatchedUrls.has(trimmed)) return true;
    if (targetDriveId) {
      const driveId = extractGoogleDriveFileId(trimmed);
      if (driveId && driveId === targetDriveId) return true;
    }
    if (targetSha256 && /^[a-f0-9]{64}$/i.test(trimmed) && trimmed.toLowerCase() === targetSha256) {
      return true;
    }
    return false;
  }
  if (value && typeof value === 'object') {
    if (matchesTargetPhotoReference(value.url || value.secure_url || '', normalized)) {
      return true;
    }
    if (targetSha256 && matchesTargetPhotoReference(value.content_hash || value.sha256 || '', normalized)) {
      return true;
    }
  }
  return false;
}

export function collectProductPhotoUrls(product = {}) {
  const urls = [];
  const add = (path, value) => {
    const url = typeof value === 'string'
      ? value.trim()
      : (value && typeof value === 'object' ? String(value.url || value.secure_url || '').trim() : '');
    if (isSafeHttpsUrl(url)) urls.push({ path, url });
  };
  add('image', product.image);
  if (Array.isArray(product.images)) product.images.forEach((u, i) => add(`images[${i}]`, u));
  if (Array.isArray(product.imageAssets)) product.imageAssets.forEach((a, i) => add(`imageAssets[${i}].url`, a));
  for (const field of LEGACY_STRING_IMAGE_FIELDS) add(field, product[field]);
  for (const field of LEGACY_ARRAY_IMAGE_FIELDS) {
    const val = product[field];
    if (Array.isArray(val)) val.forEach((u, i) => add(`${field}[${i}]`, u));
    else add(field, val);
  }
  if (Array.isArray(product.variants)) {
    product.variants.forEach((variant, vIndex) => {
      if (!variant || typeof variant !== 'object') return;
      add(`variants[${vIndex}].image`, variant.image);
      add(`variants[${vIndex}].swatchImage`, variant.swatchImage);
      add(`variants[${vIndex}].swatchImageReference`, variant.swatchImageReference);
      if (Array.isArray(variant.images)) variant.images.forEach((u, i) => add(`variants[${vIndex}].images[${i}]`, u));
      if (Array.isArray(variant.imageAssets)) variant.imageAssets.forEach((a, i) => add(`variants[${vIndex}].imageAssets[${i}].url`, a));
      if (Array.isArray(variant.swatchImageHistory)) variant.swatchImageHistory.forEach((u, i) => add(`variants[${vIndex}].swatchImageHistory[${i}]`, u));
    });
  }
  return urls;
}

export function auditProductPhotoMatches(product = {}, criteria = {}) {
  const normalized = normalizeCleanupCriteria(criteria);
  const matches = [];
  const check = (path, value) => {
    if (matchesTargetPhotoReference(value, normalized)) {
      const strVal = typeof value === 'string' ? value.trim() : (value?.url || value?.secure_url || value?.content_hash || '');
      let reason = 'url_match';
      if (normalized.targetUrl && strVal === normalized.targetUrl) reason = 'exact_url';
      else if (normalized.targetDriveId && extractGoogleDriveFileId(strVal) === normalized.targetDriveId) reason = 'drive_id_variation';
      else if (normalized.targetMatchedUrls.has(strVal)) reason = 'binary_sha256';
      else if (normalized.targetSha256 && typeof value === 'object' && String(value?.content_hash || value?.sha256 || '').toLowerCase() === normalized.targetSha256) reason = 'stored_sha256';
      matches.push({ path, reason, value: strVal });
    }
  };

  check('image', product.image);
  if (Array.isArray(product.images)) {
    product.images.forEach((item, index) => check(`images[${index}]`, item));
  }
  if (Array.isArray(product.imageAssets)) {
    product.imageAssets.forEach((asset, index) => check(`imageAssets[${index}]`, asset));
  }
  for (const field of LEGACY_STRING_IMAGE_FIELDS) {
    check(field, product[field]);
  }
  for (const field of LEGACY_ARRAY_IMAGE_FIELDS) {
    const val = product[field];
    if (Array.isArray(val)) val.forEach((item, index) => check(`${field}[${index}]`, item));
    else check(field, val);
  }
  if (Array.isArray(product.variants)) {
    product.variants.forEach((variant, vIndex) => {
      if (!variant || typeof variant !== 'object') return;
      check(`variants[${vIndex}].image`, variant.image);
      check(`variants[${vIndex}].swatchImage`, variant.swatchImage);
      check(`variants[${vIndex}].swatchImageReference`, variant.swatchImageReference);
      if (Array.isArray(variant.images)) {
        variant.images.forEach((item, i) => check(`variants[${vIndex}].images[${i}]`, item));
      }
      if (Array.isArray(variant.imageAssets)) {
        variant.imageAssets.forEach((asset, i) => check(`variants[${vIndex}].imageAssets[${i}]`, asset));
      }
      if (Array.isArray(variant.swatchImageHistory)) {
        variant.swatchImageHistory.forEach((item, i) => check(`variants[${vIndex}].swatchImageHistory[${i}]`, item));
      }
    });
  }
  return matches;
}

function collectValidVariantPhotos(variants, normalizedCriteria) {
  if (!Array.isArray(variants)) return [];
  const valid = [];
  for (const variant of variants) {
    if (!variant || typeof variant !== 'object') continue;
    const candidateUrls = [
      ...(Array.isArray(variant.images) ? variant.images : []),
      variant.image
    ]
      .map(item => (typeof item === 'string' ? item.trim() : String(item?.url || '').trim()))
      .filter(url => isSafeHttpsUrl(url) && !matchesTargetPhotoReference(url, normalizedCriteria));
    if (candidateUrls.length) {
      valid.push({
        variantName: String(variant.name || '').trim(),
        url: candidateUrls[0]
      });
    }
  }
  return valid;
}

function cleanImageEntryArray(list, criteria) {
  if (!Array.isArray(list)) return { list: [], removed: 0 };
  const cleaned = list.filter(item => !matchesTargetPhotoReference(item, criteria));
  return { list: cleaned, removed: list.length - cleaned.length };
}

export function buildCleanedProductPhotoPatch(product = {}, criteria = {}) {
  const normalized = normalizeCleanupCriteria(criteria);
  const matches = auditProductPhotoMatches(product, normalized);
  const validVariantPhotos = collectValidVariantPhotos(product.variants, normalized);

  if (!matches.length) {
    return {
      changed: false,
      matches: [],
      patch: null,
      summary: {
        id: product.id || '',
        code: String(product.code || product.productCode || '').trim(),
        name: String(product.name || '').trim(),
        removedReferences: 0,
        coverChanged: false,
        coverPreserved: Boolean(String(product.image || '').trim()),
        pendingCorrectPhoto: false,
        previousCover: String(product.image || '').trim(),
        nextCover: String(product.image || '').trim(),
        remainingGeneralCount: Array.isArray(product.images) ? product.images.length : 0,
        validVariantPhotoCount: validVariantPhotos.length,
        validVariantPhotos
      }
    };
  }

  const patch = {};
  const originalImages = Array.isArray(product.images) ? product.images : [];
  const { list: cleanedImages, removed: removedFromImages } = cleanImageEntryArray(originalImages, normalized);
  const originalCover = typeof product.image === 'string' ? product.image.trim() : '';
  const coverIsBad = matchesTargetPhotoReference(originalCover, normalized);
  const coverIsValidExisting = Boolean(originalCover) && isSafeHttpsUrl(originalCover) && !coverIsBad;

  // Caso A: la portada actual es válida -> conservarla exactamente intacta sin sustituirla.
  // Caso B: la portada actual es incorrecta (o está vacía) -> promover primera foto general válida o dejar "".
  let nextCover;
  if (coverIsValidExisting) {
    nextCover = originalCover;
  } else {
    nextCover = cleanedImages.find(item => typeof item === 'string' && isSafeHttpsUrl(item)) || '';
  }

  if (removedFromImages > 0 || coverIsBad) {
    patch.images = cleanedImages;
  }
  if (nextCover !== originalCover || coverIsBad) {
    patch.image = nextCover;
  }

  if (Array.isArray(product.imageAssets)) {
    const cleanedAssets = product.imageAssets.filter(asset => !matchesTargetPhotoReference(asset, normalized));
    if (cleanedAssets.length !== product.imageAssets.length) {
      patch.imageAssets = cleanedAssets;
    }
  }

  // Caso C: limpiar únicamente referencias incorrectas en campos heredados sin borrar información válida.
  for (const field of LEGACY_STRING_IMAGE_FIELDS) {
    if (product[field] !== undefined && matchesTargetPhotoReference(product[field], normalized)) {
      patch[field] = '';
    }
  }
  for (const field of LEGACY_ARRAY_IMAGE_FIELDS) {
    if (Array.isArray(product[field])) {
      const { list, removed } = cleanImageEntryArray(product[field], normalized);
      if (removed > 0) patch[field] = list;
    } else if (product[field] !== undefined && matchesTargetPhotoReference(product[field], normalized)) {
      patch[field] = '';
    }
  }

  if (Array.isArray(product.variants)) {
    let variantsChanged = false;
    const cleanedVariants = product.variants.map(variant => {
      if (!variant || typeof variant !== 'object') return variant;
      const variantMatches = auditProductPhotoMatches({ variants: [variant] }, normalized);
      if (!variantMatches.length) return variant;
      variantsChanged = true;
      const next = { ...variant };
      if (Array.isArray(next.images)) {
        next.images = next.images.filter(item => !matchesTargetPhotoReference(item, normalized));
      }
      if (Array.isArray(next.imageAssets)) {
        next.imageAssets = next.imageAssets.filter(asset => !matchesTargetPhotoReference(asset, normalized));
      }
      // Conservar portada válida de variante; sustituir solo si la portada de la variante es la incorrecta.
      if (matchesTargetPhotoReference(next.image, normalized)) {
        const firstRemaining = Array.isArray(next.images)
          ? next.images.find(item => typeof item === 'string' ? isSafeHttpsUrl(item) : isSafeHttpsUrl(item?.url))
          : '';
        next.image = typeof firstRemaining === 'string' ? firstRemaining : (firstRemaining?.url || '');
      }
      if (matchesTargetPhotoReference(next.swatchImage, normalized)) {
        next.swatchImage = '';
      }
      if (matchesTargetPhotoReference(next.swatchImageReference, normalized)) {
        next.swatchImageReference = '';
      }
      if (Array.isArray(next.swatchImageHistory)) {
        next.swatchImageHistory = next.swatchImageHistory.filter(item => !matchesTargetPhotoReference(item, normalized));
      }
      return next;
    });
    if (variantsChanged) patch.variants = cleanedVariants;
  }

  const remainingGeneralCount = cleanedImages.length;
  const pendingCorrectPhoto = !nextCover && remainingGeneralCount === 0;

  return {
    changed: Object.keys(patch).length > 0,
    matches,
    patch: Object.keys(patch).length > 0 ? patch : null,
    summary: {
      id: product.id || '',
      code: String(product.code || product.productCode || '').trim(),
      name: String(product.name || '').trim(),
      removedReferences: matches.length,
      coverChanged: nextCover !== originalCover,
      coverPreserved: coverIsValidExisting,
      pendingCorrectPhoto,
      previousCover: originalCover,
      nextCover,
      remainingGeneralCount,
      validVariantPhotoCount: validVariantPhotos.length,
      validVariantPhotos
    }
  };
}
