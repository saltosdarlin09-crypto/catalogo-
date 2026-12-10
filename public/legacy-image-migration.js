const imageFieldPattern = /image|photo|gallery|foto|logo/i;
const legacyImageDataUrlPattern = /^data:(image\/[^;,]+)(;[^,]*)?,/i;
const batchSizeLimit = 400;

function countLegacyImageReferences(value, fieldName = '') {
  if (typeof value === 'string') {
    if (!imageFieldPattern.test(fieldName)) return 0;
    if (legacyImageDataUrlPattern.test(value)) return 1;
    // Las URL externas (incluidas Cloudinary) ya son imágenes publicadas.
    // Migrar solo imágenes antiguas embebidas en Firestore.
    return 0;
  }
  if (Array.isArray(value)) {
    return value.reduce((total, item) => total + countLegacyImageReferences(item, fieldName), 0);
  }
  if (!value || typeof value !== 'object') return 0;

  return Object.entries(value).reduce((total, [key, item]) => {
    const childFieldName = imageFieldPattern.test(fieldName) ? fieldName : key;
    return total + countLegacyImageReferences(item, childFieldName);
  }, 0);
}


export function legacyImageDataUrlToBlob(dataUrl) {
  const match = String(dataUrl || '').match(legacyImageDataUrlPattern);
  if (!match) throw new Error('El formato de la imagen antigua no es válido.');

  const header = dataUrl.slice(0, dataUrl.indexOf(','));
  const payload = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const isBase64 = /;base64/i.test(header);
  if (!isBase64) {
    return new Blob([decodeURIComponent(payload)], { type: match[1] });
  }

  const normalized = payload.replace(/\s/g, '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  let binary;
  try {
    binary = atob(padded);
  } catch {
    throw new Error('No se pudieron leer los datos de la imagen antigua.');
  }

  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: match[1] });
}

export async function migrateLegacyImageFields(value, category, uploadImage, uploadCache = new Map(), fieldName = '', path = fieldName) {
  if (typeof value === 'string') {
    if (!imageFieldPattern.test(fieldName)) {
      return { value, migratedCount: 0, changed: false, errors: [] };
    }

    const isDataUrl = legacyImageDataUrlPattern.test(value);
    // No descargar ni reescribir enlaces externos: podrían bloquear CORS.
    if (!isDataUrl) return { value, migratedCount: 0, changed: false, errors: [] };

    const cacheKey = `${category}:${value}`;
    let uploadPromise = uploadCache.get(cacheKey);
    if (!uploadPromise) {
      uploadPromise = Promise.resolve().then(() => {
        const blob = legacyImageDataUrlToBlob(value);
        return Promise.resolve(blob).then(imageBlob => uploadImage(imageBlob, category));
      });
      uploadCache.set(cacheKey, uploadPromise);
      uploadPromise.catch(() => uploadCache.delete(cacheKey));
    }

    try {
      return { value: await uploadPromise, migratedCount: 1, changed: true, errors: [] };
    } catch (error) {
      return {
        value,
        migratedCount: 0,
        changed: false,
        errors: [{ field: path || fieldName || 'imagen', message: error.message || String(error) }]
      };
    }
  }

  if (Array.isArray(value)) {
    const migratedItems = [];
    let migratedCount = 0;
    let changed = false;
    const errors = [];
    for (const [index, item] of value.entries()) {
      const itemPath = path ? `${path}[${index}]` : `[${index}]`;
      const result = await migrateLegacyImageFields(item, category, uploadImage, uploadCache, fieldName, itemPath);
      migratedItems.push(result.value);
      migratedCount += result.migratedCount;
      changed ||= result.changed;
      errors.push(...result.errors);
    }
    return { value: changed ? migratedItems : value, migratedCount, changed, errors };
  }

  if (!value || typeof value !== 'object') {
    return { value, migratedCount: 0, changed: false, errors: [] };
  }

  const migratedObject = {};
  let migratedCount = 0;
  let changed = false;
  const errors = [];
  for (const [key, item] of Object.entries(value)) {
    const childFieldName = imageFieldPattern.test(fieldName) ? fieldName : key;
    const itemPath = path ? `${path}.${key}` : key;
    const result = await migrateLegacyImageFields(item, category, uploadImage, uploadCache, childFieldName, itemPath);
    migratedObject[key] = result.value;
    migratedCount += result.migratedCount;
    changed ||= result.changed;
    errors.push(...result.errors);
  }
  return { value: changed ? migratedObject : value, migratedCount, changed, errors };
}

