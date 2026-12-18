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

export function normalizeCleanupCriteria(criteria = {}) {
  const targetUrl = String(criteria.targetUrl || INCORRECT_PHOTO_URL).trim();
  const targetDriveId = String(
    criteria.targetDriveId || extractGoogleDriveFileId(targetUrl) || INCORRECT_PHOTO_DRIVE_ID
  ).trim();
  const targetSha256 = String(criteria.targetSha256 ?? '').trim().toLowerCase();
  return { targetUrl, targetDriveId, targetSha256 };
}

export function matchesTargetPhotoReference(value, criteria = {}) {
  const { targetUrl, targetDriveId, targetSha256 } = normalizeCleanupCriteria(criteria);
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return false;
    if (targetUrl && trimmed === targetUrl) return true;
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
    if (matchesTargetPhotoReference(value.url || value.secure_url || '', { targetUrl, targetDriveId, targetSha256 })) {
      return true;
    }
    if (targetSha256 && matchesTargetPhotoReference(value.content_hash || value.sha256 || '', { targetUrl, targetDriveId, targetSha256 })) {
      return true;
    }
  }
  return false;
}

export function auditProductPhotoMatches(product = {}, criteria = {}) {
  const matches = [];
  const check = (path, value) => {
    if (matchesTargetPhotoReference(value, criteria)) {
      matches.push({
        path,
        value: typeof value === 'string' ? value : (value?.url || value?.content_hash || '')
      });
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

function cleanImageEntryArray(list, criteria) {
  if (!Array.isArray(list)) return { list: [], removed: 0 };
  const cleaned = list.filter(item => !matchesTargetPhotoReference(item, criteria));
  return { list: cleaned, removed: list.length - cleaned.length };
}

export function buildCleanedProductPhotoPatch(product = {}, criteria = {}) {
  const matches = auditProductPhotoMatches(product, criteria);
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
        nextCover: String(product.image || '')
      }
    };
  }

  const patch = {};
  const originalImages = Array.isArray(product.images) ? product.images : [];
  const { list: cleanedImages } = cleanImageEntryArray(originalImages, criteria);
  const originalCover = typeof product.image === 'string' ? product.image.trim() : '';
  const coverWasRemoved = matchesTargetPhotoReference(originalCover, criteria);

  let nextCover = cleanedImages.find(item => typeof item === 'string' && item.trim()) || '';
  if (!nextCover && originalCover && !coverWasRemoved) {
    nextCover = originalCover;
  }

  patch.images = cleanedImages;
  patch.image = nextCover;

  if (Array.isArray(product.imageAssets)) {
    patch.imageAssets = product.imageAssets.filter(asset => !matchesTargetPhotoReference(asset, criteria));
  }

  for (const field of LEGACY_STRING_IMAGE_FIELDS) {
    if (product[field] !== undefined && matchesTargetPhotoReference(product[field], criteria)) {
      patch[field] = '';
    }
  }
  for (const field of LEGACY_ARRAY_IMAGE_FIELDS) {
    if (Array.isArray(product[field])) {
      const { list, removed } = cleanImageEntryArray(product[field], criteria);
      if (removed > 0) patch[field] = list;
    } else if (product[field] !== undefined && matchesTargetPhotoReference(product[field], criteria)) {
      patch[field] = '';
    }
  }

  if (Array.isArray(product.variants)) {
    let variantsChanged = false;
    const cleanedVariants = product.variants.map(variant => {
      if (!variant || typeof variant !== 'object') return variant;
      const variantMatches = auditProductPhotoMatches({ variants: [variant] }, criteria);
      if (!variantMatches.length) return variant;
      variantsChanged = true;
      const next = { ...variant };
      if (Array.isArray(next.images)) {
        next.images = next.images.filter(item => !matchesTargetPhotoReference(item, criteria));
      }
      if (Array.isArray(next.imageAssets)) {
        next.imageAssets = next.imageAssets.filter(asset => !matchesTargetPhotoReference(asset, criteria));
      }
      if (matchesTargetPhotoReference(next.image, criteria)) {
        const firstRemaining = Array.isArray(next.images)
          ? next.images.find(item => typeof item === 'string' ? item.trim() : item?.url)
          : '';
        next.image = typeof firstRemaining === 'string' ? firstRemaining : (firstRemaining?.url || '');
      }
      if (matchesTargetPhotoReference(next.swatchImage, criteria)) {
        next.swatchImage = '';
      }
      if (matchesTargetPhotoReference(next.swatchImageReference, criteria)) {
        next.swatchImageReference = '';
      }
      if (Array.isArray(next.swatchImageHistory)) {
        next.swatchImageHistory = next.swatchImageHistory.filter(item => !matchesTargetPhotoReference(item, criteria));
      }
      return next;
    });
    if (variantsChanged) patch.variants = cleanedVariants;
  }

  return {
    changed: true,
    matches,
    patch,
    summary: {
      id: product.id || '',
      code: String(product.code || product.productCode || '').trim(),
      name: String(product.name || '').trim(),
      removedReferences: matches.length,
      coverChanged: coverWasRemoved || originalCover !== nextCover,
      previousCover: originalCover,
      nextCover
    }
  };
}