export async function migrateLegacyCatalogImages({
  db,
  collection,
  getDocs,
  getDoc,
  doc,
  updateDoc,
  writeBatch,
  uploadImage,
  onProgress = () => {}
}) {
  const uploadCache = new Map();
  const errors = [];
  let migratedProducts = 0;
  let migratedImages = 0;
  let pendingProductCount = 0;
  let pendingImageCount = 0;
  let batch = writeBatch(db);

  onProgress({ phase: 'scan', completed: 0, total: 0 });
  const productsSnapshot = await getDocs(collection(db, 'products'));
  const totalProducts = productsSnapshot.size || productsSnapshot.docs.length;
  let legacyImageReferences = 0;

  for (let index = 0; index < productsSnapshot.docs.length; index += 1) {
    const snapshot = productsSnapshot.docs[index];
    const product = snapshot.data();
    legacyImageReferences += countLegacyImageReferences(product);
    const updates = {};
    let imageCount = 0;

    try {
      for (const [field, value] of Object.entries(product)) {
        const category = field.toLowerCase().includes('variant') ? 'variants' : 'products';
        const result = await migrateLegacyImageFields(value, category, uploadImage, uploadCache, field);
        if (result.changed) {
          updates[field] = result.value;
          imageCount += result.migratedCount;
        }
        result.errors.forEach(error => errors.push({
          source: `Producto ${snapshot.id} — ${error.field}`,
          message: error.message
        }));
      }

      if (imageCount) {
        batch.update(snapshot.ref || doc(db, 'products', snapshot.id), updates);
        pendingProductCount += 1;
        pendingImageCount += imageCount;
      }
    } catch (error) {
      errors.push({ source: `Producto ${snapshot.id}`, message: error.message || String(error) });
    }

    onProgress({ phase: 'products', completed: index + 1, total: totalProducts });
    if (pendingProductCount >= batchSizeLimit) {
      await batch.commit();
      migratedProducts += pendingProductCount;
      migratedImages += pendingImageCount;
      pendingProductCount = 0;
      pendingImageCount = 0;
      batch = writeBatch(db);
    }
  }

  if (pendingProductCount) {
    await batch.commit();
    migratedProducts += pendingProductCount;
    migratedImages += pendingImageCount;
  }

  onProgress({ phase: 'settings', completed: 0, total: 1 });
  try {
    const settingsRef = doc(db, 'catalogConfig', 'storefront');
    const settingsSnapshot = await getDoc(settingsRef);
    if (settingsSnapshot.exists()) {
      const settings = settingsSnapshot.data() || {};
      const updates = {};
      let imageCount = 0;

      for (const [field, category] of [
        ['logoUrl', 'store-logos'],
        ['brandLogos', 'brand-logos'],
        ['dayBannerCustomImages', 'banners']
      ]) {
        if (settings[field] === undefined) continue;
        const result = await migrateLegacyImageFields(settings[field], category, uploadImage, uploadCache, field);
        if (result.changed) {
          updates[field] = result.value;
          imageCount += result.migratedCount;
        }
        result.errors.forEach(error => errors.push({
          source: `Configuración de la tienda — ${error.field}`,
          message: error.message
        }));
      }

      if (imageCount) {
        await updateDoc(settingsRef, updates);
        migratedImages += imageCount;
      }
    }
  } catch (error) {
    errors.push({ source: 'Configuración de la tienda', message: error.message || String(error) });
  }

  onProgress({ phase: 'complete', completed: 1, total: 1 });
  return {
    scannedProducts: productsSnapshot.docs.length,
    legacyImageReferences,
    migratedProducts,
    migratedImages,
    errors
  };
}
