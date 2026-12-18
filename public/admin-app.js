import { initializeAdminAccess } from "./admin-access.js";
import { resolveAdminUsersApiUrl } from "./admin-users-config.js";
import { initializeAdminUsersUI } from "./admin-users-ui.js";
import { canonicalImageKey, getCatalogImageUrls } from "./catalog-images.js";
import { normalizeSearchValue, matchesProductSearch, escapeHtml, getDefaultSubfamilies, lucideIconMarkup, getCategoryAutoLogoUri } from "./catalog-shared.js";
import { createImageUploader, getCloudinaryPublicId, isValidCloudinaryImageUrl, isValidImageUrl, optimizeCloudinaryImageUrl } from "./cloudinary-image-storage.js";
import { CLOUDINARY_DELETE_WORKER_URL } from "./cloudinary-config.js";
import { migrateLegacyCatalogImages } from "./legacy-image-migration.js";
import { buildWhatsAppUrl as buildConfiguredWhatsAppUrl, STORE_WHATSAPP_PHONE } from "./store-contact.js";
import { firebaseConfig } from "./firebase-config.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js";
import { 
  getFirestore, collection, getDocs, getDoc, doc, setDoc, addDoc, updateDoc, deleteDoc, runTransaction, onSnapshot, writeBatch
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const uploadImageToCloudinary = createImageUploader();
const uploadOriginalPhotoToCloudinary = createImageUploader({preserveOriginal: true, includeMetadata: true});
window.adminAccess = initializeAdminAccess(app);
window.adminAccess.configure?.({
  getApiBaseUrl: resolveAdminUsersApiUrl,
  loadStaffProfile: async uid => {
    const snap = await getDoc(doc(db, 'staffProfiles', String(uid || '')));
    return snap.exists() ? { uid: String(uid || ''), ...snap.data() } : null;
  },
  onPermissionDenied: message => showAdminToast(message || 'Tu cuenta no tiene permiso para realizar esta acción.', 'warning')
});
const adminUsersUI = initializeAdminUsersUI();
window.adminUsersUI = adminUsersUI;
async function deleteCloudinaryProductImage(productId, imageUrl) {
  if (!window.adminAccess?.require()) throw new Error('Debes iniciar sesión como administrador.');
  if (!CLOUDINARY_DELETE_WORKER_URL) {
    throw new Error('Falta configurar la URL del Cloudflare Worker en cloudinary-config.js.');
  }
  const user = window.adminAccess.auth.currentUser;
  if (!user) throw new Error('No se encontró la sesión de Firebase Authentication.');
  const token = await user.getIdToken(true);
  let response;
  try {
    response = await fetch(`${CLOUDINARY_DELETE_WORKER_URL.replace(/\/+$/, '')}/delete`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ productId, imageUrl })
    });
  } catch (error) {
    throw new Error(`No se pudo conectar con Cloudflare: ${error.message || 'error de red'}.`);
  }
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error('Cloudflare devolvió una respuesta inválida.');
  }
  if (!response.ok) throw new Error(result.error || `Cloudflare respondió con error ${response.status}.`);
  const deletedPublicId = getCloudinaryPublicId(imageUrl);
  if (deletedPublicId) {
    await runTransaction(db, async transaction => {
      const reference = doc(db, 'products', productId);
      const snapshot = await transaction.get(reference);
      if (!snapshot.exists()) return;
      const product = snapshot.data();
      const assets = Array.isArray(product.imageAssets) ? product.imageAssets : [];
      const remaining = assets.filter(asset =>
        String(asset?.public_id || '').trim() !== deletedPublicId &&
        getCloudinaryPublicId(asset?.url || '') !== deletedPublicId
      );
      if (remaining.length !== assets.length) transaction.update(reference, {imageAssets: remaining});
    });
  }
  return result;
}
window.deleteProductImagePermanently = async function(imageUrl) {
  const productId = document.getElementById('editProductId')?.value;
  if (!productId) throw new Error('Guarda primero el producto para poder borrar su foto del almacenamiento.');
  return deleteCloudinaryProductImage(productId, imageUrl);
};
function collectCloudinaryImageUrls(product) {
  const imageUrls = new Set();
  const imageField = /image|photo|gallery|foto/i;
  function collect(value, fieldName = '') {
    if (typeof value === 'string') {
      if (imageField.test(fieldName) && isValidCloudinaryImageUrl(value)) imageUrls.add(value.trim());
    } else if (Array.isArray(value)) {
      value.forEach(item => collect(item, fieldName));
    } else if (value && typeof value === 'object') {
      Object.entries(value).forEach(([key, item]) => {
        const childName = imageField.test(key)
          ? key
          : imageField.test(fieldName) && ['url', 'src', 'secure_url'].includes(key)
            ? fieldName
            : key;
        collect(item, childName);
      });
    }
  }
  collect(product);
  return [...imageUrls];
}
async function deleteCloudinaryImagesForProduct(product) {
  if (!product?.id) return;
  const imageUrls = collectCloudinaryImageUrls(product);
  for (const imageUrl of imageUrls) {
    await deleteCloudinaryProductImage(product.id, imageUrl);
  }
}
window.initializeBulkPhotoImport?.({db, doc, runTransaction,
  uploadOriginalImageToCloudinary: uploadOriginalPhotoToCloudinary,
  getProducts: () => window.AppState?.products || [],
  requireAdmin: () => Boolean(window.adminAccess?.require()),
  getCatalogImageUrls, isValidImageUrl, getCloudinaryPublicId,
  deleteImagePermanently: (productId, imageUrl) => deleteCloudinaryProductImage(productId, imageUrl)});
window.initializeProductDuplicateManager?.({
  db, collection, getDocs, getDoc, doc, runTransaction,
  canonicalImageKey, isValidImageUrl, getCloudinaryPublicId,
  requireAdmin: () => Boolean(window.adminAccess?.require()),
  downloadJson: downloadLocalJson,
  loadProducts
});
const realtimeUnsubscribers = new Map();

window.migrateOldImagesToCloudinary = async function() {
  if (!window.adminAccess?.require()) return;
  const button = document.getElementById('migrateLegacyImagesBtn');
  const status = document.getElementById('legacyImageMigrationStatus');
  const errorList = document.getElementById('legacyImageMigrationErrors');
  if (!button || !status || !errorList || button.disabled) return;
  if (!window.confirm('Se actualizarán en Firestore las imágenes antiguas guardadas como datos para que apunten a Cloudinary. ¿Deseas continuar?')) return;

  button.disabled = true;
  button.textContent = 'Migrando imágenes...';
  status.textContent = 'Buscando imágenes antiguas...';
  errorList.replaceChildren();
  try {
    const result = await migrateLegacyCatalogImages({
      db, collection, getDocs, getDoc, doc, updateDoc, writeBatch,
      uploadImage: uploadImageToCloudinary,
      onProgress: progress => {
        if (progress.phase === 'products' && progress.total) {
          status.textContent = `Revisando productos ${progress.completed} de ${progress.total}...`;
        } else if (progress.phase === 'settings') {
          status.textContent = 'Revisando logo, marcas y banners...';
        }
      }
    });
    result.errors.forEach(error => console.error(`No se pudo migrar ${error.source}:`, error.message));
    const summary = result.migratedImages
      ? `Migración terminada: ${result.migratedImages} imagen(es) movida(s) a Cloudinary en ${result.migratedProducts} producto(s).`
      : result.errors.length ? 'No se pudo migrar ninguna imagen.' : 'No se encontraron imágenes antiguas guardadas en Firestore.';
    status.textContent = result.errors.length
      ? `${summary} ${result.errors.length} imagen(es) necesitan atención.`
      : summary;
    result.errors.slice(0, 20).forEach(item => {
      const entry = document.createElement('p');
      entry.textContent = `${item.source}: ${item.message}`;
      errorList.append(entry);
    });
    if (result.errors.length > 20) {
      const more = document.createElement('p');
      more.textContent = `Y ${result.errors.length - 20} error(es) más.`;
      errorList.append(more);
    }
  } catch (error) {
    console.error('Falló la migración de imágenes antiguas:', error);
    status.textContent = `No se completó la migración: ${error.message || 'error de Firebase.'}`;
  } finally {
    button.disabled = false;
    button.textContent = 'Migrar imágenes antiguas a Cloudinary';
  }
};

function subscribeRealtimeListener(key, reference, onUpdate, onError) {
  const existingUnsubscribe = realtimeUnsubscribers.get(key);
  if (existingUnsubscribe) return existingUnsubscribe;

  let unsubscribe = () => {};
  const managedUnsubscribe = () => {
    if (realtimeUnsubscribers.get(key) !== managedUnsubscribe) return;
    realtimeUnsubscribers.delete(key);
    unsubscribe();
  };
  unsubscribe = onSnapshot(reference, onUpdate, error => {
    managedUnsubscribe();
    onError(error);
  });
  realtimeUnsubscribers.set(key, managedUnsubscribe);
  return managedUnsubscribe;
}

function unsubscribeRealtimeListeners() {
  [...realtimeUnsubscribers.values()].forEach(unsubscribe => unsubscribe());
}

window.addEventListener('pagehide', unsubscribeRealtimeListeners);
window.addEventListener('pageshow', event => {
  if (!event.persisted) return;
  subscribeAdminStorefrontSettings();
  if (window.adminAccess?.authenticated) subscribeProductsRealtime();
});

let xlsxLoadPromise;

function loadXlsx() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  if (!xlsxLoadPromise) {
    xlsxLoadPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
      script.integrity = 'sha384-vtjasyidUo0kW94K5MXDXntzOJpQgBKXmE7e2Ga4LG0skTTLeBi97eFAXsqewJjw';
      script.crossOrigin = 'anonymous';
      script.referrerPolicy = 'no-referrer';
      script.onload = () => window.XLSX ? resolve(window.XLSX) : reject(new Error('La librería de Excel no se inicializó.'));
      script.onerror = () => {
        xlsxLoadPromise = null;
        reject(new Error('No se pudo descargar la librería para leer archivos Excel.'));
      };
      document.head.appendChild(script);
    });
  }
  return xlsxLoadPromise;
}

function normalizeSubfamilyValue(value) {
  return String(value ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('es').replace(/^./u, ch=>ch.toLocaleUpperCase('es'));
}

function persistSubfamilies() {
  if (!window.adminAccess?.authenticated) return;
  localStorage.setItem('aura_subfamilies', JSON.stringify(window.AppState.subfamilies));
}

async function saveSubfamiliesToFirebase() {
  try {
    const refDoc = doc(db, 'catalogConfig', 'families');
    await setDoc(refDoc, {
      families: window.AppState.subfamilies || {}
    }, { merge: true });
  } catch (err) {
    console.error('Error al guardar familias y subfamilias en Firestore:', err);
    throw err;
  }
}

async function loadCatalogConfig() {
  try {
    const configSnap = await getDoc(doc(db, 'catalogConfig', 'families'));
    if (!configSnap.exists()) return;

    const incoming = configSnap.data()?.families || {};
    if (incoming && typeof incoming === 'object') {
      window.AppState.subfamilies = normalizeSubfamilyMap({
        ...(window.AppState.subfamilies || {}),
        ...incoming
      });
      persistSubfamilies();
      if (typeof updateFormSubfamilies === 'function') updateFormSubfamilies();
    }
  } catch (err) {
    console.warn('No se pudo cargar la configuración de familias desde Firebase:', err);
  }
}

function normalizeSubfamilyMap(rawMap = {}) {
  const defaults = getDefaultSubfamilies();
  const entries = rawMap && typeof rawMap === 'object' ? rawMap : {};
  const normalized = {};
  const familyNames = new Set([
    ...Object.keys(defaults),
    ...Object.keys(entries)
  ]);

  familyNames.forEach((family) => {
    const familyKey = normalizeSubfamilyValue(family);
    if (!familyKey) return;

    const list = Array.isArray(entries[family]) ? entries[family] : (
      Array.isArray(entries[familyKey]) ? entries[familyKey] : []
    );

    const merged = [
      ...(defaults[family] || defaults[familyKey] || []),
      ...list
    ].map(normalizeSubfamilyValue).filter(Boolean);

    normalized[familyKey] = [...new Set([...(normalized[familyKey] || []), ...merged])];
  });

  return normalized;
}

async function askForTextInput({ title, message, defaultValue = '', placeholder = 'Escribe aquí...' }) {
  const value = await window.showCustomInputModal?.({
    title,
    message,
    defaultValue,
    password: false,
    confirmLabel: 'Aceptar'
  });

  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed || null;
}

window.AppState = {
  products: [],
  orders: [],
  pendingStockItems: (() => {
    try {
      const items = JSON.parse(localStorage.getItem('aura_pending_stock_items') || '[]');
      return Array.isArray(items) ? items.filter(item => item && typeof item.code === 'string' && Number.isFinite(Number(item.stock))) : [];
    } catch (err) {
      return [];
    }
  })(),
  lowStockOnly: false,
  cart: (() => {
    try {
      return JSON.parse(localStorage.getItem('aura_cart') || '[]');
    } catch (err) {
      return [];
    }
  })(),
  currentFamily: 'all',
  currentSubfamily: 'all',
  catalogMode: 'all',
  searchQuery: '',
  whatsappPhone: STORE_WHATSAPP_PHONE,
  logoUrl: localStorage.getItem('aura_brand_logo') || '',
  storeName: localStorage.getItem('aura_store_name') || 'Cris Cosmétics y Accesorios',
  brandMarqueeSpeed: (() => { const saved = Number(localStorage.getItem('aura_brand_marquee_speed')); return !Number.isFinite(saved) || saved <= 55 ? 90 : Math.min(120, Math.max(5, saved)); })(),
  brandCarouselSelection: (() => { try { const value = JSON.parse(localStorage.getItem('aura_brand_carousel_selection') || 'null'); return Array.isArray(value) ? value : null; } catch (err) { return null; } })(),
  brandBannerExcluded: (() => { try { const value = JSON.parse(localStorage.getItem('aura_brand_banner_excluded') || '[]'); return Array.isArray(value) ? value : []; } catch (err) { return []; } })(),
  socialLinks: (() => {
    try {
      const stored = JSON.parse(localStorage.getItem('aura_social_links') || '{}');
      return {
        primary: {
          label: stored?.primary?.label || '@criscosmeticos',
          url: stored?.primary?.url || 'https://instagram.com/criscosmeticos'
        },
        secondary: {
          label: stored?.secondary?.label || '@crisaccesorios',
          url: stored?.secondary?.url || 'https://instagram.com/crisaccesorios'
        }
      };
    } catch (err) {
      return {
        primary: { label: '@criscosmeticos', url: 'https://instagram.com/criscosmeticos' },
        secondary: { label: '@crisaccesorios', url: 'https://instagram.com/crisaccesorios' }
      };
    }
  })(),
  dayBannerSelection: (() => {
    try {
      const stored = JSON.parse(localStorage.getItem('aura_day_banner') || '[]');
      return Array.isArray(stored) ? stored : [];
    } catch (err) {
      return [];
    }
  })(),
  dayBannerCustomImages: (() => {
    try {
      const stored = JSON.parse(localStorage.getItem('aura_day_banner_custom_images') || '[]');
      return Array.isArray(stored) ? stored.filter(Boolean).slice(0, 6) : [];
    } catch (err) {
      return [];
    }
  })(),
  subfamilies: (() => {
    try {
      const saved = JSON.parse(localStorage.getItem('aura_subfamilies') || 'null');
      if (saved && typeof saved === 'object') {
        return normalizeSubfamilyMap(saved);
      }
    } catch (err) {
      console.warn('No se pudo cargar subfamilias guardadas:', err);
    }
    return normalizeSubfamilyMap({});
  })()
};

function isPlaceholderProductImage(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return true;
  return raw === './product-placeholder.svg' || raw.includes('1piFMo1EvU1hvLMtDI4ROY15LBO1nZyds');
}

function normalizeProduct(raw) {
  const images = getCatalogImageUrls(raw, isValidImageUrl, optimizeCloudinaryImageUrl)
    .filter(url => !isPlaceholderProductImage(url));
  const imageSources = images;
  const primaryImage = images[0] || '';
  return {
    ...raw,
    imageSources,
    code: (raw.code || raw.productCode || '').toString().trim().toUpperCase(),
    brand: (raw.brand || raw.marca || raw.fabricante || '').toString().trim(),
    description: String(raw.description || raw.descripcion || raw.comment || raw.comentario || '').trim(),
    variants: window.normalizeProductVariants?.(raw.variants || raw.colors || raw.tones || raw.tonos || []) || [],
    image: primaryImage,
    images,
    price: Number(raw.price || 0),
    stock: Number(raw.stock || 0)
  };
}

function decideProductCode(productName, family = '') {
  const base = (productName || 'PRODUCT')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9\s]/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 3)
    .join('-')
    .toUpperCase();
  const familyCode = (family || 'GEN').slice(0, 3).toUpperCase();
  return `${familyCode}-${base || 'ITEM'}-${Math.floor(100 + Math.random() * 900)}`;
}

function normalizeProductCode(value) {
  return String(value || '').trim().toUpperCase();
}

function normalizeProductLabel(value) {
  return String(value || '').normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeProductFamily(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
}

function protectsUniqueProductCode(family) {
  return ['cosmeticos', 'tecnologia'].includes(normalizeProductFamily(family));
}

function isAccessoryFamily(family) {
  return normalizeProductFamily(family) === 'accesorios';
}

function uniqueProductCodeKey(family, code) {
  return `${normalizeProductFamily(family)}\u0000${normalizeProductCode(code)}`;
}

function generateUniqueProductCode(productName, family, products = [], reservedCodes = new Set()) {
  if (!protectsUniqueProductCode(family)) return decideProductCode(productName, family);
  for (let attempt = 0; attempt < 100; attempt++) {
    const code = decideProductCode(productName, family);
    const normalizedCode = normalizeProductCode(code);
    const duplicate = products.some(product =>
      protectsUniqueProductCode(product.family) &&
      normalizeProductCode(product.code || product.productCode) === normalizedCode
    );
    if (!duplicate && !reservedCodes.has(normalizedCode)) return code;
  }
  throw new Error('No se pudo generar un código único. Ingresa uno manualmente.');
}

function cacheBustAssetUrl(url) {
  const rawValue = String(url || '').trim();
  if (!isValidImageUrl(rawValue)) return '';
  const value = optimizeCloudinaryImageUrl(rawValue);
  const version = localStorage.getItem('aura_asset_version') || '1';
  try { const parsed = new URL(value, window.location.href); parsed.searchParams.set('v', version); return parsed.href; }
  catch (err) { return `${value}${value.includes('?') ? '&' : '?'}v=${encodeURIComponent(version)}`; }
}

function updateLogoUI(url) {
  url = typeof url === 'string' && isValidImageUrl(url) ? url : '';
  const headerText = document.getElementById('brandLogoText');
  const headerImg = document.getElementById('brandLogoImg');
  const previewText = document.getElementById('previewLogoText');
  const previewImg = document.getElementById('previewLogoImg');
  const sidebarImg = document.getElementById('adminSidebarLogoImg');
  const sidebarFallback = document.getElementById('adminSidebarLogoFallback');

  if (url) {
    if (headerImg) {
      headerImg.src = cacheBustAssetUrl(url);
      headerImg.classList.remove('hidden');
      headerImg.onerror = () => {
        headerImg.src = 'https://placehold.co/260x120/f5f3ff/4f46e5?text=Cris';
      };
    }
    if (headerText) headerText.classList.add('hidden');
    if (previewImg) {
      previewImg.src = cacheBustAssetUrl(url);
      previewImg.classList.remove('hidden');
      previewImg.onerror = () => {
        previewImg.src = 'https://placehold.co/260x120/f5f3ff/4f46e5?text=Cris';
      };
    }
    if (previewText) previewText.classList.add('hidden');
    if (sidebarImg) { sidebarImg.src = cacheBustAssetUrl(url); sidebarImg.classList.remove('hidden'); }
    sidebarFallback?.classList.add('hidden');
  } else {
    if (headerImg) {
      headerImg.removeAttribute('src');
      headerImg.classList.add('hidden');
    }
    if (headerText) headerText.classList.remove('hidden');
    if (previewImg) {
      previewImg.removeAttribute('src');
      previewImg.classList.add('hidden');
    }
    if (previewText) previewText.classList.remove('hidden');
    if (sidebarImg) { sidebarImg.removeAttribute('src'); sidebarImg.classList.add('hidden'); }
    sidebarFallback?.classList.remove('hidden');
  }
  updateAdminSidebarIdentity();
}

function updateAdminSidebarIdentity() {
  const name = String(window.AppState.storeName || 'Cris Cosmétics y Accesorios').trim();
  const label = document.getElementById('adminSidebarStoreName');
  const fallback = document.getElementById('adminSidebarLogoFallback');
  const field = document.getElementById('settingStoreName');
  if (label) { label.textContent = name; label.title = name; }
  if (fallback) fallback.textContent = (name.charAt(0) || 'C').toUpperCase();
  if (field && document.activeElement !== field) field.value = name;
}

function updateSocialLinks() {
  const links = window.AppState?.socialLinks || {};
  const primary = links.primary || {};
  const secondary = links.secondary || {};

  const primaryInput = document.getElementById('settingSocialPrimaryUrl');
  const primaryLabelInput = document.getElementById('settingSocialPrimaryLabel');
  const secondaryInput = document.getElementById('settingSocialSecondaryUrl');
  const secondaryLabelInput = document.getElementById('settingSocialSecondaryLabel');
  const tikTokInput = document.getElementById('settingSocialTikTokUrl');
  const secondTikTokInput = document.getElementById('settingSocialTikTokSecondaryUrl');

  if (primaryInput) primaryInput.value = primary.url || '';
  if (primaryLabelInput) primaryLabelInput.value = primary.label || '';
  if (secondaryInput) secondaryInput.value = secondary.url || '';
  if (secondaryLabelInput) secondaryLabelInput.value = secondary.label || '';
  if (tikTokInput) tikTokInput.value = links.tiktok?.url || '';
  if (secondTikTokInput) secondTikTokInput.value = links.tiktokSecondary?.url || '';
}

const initialSeed = [
  { code: 'COS-BASE-101', name: "Base Líquida Cobertura Total", family: "Cosméticos", subfamily: "Bases", price: 18.50, stock: 25, image: "https://images.unsplash.com/photo-1631730486784-5456119f69ae?w=500", images: ["https://images.unsplash.com/photo-1631730486784-5456119f69ae?w=500","https://images.unsplash.com/photo-1522335789203-aabd1fc54bc9?w=500"] },
  { code: 'COS-LABI-102', name: "Labial Mate Larga Duración", family: "Cosméticos", subfamily: "Labiales", price: 9.99, stock: 40, image: "https://images.unsplash.com/photo-1586495777744-4413f21062fa?w=500", images: ["https://images.unsplash.com/photo-1586495777744-4413f21062fa?w=500","https://images.unsplash.com/photo-1522335789203-aabd1fc54bc9?w=500"] },
  { code: 'COS-SOMB-103', name: "Paleta de Sombras Warm Sunset", family: "Cosméticos", subfamily: "Sombras", price: 24.00, stock: 15, image: "https://images.unsplash.com/photo-1512496015851-a90fb38ba796?w=500", images: ["https://images.unsplash.com/photo-1512496015851-a90fb38ba796?w=500"] },
  { code: 'ACC-COLL-201', name: "Collar Dije Corazón Bañado en Oro", family: "Accesorios", subfamily: "Collares", price: 16.00, stock: 20, image: "https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?w=500", images: ["https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?w=500"] },
  { code: 'ACC-ARET-202', name: "Aretes Colgantes Perla Natural", family: "Accesorios", subfamily: "Aretes", price: 12.50, stock: 30, image: "https://images.unsplash.com/photo-1630019852942-f89202989a59?w=500", images: ["https://images.unsplash.com/photo-1630019852942-f89202989a59?w=500"] },
  { code: 'TEC-AUDI-301', name: "Audífonos Bluetooth Inalámbricos Pro", family: "Tecnología", subfamily: "Audífonos", price: 28.00, stock: 18, image: "https://images.unsplash.com/photo-1590658268037-6bf12165a8df?w=500", images: ["https://images.unsplash.com/photo-1590658268037-6bf12165a8df?w=500"] },
  { code: 'TEC-SMAR-302', name: "Smartwatch Deportivo Resistente al Agua", family: "Tecnología", subfamily: "Smartwatches", price: 34.99, stock: 12, image: "https://images.unsplash.com/photo-1508685096489-7aacd43bd3b1?w=500", images: ["https://images.unsplash.com/photo-1508685096489-7aacd43bd3b1?w=500"] },
  { code: 'TEC-PARL-303', name: "Mini Parlante Bluetooth Portátil", family: "Tecnología", subfamily: "Parlantes", price: 19.50, stock: 15, image: "https://images.unsplash.com/photo-1608043152269-423dbba4e7e1?w=500", images: ["https://images.unsplash.com/photo-1608043152269-423dbba4e7e1?w=500"] }
];

function syncSubfamiliesFromProducts() {
  const baseMap = normalizeSubfamilyMap({
    ...(window.AppState.subfamilies || {}),
    ...getDefaultSubfamilies()
  });
  const nextMap = { ...baseMap };

  (window.AppState.products || []).forEach((product) => {
    const family = normalizeSubfamilyValue(product.family || 'General');
    const subfamily = normalizeSubfamilyValue(product.subfamily || 'General');

    if (family) {
      const current = Array.isArray(nextMap[family]) ? nextMap[family] : [];
      nextMap[family] = [...new Set([...current, ...(subfamily ? [subfamily] : [])].map(normalizeSubfamilyValue).filter(Boolean))];
    }
  });

  Object.keys(nextMap).forEach((family) => {
    nextMap[family] = [...new Set((nextMap[family] || []).map(normalizeSubfamilyValue).filter(Boolean))];
  });

  window.AppState.subfamilies = nextMap;
  persistSubfamilies();
  if (typeof updateFormSubfamilies === 'function') updateFormSubfamilies();
  if (typeof populateInventoryFamilyFilter === 'function') populateInventoryFamilyFilter();
}

function renderAdminInventoryIfVisible() {
  const inventoryTab = document.getElementById('adminTabInventory');
  if (window.adminAccess?.authenticated && inventoryTab && !inventoryTab.classList.contains('hidden')) {
    window.renderInventoryTable?.();
  }
}

function renderAdminProductViews() {
  window.AppState.adminProductsLoaded = true;
  syncSubfamiliesFromProducts();
  if (typeof renderCatalog === 'function') renderCatalog();
  if (typeof populateDayBannerSelector === 'function') populateDayBannerSelector();
  if (typeof renderCategoryLogosAdmin === 'function') renderCategoryLogosAdmin();
  if (typeof populateInventoryFamilyFilter === 'function') populateInventoryFamilyFilter();
  if (typeof window.updateInventorySummaryStats === 'function') window.updateInventorySummaryStats();
  renderAdminInventoryIfVisible();
  if (typeof renderAdminDashboard === 'function') renderAdminDashboard();
  if (typeof renderBrandCarouselSelection === 'function') renderBrandCarouselSelection();
  if (typeof renderPendingStockItems === 'function') renderPendingStockItems();
}

// Plan Spark: si el listener en tiempo real ya entrega los productos (incluidas las
// escrituras locales al instante), no se relee toda la colección tras cada cambio.
let productsRealtimeReady = false;
async function loadProducts({ force = false } = {}) {
  try {
    await loadCatalogConfig();

    if (!force && productsRealtimeReady && realtimeUnsubscribers.has('products')) {
      renderAdminProductViews();
      return;
    }

    const querySnapshot = await getDocs(collection(db, "products"));
    const prods = querySnapshot.docs.map((docSnap) => ({
      ...normalizeProduct(docSnap.data()),
      id: docSnap.id
    }));

    window.AppState.products = Array.isArray(prods) ? prods : [];
    renderAdminProductViews();
  } catch (err) {
    console.error("Error al cargar productos de Firestore del catálogo:", err);
    if (!Array.isArray(window.AppState.products)) {
      window.AppState.products = [];
    }
    await loadCatalogConfig();
    syncSubfamiliesFromProducts();
    if (typeof populateInventoryFamilyFilter === 'function') populateInventoryFamilyFilter();
    if (typeof window.updateInventorySummaryStats === 'function') window.updateInventorySummaryStats();
    renderAdminInventoryIfVisible();
  }
}

// Operaciones locales de solo lectura: no cambian documentos de Firestore.
function downloadLocalJson(filename, payload) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = filename;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function maintenanceStatus(message) {
  const target = document.getElementById('catalogMaintenanceStatus');
  if (target) target.textContent = message;
}

// Exportación manual; los archivos se guardan exclusivamente en el equipo del administrador.
window.downloadCatalogBackup = async function () {
  if (!window.adminAccess?.require()) return;
  const button = document.getElementById('backupCatalogBtn');
  if (button?.disabled) return;
  if (button) button.disabled = true;
  maintenanceStatus('Preparando respaldo desde Firebase...');
  try {
    const productsSnap = await getDocs(collection(db, 'products'));
    const families = await getDoc(doc(db, 'catalogConfig', 'families'));
    const storefront = await getDoc(doc(db, 'catalogConfig', 'storefront'));
    const backup = {
      schema: 'cris-catalog-backup-v1',
      exportedAt: new Date().toISOString(),
      projectId: 'cris-cosmeticos-accesorios',
      products: productsSnap.docs.map(item => ({id:item.id, ...item.data()})),
      catalogConfig: {
        families: families.exists() ? families.data() : null,
        storefront: storefront.exists() ? storefront.data() : null
      }
    };
    const date = new Date().toISOString().slice(0, 10);
    downloadLocalJson(`cris-catalogo-respaldo-${date}.json`, backup);
    maintenanceStatus(`Respaldo generado: ${backup.products.length} productos. Consérvalo en un lugar privado.`);
  } catch (error) {
    console.error('No se pudo generar respaldo:', error);
    maintenanceStatus(`No se pudo generar el respaldo: ${error.message || 'fallo de conexión'}`);
  } finally { if (button) button.disabled = false; }
};

// Compara enlaces por producto y verifica si el navegador logra cargar cada imagen.
// URLs diferentes que entregan bytes idénticos NO pueden compararse desde el navegador
// si el servidor no permite CORS. Nunca se alteran URLs automáticamente.
window.auditCatalogImages = async function () {
  if (!window.adminAccess?.require()) return;
  const button = document.getElementById('auditImagesBtn');
  if (button?.disabled) return;
  if (button) button.disabled = true;
  maintenanceStatus('Consultando imágenes del inventario...');
  try {
    const productsSnap = await getDocs(collection(db, 'products'));
    const products = productsSnap.docs.map(d => ({id:d.id, ...d.data()}));
    const shared = new Map();
    const problems = [];
    const all = new Map();
    function gather(value) {
      if (!value) return [];
      if (Array.isArray(value)) return value.flatMap(gather);
      if (typeof value === 'object') return typeof value.url === 'string' ? [value.url] : [];
      if (typeof value !== 'string') return [];
      if (/^data:image\//i.test(value.trim())) return [value.trim()];
      return value.split(/[\n,]/).map(x => x.trim()).filter(Boolean);
    }
    for (const product of products) {
      const images = [...new Set([
        product.image, product.images, product.imageUrl, product.imageURL,
        product.imageSources, product.photos, product.gallery, product.fotos,
        product.imagen, product.imagenes
      ].flatMap(gather))];
      const label = {id:product.id,code:product.code || '',name:product.name || ''};
      if (!images.length) problems.push({...label,type:'sin_imagen'});
      const main = images[0] || '';
      if (main && !/^https:\/\//i.test(main) && !/^data:image\//i.test(main)) {
        problems.push({...label,type:'url_no_valida',url:main});
      }
      // Nunca fusionar dos URL distintas ni sustituir imágenes de otros productos.
      if (main) {
        if (!shared.has(main)) shared.set(main, []);
        shared.get(main).push(label);
      }
      for (const u of images) if (/^https:\/\//i.test(u) && !all.has(u)) all.set(u, []);
    }
    for (const [url, items] of shared) if (items.length > 1)
      problems.push({type:'url_principal_repetida',url,products:items});
    const urls = [...all.keys()];
    const failures = [];
    let next = 0, done = 0;
    function check(url) { return new Promise(resolve => {
      const image = new Image(); let finished = false;
      const timer = setTimeout(() => finish('tiempo_agotado'), 8000);
      function finish(result) { if (finished) return; finished = true; clearTimeout(timer); image.onload = image.onerror = null; resolve(result); }
      image.onload = () => finish('carga_correcta');
      image.onerror = () => finish('no_carga');
      image.src = url;
    }); }
    async function worker() {
      while (next < urls.length) {
        const url = urls[next++];
        const result = await check(url);
        if (result !== 'carga_correcta') failures.push({type:result,url});
        done++;
        if (done % 25 === 0 || done === urls.length) maintenanceStatus(`Revisadas ${done} de ${urls.length} imágenes externas...`);
      }
    }
    await Promise.all(Array.from({length:Math.min(5,urls.length)}, worker));
    const report = {
      schema:'cris-image-audit-v1',checkedAt:new Date().toISOString(),
      totalProducts:products.length,uniqueExternalUrls:urls.length,
      warning:'Una URL que carga puede mostrar la fotografía incorrecta. Enlaces distintos con contenido idéntico no se detectan sin permiso CORS del servidor.',
      problems,unavailableUrls:failures
    };
    downloadLocalJson(`cris-diagnostico-fotos-${new Date().toISOString().slice(0,10)}.json`, report);
    maintenanceStatus(`Diagnóstico terminado: ${problems.length} observaciones y ${failures.length} enlaces que no cargaron. Se descargó el informe; no se modificó ninguna imagen.`);
  } catch (error) {
    console.error('Falló el diagnóstico de imágenes:', error);
    maintenanceStatus(`No se pudo terminar el diagnóstico: ${error.message || 'error de conexión'}`);
  } finally { if (button) button.disabled = false; }
};

function subscribeProductsRealtime() {
  return subscribeRealtimeListener('products', collection(db, 'products'), snapshot => {
    window.AppState.products = snapshot.docs.map(item => ({ ...normalizeProduct(item.data()), id: item.id }));
    window.crisDiagnosticSnapshot = {receivedAt: Date.now(), fromCache: snapshot.metadata?.fromCache === true};
    if (!snapshot.metadata?.fromCache) productsRealtimeReady = true;
    renderAdminProductViews();
  }, error => {
    productsRealtimeReady = false;
    console.error('Error en la actualización de productos en tiempo real:', error);
  });
}

window.handleProductSubmit = async function(e) {
  e.preventDefault();
  if (!window.adminAccess?.require()) return;
  const editIdPre = document.getElementById('editProductId')?.value || '';
  const stockOnlyMode = Boolean(window.adminAccess?.isStockOnlyEditor?.());
  if (!editIdPre && !window.adminAccess.requirePermission('products', 'create', 'Tu rol no tiene permiso para crear productos nuevos.')) return;
  if (editIdPre && !stockOnlyMode && !window.adminAccess.requirePermission('products', 'edit', 'Tu rol no tiene permiso para editar productos.')) return;
  // Evita guardados duplicados por doble clic o Enter mientras hay un guardado en curso.
  if (document.getElementById('saveProdBtn')?.disabled) return;
  if (stockOnlyMode && editIdPre) {
    const saveBtn = document.getElementById('saveProdBtn');
    const stockVal = parseInt(document.getElementById('formProdStock').value, 10);
    if (!Number.isSafeInteger(stockVal) || stockVal < 0) {
      const feedback = document.getElementById('productSaveFeedback');
      if (feedback) { feedback.textContent = 'Ingresa un stock entero no negativo.'; feedback.classList.remove('hidden'); }
      return;
    }
    saveBtn.disabled = true;
    saveBtn.innerText = 'Actualizando stock...';
    try {
      await updateDoc(doc(db, 'products', editIdPre), {
        stock: stockVal,
        lastRestockedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });
      await loadProducts();
      document.dispatchEvent(new CustomEvent('cris:product-saved', { detail: { id: editIdPre } }));
      showAdminToast('Stock actualizado correctamente (modo solo inventario).', 'success');
    } catch (stockErr) {
      console.error('Error actualizando solo stock:', stockErr);
      showAdminToast(stockErr?.message || 'No se pudo actualizar el stock.', 'error');
    } finally {
      saveBtn.disabled = false;
      saveBtn.innerText = 'Guardar cambios del producto';
    }
    return;
  }
  if (window.productImageEditor?.busy || (window.productImageEditor && !window.productImageEditor.prepare())) return;
  window.productImageEditor?.lock(true);
  const saveBtn = document.getElementById('saveProdBtn');
  saveBtn.disabled = true;
  document.getElementById('productSaveFeedback')?.classList.add('hidden');
  saveBtn.innerText = "Guardando en Firebase...";

  const editId = document.getElementById('editProductId').value;
  const name = document.getElementById('formProdName').value.trim();
  const family = document.getElementById('formProdFamily').value;
  const subfamily = document.getElementById('formProdSubfamily').value;
  const brand = document.getElementById('formProdBrand')?.value?.trim() || '';
  const price = parseFloat(document.getElementById('formProdPrice').value);
  const stock = parseInt(document.getElementById('formProdStock').value);
  const description = document.getElementById('formProdDescription')?.value?.trim() || '';
  const sizes = window.normalizeProductSizes?.(document.getElementById('formProdSizes')?.value || '') || [];
  const previous = editId ? window.AppState.products.find(item => item.id === editId) : null;
  let variants = window.productVariantEditor?.collect() || [];
  const codeInput = document.getElementById('formProdCode').value.trim();
  if (variants.some(variant => variant.stock !== null && !Number.isSafeInteger(variant.stock))) {
    const feedback = document.getElementById('productSaveFeedback');
    if (feedback) {
      feedback.textContent = 'El stock de cada variante debe ser un número entero no negativo.';
      feedback.classList.remove('hidden');
    }
    window.productImageEditor?.lock(false);
    saveBtn.disabled = false;
    saveBtn.innerText = editId ? 'Guardar cambios del producto' : 'Guardar Producto en Firebase';
    return;
  }
  if (!name || !Number.isFinite(price) || price <= 0 || !Number.isSafeInteger(stock) || stock < 0) {
    const feedback = document.getElementById('productSaveFeedback');
    if (feedback) { feedback.textContent = 'Revisa el precio (mayor que cero) y el stock (número entero no negativo).'; feedback.classList.remove('hidden'); }
    window.productImageEditor?.lock(false);
    saveBtn.disabled = false;
    saveBtn.innerText = editId ? 'Guardar cambios del producto' : 'Guardar Producto en Firebase';
    return;
  }

  try {
    let code = codeInput || '';
    if (protectsUniqueProductCode(family)) {
      const existingProducts = await getDocs(collection(db, 'products'));
      const products = existingProducts.docs.map(snapshot => ({ id: snapshot.id, ...snapshot.data() }));
      if (codeInput) {
        code = normalizeProductCode(codeInput);
        const duplicate = products.find(product =>
          product.id !== editId &&
          protectsUniqueProductCode(product.family) &&
          normalizeProductCode(product.code || product.productCode) === code
        );
        if (duplicate) {
          throw new Error(`El código ${code} ya está registrado en Cosméticos o Tecnología. Usa un código diferente.`);
        }
      } else {
        code = generateUniqueProductCode(name, family, products);
      }
    } else {
      code = codeInput || decideProductCode(name, family);
    }

    const uploadProductImage = async (file, folder = 'products', meta = {}) => {
      return uploadImageToCloudinary(file, folder, { ...meta, productCode: code });
    };
    variants = await window.productVariantEditor?.collectAsync(uploadProductImage) || variants;
    variants = window.preserveProductVariantPhotos?.(previous?.variants || [], variants) || variants;
    if (variants.some(variant => variant.stock !== null && !Number.isSafeInteger(variant.stock))) {
      throw new Error('El stock de cada variante debe ser un número entero no negativo.');
    }
    let images;
    if (window.productImageEditor) {
      images = await window.productImageEditor.upload(uploadProductImage);
    } else {
      const rawImages = document.getElementById('formProdImageUrl').value.trim();
      images = rawImages.startsWith('[') ? JSON.parse(rawImages) : rawImages.split(/[,\n]/).map(url => url.trim()).filter(Boolean);
      if (!Array.isArray(images) || images.some(url => typeof url !== 'string')) {
        throw new Error('Los enlaces de imágenes no son válidos.');
      }
      if (images.some(url => !isValidImageUrl(url))) throw new Error('Se requiere una URL de imagen válida (HTTPS) para cada fotografía.');
      for (const file of document.getElementById('formProdImageFiles').files || []) {
        images.push(await uploadProductImage(file));
      }
    }
    images = getCatalogImageUrls({images}, isValidImageUrl, url => url)
      .filter(url => !isPlaceholderProductImage(url));
    const previousAssets = Array.isArray(previous?.imageAssets) ? previous.imageAssets : [];
    const previousImageFields = previous ? {
      images: previous.images,
      image: previous.image,
      imageUrl: previous.imageUrl,
      imageURL: previous.imageURL,
      photos: previous.photos,
      gallery: previous.gallery,
      fotos: previous.fotos,
      imagen: previous.imagen,
      imagenes: previous.imagenes,
      imageSources: previous.imageSources
    } : {};
    const previousImageUrls = Object.values(previousImageFields)
      .flatMap(value => getCatalogImageUrls({images: value}, isValidImageUrl, url => url))
      .filter(url => !isPlaceholderProductImage(url));
    previousAssets.forEach(asset => {
      if (isValidImageUrl(asset?.url) && !isPlaceholderProductImage(asset.url)) previousImageUrls.push(asset.url);
    });
    const explicitlyRemovedUrls = Array.isArray(window.productImageEditor?.getRemovedUrls?.())
      ? window.productImageEditor.getRemovedUrls()
      : [];
    const explicitlyRemovedKeys = new Set(explicitlyRemovedUrls.map(canonicalImageKey).filter(Boolean));
    const imageKeys = new Set(images.map(canonicalImageKey));
    previousImageUrls.forEach(url => {
      const imageKey = canonicalImageKey(url);
      if (explicitlyRemovedKeys.has(imageKey)) return;
      if (!imageKeys.has(imageKey)) {
        imageKeys.add(imageKey);
        images.push(url);
      }
    });
    const imageAssets = images.map(url => {
      const publicId = getCloudinaryPublicId(url) || '';
      const previousAsset = previousAssets.find(asset =>
        (publicId && (String(asset?.public_id || '').trim() === publicId ||
          getCloudinaryPublicId(asset?.url || '') === publicId)) || asset?.url === url
      );
      return {
        ...previousAsset,
        url,
        public_id: publicId || String(previousAsset?.public_id || ''),
        content_hash: /^[a-f0-9]{64}$/i.test(String(previousAsset?.content_hash || ''))
          ? String(previousAsset.content_hash).toLowerCase()
          : ''
      };
    });
    const legacyFieldSanitization = {};
    if (previous) {
      const keepNonRemoved = value => !explicitlyRemovedKeys.has(canonicalImageKey(value)) && !isPlaceholderProductImage(value);
      for (const field of ['imageUrl', 'imageURL', 'imagen']) {
        if (typeof previous[field] === 'string' && previous[field].trim() && !keepNonRemoved(previous[field])) {
          legacyFieldSanitization[field] = '';
        }
      }
      for (const field of ['photos', 'gallery', 'fotos', 'imagenes', 'imageSources']) {
        if (Array.isArray(previous[field]) && previous[field].some(item => typeof item === 'string' && !keepNonRemoved(item))) {
          legacyFieldSanitization[field] = previous[field].filter(item => typeof item !== 'string' || keepNonRemoved(item));
        }
      }
    }
    const destacado = Boolean(document.getElementById('formProdFeatured')?.checked);
    const rawPriority = (document.getElementById('formProdPriority')?.value ?? '').trim();
    const parsedPriority = rawPriority === '' ? null : Math.trunc(Number(rawPriority));
    const prioridad = parsedPriority !== null && Number.isFinite(parsedPriority) && parsedPriority >= 1 ? parsedPriority : null;
    // Si no se elige ninguna imagen, mantener la lista vacía en lugar de
    // grabar una foto de respaldo que parecería pertenecer al producto.
    const productData = {
      code,
      name,
      family,
      subfamily,
      brand,
      description,
      variants,
      sizes,
      price,
      stock,
      destacado,
      featured: destacado,
      prioridad,
      image: images[0] || '',
      images,
      imageAssets,
      ...legacyFieldSanitization,
    };
    const variantRestocked = previous && variants.some(variant => {
      if (variant.stock === null || variant.stock === undefined) return false;
      const oldStock = (previous.variants || []).find(item => item.name === variant.name)?.stock;
      return Number(variant.stock) > Number(oldStock || 0);
    });
    if (previous && (stock > Number(previous.stock || 0) || variantRestocked)) {
      productData.lastRestockedAt = new Date().toISOString();
    }
    if (isAccessoryFamily(family)) {
      if (editId) {
        await updateDoc(doc(db, 'products', editId), productData);
      } else {
        const enteredAt = new Date().toISOString();
        await addDoc(collection(db, 'products'), { ...productData, createdAt: enteredAt, newAt: enteredAt });
      }
    } else if (editId) {
      // Un reabastecimiento (aumento real del stock) vuelve a activar Nuevo por 30 días.
      // Editar precio, fotos o descripción no reinicia el plazo.
      await updateDoc(doc(db, "products", editId), productData);
    } else {
      const enteredAt = new Date().toISOString();
      await addDoc(collection(db, "products"), { ...productData, createdAt: enteredAt, newAt: enteredAt });
    }

    removePendingStockItem(code);
    await loadProducts();
    window.productImageEditor?.lock(false);
    document.dispatchEvent(new CustomEvent('cris:product-saved', { detail: { id: editId || '' } }));
    resetProductForm();
    if (typeof window.showAdminToast === 'function') window.showAdminToast(editId ? 'Producto actualizado correctamente.' : 'Producto creado exitosamente.');
  } catch (err) {
    console.error("Error al guardar producto:", err);
    const feedback = document.getElementById('productSaveFeedback');
    if (feedback) { feedback.textContent = `No se pudo guardar: ${err?.message || 'Error de conexión con Firebase'}. Comprueba los campos y vuelve a intentar.`; feedback.classList.remove('hidden'); feedback.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
    if (typeof window.showAdminToast === 'function') window.showAdminToast(`No se pudo guardar el producto: ${err?.message || 'error de Firebase.'}`, 'error');
  } finally {
    window.productImageEditor?.lock(false);
    saveBtn.disabled = false;
    saveBtn.innerText = document.getElementById('editProductId').value ? "Guardar cambios del producto" : "Guardar Producto en Firebase";
  }
};

// Filas de resumen que algunas hojas de cálculo agregan al final (p. ej., código TOTAL o «870 productos registrados»).
function isSpreadsheetSummaryRow(code, name) {
  return /^(sub)?totale?s?$/i.test(String(code || '').trim()) || /^\s*\d+\s+productos?\s+registrados?\s*$/i.test(String(name || ''));
}

function normalizeImportRow(row = {}) {
  const normalized = {};
  Object.entries(row).forEach(([key, value]) => {
    const cleanedKey = String(key || '').replace(/^\uFEFF/, '').trim().replace(/\s+/g, ' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (cleanedKey) normalized[cleanedKey] = value;
  });
  return normalized;
}

function pickImportValue(row, keys) {
  const normalizedRow = normalizeImportRow(row);
  for (const key of keys) {
    const lookupKey = String(key).replace(/^\uFEFF/, '').trim().replace(/\s+/g, ' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const value = normalizedRow[lookupKey];
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      return value;
    }
  }
  return '';
}

function savePendingStockItems(items) {
  const pendingByCode = new Map((window.AppState.pendingStockItems || []).map(item => [item.code, item]));
  items.forEach(item => {
    const previous = pendingByCode.get(item.code);
    const parsedPrice = item.price !== undefined && item.price !== null && item.price !== '' && Number.isFinite(Number(item.price))
      ? Number(item.price)
      : (previous?.price ?? null);
    pendingByCode.set(item.code, {
      code: item.code,
      name: String(item.name || previous?.name || '').trim(),
      price: parsedPrice,
      stock: Number(item.stock || 0)
    });
  });
  window.AppState.pendingStockItems = [...pendingByCode.values()];
  try { localStorage.setItem('aura_pending_stock_items', JSON.stringify(window.AppState.pendingStockItems)); } catch (_) {}
  renderPendingStockItems();
}

function removePendingStockItem(code) {
  const normalizedCode = String(code || '').trim().toUpperCase();
  if (!normalizedCode) return;
  window.AppState.pendingStockItems = (window.AppState.pendingStockItems || []).filter(item => item.code !== normalizedCode);
  try { localStorage.setItem('aura_pending_stock_items', JSON.stringify(window.AppState.pendingStockItems)); } catch (_) {}
  renderPendingStockItems();
}

function renderPendingStockItems() {
  const list = document.getElementById('pendingStockList');
  const count = document.getElementById('pendingStockCount');
  const summary = document.getElementById('pendingStockSummary');
  if (!list) return;

  const items = window.AppState.pendingStockItems || [];
  if (count) count.textContent = String(items.length);
  if (summary) summary.textContent = `${items.length} ${items.length === 1 ? 'artículo' : 'artículos'}`;
  list.replaceChildren();
  if (!items.length) {
    const empty = document.createElement('p');
    empty.className = 'rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center text-sm text-slate-400';
    empty.textContent = 'No hay artículos pendientes. Los códigos desconocidos de una carga de stock aparecerán aquí.';
    list.appendChild(empty);
    return;
  }

  items.forEach(item => {
    const row = document.createElement('div');
    row.className = 'flex flex-col gap-3 rounded-xl border border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between';
    const details = document.createElement('div');
    details.className = 'flex flex-wrap items-center gap-x-5 gap-y-1 text-sm';
    const code = document.createElement('span');
    code.className = 'font-black text-slate-800';
    code.textContent = `Código: ${item.code}`;
    details.append(code);
    if (item.name) {
      const name = document.createElement('span');
      name.className = 'font-semibold text-slate-700';
      name.textContent = `Nombre: ${item.name}`;
      details.append(name);
    }
    if (item.price !== undefined && item.price !== null && item.price !== '' && Number.isFinite(Number(item.price))) {
      const price = document.createElement('span');
      price.className = 'font-semibold text-emerald-700';
      price.textContent = `Precio: $${Number(item.price).toFixed(2)}`;
      details.append(price);
    }
    const stock = document.createElement('span');
    stock.className = 'font-semibold text-amber-700';
    stock.textContent = `Stock del archivo: ${item.stock}`;
    details.append(stock);

    const createButton = document.createElement('button');
    createButton.type = 'button';
    createButton.className = 'rounded-lg bg-brand-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-brand-700';
    createButton.textContent = 'Completar y crear producto';
    createButton.addEventListener('click', () => window.openPendingStockProduct(item));
    row.append(details, createButton);
    list.appendChild(row);
  });
}

window.openPendingStockProduct = function(item) {
  if (!window.adminAccess?.require()) return;
  showAdminTab('inventory');
  resetProductForm();
  document.getElementById('formProdCode').value = item.code;
  document.getElementById('formProdStock').value = item.stock;
  const nameInput = document.getElementById('formProdName');
  if (nameInput && item.name) nameInput.value = item.name;
  const priceInput = document.getElementById('formProdPrice');
  if (priceInput && item.price !== undefined && item.price !== null && item.price !== '' && Number.isFinite(Number(item.price))) {
    priceInput.value = Number(item.price).toFixed(2);
  }
  document.getElementById('productFormMode').innerText = 'Artículo pendiente · Completa los datos y guarda';
  toggleAdminSubmenu('inventory', true);
  document.querySelectorAll('.admin-sidebar-submenu button').forEach(button => button.classList.toggle('is-active', button.getAttribute('onclick')?.includes("'inventory-product-create'")));
  document.getElementById('inventory-product-create')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  document.getElementById('formProdName')?.focus({ preventScroll: true });
};

window.processExcelUpload = async function() {
  if (!window.adminAccess?.require()) return;
  const fileInput = document.getElementById('excelFileInput');
  if (!fileInput.files || fileInput.files.length === 0) {
    showAdminToast("Por favor selecciona un archivo Excel (.xlsx, .xls o .csv)", 'warning');
    return;
  }

  try {
    await loadXlsx();
  } catch (error) {
    console.error('No se pudo preparar la importación de Excel:', error);
    showAdminToast('No se pudo cargar el lector de Excel. Revisa tu conexión e inténtalo de nuevo.', 'error');
    return;
  }

  const file = fileInput.files[0];
  const reader = new FileReader();

  reader.onload = async function(e) {
    try {
      if (!e.target || !e.target.result) {
        throw new Error('Archivo vacío o sin contenido.');
      }

      const raw = e.target.result;
      const workbook = XLSX.read(raw, { type: 'array', cellDates: true, raw: false });
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(firstSheet, { defval: '', raw: false });

      if (!Array.isArray(rows) || rows.length === 0) {
        showAdminToast('El archivo está vacío o no tiene filas válidas.', 'warning');
        return;
      }

      let count = 0;
      let updatedCount = 0;
      let duplicateCount = 0;
      let ambiguousImportCount = 0;
      const parseImportRow = row => {
        const normalizedRow = normalizeImportRow(row);
        const name = String(pickImportValue(normalizedRow, ['nombre', 'producto', 'product name', 'productname', 'name']) || '').trim();
        const family = normalizeSubfamilyValue(pickImportValue(normalizedRow, ['familia', 'family']) || 'Cosméticos') || 'Cosméticos';
        const subfamily = normalizeSubfamilyValue(pickImportValue(normalizedRow, ['subfamilia', 'subfamily']) || 'Bases') || 'Bases';
        const explicitBrand = pickImportValue(normalizedRow, ['marca', 'marca producto', 'marca del producto', 'marca/fabricante', 'brand', 'brand name', 'fabricante', 'manufacturer']);
        const fuzzyBrand = Object.entries(normalizedRow).find(([key, value]) => /marca|brand|fabricante|manufacturer/.test(key) && String(value || '').trim())?.[1];
        const positionalBrand = Object.keys(row).length >= 10 ? Object.values(row)[4] : '';
        const brand = String(explicitBrand || fuzzyBrand || positionalBrand || '').trim();
        const variantValue = pickImportValue(normalizedRow, ['tonos', 'tono', 'colores', 'color', 'variante', 'variantes', 'variant', 'variants']);
        const variants = String(variantValue || '').split(/[,;|]/).map(value => value.trim()).filter(Boolean);
        const description = String(pickImportValue(normalizedRow, ['descripcion', 'descripción', 'comentario', 'description', 'comment']) || '').trim();
        const price = Number(pickImportValue(normalizedRow, ['precio', 'price']) || 0);
        const stock = Number(pickImportValue(normalizedRow, ['stock', 'cantidad', 'qty']) || 0);
        const codeFromFile = normalizeProductCode(pickImportValue(normalizedRow, ['codigo', 'codigo interno', 'sku', 'code', 'product code']) || '');
        const images = [
          pickImportValue(normalizedRow, ['imagenurl', 'imagen', 'image', 'urlimagen']),
          pickImportValue(normalizedRow, ['imagenurl2', 'imagen2', 'image2']),
          pickImportValue(normalizedRow, ['imagenurl3', 'imagen3', 'image3'])
        ].filter(Boolean).map(item => String(item).trim());
        return { row, name, family, subfamily, brand, variants, description, price, stock, codeFromFile, images };
      };
      const parsedRows = rows.map(parseImportRow);
      const importedRows = parsedRows.filter(item => !isSpreadsheetSummaryRow(item.codeFromFile, item.name));
      const skippedSummaryRows = parsedRows.length - importedRows.length;
      if (skippedSummaryRows) console.info(`Importación: se omitieron ${skippedSummaryRows} fila(s) de totales.`);
      const existingProducts = await getDocs(collection(db, 'products'));
      const existingByCode = new Map();
      const existingCodeCounts = new Map();
      for (const item of existingProducts.docs) {
        const product = item.data();
        const key = uniqueProductCodeKey(product.family, product.code || product.productCode);
        existingByCode.set(key, item.ref);
        existingCodeCounts.set(key, (existingCodeCounts.get(key) || 0) + 1);
      }
      const existingAccessoriesByCode = new Map();
      for (const snapshot of existingProducts.docs) {
        const product = snapshot.data();
        if (!isAccessoryFamily(product.family)) continue;
        const code = normalizeProductCode(product.code || product.productCode);
        if (!code) continue;
        if (!existingAccessoriesByCode.has(code)) existingAccessoriesByCode.set(code, []);
        existingAccessoriesByCode.get(code).push({ ref: snapshot.ref, product });
      }
      const accessoryImportGroups = new Map();
      for (const imported of importedRows) {
        if (!isAccessoryFamily(imported.family) || !imported.codeFromFile || !imported.name ||
            !Number.isFinite(imported.price) || imported.price <= 0 ||
            !Number.isSafeInteger(imported.stock) || imported.stock < 0) continue;
        if (!accessoryImportGroups.has(imported.codeFromFile)) accessoryImportGroups.set(imported.codeFromFile, []);
        accessoryImportGroups.get(imported.codeFromFile).push(imported);
      }
      const protectedCodes = new Set(existingProducts.docs
        .filter(item => protectsUniqueProductCode(item.data().family))
        .map(item => normalizeProductCode(item.data().code || item.data().productCode))
        .filter(Boolean));
      const importedProtectedCodes = new Set();
      const knownProducts = existingProducts.docs.map(item => ({ id: item.id, ...item.data() }));
      let batch = writeBatch(db);
      let batchSize = 0;
      const queueProductWrite = async (ref, data, merge) => {
        batch.set(ref, data, { merge });
        batchSize++;
        if (batchSize >= 400) {
          await batch.commit();
          batch = writeBatch(db);
          batchSize = 0;
        }
      };
      const processedAccessoryCodes = new Set();
      const countedProductRefs = new Set();
      for (const imported of importedRows) {
        const { name, family, subfamily, brand, variants, description, price, stock, codeFromFile, images } = imported;
        if (!name || !Number.isFinite(price) || price <= 0 || !Number.isSafeInteger(stock) || stock < 0) {
          continue;
        }

        let code = codeFromFile || decideProductCode(name, family);
        const protectedFamily = protectsUniqueProductCode(family);
        if (protectedFamily && !codeFromFile) {
          code = generateUniqueProductCode(name, family, knownProducts, importedProtectedCodes);
        }
        const normalizedCode = normalizeProductCode(code);
        if (protectedFamily && (protectedCodes.has(normalizedCode) || importedProtectedCodes.has(normalizedCode))) {
          duplicateCount++;
          continue;
        }
        const accessoryFamily = isAccessoryFamily(family);
        if (accessoryFamily && codeFromFile) {
          if (processedAccessoryCodes.has(normalizedCode)) continue;
          processedAccessoryCodes.add(normalizedCode);
          const group = accessoryImportGroups.get(normalizedCode) || [imported];
          const totalStock = group.reduce((total, item) => total + item.stock, 0);
          if (!Number.isSafeInteger(totalStock)) {
            console.warn(`Se omitió el código ${code} porque la suma del stock excede el límite seguro.`);
            continue;
          }
          const groupNames = [...new Set(group.map(item => item.name))];
          const variantStocks = new Map();
          for (const item of group) {
            const itemVariants = item.variants.length
              ? item.variants
              : groupNames.length > 1 ? [item.name] : [];
            for (const variantName of itemVariants) {
              const key = normalizeProductCode(variantName);
              if (!key) continue;
              const variantStock = itemVariants.length === 1 ? item.stock : null;
              const previous = variantStocks.get(key);
              if (!previous) {
                variantStocks.set(key, {
                  name: variantName,
                  price: item.price === group[0].price ? null : item.price,
                  stock: variantStock,
                  image: item.images[0] || ''
                });
              } else {
                previous.stock = previous.stock === null || variantStock === null
                  ? null
                  : previous.stock + variantStock;
                if (!previous.image && item.images[0]) previous.image = item.images[0];
              }
            }
          }
          const groupedImages = getCatalogImageUrls(
            { images: group.flatMap(item => item.images) },
            isValidImageUrl,
            url => url
          );
          const accessoryCandidates = existingAccessoriesByCode.get(normalizedCode) || [];
          const importedNameKeys = new Set(group.map(item =>
            String(item.name || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('es')
          ));
          const sameNameCandidates = accessoryCandidates.filter(candidate =>
            importedNameKeys.has(String(candidate.product.name || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('es'))
          );
          if (sameNameCandidates.length > 1 || (!sameNameCandidates.length && accessoryCandidates.length > 1)) {
            ambiguousImportCount += group.length;
            continue;
          }
          const existingAccessory = sameNameCandidates[0] || null;
          const productRef = existingAccessory?.ref || doc(collection(db, 'products'));
          const groupedProductData = {
            code,
            name: group[0].name,
            family: group[0].family,
            subfamily: group[0].subfamily,
            brand: group.find(item => item.brand)?.brand || '',
            description: group.find(item => item.description)?.description || '',
            variants: [...variantStocks.values()],
            price: group[0].price,
            stock: totalStock,
            image: groupedImages[0] || '',
            images: groupedImages
          };
          if (!existingAccessory) {const enteredAt=new Date().toISOString();groupedProductData.createdAt=enteredAt;groupedProductData.newAt=enteredAt;}
          else if (totalStock > Number(existingAccessory.product.stock || 0)) groupedProductData.lastRestockedAt=new Date().toISOString();
          await queueProductWrite(productRef, groupedProductData, Boolean(existingAccessory));
          if (existingAccessory) updatedCount++;
          else count++;
          continue;
        }
        const cleanImages = getCatalogImageUrls({images}, isValidImageUrl, url => url);
        const productData = {
          code,
          name,
          family,
          subfamily,
          brand,
          description,
          variants,
          price,
          stock,
          image: cleanImages[0] || '',
          images: cleanImages
        };
        const key = uniqueProductCodeKey(family, code);
        if (!accessoryFamily && !protectedFamily && (existingCodeCounts.get(key) || 0) > 1) {
          ambiguousImportCount++;
          continue;
        }
        const existingRef = protectedFamily ? null : existingByCode.get(key);
        const productRef = existingRef || doc(collection(db, 'products'));
        if (!existingRef) {const enteredAt=new Date().toISOString();productData.createdAt=enteredAt;productData.newAt=enteredAt;}
        else {const previous=knownProducts.find(p=>p.id===existingRef.id);if(previous&&stock>Number(previous.stock||0))productData.lastRestockedAt=new Date().toISOString();}
        await queueProductWrite(productRef, productData, Boolean(existingRef));
        if (!countedProductRefs.has(productRef.id)) {
          if (existingRef) updatedCount++;
          else count++;
          countedProductRefs.add(productRef.id);
        }
        if (!existingRef) {
          existingByCode.set(key, productRef);
        }
        if (protectedFamily) {
          importedProtectedCodes.add(normalizedCode);
          knownProducts.push({ family, code });
        }
      }

      if (batchSize) await batch.commit();

      await loadProducts();
      fileInput.value = '';
      showAdminToast(`Carga masiva completada: ${count} productos creados y ${updatedCount} actualizados.${duplicateCount ? ` Se omitieron ${duplicateCount} filas con códigos duplicados en Cosméticos o Tecnología.` : ''}${ambiguousImportCount ? ` Se omitieron ${ambiguousImportCount} filas con registros de código ambiguos para evitar sobrescribir un producto arbitrario.` : ''}`, 'success');
    } catch (error) {
      console.error("Error al leer el archivo Excel:", error);
      showAdminToast("Error procesando el archivo. Verifica columnas como Nombre, Código, Familia, Subfamilia, Precio, Stock e imágenes.", 'error');
    }
  };

  reader.readAsArrayBuffer(file);
};

const STOCK_CODE_HEADER_KEYS = [
  'codigo', 'cod', 'cod.', 'sku', 'code', 'codigo interno', 'product code', 'productcode',
  'codigo producto', 'codigo del producto', 'codigo de barras', 'codigo barra', 'barras', 'barra',
  'referencia', 'ref', 'ref.', 'clave', 'item', 'id'
];
const STOCK_QTY_HEADER_KEYS = [
  'stock', 'cantidad', 'stock nuevo', 'cantidad nueva', 'nuevo stock', 'nueva cantidad',
  'stock actual', 'cantidad actual', 'stock total', 'stock disponible', 'stock bodega',
  'existencia', 'existencias', 'unidades', 'qty', 'cant', 'cant.', 'stock fisico',
  'disponibles', 'disponible', 'saldo', 'inventario'
];
const STOCK_NAME_HEADER_KEYS = [
  'nombre', 'producto', 'nombre del producto', 'product name', 'productname', 'name', 'articulo', 'descripcion'
];
const STOCK_PRICE_HEADER_KEYS = [
  'precio', 'price', 'pvp', 'precio unitario', 'precio venta', 'precio de venta', 'precio publico', 'precio al publico', 'valor'
];
const STOCK_VARIANT_HEADER_KEYS = [
  'variante', 'tono', 'color', 'tono/variante', 'variant name', 'variant', 'opcion', 'presentacion'
];

function normalizeSpreadsheetHeaderCell(value) {
  return String(value ?? '')
    .replace(/^\uFEFF/, '')
    .trim()
    .replace(/[_\-/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function isStockCodeHeader(normalizedHeader) {
  return STOCK_CODE_HEADER_KEYS.includes(normalizedHeader) ||
    /(?:^|[\s.])(cod|codigo|sku|barra|barras|referencia|ref)(?:$|[\s.])/.test(normalizedHeader);
}

function isStockQtyHeader(normalizedHeader) {
  if (!normalizedHeader || isStockPriceHeader(normalizedHeader)) return false;
  return STOCK_QTY_HEADER_KEYS.includes(normalizedHeader) ||
    /(?:^|[\s.])(cant|cantidad|stock|existenc\w*|unidades|qty|saldo|disponibl\w*|inventario)(?:$|[\s.])/.test(normalizedHeader);
}

function isStockPriceHeader(normalizedHeader) {
  return STOCK_PRICE_HEADER_KEYS.includes(normalizedHeader) ||
    /(?:^|[\s.])(precio|price|pvp)(?:$|[\s.])/.test(normalizedHeader);
}

function isStockNameHeader(normalizedHeader) {
  return STOCK_NAME_HEADER_KEYS.includes(normalizedHeader) ||
    /(?:^|[\s.])(nombre|producto|articulo|descripcion|name)(?:$|[\s.])/.test(normalizedHeader);
}

function parseStockBulkPrice(rawValue) {
  if (rawValue === undefined || rawValue === null) return null;
  if (typeof rawValue === 'number') {
    if (!Number.isFinite(rawValue) || rawValue < 0) return NaN;
    return Math.round(rawValue * 100) / 100;
  }
  const cleaned = String(rawValue).trim();
  if (!cleaned) return null;
  let normalized = cleaned.replace(/(?:us\$|usd|\$)/gi, '').replace(/\s+/g, '');
  if (!normalized) return null;
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(normalized)) {
    normalized = normalized.replace(/,/g, '');
  } else if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(normalized)) {
    normalized = normalized.replace(/\./g, '').replace(',', '.');
  } else if (/^\d+,\d+$/.test(normalized)) {
    normalized = normalized.replace(',', '.');
  }
  const num = Number(normalized);
  if (!Number.isFinite(num) || num < 0) return NaN;
  return Math.round(num * 100) / 100;
}

function parseStockBulkQuantity(rawValue) {
  if (rawValue === undefined || rawValue === null) return null;
  if (typeof rawValue === 'number') {
    if (!Number.isFinite(rawValue)) return NaN;
    return Number.isSafeInteger(rawValue) && rawValue >= 0 ? rawValue : NaN;
  }
  const cleaned = String(rawValue)
    .replace(/\u00A0/g, ' ')
    .trim()
    .replace(/^(?:us\$|usd|\$)\s*/i, '')
    .replace(/\s*(?:us\$|usd|\$)$/i, '')
    .trim();
  if (!cleaned) return null;
  // Formato contable de Excel para cero ("-" o "—").
  if (/^[-—–]$/.test(cleaned)) return 0;
  // Quita sufijos comunes de unidades (p. ej. "12 und", "12 u.", "12 unidades", "12 pzas").
  let normalized = cleaned
    .replace(/\s*(?:unidades|unidad|unds?\.?|uds?\.?|u\.?|pzas?\.?|pcs\.?)$/i, '')
    .replace(/\s+/g, '');
  if (!normalized) return null;
  // Acepta enteros con separadores de miles y/o decimales en cero ("12", "12.00", "12,00", "1,200.00", "1.200,00", "1,200", "1.200").
  if (/^\d{1,3}(,\d{3})+[.]0+$/.test(normalized)) normalized = normalized.replace(/,/g, '').replace(/\.0+$/, '');
  else if (/^\d{1,3}(\.\d{3})+[,]0+$/.test(normalized)) normalized = normalized.replace(/\./g, '').replace(/,0+$/, '');
  else if (/^\d{1,3}(,\d{3})+$/.test(normalized)) normalized = normalized.replace(/,/g, '');
  else if (/^\d{1,3}(\.\d{3})+$/.test(normalized)) normalized = normalized.replace(/\./g, '');
  else if (/^\d+[.,]0+$/.test(normalized)) normalized = normalized.replace(/[.,]0+$/, '');
  else if (/^\d+,\d+$/.test(normalized)) normalized = normalized.replace(',', '.');
  const num = Number(normalized);
  if (!Number.isFinite(num) || !Number.isSafeInteger(num) || num < 0) return NaN;
  return num;
}

function splitDelimitedCsvLine(line, delimiter) {
  const cells = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') { current += '"'; i++; }
      else inQuotes = !inQuotes;
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseStockUpdateSheetRows(sheet) {
  const rawMatrix = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '' });
  if (!Array.isArray(rawMatrix) || !rawMatrix.length) return { rows: [], detectedHeaders: [], hasRecognizedHeaders: false };

  // Compatibilidad con CSV exportado desde Excel en español (separado por ";" o tabulación).
  const nonEmptyMatrix = rawMatrix
    .map(row => (Array.isArray(row) ? row : []))
    .filter(row => row.some(cell => String(cell ?? '').trim() !== ''));
  if (!nonEmptyMatrix.length) return { rows: [], detectedHeaders: [], hasRecognizedHeaders: false };

  let matrix = nonEmptyMatrix;
  if (nonEmptyMatrix.every(row => row.length === 1 && String(row[0] ?? '').includes(';'))) {
    matrix = nonEmptyMatrix.map(row => splitDelimitedCsvLine(String(row[0] ?? ''), ';'));
  } else if (nonEmptyMatrix.every(row => row.length === 1 && String(row[0] ?? '').includes('\t'))) {
    matrix = nonEmptyMatrix.map(row => splitDelimitedCsvLine(String(row[0] ?? ''), '\t'));
  }

  let headerRowIndex = -1;
  let hasBothHeaders = false;
  const maxScan = Math.min(matrix.length, 15);
  for (let i = 0; i < maxScan; i++) {
    const headers = matrix[i].map(normalizeSpreadsheetHeaderCell);
    if (headers.some(isStockCodeHeader) && headers.some(isStockQtyHeader)) {
      headerRowIndex = i;
      hasBothHeaders = true;
      break;
    }
  }
  if (headerRowIndex === -1) {
    for (let i = 0; i < maxScan; i++) {
      const headers = matrix[i].map(normalizeSpreadsheetHeaderCell);
      if (headers.some(isStockCodeHeader) || headers.some(isStockQtyHeader)) {
        headerRowIndex = i;
        break;
      }
    }
  }

  // Si el archivo no tiene encabezados y trae directamente [codigo, nombre, precio, stock] o [codigo, stock]:
  if (headerRowIndex === -1 && matrix[0].length >= 4) {
    const firstCode = String(matrix[0][0] ?? '').trim();
    const firstPrice = parseStockBulkPrice(matrix[0][2]);
    const firstStock = parseStockBulkQuantity(matrix[0][3]);
    const priceValid = firstPrice === null || Number.isFinite(firstPrice);
    if (firstCode && priceValid && firstStock !== null && Number.isSafeInteger(firstStock)) {
      const rows = matrix.map(cells => ({
        codigo: String(cells[0] ?? '').trim(),
        nombre: String(cells[1] ?? '').trim(),
        precio: String(cells[2] ?? '').trim(),
        stock: String(cells[3] ?? '').trim(),
        variante: String(cells[4] ?? '').trim()
      }));
      return {
        rows,
        detectedHeaders: ['(sin encabezados: Código, Nombre, Precio, Stock)'],
        hasRecognizedHeaders: true
      };
    }
  }
  if (headerRowIndex === -1 && matrix[0].length >= 2) {
    const firstCode = String(matrix[0][0] ?? '').trim();
    const firstQty = parseStockBulkQuantity(matrix[0][1]);
    if (firstCode && firstQty !== null && Number.isSafeInteger(firstQty)) {
      const rows = matrix.map(cells => ({
        codigo: String(cells[0] ?? '').trim(),
        stock: String(cells[1] ?? '').trim(),
        nombre: String(cells[2] ?? '').trim(),
        variante: String(cells[3] ?? '').trim()
      }));
      return {
        rows,
        detectedHeaders: ['(sin encabezados: columna 1 = Código, columna 2 = Stock)'],
        hasRecognizedHeaders: true
      };
    }
  }

  const effectiveHeaderIndex = headerRowIndex >= 0 ? headerRowIndex : 0;
  const rawHeaders = matrix[effectiveHeaderIndex].map(cell => String(cell ?? '').replace(/^\uFEFF/, '').trim());
  const detectedHeaders = rawHeaders.filter(Boolean);
  const rows = [];
  for (let i = effectiveHeaderIndex + 1; i < matrix.length; i++) {
    const cells = matrix[i];
    if (!cells.some(cell => String(cell ?? '').trim() !== '')) continue;
    const obj = {};
    rawHeaders.forEach((header, colIdx) => {
      if (!header) return;
      const cellValue = cells[colIdx] ?? '';
      if (!(header in obj) || String(obj[header] ?? '').trim() === '') {
        obj[header] = cellValue;
      }
    });
    rows.push(obj);
  }
  return { rows, detectedHeaders, hasRecognizedHeaders: hasBothHeaders };
}

function detectCsvDelimiter(text) {
  const firstLines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => line.trim()).slice(0, 5);
  let semicolons = 0;
  let commas = 0;
  let tabs = 0;
  for (const line of firstLines) {
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') inQuotes = !inQuotes;
      else if (!inQuotes) {
        if (ch === ';') semicolons++;
        else if (ch === ',') commas++;
        else if (ch === '\t') tabs++;
      }
    }
  }
  if (semicolons > 0 && semicolons >= commas && semicolons >= tabs) return ';';
  if (tabs > 0 && tabs > commas) return '\t';
  return ',';
}

function readStockWorkbookFromBytes(bytes, fileName = '') {
  if (/\.csv$/i.test(String(fileName || ''))) {
    let text = '';
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (_) {
      text = new TextDecoder('windows-1252').decode(bytes);
    }
    const delimiter = detectCsvDelimiter(text);
    return XLSX.read(text, { type: 'string', raw: false, FS: delimiter });
  }
  return XLSX.read(bytes, { type: 'array', raw: false });
}

function pickStockRowEntry(normalizedRow, keys, headerMatcher) {
  for (const key of keys) {
    const lookupKey = normalizeSpreadsheetHeaderCell(key);
    const matchedExact = Object.entries(normalizedRow).find(([k, v]) =>
      normalizeSpreadsheetHeaderCell(k) === lookupKey && v !== undefined && v !== null && String(v).trim() !== ''
    );
    if (matchedExact) return { header: matchedExact[0], value: matchedExact[1] };
  }
  const matched = Object.entries(normalizedRow).find(([k, v]) =>
    headerMatcher(normalizeSpreadsheetHeaderCell(k)) && v !== undefined && v !== null && String(v).trim() !== ''
  );
  return matched ? { header: matched[0], value: matched[1] } : { header: '', value: '' };
}

function pickStockRowValue(normalizedRow, keys, headerMatcher) {
  return pickStockRowEntry(normalizedRow, keys, headerMatcher).value;
}

window.processStockBulkUpdate = async function() {
  if (!window.adminAccess?.require()) return;
  if (window.adminAccess.requirePermission && !window.adminAccess.requirePermission('inventory', 'edit', 'Tu rol no tiene permiso para actualizar stock masivo.')) return;
  const fileInput = document.getElementById('stockBulkFileInput');
  if (!fileInput.files || fileInput.files.length === 0) {
    showAdminToast("Por favor selecciona un archivo Excel (.xlsx, .xls o .csv) con Codigo, Nombre, Precio y Stock.", 'warning');
    return;
  }

  try {
    await loadXlsx();
  } catch (error) {
    console.error('No se pudo preparar la actualización de inventario:', error);
    showAdminToast('No se pudo cargar el lector de Excel. Revisa tu conexión e inténtalo de nuevo.', 'error');
    return;
  }

  const file = fileInput.files[0];
  const setStockBulkStatus = (message, tone = 'info') => {
    const el = document.getElementById('stockBulkResultStatus');
    if (!el) return;
    const toneClasses = {
      success: 'border-emerald-200 bg-emerald-50 text-emerald-800',
      warning: 'border-amber-200 bg-amber-50 text-amber-800',
      error: 'border-red-200 bg-red-50 text-red-700',
      info: 'border-slate-200 bg-slate-50 text-slate-700'
    };
    el.className = `rounded-xl border px-3 py-2 text-xs font-semibold ${toneClasses[tone] || toneClasses.info}`;
    el.textContent = message;
  };
  setStockBulkStatus(`Procesando archivo "${file.name}"...`, 'info');
  const reader = new FileReader();

  reader.onload = async function(e) {
    const missingItems = new Map();
    try {
      if (!Array.isArray(window.AppState.products) || window.AppState.products.length === 0) {
        await loadProducts();
      }
      const data = new Uint8Array(e.target.result);
      const workbook = readStockWorkbookFromBytes(data, file.name);
      const sheetNames = Array.isArray(workbook.SheetNames) ? workbook.SheetNames : [];
      let parsedSheet = { rows: [], detectedHeaders: [], hasRecognizedHeaders: false };
      for (const sheetName of sheetNames) {
        const candidate = parseStockUpdateSheetRows(workbook.Sheets[sheetName]);
        if (candidate.rows.length > 0 && candidate.hasRecognizedHeaders) {
          parsedSheet = candidate;
          break;
        }
        if (!parsedSheet.rows.length && candidate.rows.length > 0) {
          parsedSheet = candidate;
        }
      }
      const { rows, detectedHeaders } = parsedSheet;

      if (rows.length === 0) {
        showAdminToast("El archivo está vacío o no contiene filas de datos.", 'warning');
        return;
      }
      let updated = 0;
      const stockUpdates = new Map();
      const ambiguousCodes = new Set();
      const invalidQuantityEntries = [];
      let lastQtyHeaderUsed = '';

      for (const row of rows) {
        const normalizedRow = normalizeImportRow(row);
        const rawCode = pickStockRowValue(normalizedRow, STOCK_CODE_HEADER_KEYS, isStockCodeHeader);
        const code = normalizeProductCode(rawCode);
        const qtyEntry = pickStockRowEntry(normalizedRow, STOCK_QTY_HEADER_KEYS, isStockQtyHeader);
        const rawQuantity = qtyEntry.value;
        if (qtyEntry.header) lastQtyHeaderUsed = qtyEntry.header;
        const priceEntry = pickStockRowEntry(normalizedRow, STOCK_PRICE_HEADER_KEYS, isStockPriceHeader);
        const rawPrice = priceEntry.value;
        const isCostPriceColumn = /\bcosto\b/.test(normalizeSpreadsheetHeaderCell(priceEntry.header));
        const productName = String(pickStockRowValue(normalizedRow, STOCK_NAME_HEADER_KEYS, isStockNameHeader) || '').trim();
        const variantName = String(pickImportValue(normalizedRow, STOCK_VARIANT_HEADER_KEYS) || '').trim();

        if (!code || isSpreadsheetSummaryRow(code, productName)) continue;
        const quantity = parseStockBulkQuantity(rawQuantity);
        if (quantity === null) continue;
        if (!Number.isSafeInteger(quantity) || quantity < 0) {
          invalidQuantityEntries.push({ code, value: String(rawQuantity ?? '').trim() });
          continue;
        }
        const parsedPrice = parseStockBulkPrice(rawPrice);
        const validPrice = parsedPrice !== null && Number.isFinite(parsedPrice) && parsedPrice >= 0 ? parsedPrice : null;

        const codeMatches = window.AppState.products.filter(product =>
          normalizeProductCode(product.code || product.productCode) === code
        );
        let candidates = codeMatches.filter(product => isAccessoryFamily(product.family));
        if (!candidates.length) candidates = codeMatches;
        if (candidates.length > 1) {
          const normalizedName = normalizeProductLabel(productName);
          if (!normalizedName) {
            ambiguousCodes.add(code);
            continue;
          }
          candidates = candidates.filter(product =>
            normalizeProductLabel(product.name) === normalizedName
          );
          if (candidates.length > 1 && variantName) {
            const normalizedVariant = normalizeProductLabel(variantName);
            candidates = candidates.filter(product =>
              (Array.isArray(product.variants) ? product.variants : [])
                .some(variant => normalizeProductLabel(variant.name) === normalizedVariant)
            );
          }
        }
        if (candidates.length !== 1) {
          if (codeMatches.length) ambiguousCodes.add(code);
          else {
            const previousMissing = missingItems.get(code);
            const nextStock = Math.max(0, quantity);
            const totalStock = (previousMissing?.stock || 0) + nextStock;
            if (!Number.isSafeInteger(totalStock)) throw new Error(`El stock total del código ${code} excede el límite permitido.`);
            const pendingItem = {
              code,
              name: productName || previousMissing?.name || '',
              price: validPrice !== null ? validPrice : (previousMissing?.price ?? null),
              stock: totalStock
            };
            missingItems.set(code, pendingItem);
          }
          continue;
        }

        const product = candidates[0];
        const nextStock = Math.max(0, Number(quantity));
        const change = stockUpdates.get(product.id) || { product, variantStocks: new Map() };
        if (validPrice !== null && validPrice > 0 && !isCostPriceColumn) {
          change.price = validPrice;
        }
        if (variantName) {
          const variants = Array.isArray(product.variants) ? product.variants : [];
          const variant = variants.find(item =>
            normalizeProductLabel(item.name) === normalizeProductLabel(variantName)
          );
          if (!variant) {
            ambiguousCodes.add(`${code} (${product.name}: ${variantName})`);
            continue;
          }
          change.variantStocks.set(variant.name, nextStock);
        } else {
          change.stock = nextStock;
        }
        stockUpdates.set(product.id, change);
      }

      const changes = [...stockUpdates.values()];
      for (let offset = 0; offset < changes.length; offset += 400) {
        const batch = writeBatch(db);
        for (const change of changes.slice(offset, offset + 400)) {
          const product = change.product;
          const data = {};
          if (change.stock !== undefined) {
            data.stock = change.stock;
            if (change.stock > Number(product.stock || 0)) data.lastRestockedAt = new Date().toISOString();
          }
          if (change.price !== undefined && change.price > 0) {
            data.price = change.price;
          }
          if (change.variantStocks.size) {
            const increasedVariantStock = [...change.variantStocks].some(([name, value]) => {
              const oldStock = (product.variants || []).find(variant => variant.name === name)?.stock;
              return Number(value) > Number(oldStock || 0);
            });
            data.variants = (Array.isArray(product.variants) ? product.variants : []).map(variant =>
              change.variantStocks.has(variant.name)
                ? { ...variant, stock: change.variantStocks.get(variant.name) }
                : variant
            );
            if (increasedVariantStock) data.lastRestockedAt = new Date().toISOString();
          }
          batch.update(doc(db, 'products', product.id), data);
          updated++;
        }
        await batch.commit();
      }

      await loadProducts();
      fileInput.value = '';

      const invalidSummarySamples = invalidQuantityEntries.slice(0, 4).map(item => `${item.code}: "${item.value}"`).join(', ');
      const invalidSuffix = invalidQuantityEntries.length
        ? ` Se omitieron ${invalidQuantityEntries.length} filas con cantidad inválida (${invalidSummarySamples}).`
        : '';
      const ambiguousSuffix = ambiguousCodes.size
        ? ` No se actualizaron ${ambiguousCodes.size} filas con código ambiguo; agrega el nombre del producto y/o la variante.`
        : '';

      if (missingItems.size) {
        savePendingStockItems([...missingItems.values()]);
        const summaryMsg = `Se actualizaron ${updated} productos. ${missingItems.size} códigos no encontrados se agregaron a Artículos pendientes.${ambiguousSuffix}${invalidSuffix}`;
        setStockBulkStatus(summaryMsg, 'success');
        showAdminToast(summaryMsg, 'success');
        openAdminSection('inventory', 'inventory-pending');
      } else if (updated === 0 && ambiguousCodes.size === 0 && invalidQuantityEntries.length > 0) {
        const colNote = lastQtyHeaderUsed ? ` en la columna "${lastQtyHeaderUsed}"` : '';
        const headersNote = detectedHeaders.length ? ` · Columnas detectadas: ${detectedHeaders.slice(0, 6).join(', ')}.` : '';
        const errMsg = `No se pudo actualizar ninguna fila porque las cantidades${colNote} no son enteros válidos (${invalidSummarySamples})${headersNote}`;
        setStockBulkStatus(errMsg, 'error');
        showAdminToast(errMsg, 'error');
      } else if (updated === 0 && ambiguousCodes.size === 0) {
        const warnMsg = `No se detectaron filas válidas de Codigo, Nombre, Precio y Stock.${detectedHeaders.length ? ` Columnas detectadas: ${detectedHeaders.slice(0, 6).join(', ')}.` : ''}`;
        setStockBulkStatus(warnMsg, 'warning');
        showAdminToast(warnMsg, 'warning');
      } else {
        const okMsg = `Stock actualizado correctamente para ${updated} productos.${ambiguousSuffix}${invalidSuffix}`;
        setStockBulkStatus(okMsg, 'success');
        showAdminToast(okMsg, 'success');
      }
    } catch (error) {
      console.error("Error actualizando stock masivo:", error);
      const catchMsg = `No fue posible actualizar el stock: ${error?.message || 'Revisa las columnas Codigo, Nombre, Precio y Stock.'}`;
      setStockBulkStatus(catchMsg, 'error');
      showAdminToast(catchMsg, 'error');
      if (missingItems.size) {
        savePendingStockItems([...missingItems.values()]);
        openAdminSection('inventory', 'inventory-pending');
      }
    }
  };

  reader.readAsArrayBuffer(file);
};

function buildWhatsAppUrl(phone, message) {
  return buildConfiguredWhatsAppUrl(phone, message);
}

function openWhatsAppUrl(phone, message) {
  const url = buildWhatsAppUrl(phone, message);
  window.location.href = url;
}

window.confirmOrderAndOpenWhatsapp = async function() {
  const cart = window.AppState.cart;
  const policyCheckbox = document.getElementById('orderPolicyCheckbox');
  const policyAccepted = Boolean(policyCheckbox?.checked);
  const checkoutBtn = document.getElementById('checkoutSubmitBtn');
  if (cart.length === 0 || !policyAccepted || !checkoutBtn || checkoutBtn.dataset.busy === 'true') return;

  checkoutBtn.dataset.busy = 'true';
  checkoutBtn.disabled = true;
  checkoutBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin text-lg"></i><span>Procesando...</span>';

  const totalAmount = cart.reduce((acc, item) => acc + (item.price * item.quantity), 0).toFixed(2);

  const orderData = {
    createdAt: new Date().toISOString(),
    total: parseFloat(totalAmount),
    status: 'Pendiente',
    stockDeducted: true,
    stockRestored: false,
    items: cart
  };

  try {
    const stockItems = [...cart.reduce((map, item) => {
      const current = map.get(item.id) || { ...item, quantity: 0 };
      current.quantity += Number(item.quantity || 0);
      map.set(item.id, current);
      return map;
    }, new Map()).values()];
    const now = new Date();
    const dateParts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil', day: '2-digit', month: '2-digit', year: 'numeric' }).formatToParts(now).filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
    const { day, month, year } = dateParts;
    const counterKey = `${year}${month}${day}`;
    const displayDate = `${day}${month}${year}`;
    const orderCode = await runTransaction(db, async (transaction) => {
      const sequenceRef = doc(db, "orderSequences", counterKey);
      const sequenceSnapshot = await transaction.get(sequenceRef);
      const productEntries = await Promise.all(stockItems.map(async item => {
        const productRef = doc(db, 'products', item.id);
        return { item, productRef, snapshot: await transaction.get(productRef) };
      }));
      const currentSequence = sequenceSnapshot.exists() ? Number(sequenceSnapshot.data().value) : 0;
      if (!Number.isSafeInteger(currentSequence) || currentSequence < 0) {
        throw new Error("El contador secuencial de órdenes no es válido.");
      }

      const nextSequence = currentSequence + 1;
      const nextOrderCode = `ORD-${displayDate}-${String(nextSequence).padStart(3, '0')}`;
      const orderRef = doc(collection(db, "orders"));
      transaction.set(sequenceRef, { value: nextSequence });
      transaction.set(orderRef, { ...orderData, code: nextOrderCode });
      productEntries.forEach(({ item, productRef, snapshot }) => {
        if (!snapshot.exists()) throw new Error(`El producto ${item.name || item.id} ya no está disponible.`);
        const availableStock = Number(snapshot.data().stock || 0);
        const requestedQuantity = Number(item.quantity || 0);
        if (!Number.isSafeInteger(requestedQuantity) || requestedQuantity <= 0 || availableStock < requestedQuantity) throw new Error(`No hay stock suficiente de ${item.name || 'uno de los productos'}.`);
        transaction.update(productRef, { stock: availableStock - requestedQuantity });
      });
      return nextOrderCode;
    });

    window.AppState.cart = [];
    localStorage.removeItem('aura_cart');
    updateCartBadge();
    if (policyCheckbox) policyCheckbox.checked = false;
    updateCheckoutButton();
    toggleCartDrawer(false);

    const waNumber = STORE_WHATSAPP_PHONE;
    const itemLines = cart.map((item, index) => {
      const selectedTone = item.selectedTone || item.selectedColor || item.tone || item.tono || item.color || item.variant || '';
      const detail = `${index + 1}. ${item.quantity} x ${item.name} (Código: ${item.code || 'SIN-CODIGO'}) — $${Number(item.price || 0).toFixed(2)} c/u`;
      return selectedTone ? `${detail} — Tono/color: ${selectedTone}` : detail;
    }).join('\n');
    const msg = [
      `Hola \u{1F44B}\u2764\uFE0F mi código de orden es: ${orderCode}`,
      '',
      'Detalle de productos:',
      itemLines,
      '',
      `Valor total a pagar: $${totalAmount}`,
      '',
      'Por favor, ¿podrían facilitarme los datos necesarios para realizar el pago? Muchas gracias.'
    ].join('\n');
    openWhatsAppUrl(waNumber, msg);

    await loadProducts();
  } catch (err) {
    console.error("Error procesando el pedido:", err);
    showAdminToast("Ocurrió un error al procesar la orden.", 'error');
  } finally {
    checkoutBtn.dataset.busy = 'false';
    checkoutBtn.disabled = false;
    checkoutBtn.innerHTML = '<i class="fa-brands fa-whatsapp text-lg"></i><span>Enviar Pedido</span>';
  }
};

window.getOrderStatusClasses = function(status = 'Pendiente') {
  const normalized = String(status || 'Pendiente').trim();
  if (normalized === 'Entregado') return 'bg-sky-50 text-sky-800 border border-sky-200';
  if (normalized === 'Confirmado') return 'bg-indigo-50 text-indigo-700 border border-indigo-200';
  if (normalized === 'Despachado') {
    return 'bg-emerald-50 text-emerald-700 border border-emerald-200';
  }
  if (normalized === 'Anulado') {
    return 'bg-red-50 text-red-700 border border-red-200';
  }
  return 'bg-amber-50 text-amber-700 border border-amber-200';
};

window.resetOrderFilters = function() {
  document.getElementById('orderSearchInput').value = '';
  document.getElementById('orderMonthFilter').value = 'all';
  document.getElementById('orderDateFrom').value = '';
  document.getElementById('orderDateTo').value = '';
  const statusFilter = document.getElementById('orderStatusFilter'); if (statusFilter) statusFilter.value = 'all';
  window.AppState.ordersPage = 1;
  window.renderOrdersTable();
};

window.applyOrderFilters = function() {
  window.renderOrdersTable();
};

window.searchSpecificOrder = async function() {
  const code = document.getElementById('orderSearchInput').value.trim().toUpperCase();
  if (!code) {
    window.renderOrdersTable();
    return;
  }

  // Primero se busca en las órdenes ya cargadas para no repetir lecturas de Firestore.
  const cached = (window.AppState.orders || []).find(order => String(order.code || '').toUpperCase() === code);
  if (cached) { openOrderDetailModal(cached); return; }

  try {
    const [querySnapshot, requestSnapshot] = await Promise.all([getDocs(collection(db, "orders")),getDocs(collection(db, "orderRequests"))]);
    let found = null;
    querySnapshot.forEach(docSnap => {
      if (docSnap.id === 'orderSequence') return;
      const d = docSnap.data();
      if ((d.code || '').toUpperCase() === code) found = { ...d, id: docSnap.id };
    });

    if (!found) requestSnapshot.forEach(docSnap=>{
      const d=docSnap.data();
      if (d.status==='Pendiente' && String(d.code||'').toUpperCase()===code) found={...d,id:docSnap.id,isRequest:true};
    });
    if (found) {
      openOrderDetailModal(found);
    } else {
      showAdminToast(`No se encontró la orden ${code}.`, 'warning');
    }
  } catch (e) {
    console.error("Error al buscar orden:", e);
  }
};

window.updateOrderStatus = async function(orderId, nextStatus, options = {}) {
  const allowed = window.adminAccess?.requirePermission
    ? window.adminAccess.requirePermission('orders', 'edit', 'Tu rol no tiene permiso para actualizar pedidos.')
    : Boolean(window.adminAccess?.require());
  if (!allowed) return;
  if (!orderId || !['Pendiente','Confirmado','Despachado','Entregado','Anulado'].includes(nextStatus)) return;
  try {
    // Lectura directa por identificador; solo se recorre la colección si se recibió un código de pedido.
    const directSnap = await getDoc(doc(db, 'orders', String(orderId)));
    const targetDoc = directSnap.exists() ? directSnap : (await getDocs(collection(db, 'orders'))).docs.find(snap => snap.id === orderId || String(snap.data().code || '').toUpperCase() === String(orderId).toUpperCase());
    if (!targetDoc) throw new Error('No se encontró la orden para actualizar el estado.');
    // Restauración atómica SOLO si esta orden realmente descontó inventario.
    // Las órdenes anuladas no pueden reactivarse: una nueva venta requiere una nueva orden.
    const orderRef = doc(db, 'orders', targetDoc.id);
    await runTransaction(db, async tx => {
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists()) throw new Error('La orden ya no existe.');
      const order = orderSnap.data();
      const previousStatus = String(order.status || 'Pendiente');
      if (previousStatus === 'Entregado' && nextStatus !== 'Entregado') throw new Error('Un pedido entregado no puede retroceder de estado.');
      if (previousStatus === 'Anulado' && nextStatus !== 'Anulado') {
        throw new Error('No se puede reactivar una orden anulada; genera una nueva orden.');
      }
      const shouldRestore = nextStatus === 'Anulado' && previousStatus !== 'Anulado' && order.stockDeducted === true && order.stockRestored !== true;
      const items = Array.isArray(order.items) ? order.items : [];
      const quantities = new Map();
      if (shouldRestore) {
        for (const item of items) {
          if (typeof item.id !== 'string' || !item.id || !Number.isSafeInteger(Number(item.quantity)) || Number(item.quantity) <= 0) {
            throw new Error('La orden tiene artículos inválidos; verifica manualmente el inventario.');
          }
          quantities.set(item.id, (quantities.get(item.id)||0) + Number(item.quantity));
        }
      }
      const productRefs = [...quantities.keys()].map(id => doc(db,'products',id));
      const snapshots = [];
      for (const productRef of productRefs) snapshots.push(await tx.get(productRef));
      for (let i=0;i<productRefs.length;i++) {
        if (!snapshots[i].exists()) throw new Error('Un producto fue eliminado; revisa stock manualmente.');
        const current = Number(snapshots[i].data().stock);
        if (!Number.isSafeInteger(current) || current < 0) throw new Error('Stock de producto inválido.');
        const data = snapshots[i].data();
        const updates = {stock:current+quantities.get(productRefs[i].id)};
        if (order.variantStockDeducted === true && Array.isArray(data.variants)) {
          const variants=data.variants.map(v=>({...v}));
          const toneTotals=new Map();
          for (const item of items.filter(item=>item.id===productRefs[i].id && item.selectedTone)) {
            // «Rosa · Talla: M» → tono «Rosa»; la talla no tiene stock propio.
            const tone=window.splitSelectedOption ? window.splitSelectedOption(item.selectedTone,variants).tone : item.selectedTone;
            if (tone) toneTotals.set(tone,(toneTotals.get(tone)||0)+Number(item.quantity));
          }
          for (const [tone,qty] of toneTotals) {
            const variant=variants.find(v=>v.name===tone);
            if (!variant) throw new Error('El tono '+tone+' ya no existe; verifica manualmente el inventario.');
            if (variant.stock!==undefined && variant.stock!==null && variant.stock!=='') {
              const available=Number(variant.stock);
              if (!Number.isSafeInteger(available)||available<0) throw new Error('Stock de tono inválido.');
              variant.stock=available+qty;
            }
          }
          updates.variants=variants;
        }
        tx.update(productRefs[i],updates);
      }
      tx.update(orderRef, {...(shouldRestore ? {stockRestored:true,stockRestoredAt:new Date().toISOString()} : {}), status:nextStatus, statusUpdatedAt:new Date().toISOString()});
    });
    if (window.currentOrderDetail && (window.currentOrderDetail.id === targetDoc.id || window.currentOrderDetail.code === targetDoc.data().code)) {
      window.currentOrderDetail.status = nextStatus;
      document.getElementById('modalOrderStatusSelect').value = nextStatus;
    }
    if (!options.silent) showAdminToast(`Pedido actualizado: ${nextStatus === 'Pendiente' ? 'Recibido' : nextStatus}.`, 'success');
    fetchOrders();
  } catch (err) {
    console.error('Error al actualizar estado de orden:',err);
    if (!options.silent) showAdminToast(`No fue posible actualizar el estado: ${err.message || 'error de Firebase'}`, 'error');
  }
};

window.showCustomInputModal = function({ title, message, defaultValue = '', password = false, confirmLabel = 'Aceptar' }) {
  return new Promise((resolve) => {
    const modal = document.getElementById('customActionModal');
    const titleEl = document.getElementById('customActionTitle');
    const messageEl = document.getElementById('customActionMessage');
    const input = document.getElementById('customActionInput');
    const cancelBtn = document.getElementById('customActionCancelBtn');
    const confirmBtn = document.getElementById('customActionConfirmBtn');

    if (!modal || !titleEl || !messageEl || !input || !cancelBtn || !confirmBtn) {
      resolve(null);
      return;
    }

    const close = () => {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
      input.value = '';
      cancelBtn.onclick = null;
      confirmBtn.onclick = null;
    };

    titleEl.textContent = title || 'Acción requerida';
    messageEl.textContent = message || 'Completa la información.';
    input.type = password ? 'password' : 'text';
    input.value = defaultValue || '';
    input.placeholder = password ? 'Clave de administrador' : 'Escribe aquí...';
    confirmBtn.textContent = confirmLabel;

    cancelBtn.onclick = () => {
      close();
      resolve(null);
    };

    confirmBtn.onclick = () => {
      const value = input.value;
      close();
      resolve(value);
    };

    input.onkeydown = (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        confirmBtn.click();
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        cancelBtn.click();
      }
    };

    modal.classList.remove('hidden');
    modal.classList.add('flex');
    input.focus();
    input.select();
  });
};

window.resetAllOrders = async function() {
  if (!window.adminAccess?.require()) return;
  if (!window.adminAccess.isOwner) {
    showAdminToast('Solo el propietario puede reiniciar todas las órdenes.', 'warning');
    return;
  }
  const typed = await window.showCustomInputModal({
    title: 'Confirmar reinicio de órdenes',
    message: 'Esta acción eliminará todas las órdenes registradas y reiniciará el contador. Escribe CONFIRMAR para continuar.',
    confirmLabel: 'Reiniciar órdenes'
  });
  if (typed === null) return;
  if (typed.trim().toUpperCase() !== 'CONFIRMAR') {
    showAdminToast('Reinicio cancelado: debes escribir CONFIRMAR exactamente.', 'warning');
    return;
  }

  try {
    const [querySnapshot, sequenceSnapshot] = await Promise.all([getDocs(collection(db, 'orders')), getDocs(collection(db, 'orderSequences'))]);
    const deletePromises = querySnapshot.docs
      .filter(docSnap => docSnap.id !== 'orderSequence')
      .map(docSnap => deleteDoc(doc(db, 'orders', docSnap.id)));

    const sequenceDeletePromises = sequenceSnapshot.docs.map(docSnap => deleteDoc(doc(db, 'orderSequences', docSnap.id)));
    await Promise.all([...deletePromises, ...sequenceDeletePromises]);
    await deleteDoc(doc(db, 'orders', 'orderSequence')).catch(() => {});

    document.getElementById('orderSearchInput').value = '';
    document.getElementById('orderMonthFilter').value = 'all';
    document.getElementById('orderDateFrom').value = '';
    document.getElementById('orderDateTo').value = '';

    showAdminToast('Se reiniciaron todas las órdenes correctamente.', 'success');
    fetchOrders();
  } catch (err) {
    console.error('Error al reiniciar órdenes:', err);
    showAdminToast('No fue posible reiniciar las órdenes.', 'error');
  }
};

// Solicitudes creadas por clientes: no descuentan inventario hasta confirmar en administración.
window.confirmWhatsAppRequest = async function(requestId) {
  const allowed = window.adminAccess?.requirePermission
    ? window.adminAccess.requirePermission('orders', 'edit', 'Tu rol no tiene permiso para confirmar solicitudes de pedidos.')
    : Boolean(window.adminAccess?.require());
  if (!allowed) return;
  if (!confirm('¿Confirmar este pedido y descontar las existencias actuales? Verifica antes el pago con el cliente por WhatsApp.')) return;
  try {
    const requestRef = doc(db,'orderRequests',requestId);
    const orderRef = doc(db,'orders',requestId);
    await runTransaction(db, async tx => {
      const requestSnap = await tx.get(requestRef);
      const existingOrder = await tx.get(orderRef);
      if (!requestSnap.exists()) throw new Error('La solicitud no existe.');
      const request = requestSnap.data();
      if (request.status !== 'Pendiente' || existingOrder.exists()) throw new Error('Esta solicitud ya fue gestionada.');
      if (!Array.isArray(request.items) || request.items.length < 1 || request.items.length > 40) {
        throw new Error('La solicitud contiene una lista de artículos inválida.');
      }
      const submittedTotal = Number(request.total);
      if (!Number.isFinite(submittedTotal) || submittedTotal <= 0 || submittedTotal > 100000) {
        throw new Error('El total de la solicitud no es válido.');
      }
      const grouped = new Map();
      const groupedTones = new Map();
      for (const item of request.items) {
        if (!item || typeof item.id !== 'string' || !item.id || item.id.length > 1500 || item.id.includes('/') ||
            typeof item.name !== 'string' || item.name.length > 200 ||
            (item.code != null && (typeof item.code !== 'string' || item.code.length > 200)) ||
            (item.selectedTone != null && (typeof item.selectedTone !== 'string' || item.selectedTone.length > 120)) ||
            (item.image != null && (typeof item.image !== 'string' || item.image.length > 2000))) {
          throw new Error('La solicitud contiene un artículo inválido.');
        }
        const q=Number(item.quantity);
        const submittedPrice = Number(item.price);
        if (!Number.isSafeInteger(q) || q<1 || q>1000 ||
            !Number.isFinite(submittedPrice) || submittedPrice < 0 || submittedPrice > 100000) {
          throw new Error('Cantidad o precio inválido.');
        }
        grouped.set(item.id, (grouped.get(item.id)||0)+q);
      }
      // «selectedTone» puede llevar la talla («Rosa · Talla: M»); el stock por tono usa solo el tono.
      const selectedToneOf = (item, variants) => window.splitSelectedOption
        ? window.splitSelectedOption(item.selectedTone, variants).tone
        : String(item.selectedTone||'');
      const refs = [...grouped.keys()].map(id=>doc(db,'products',id));
      const snaps=[];
      for (const ref of refs) snaps.push(await tx.get(ref));
      const updates=[];
      for (let i=0;i<refs.length;i++) {
        const p=snaps[i].data();
        if (!snaps[i].exists() || !p) throw new Error('Hay productos que ya no existen.');
        const stock=Number(p.stock);
        if (!Number.isSafeInteger(stock) || stock<grouped.get(refs[i].id)) throw new Error('Stock insuficiente de '+(p.name||refs[i].id));
        const variants=Array.isArray(p.variants) ? p.variants.map(v=>({...v})) : [];
        const productRequests=(request.items||[]).filter(item=>item.id===refs[i].id);
        for (const item of productRequests) {
          const selected=selectedToneOf(item,variants);
          if (variants.length) {
            const v=variants.find(v=>v.name===selected);
            if (!v) throw new Error('El tono '+selected+' ya no existe en '+(p.name||'producto'));
          }
          const key=refs[i].id+'::'+selected;
          groupedTones.set(key,(groupedTones.get(key)||0)+Number(item.quantity));
        }
        for (const variant of variants) {
          const key=refs[i].id+'::'+variant.name;
          const qty=groupedTones.get(key)||0;
          if (!qty || variant.stock===undefined || variant.stock===null || variant.stock==='') continue;
          const available=Number(variant.stock);
          if (!Number.isSafeInteger(available) || available<qty) throw new Error('Stock insuficiente del tono '+variant.name);
          variant.stock=available-qty;
        }
        updates.push({ref:refs[i],data:{stock:stock-grouped.get(refs[i].id),...(variants.length ? {variants}: {})}});
      }
      // Comprueba el importe íntegro; los valores enviados por clientes no son confiables.
      const computedTotal=request.items.reduce((sum,item)=>sum+Number(item.price)*Number(item.quantity),0);
      if (!Number.isFinite(computedTotal) || Math.abs(computedTotal-submittedTotal)>0.011)
        throw new Error('El total enviado no coincide con los artículos.');
      // Valida precios vigentes antes de confirmar para evitar registrar precios antiguos.
      for (const item of request.items||[]) {
        const p=snaps[refs.findIndex(ref=>ref.id===item.id)].data();
        const v=Array.isArray(p.variants)?p.variants.find(v=>v.name===selectedToneOf(item,p.variants)):null;
        const current=Number(v?.price??p.price);
        if (!Number.isFinite(current)||Math.abs(current-Number(item.price))>0.001)
          throw new Error('El precio de '+(p.name||'un producto')+' cambió. Revisa la solicitud antes de confirmarla.');
      }
      for (const update of updates) tx.update(update.ref,update.data);
      tx.set(orderRef,{
        ...request,
        customerName: String(request.customerName || '').trim(),
        customerPhone: String(request.customerPhone || '').trim(),
        status:'Pendiente',
        stockDeducted:true,
        stockRestored:false,
        variantStockDeducted:true,
        confirmedAt:new Date().toISOString()
      });
      tx.update(requestRef,{status:'Confirmado',confirmedAt:new Date().toISOString()});
    });
    showAdminToast('Pedido confirmado. El stock se actualizó y la orden figura en el historial.', 'success');
    fetchOrders();
  } catch(err) { console.error('No se pudo confirmar solicitud',err); showAdminToast('No se pudo confirmar: '+(err.message||'error de Firebase'), 'error'); }
};
window.rejectWhatsAppRequest = async function(requestId) {
  const allowed = window.adminAccess?.requirePermission
    ? window.adminAccess.requirePermission('orders', 'edit', 'Tu rol no tiene permiso para anular solicitudes de pedidos.')
    : Boolean(window.adminAccess?.require());
  if (!allowed || !confirm('¿Anular esta solicitud sin descontar inventario?')) return;
  try { await runTransaction(db,async tx=>{
    const ref=doc(db,'orderRequests',requestId), snap=await tx.get(ref);
    if (!snap.exists() || snap.data().status!=='Pendiente') throw new Error('La solicitud ya fue gestionada.');
    tx.update(ref,{status:'Anulado'});
  }); fetchOrders(); }
  catch(err) { showAdminToast('No se pudo anular: '+(err.message||'error'), 'error'); }
};

window.fetchOrders = async function() {
  if (!window.adminAccess?.require()) return;
  const tbody = document.getElementById('ordersTableBody');
  tbody.innerHTML = '<tr><td colspan="6" class="px-6 py-4 text-center text-xs">Cargando órdenes...</td></tr>';
  try {
    const [querySnapshot, pendingSnapshot] = await Promise.all([
      getDocs(collection(db, "orders")), getDocs(collection(db, "orderRequests"))
    ]);
    let orders = [];
    querySnapshot.forEach(d => {
      if (d.id !== "orderSequence") orders.push({ ...d.data(), id: d.id });
    });
    pendingSnapshot.forEach(d => {
      if (d.data().status === 'Pendiente') orders.push({ ...d.data(), id:d.id, isRequest:true });
    });
    orders.sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt));
    window.AppState.orders = orders;
    window.AppState.ordersLoadedAt = Date.now();
    renderAdminDashboard();
    window.renderOrdersTable();
  } catch (err) {
    console.error("Error al cargar órdenes:", err);
    tbody.innerHTML = '<tr><td colspan="6" class="px-6 py-4 text-center text-xs text-red-500">No se pudieron cargar las órdenes. Pulsa Actualizar para reintentar.</td></tr>';
  }
};

// Lecturas de Firestore solo al abrir Pedidos o al pulsar Actualizar; los filtros trabajan sobre los datos ya cargados.
window.loadOrdersIfStale = function(maxAgeMs = 120000) {
  const loadedAt = window.AppState.ordersLoadedAt || 0;
  if (!loadedAt || Date.now() - loadedAt > maxAgeMs) return window.fetchOrders();
  renderAdminDashboard();
  window.renderOrdersTable();
};

const ORDERS_PAGE_SIZE = 25;
let lastOrdersFilterSignature = '';

function buildCustomerOrderWhatsAppUrl(order) {
  const phone = String(order?.customerPhone || '').trim();
  if (!phone) return '';
  const name = String(order?.customerName || '').trim();
  const code = String(order?.code || '').trim();
  const greeting = name ? `Hola ${name},` : 'Hola,';
  const msg = `${greeting} te escribimos de Cris Cosmétics y Accesorios respecto a tu pedido ${code}.`;
  return buildConfiguredWhatsAppUrl(phone, msg);
}

window.renderOrdersTable = function() {
  const tbody = document.getElementById('ordersTableBody');
  if (!tbody) return;
  const orders = Array.isArray(window.AppState.orders) ? window.AppState.orders : [];
  const paginationBar = document.getElementById('ordersPaginationBar');
  const paginationInfo = document.getElementById('ordersPaginationInfo');
  const paginationPage = document.getElementById('ordersPaginationPage');
  const prevBtn = document.getElementById('ordersPrevPageBtn');
  const nextBtn = document.getElementById('ordersNextPageBtn');
  try {
    const codeFilter = document.getElementById('orderSearchInput').value.trim().toUpperCase();
    const monthFilter = document.getElementById('orderMonthFilter').value;
    const dateFrom = document.getElementById('orderDateFrom').value;
    const dateTo = document.getElementById('orderDateTo').value;
    const statusFilter = document.getElementById('orderStatusFilter')?.value || 'all';
    const filterSignature = `${codeFilter}|${monthFilter}|${dateFrom}|${dateTo}|${statusFilter}`;
    if (filterSignature !== lastOrdersFilterSignature) {
      lastOrdersFilterSignature = filterSignature;
      window.AppState.ordersPage = 1;
    }

    const filteredOrders = orders.filter(order => {
      const createdAt = new Date(order.createdAt);
      if (statusFilter === 'request' && !order.isRequest) return false;
      if (statusFilter !== 'all' && statusFilter !== 'request' && (order.isRequest || (order.status || 'Pendiente') !== statusFilter)) return false;
      if (codeFilter) {
        const hay = `${order.code || ''} ${order.customerName || ''} ${order.customerPhone || ''}`.toUpperCase();
        if (!hay.includes(codeFilter)) return false;
      }
      if (monthFilter !== 'all') {
        const monthValue = createdAt.getMonth() + 1;
        if (monthValue !== Number(monthFilter)) return false;
      }
      if (dateFrom && createdAt < new Date(`${dateFrom}T00:00:00`)) return false;
      if (dateTo && createdAt > new Date(`${dateTo}T23:59:59`)) return false;
      return true;
    });

    if (filteredOrders.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="px-6 py-4 text-center text-xs text-gray-400">Sin órdenes registradas con estos filtros.</td></tr>';
      if (paginationBar) paginationBar.classList.add('hidden');
      return;
    }

    const totalPages = Math.max(1, Math.ceil(filteredOrders.length / ORDERS_PAGE_SIZE));
    const currentPage = Math.min(totalPages, Math.max(1, Number(window.AppState.ordersPage) || 1));
    window.AppState.ordersPage = currentPage;
    const startIdx = (currentPage - 1) * ORDERS_PAGE_SIZE;
    const pageOrders = filteredOrders.slice(startIdx, startIdx + ORDERS_PAGE_SIZE);

    if (paginationBar) {
      paginationBar.classList.toggle('hidden', filteredOrders.length <= ORDERS_PAGE_SIZE);
      if (paginationInfo) {
        paginationInfo.textContent = `Mostrando ${startIdx + 1}–${startIdx + pageOrders.length} de ${filteredOrders.length} pedidos`;
      }
      if (paginationPage) paginationPage.textContent = `${currentPage} / ${totalPages}`;
      if (prevBtn) {
        prevBtn.disabled = currentPage <= 1;
        prevBtn.onclick = () => { window.AppState.ordersPage = Math.max(1, currentPage - 1); window.renderOrdersTable(); };
      }
      if (nextBtn) {
        nextBtn.disabled = currentPage >= totalPages;
        nextBtn.onclick = () => { window.AppState.ordersPage = Math.min(totalPages, currentPage + 1); window.renderOrdersTable(); };
      }
    }

    tbody.replaceChildren();
    pageOrders.forEach(order => {
      const row = document.createElement('tr');
      row.className = 'hover:bg-gray-50';
      const createCell = className => {
        const cell = document.createElement('td');
        cell.className = className;
        row.appendChild(cell);
        return cell;
      };
      createCell('px-6 py-3.5 font-bold text-gray-900').textContent = String(order.code || '');
      const customerCell = createCell('px-6 py-3.5');
      const customerNameText = String(order.customerName || '').trim();
      const customerPhoneText = String(order.customerPhone || '').trim();
      const customerNameEl = document.createElement('div');
      customerNameEl.className = 'text-xs font-bold text-gray-900';
      customerNameEl.textContent = customerNameText || 'Sin datos';
      const customerPhoneWrap = document.createElement('div');
      customerPhoneWrap.className = 'flex items-center gap-1.5 text-[11px] text-gray-500';
      const customerPhoneEl = document.createElement('span');
      customerPhoneEl.textContent = customerPhoneText || '—';
      customerPhoneWrap.appendChild(customerPhoneEl);
      const waUrl = buildCustomerOrderWhatsAppUrl(order);
      if (waUrl && waUrl.startsWith('https://wa.me/')) {
        const waLink = document.createElement('a');
        waLink.href = waUrl;
        waLink.target = '_blank';
        waLink.rel = 'noopener noreferrer';
        waLink.className = 'inline-flex items-center gap-1 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 hover:bg-emerald-100';
        waLink.textContent = 'WhatsApp';
        waLink.setAttribute('aria-label', `Contactar por WhatsApp a ${customerNameText || customerPhoneText}`);
        customerPhoneWrap.appendChild(waLink);
      }
      customerCell.append(customerNameEl, customerPhoneWrap);
      const date = new Date(order.createdAt);
      createCell('px-6 py-3.5 text-xs text-gray-500').textContent =
        Number.isNaN(date.getTime()) ? 'Fecha inválida' : date.toLocaleDateString();
      const total = Number(order.total);
      createCell('px-6 py-3.5 font-bold text-emerald-600').textContent =
        `$${(Number.isFinite(total) && total >= 0 ? total : 0).toFixed(2)}`;

      const statusCell = createCell('px-6 py-3.5');
      const status = typeof order.status === 'string' ? order.status : '';
      const statusBadge = document.createElement('span');
      statusBadge.className = `px-2 py-0.5 rounded-full text-xs font-semibold ${window.getOrderStatusClasses(status)}`;
      statusBadge.textContent = order.isRequest ? 'Recibido · por confirmar' : (status === 'Pendiente' ? 'Recibido' : (status || 'Recibido'));
      statusCell.appendChild(statusBadge);

      const actionsCell = createCell('px-6 py-3.5 text-right');
      const actions = document.createElement('div');
      actions.className = 'flex items-center justify-end gap-2';
      const viewButton = document.createElement('button');
      viewButton.type = 'button';
      viewButton.className = 'text-xs text-brand-600 font-bold hover:underline';
      viewButton.textContent = 'Ver';
      viewButton.addEventListener('click', () => window.openOrderDetailModal(order));
      actions.appendChild(viewButton);

      if (order.isRequest) {
        const confirmButton = document.createElement('button');
        confirmButton.type = 'button';
        confirmButton.className = 'text-[11px] rounded-md bg-emerald-100 px-2 py-1 font-bold text-emerald-800';
        confirmButton.textContent = 'Confirmar pedido';
        confirmButton.addEventListener('click', () => window.confirmWhatsAppRequest(order.id));
        const rejectButton = document.createElement('button');
        rejectButton.type = 'button';
        rejectButton.className = 'text-[11px] rounded-md bg-red-100 px-2 py-1 font-bold text-red-700';
        rejectButton.textContent = 'Anular solicitud';
        rejectButton.addEventListener('click', () => window.rejectWhatsAppRequest(order.id));
        actions.append(confirmButton, rejectButton);
      } else {
        const select = document.createElement('select');
        select.className = 'border rounded-md px-2 py-1 text-[11px] focus:ring-brand-500 focus:outline-none';
        [['Pendiente', 'Recibido'], ['Confirmado', 'Confirmado'], ['Entregado', 'Entregado'], ['Despachado', 'Despachado'], ['Anulado', 'Anulado']]
          .forEach(([value, label]) => select.add(new Option(label, value)));
        select.value = ['Pendiente', 'Confirmado', 'Entregado', 'Despachado', 'Anulado'].includes(status) ? status : 'Pendiente';
        const saveButton = document.createElement('button');
        saveButton.type = 'button';
        saveButton.className = 'text-[11px] rounded-md bg-gray-100 hover:bg-gray-200 text-gray-700 px-2 py-1 font-bold';
        saveButton.textContent = 'Guardar';
        saveButton.addEventListener('click', () => window.updateOrderStatus(order.id, select.value));
        actions.append(select, saveButton);
      }
      actionsCell.appendChild(actions);
      tbody.appendChild(row);
    });
  } catch (err) {
    console.error("Error al cargar órdenes:", err);
    tbody.innerHTML = '<tr><td colspan="6" class="px-6 py-4 text-center text-xs text-red-500">No se pudieron cargar las órdenes.</td></tr>';
  }
};

const DEFAULT_PRODUCT_IMAGE = './product-placeholder.svg';

function resolveProductImage(image) {
  const rawImage = typeof image === 'string' ? image.trim() : '';
  if (!rawImage || isPlaceholderProductImage(rawImage)) return DEFAULT_PRODUCT_IMAGE;
  if (!isValidImageUrl(rawImage)) {
    console.error('URL de imagen inválida; se usará la imagen de respaldo:', rawImage);
    return DEFAULT_PRODUCT_IMAGE;
  }
  return optimizeCloudinaryImageUrl(rawImage);
}

window.updateInventorySummaryStats = function() {
  const products = Array.isArray(window.AppState?.products) ? window.AppState.products : [];
  const productCount = products.length;
  const totalStock = products.reduce((sum, product) => sum + Number(product?.stock || 0), 0);

  const productEl = document.getElementById('summaryProductsCount');
  const stockEl = document.getElementById('summaryStockCount');

  if (productEl) {
    productEl.textContent = productCount.toLocaleString('es-EC');
  }

  if (stockEl) {
    stockEl.textContent = totalStock.toLocaleString('es-EC');
  }
};

function renderCatalog() {
  const grid = document.getElementById('mainProductsGrid');
  const countEl = document.getElementById('catalogCount');

  if (!grid && !countEl) {
    return;
  }

  let filtered = (window.AppState.products || []).filter(p => {
    const familyMatch = window.AppState.currentFamily === 'all' || (p.family || '').toLowerCase() === window.AppState.currentFamily.toLowerCase();
    const subfamilyMatch = window.AppState.currentSubfamily === 'all' || (p.subfamily || '').toLowerCase() === window.AppState.currentSubfamily.toLowerCase();
    const matchesSearch = matchesProductSearch(p, window.AppState.searchQuery);
    return familyMatch && subfamilyMatch && matchesSearch;
  });

  filtered = applyCatalogModeFilter(filtered);

  if (countEl) {
    countEl.innerText = `${filtered.length} productos`;
  }

  if (!grid) {
    return;
  }

  if (filtered.length === 0) {
    grid.innerHTML = `<div class="col-span-full py-12 text-center text-gray-400 text-sm">No encontramos productos en esta categoría.</div>`;
    return;
  }

  grid.innerHTML = filtered.map(p => {
    const productImage = resolveProductImage(p.image);

    const productId = encodeURIComponent(String(p.id || ''));
    return `
    <div class="bg-white rounded-2xl border border-gray-100 p-3 shadow-xs hover:shadow-md transition flex flex-col justify-between">
      <div class="space-y-2">
        <div class="aspect-square w-full rounded-xl overflow-hidden bg-gray-100 cursor-pointer" data-open-product="${escapeHtml(productId)}" role="button" tabindex="0" aria-label="Abrir imagen de ${escapeHtml(p.name)}">
          <img src="${escapeHtml(productImage)}" alt="${escapeHtml(p.name)}" class="w-full h-full object-cover">
        </div>
        <div>
          <span class="text-[10px] font-bold uppercase tracking-wider text-brand-600 bg-brand-50 px-2 py-0.5 rounded-md">${escapeHtml(normalizeSubfamilyValue(p.subfamily || 'General'))}</span>
          <h3 class="text-xs sm:text-sm font-semibold text-gray-800 line-clamp-2 mt-1">${escapeHtml(p.name)}</h3>
        </div>
      </div>
      <div class="mt-4 pt-2 border-t flex items-center justify-between">
        <span class="text-base font-extrabold text-gray-900">$${Number(p.price || 0).toFixed(2)}</span>
        <button type="button" data-cart-product="${escapeHtml(productId)}" ${p.stock <= 0 ? 'disabled' : ''} class="${p.stock > 0 ? 'bg-brand-500 hover:bg-brand-600 text-white' : 'bg-gray-200 text-gray-400 cursor-not-allowed'} px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition">
          <i class="fa-solid fa-plus"></i>
          <span>${p.stock > 0 ? 'Añadir' : 'Agotado'}</span>
        </button>
      </div>
    </div>
  `;
  }).join('');
  grid.querySelectorAll('[data-open-product]').forEach(element => {
    const open = () => window.openProductModal(decodeURIComponent(element.dataset.openProduct));
    element.addEventListener('click', open);
    element.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        open();
      }
    });
  });
  grid.querySelectorAll('[data-cart-product]').forEach(button => {
    button.addEventListener('click', () => window.addToCart(decodeURIComponent(button.dataset.cartProduct)));
  });
}

function shuffleArray(items) {
  const nextItems = [...items];
  for (let i = nextItems.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [nextItems[i], nextItems[j]] = [nextItems[j], nextItems[i]];
  }
  return nextItems;
}

function productHasDiscount(product = {}) {
  const regularPrice = Number(product.comparePrice ?? product.originalPrice ?? product.basePrice ?? product.normalPrice ?? product.price ?? 0);
  const discountedPrice = Number(product.salePrice ?? product.discountPrice ?? product.offerPrice ?? product.price ?? 0);
  const discountPercent = Number(product.discountPercent ?? product.discount ?? product.offerPercent ?? 0);
  const saleFlag = Boolean(product.isOffer || product.onSale || product.isDiscounted || product.esOferta);

  if (discountedPrice > 0 && regularPrice > 0 && discountedPrice < regularPrice) {
    return true;
  }

  if (discountPercent > 0) {
    return true;
  }

  return saleFlag;
}

function getDiscountedProducts() {
  const products = [...(window.AppState.products || [])];
  if (!products.length) return [];

  const discounted = products.filter(productHasDiscount);
  if (discounted.length) {
    return discounted;
  }

  return products.filter(product => Number(product.price || 0) > 0).slice(0, Math.min(8, products.length));
}

function getPopularProducts() {
  const products = [...(window.AppState.products || [])];
  if (!products.length) return [];
  return shuffleArray(products).slice(0, Math.min(8, products.length));
}

function applyCatalogModeFilter(products) {
  const mode = window.AppState.catalogMode || 'all';
  if (mode === 'offers') {
    const offerIds = new Set(getDiscountedProducts().map(product => product.id).filter(Boolean));
    return products.filter(product => offerIds.has(product.id));
  }

  if (mode === 'popular') {
    const popularIds = new Set(getPopularProducts().map(product => product.id).filter(Boolean));
    return products.filter(product => popularIds.has(product.id));
  }

  return products;
}

window.openProductModal = function(productId) {
  const product = window.AppState.products.find(p => p.id === productId);
  if (!product) return;

  const mainImage = document.getElementById('productDetailMainImage');
  const nameEl = document.getElementById('productDetailName');
  const priceEl = document.getElementById('productDetailPrice');
  const familyEl = document.getElementById('productDetailFamily');
  const stockEl = document.getElementById('productDetailStock');
  const codeEl = document.getElementById('productDetailCode');
  const galleryEl = document.getElementById('productDetailGallery');
  const modal = document.getElementById('productDetailModal');
  const addBtn = document.getElementById('productDetailAddBtn');
  if (!mainImage || !modal || !nameEl) return;

  const images = (Array.isArray(product.images) && product.images.length ? product.images : [product.image]).map(resolveProductImage);
  let activeImage = images[0] || DEFAULT_PRODUCT_IMAGE;
  window.currentProductDetail = { id: productId, images, activeImage };

  mainImage.src = activeImage;
  nameEl.innerText = product.name;
  priceEl.innerText = `$${product.price.toFixed(2)}`;
  familyEl.innerText = `${product.family} / ${product.subfamily}`;
  stockEl.innerText = product.stock > 0 ? `${product.stock} disponibles` : 'Sin stock';
  stockEl.className = product.stock > 0 ? 'text-xs font-semibold px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700' : 'text-xs font-semibold px-2.5 py-1 rounded-full bg-red-50 text-red-600';
  codeEl.innerText = product.code ? `Código interno: ${product.code}` : 'Código interno no registrado';
  codeEl.classList.add('hidden');
  galleryEl.replaceChildren();
  images.forEach((image, index) => {
    const thumbnail = document.createElement('button');
    thumbnail.type = 'button';
    thumbnail.className = `w-16 h-16 rounded-xl overflow-hidden border ${index === 0 ? 'border-brand-500' : 'border-gray-200'} bg-gray-100 flex-shrink-0`;
    thumbnail.setAttribute('aria-label', `Mostrar fotografía ${index + 1} de ${images.length}`);
    const imageElement = document.createElement('img');
    imageElement.src = image;
    imageElement.alt = `Vista ${index + 1}`;
    imageElement.className = 'w-full h-full object-cover';
    thumbnail.appendChild(imageElement);
    thumbnail.addEventListener('click', () => {
      window.currentProductDetail.activeImage = image;
      mainImage.src = image;
      galleryEl.querySelectorAll('button').forEach(button => button.classList.toggle('border-brand-500', button === thumbnail));
      galleryEl.querySelectorAll('button').forEach(button => button.classList.toggle('border-gray-200', button !== thumbnail));
    });
    galleryEl.appendChild(thumbnail);
  });
  addBtn.onclick = () => addToCart(productId);
  modal.classList.remove('hidden');
  modal.classList.add('flex');
};

window.closeProductModal = function() {
  const modal = document.getElementById('productDetailModal');
  if (!modal) return;
  modal.classList.add('hidden');
  modal.classList.remove('flex');
  document.getElementById('productDetailMainImage')?.classList.remove('scale-150');
};

window.toggleProductZoom = function() {
  const img = document.getElementById('productDetailMainImage');
  if (!img) return;
  img.classList.toggle('scale-150');
};

window.openProductImageViewer = function() {
  const sourceImage = document.getElementById('productDetailMainImage');
  const viewer = document.getElementById('productImageViewer');
  const viewerImage = document.getElementById('productImageViewerImage');
  if (!sourceImage?.src || !viewer || !viewerImage) return;

  viewerImage.src = sourceImage.src;
  viewerImage.alt = sourceImage.alt;
  viewer.classList.remove('hidden');
  viewer.classList.add('flex');
};

window.closeProductImageViewer = function() {
  const viewer = document.getElementById('productImageViewer');
  if (!viewer) return;
  viewer.classList.add('hidden');
  viewer.classList.remove('flex');
};

window.addToCart = function(id) {
  const prod = window.AppState.products.find(p => p.id === id);
  if (!prod || prod.stock <= 0) return;

  const itemInCart = window.AppState.cart.find(i => i.id === id);
  if (itemInCart) {
    if (itemInCart.quantity < prod.stock) {
      itemInCart.quantity++;
    } else {
      showAdminToast("No hay más existencias disponibles.", 'warning');
    }
  } else {
    window.AppState.cart.push({ ...normalizeProduct(prod), quantity: 1 });
  }

  localStorage.setItem('aura_cart', JSON.stringify(window.AppState.cart));
  updateCartBadge();
  renderCartDrawerItems();
};

window.updateCartBadge = function() {
  const badge = document.getElementById('cartCountBadge');
  if (!badge) return;
  const count = window.AppState.cart.reduce((a, b) => a + b.quantity, 0);
  badge.innerText = count;
};

window.renderCartDrawerItems = function() {
  const container = document.getElementById('cartItemsContainer');
  const totalEl = document.getElementById('cartDrawerTotal');
  if (!container || !totalEl) return;
  const cart = Array.isArray(window.AppState.cart) ? window.AppState.cart : [];

  if (cart.length === 0) {
    container.innerHTML = '<div class="py-12 text-center text-gray-400 text-xs">Tu bolsa está vacía.</div>';
    totalEl.innerText = '$0.00';
    const checkbox = document.getElementById('orderPolicyCheckbox');
    if (checkbox) checkbox.checked = false;
    updateCheckoutButton();
    return;
  }

  let total = 0;
  container.replaceChildren();
  cart.forEach(item => {
    if (!item || typeof item.id !== 'string' || typeof item.name !== 'string') return;
    const price = Number(item.price);
    const quantity = Number(item.quantity);
    if (!Number.isFinite(price) || price < 0 || !Number.isSafeInteger(quantity) || quantity <= 0) return;
    total += price * quantity;
    const card = document.createElement('div');
    card.className = 'flex gap-3 bg-gray-50 p-2.5 rounded-xl border border-gray-100 items-center justify-between';
    const imageWrap = document.createElement('div');
    imageWrap.className = 'w-12 h-12 shrink-0 overflow-hidden';
    const image = document.createElement('img');
    image.src = resolveProductImage(item.image);
    image.alt = '';
    image.className = 'w-full h-full object-cover rounded-lg';
    imageWrap.appendChild(image);
    const details = document.createElement('div');
    details.className = 'flex-1 min-w-0';
    const name = document.createElement('h4');
    name.className = 'text-xs font-bold text-gray-800 truncate';
    name.textContent = item.name;
    const priceLabel = document.createElement('p');
    priceLabel.className = 'text-[11px] text-brand-600 font-semibold';
    priceLabel.textContent = `$${price.toFixed(2)} c/u`;
    details.append(name, priceLabel);
    const controls = document.createElement('div');
    controls.className = 'flex items-center gap-1.5 bg-white border rounded-lg px-2 py-1';
    const decrease = document.createElement('button');
    decrease.type = 'button';
    decrease.className = 'text-xs text-gray-500 font-bold px-1';
    decrease.textContent = '-';
    decrease.setAttribute('aria-label', `Quitar una unidad de ${item.name}`);
    decrease.addEventListener('click', () => window.changeCartQty(item.id, -1));
    const count = document.createElement('span');
    count.className = 'text-xs font-bold w-4 text-center';
    count.textContent = String(quantity);
    const increase = document.createElement('button');
    increase.type = 'button';
    increase.className = 'text-xs text-gray-500 font-bold px-1';
    increase.textContent = '+';
    increase.setAttribute('aria-label', `Agregar una unidad de ${item.name}`);
    increase.addEventListener('click', () => window.changeCartQty(item.id, 1));
    controls.append(decrease, count, increase);
    card.append(imageWrap, details, controls);
    container.appendChild(card);
  });
  totalEl.innerText = `$${total.toFixed(2)}`;
  updateCheckoutButton();
};

function updateCheckoutButton() {
  const checkbox = document.getElementById('orderPolicyCheckbox');
  const button = document.getElementById('checkoutSubmitBtn');
  if (!checkbox || !button) return;
  const canCheckout = checkbox.checked && window.AppState.cart.length > 0;
  const url = buildWhatsAppUrl(STORE_WHATSAPP_PHONE, 'Hola, quiero hacer mi pedido');

  button.disabled = !canCheckout;
  button.classList.toggle('pointer-events-none', !canCheckout);
  button.classList.toggle('opacity-50', !canCheckout);

  if (canCheckout) {
    button.href = url;
    button.setAttribute('aria-disabled', 'false');
  } else {
    button.removeAttribute('href');
    button.setAttribute('aria-disabled', 'true');
  }
}

window.changeCartQty = function(id, delta) {
  const item = window.AppState.cart.find(i => i.id === id);
  const prod = window.AppState.products.find(p => p.id === id);
  if (!item) return;

  item.quantity += delta;
  if (item.quantity <= 0) {
    window.AppState.cart = window.AppState.cart.filter(i => i.id !== id);
  } else if (prod && item.quantity > prod.stock) {
    item.quantity = prod.stock;
    showAdminToast("Stock máximo alcanzado.", 'warning');
  }

  localStorage.setItem('aura_cart', JSON.stringify(window.AppState.cart));
  updateCartBadge();
  renderCartDrawerItems();
};

window.setMainFamily = function(fam) {
  window.AppState.currentFamily = fam;
  window.AppState.currentSubfamily = 'all';

  ['all', 'Cosméticos', 'Accesorios', 'Tecnología'].forEach(f => {
    const btn = document.getElementById(`tab-${f}`);
    if (btn) {
      if (f === fam) {
        btn.className = "py-3 text-brand-600 border-b-2 border-brand-600 whitespace-nowrap px-1 font-bold";
      } else {
        btn.className = "py-3 text-gray-500 hover:text-brand-600 border-b-2 border-transparent whitespace-nowrap px-1";
      }
    }
  });

  renderSubfamilyPills();
  renderCatalog();
};

function renderSubfamilyPills() {
  const container = document.getElementById('subfamilyPills');
  if (!container) return;

  const families = ['all', 'Cosméticos', 'Accesorios', 'Tecnología'];
  const activeFamily = window.AppState.currentFamily || 'all';

  container.innerHTML = families.map((family) => {
    const label = family === 'all' ? 'Todos' : family;
    const isSelected = activeFamily === family;
    return `
      <button type="button" data-family-tag="${family}" class="whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold ${isSelected ? 'bg-brand-600 text-white' : 'bg-white text-gray-600 border border-gray-200 hover:bg-gray-50'}">
        ${label}
      </button>
    `;
  }).join('');

  container.querySelectorAll('[data-family-tag]').forEach((button) => {
    button.addEventListener('click', () => {
      const nextFamily = button.dataset.familyTag;
      setMainFamily(nextFamily === 'all' ? 'all' : nextFamily);
    });
  });

  renderMobileCategoryMenu();
}

function renderMobileCategoryMenu() {
  const container = document.getElementById('mobileCategoryMenu');
  if (!container) return;

  const standoutItems = [
    { key: 'offers', label: 'Ofertas del día' },
    { key: 'popular', label: 'Lo más vendido' }
  ];

  const categories = [
    { key: 'Cosméticos', label: 'Cosméticos' },
    { key: 'Accesorios', label: 'Accesorios' },
    { key: 'Tecnología', label: 'Tecnología' }
  ];

  const allItems = [...standoutItems, ...categories];

  container.innerHTML = allItems.map((item) => {
    if (item.key === 'offers' || item.key === 'popular') {
      return `
        <div class="w-fit min-w-[180px]">
          <button type="button" data-menu-item="${item.key}" class="flex w-full items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white px-3 py-2 text-left text-sm font-bold text-gray-800">
            <span>${item.label}</span>
          </button>
        </div>
      `;
    }

    const family = item.key;
    const subs = [...(window.AppState.subfamilies[family] || [])].filter(value => typeof value === 'string').sort((a, b) => String(a).localeCompare(String(b), 'es', { sensitivity: 'base' }));
    const familyActive = window.AppState.currentFamily === family;
    const isExpanded = familyActive && window.AppState.currentSubfamily !== 'all';

    return `
      <div class="w-fit min-w-[180px]">
        <button type="button" data-family="${family}" class="flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left text-sm font-bold ${familyActive ? 'border-brand-200 bg-brand-50 text-brand-600' : 'border-gray-200 bg-white text-gray-800'}">
          <span>${family}</span>
          <i class="fa-solid fa-angle-down text-[10px]"></i>
        </button>
        <div class="${isExpanded ? 'flex' : 'hidden'} mt-2 flex-col gap-1 rounded-xl border border-gray-200 bg-white p-2 shadow-sm">
          ${subs.map((sub) => `
            <button type="button" data-subfamily="${escapeHtml(sub)}" class="block w-full rounded-lg px-2.5 py-2 text-left text-[11px] font-semibold ${window.AppState.currentSubfamily === sub ? 'bg-brand-600 text-white' : 'bg-gray-50 text-gray-700 hover:bg-brand-50 hover:text-brand-600'}">
              ${escapeHtml(normalizeSubfamilyValue(sub))}
            </button>
          `).join('')}
        </div>
      </div>
    `;
  }).join('');

  container.querySelectorAll('[data-menu-item]').forEach((button) => {
    button.addEventListener('click', () => {
      const item = button.dataset.menuItem;
      window.AppState.currentFamily = 'all';
      window.AppState.currentSubfamily = 'all';
      window.AppState.catalogMode = item === 'offers' ? 'offers' : item === 'popular' ? 'popular' : 'all';
      renderCatalog();

      if (item === 'offers') {
        const offerIds = new Set(getDiscountedProducts().map(product => product.id).filter(Boolean));
        if (offerIds.size > 0) {
          document.getElementById('mainProductsGrid')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } else {
          document.getElementById('featuredProductsTrack')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }

      if (item === 'popular') {
        document.getElementById('mainProductsGrid')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  });

  container.querySelectorAll('[data-family]').forEach((button) => {
    button.addEventListener('click', () => {
      const family = button.dataset.family;
      const dropdown = button.nextElementSibling;
      if (!dropdown) return;

      const shouldOpen = dropdown.classList.contains('hidden');
      container.querySelectorAll('[data-family] + div').forEach((node) => {
        if (node !== dropdown) {
          node.classList.add('hidden');
        }
      });

      if (shouldOpen) {
        dropdown.classList.remove('hidden');
      } else {
        dropdown.classList.add('hidden');
      }

      setMainFamily(family);
      document.getElementById('mainProductsGrid')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  container.querySelectorAll('[data-subfamily]').forEach((button) => {
    button.addEventListener('click', () => {
      const sub = button.dataset.subfamily;
      setSubfamily(sub);
      document.getElementById('mainProductsGrid')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      const panel = document.getElementById('hamburgerMenuPanel');
      if (panel) panel.classList.remove('hidden');
    });
  });
}

window.toggleHamburgerMenu = function() {
  const panel = document.getElementById('hamburgerMenuPanel');
  if (!panel) return;
  panel.classList.toggle('hidden');
};

document.addEventListener('DOMContentLoaded', () => {
  const btn = document.getElementById('hamburgerMenuBtn');
  if (btn) {
    btn.addEventListener('click', window.toggleHamburgerMenu);
  }
});

window.setSubfamily = function(sub) {
  window.AppState.currentSubfamily = sub;
  renderSubfamilyPills();
  renderCatalog();
};

function getInventoryFamilyOptions() {
  const familySet = new Set((window.AppState.products || []).map((product) => normalizeSubfamilyValue(product.family || '')).filter(Boolean));
  return [...familySet].filter(Boolean);
}

function getInventorySubfamilyOptions(selectedFamily = 'all') {
  const merged = new Set();
  (window.AppState.products || []).filter(product => selectedFamily === 'all' || normalizeSubfamilyValue(product.family) === normalizeSubfamilyValue(selectedFamily)).forEach(product => { const value = normalizeSubfamilyValue(product.subfamily || 'General'); if (value) merged.add(value); });

  return [...merged].filter(Boolean);
}

window.populateInventoryFamilyFilter = function() {
  const familySelect = document.getElementById('inventoryFamilyFilter');
  if (!familySelect) return;

  const currentValue = familySelect.value || 'all';
  const options = getInventoryFamilyOptions();
  const safeOptions = [...new Set(['all', ...options])];

  familySelect.replaceChildren(...safeOptions.map(family =>
    new Option(family === 'all' ? 'Todas las familias' : family, family)));

  familySelect.value = safeOptions.includes(currentValue) ? currentValue : 'all';
  window.updateInventorySubfamilyOptions();
};

window.updateInventorySubfamilyOptions = function() {
  const family = document.getElementById('inventoryFamilyFilter')?.value || 'all';
  const subfamilySelect = document.getElementById('inventorySubfamilyFilter');
  const brandSelect = document.getElementById('inventoryBrandFilter');
  if (!subfamilySelect) return;

  const allSubfamilies = getInventorySubfamilyOptions(family);
  const currentValue = subfamilySelect.value;
  subfamilySelect.replaceChildren(
    new Option('Todas las subfamilias', 'all'),
    ...allSubfamilies.map(subfamily => new Option(subfamily, subfamily))
  );

  if (family === 'all') {
    subfamilySelect.value = 'all';
  } else if (allSubfamilies.includes(currentValue)) {
    subfamilySelect.value = currentValue;
  } else {
    subfamilySelect.value = 'all';
  }
};

// Clasificación local de productos: usa solo window.AppState.products (sin lecturas extra de Firestore).
function productHasPhoto(p) { return Array.isArray(p?.images) && p.images.some(Boolean); }
function productStock(p) { const value = Number(p?.stock); return Number.isFinite(value) ? value : 0; }
function productReviewIssues(p, codeCounts) {
  const issues = [];
  const code = String(p?.code || '').trim();
  if (!code) issues.push('Sin código');
  else if ((codeCounts?.get(code) || 0) > 1) issues.push('Código repetido');
  if (!String(p?.name || '').trim()) issues.push('Sin nombre');
  // Filas de resumen de hojas de cálculo importadas por error (p. ej., código TOTAL).
  if (isSpreadsheetSummaryRow(code, p?.name)) issues.push('Posible fila de totales');
  if (!(Number(p?.price) > 0)) issues.push('Precio en cero');
  if (Number(p?.stock) < 0) issues.push('Stock negativo');
  if (Array.isArray(p?.variants) && p.variants.some(variant => !String(variant?.name || '').trim())) issues.push('Variante sin nombre');
  return issues;
}
function productCodeCounts(products) {
  const counts = new Map();
  products.forEach(p => { const code = String(p?.code || '').trim(); if (code) counts.set(code, (counts.get(code) || 0) + 1); });
  return counts;
}
window.classifyAdminProducts = function(products = window.AppState.products || []) {
  const codeCounts = productCodeCounts(products);
  const summary = { total: products.length, visible: 0, nophoto: 0, available: 0, out: 0, low: 0, variants: 0, review: 0, hidden: 0 };
  products.forEach(p => {
    const stock = productStock(p);
    const hasPhoto = productHasPhoto(p);
    if (p.hidden === true) summary.hidden++;
    if (hasPhoto && p.hidden !== true) summary.visible++;
    if (!hasPhoto) summary.nophoto++;
    if (stock > 0) summary.available++; else summary.out++;
    if (stock > 0 && stock <= 5) summary.low++;
    if (Array.isArray(p.variants) && p.variants.length) summary.variants++;
    if (productReviewIssues(p, codeCounts).length) summary.review++;
  });
  return summary;
};
function matchesInventoryStatus(p, status, codeCounts) {
  const stock = productStock(p);
  switch (status) {
    case 'visible': return productHasPhoto(p) && p.hidden !== true;
    case 'nophoto': return !productHasPhoto(p);
    case 'available': return stock > 0;
    case 'out': return stock <= 0;
    case 'low': return stock > 0 && stock <= 5;
    case 'variants': return Array.isArray(p.variants) && p.variants.length > 0;
    case 'featured': return p.destacado === true || p.featured === true;
    case 'review': return productReviewIssues(p, codeCounts).length > 0;
    default: return true;
  }
}
const inventoryView = { page: 1, selected: new Set(), lastFiltered: [] };
window.AppState.inventoryView = inventoryView;

window.openInventoryFilter = function(status = 'all') {
  if (!window.adminAccess?.require()) return;
  const statusSelect = document.getElementById('inventoryStatusFilter');
  if (statusSelect) statusSelect.value = [...statusSelect.options].some(option => option.value === status) ? status : 'all';
  if (status === 'low' || status === 'out') { const sort = document.getElementById('inventorySort'); if (sort) sort.value = 'stock-asc'; }
  inventoryView.page = 1;
  showAdminTab('inventory');
  window.requestAnimationFrame(() => document.getElementById('inventory-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
};

window.resetInventoryFilters = function() {
  window.AppState.lowStockOnly = false;
  const searchInput = document.getElementById('inventorySearchInput');
  const familySelect = document.getElementById('inventoryFamilyFilter');
  const subfamilySelect = document.getElementById('inventorySubfamilyFilter');
  const brandSelect = document.getElementById('inventoryBrandFilter');
  const statusSelect = document.getElementById('inventoryStatusFilter');
  const sortSelect = document.getElementById('inventorySort');
  if (searchInput) searchInput.value = '';
  if (familySelect) familySelect.value = 'all';
  if (subfamilySelect) subfamilySelect.value = 'all';
  if (brandSelect) brandSelect.value = 'all';
  if (statusSelect) statusSelect.value = 'all';
  if (sortSelect) sortSelect.value = 'name';
  inventoryView.page = 1;
  window.populateInventoryFamilyFilter();
  window.renderInventoryTable();
};

function sortInventoryProducts(list, mode) {
  const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'es', { sensitivity: 'base' });
  const sorted = [...list];
  const compare = {
    code: (a, b) => String(a.code || '').localeCompare(String(b.code || ''), 'es', { numeric: true }) || byName(a, b),
    'stock-asc': (a, b) => productStock(a) - productStock(b) || byName(a, b),
    'stock-desc': (a, b) => productStock(b) - productStock(a) || byName(a, b),
    'price-asc': (a, b) => Number(a.price || 0) - Number(b.price || 0) || byName(a, b),
    'price-desc': (a, b) => Number(b.price || 0) - Number(a.price || 0) || byName(a, b),
    recent: (a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || byName(a, b)
  }[mode] || byName;
  return sorted.sort(compare);
}

function inventoryCsv(products) {
  // El código se exporta como texto para conservar los ceros iniciales al abrirlo en Excel.
  const cell = value => { const text = String(value ?? ''); const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text; return `"${safe.replace(/"/g, '""')}"`; };
  const header = ['Código', 'Producto', 'Marca', 'Familia', 'Subfamilia', 'Precio', 'Stock', 'Variantes', 'Fotografías', 'Visible en tienda'];
  const rows = products.map(p => [
    `="${String(p.code || '').replace(/"/g, '')}"`, p.name, p.brand, normalizeSubfamilyValue(p.family || ''), normalizeSubfamilyValue(p.subfamily || ''),
    Number(p.price || 0).toFixed(2), productStock(p), Array.isArray(p.variants) ? p.variants.length : 0,
    Array.isArray(p.images) ? p.images.filter(Boolean).length : 0, productHasPhoto(p) && p.hidden !== true ? 'Sí' : 'No'
  ].map((value, index) => index === 0 ? `"${String(value).replace(/"/g, '""')}"` : cell(value)).join(';'));
  return '\uFEFF' + [header.map(cell).join(';'), ...rows].join('\r\n');
}
window.downloadAdminCsv = function(filename, content) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
window.exportInventoryCsv = function(products, label = 'productos') {
  if (!window.adminAccess?.require()) return;
  const list = Array.isArray(products) ? products : [];
  if (!list.length) { showAdminToast('No hay productos para exportar.', 'error'); return; }
  window.downloadAdminCsv(`cris-${label}-${new Date().toISOString().slice(0, 10)}.csv`, inventoryCsv(list));
};

function updateInventorySelectionUi() {
  const count = inventoryView.selected.size;
  const info = document.getElementById('inventorySelectionInfo');
  if (info) info.textContent = `${count} ${count === 1 ? 'seleccionado' : 'seleccionados'}`;
  const exportButton = document.getElementById('inventoryExportSelected');
  const clearButton = document.getElementById('inventoryClearSelection');
  if (exportButton) exportButton.disabled = !count;
  if (clearButton) clearButton.disabled = !count;
  const bulkBar = document.getElementById('inventoryBulkBar');
  const bulkCount = document.getElementById('inventoryBulkCount');
  if (bulkCount) bulkCount.textContent = `${count} ${count === 1 ? 'seleccionado' : 'seleccionados'}`;
  if (bulkBar) {
    bulkBar.hidden = count === 0;
    if (count > 0) syncInventoryBulkControls();
  }
}

function syncInventoryBulkControls() {
  const action = document.getElementById('inventoryBulkAction')?.value || 'category';
  const famSel = document.getElementById('inventoryBulkFamily');
  const subSel = document.getElementById('inventoryBulkSubfamily');
  const textInput = document.getElementById('inventoryBulkText');
  const numInput = document.getElementById('inventoryBulkNumber');
  const visSel = document.getElementById('inventoryBulkVisibility');
  const featSel = document.getElementById('inventoryBulkFeatured');
  if (!famSel || !subSel || !textInput || !numInput || !visSel) return;

  const familiesMap = window.AppState.subfamilies && typeof window.AppState.subfamilies === 'object' ? window.AppState.subfamilies : getDefaultSubfamilies();
  const families = Object.keys(familiesMap);
  const currentFamily = families.includes(famSel.value) ? famSel.value : (families[0] || 'Cosméticos');
  famSel.replaceChildren(...families.map(f => new Option(f, f)));
  famSel.value = currentFamily;

  const subs = Array.isArray(familiesMap[currentFamily]) && familiesMap[currentFamily].length ? familiesMap[currentFamily] : ['General'];
  const currentSub = subs.includes(subSel.value) ? subSel.value : subs[0];
  subSel.replaceChildren(...subs.map(s => new Option(s, s)));
  subSel.value = currentSub;

  famSel.hidden = action !== 'category';
  subSel.hidden = action !== 'category';
  textInput.hidden = action !== 'brand';
  numInput.hidden = !['price-set', 'price-pct', 'price-delta', 'stock-set'].includes(action);
  if (featSel) featSel.hidden = action !== 'featured';
  visSel.hidden = action !== 'visibility';

  if (action === 'price-set') { numInput.step = '0.01'; numInput.min = '0'; numInput.placeholder = 'Nuevo precio ($)'; }
  else if (action === 'price-pct') { numInput.step = '1'; numInput.min = '-95'; numInput.placeholder = 'Ej.: 10 o -15 (%)'; }
  else if (action === 'price-delta') { numInput.step = '0.01'; numInput.removeAttribute('min'); numInput.placeholder = 'Ej.: 1.50 o -0.50 ($)'; }
  else if (action === 'stock-set') { numInput.step = '1'; numInput.min = '0'; numInput.placeholder = 'Unidades (0+)'; }
}

async function applyInventoryBulkAction() {
  if (!window.adminAccess?.require()) return;
  const selectedIds = [...inventoryView.selected];
  if (!selectedIds.length) return;
  const action = document.getElementById('inventoryBulkAction')?.value || 'category';
  const applyBtn = document.getElementById('inventoryBulkApplyBtn');
  const products = (window.AppState.products || []).filter(p => inventoryView.selected.has(String(p.id)));
  if (!products.length) return;

  const updates = [];
  let summaryLabel = '';
  if (action === 'category') {
    const family = document.getElementById('inventoryBulkFamily')?.value || '';
    const subfamily = document.getElementById('inventoryBulkSubfamily')?.value || '';
    if (!family || !subfamily) { showAdminToast('Selecciona familia y subfamilia.', 'warning'); return; }
    products.forEach(p => updates.push({ id: p.id, data: { family, subfamily } }));
    summaryLabel = `categoría actualizada a ${family} / ${subfamily}`;
  } else if (action === 'brand') {
    const brand = (document.getElementById('inventoryBulkText')?.value || '').trim();
    if (!brand) { showAdminToast('Escribe el nombre de la marca.', 'warning'); return; }
    products.forEach(p => updates.push({ id: p.id, data: { brand } }));
    summaryLabel = `marca actualizada a «${brand}»`;
  } else if (action === 'price-set') {
    const value = Number(document.getElementById('inventoryBulkNumber')?.value);
    if (!Number.isFinite(value) || value < 0) { showAdminToast('Ingresa un precio válido (0 o mayor).', 'warning'); return; }
    const price = Number(value.toFixed(2));
    products.forEach(p => updates.push({ id: p.id, data: { price } }));
    summaryLabel = `precio fijado en $${price.toFixed(2)}`;
  } else if (action === 'price-pct') {
    const pct = Number(document.getElementById('inventoryBulkNumber')?.value);
    if (!Number.isFinite(pct) || pct === 0 || pct <= -100) { showAdminToast('Ingresa un porcentaje válido (ej. 10 o -15).', 'warning'); return; }
    products.forEach(p => {
      const next = Math.max(0, Number((Number(p.price || 0) * (1 + pct / 100)).toFixed(2)));
      updates.push({ id: p.id, data: { price: next } });
    });
    summaryLabel = `precio ajustado en ${pct > 0 ? '+' : ''}${pct}%`;
  } else if (action === 'price-delta') {
    const delta = Number(document.getElementById('inventoryBulkNumber')?.value);
    if (!Number.isFinite(delta) || delta === 0) { showAdminToast('Ingresa un monto válido (ej. 1.50 o -0.50).', 'warning'); return; }
    products.forEach(p => {
      const next = Math.max(0, Number((Number(p.price || 0) + delta).toFixed(2)));
      updates.push({ id: p.id, data: { price: next } });
    });
    summaryLabel = `precio ajustado en ${delta > 0 ? '+' : ''}$${delta.toFixed(2)}`;
  } else if (action === 'stock-set') {
    const stock = Math.trunc(Number(document.getElementById('inventoryBulkNumber')?.value));
    if (!Number.isFinite(stock) || stock < 0) { showAdminToast('Ingresa un stock válido (0 o mayor).', 'warning'); return; }
    const nowIso = new Date().toISOString();
    products.forEach(p => updates.push({
      id: p.id,
      data: { stock, ...(stock > Number(p.stock || 0) ? { lastRestockedAt: nowIso } : {}) }
    }));
    summaryLabel = `stock fijado en ${stock}`;
  } else if (action === 'featured') {
    const destacado = document.getElementById('inventoryBulkFeatured')?.value !== 'no';
    products.forEach(p => updates.push({ id: p.id, data: { destacado, featured: destacado } }));
    summaryLabel = destacado ? 'marcados como destacados en vitrina' : 'quitados de destacados';
  } else if (action === 'visibility') {
    const hidden = document.getElementById('inventoryBulkVisibility')?.value === 'hide';
    products.forEach(p => updates.push({ id: p.id, data: { hidden } }));
    summaryLabel = hidden ? 'ocultados de la tienda' : 'visibles en la tienda';
  }

  if (applyBtn) { applyBtn.disabled = true; applyBtn.textContent = 'Aplicando...'; }
  try {
    for (let i = 0; i < updates.length; i += 400) {
      const batch = writeBatch(db);
      updates.slice(i, i + 400).forEach(entry => batch.update(doc(db, 'products', entry.id), entry.data));
      await batch.commit();
    }
    inventoryView.selected.clear();
    await loadProducts();
    showAdminToast(`Se actualizaron ${updates.length} productos (${summaryLabel}).`, 'success');
  } catch (error) {
    console.error('Error en actualización masiva:', error);
    showAdminToast(`No se pudo completar la edición masiva: ${error?.message || 'error de Firebase.'}`, 'error');
  } finally {
    if (applyBtn) { applyBtn.disabled = false; applyBtn.textContent = 'Aplicar a seleccionados'; }
  }
}

window.quickInlineEditField = function(id, field, triggerEl) {
  if (!window.adminAccess?.require()) return;
  const p = (window.AppState.products || []).find(item => String(item.id) === String(id));
  if (!p || !triggerEl || triggerEl.dataset.editing === 'true') return;
  triggerEl.dataset.editing = 'true';
  const currentValue = field === 'price' ? Number(p.price || 0).toFixed(2) : String(productStock(p));
  const input = document.createElement('input');
  input.type = 'number';
  input.className = 'inventory-inline-input';
  input.step = field === 'price' ? '0.01' : '1';
  input.min = '0';
  input.value = currentValue;
  input.setAttribute('aria-label', field === 'price' ? `Editar precio de ${p.name}` : `Editar stock de ${p.name}`);
  triggerEl.replaceWith(input);
  input.focus();
  input.select();

  let finished = false;
  const cancel = () => {
    if (finished) return;
    finished = true;
    window.renderInventoryTable();
  };
  const commit = async () => {
    if (finished) return;
    finished = true;
    const raw = Number(input.value);
    if (!Number.isFinite(raw) || raw < 0) {
      showAdminToast(field === 'price' ? 'Ingresa un precio válido.' : 'Ingresa un stock válido.', 'warning');
      window.renderInventoryTable();
      return;
    }
    const nextValue = field === 'price' ? Number(raw.toFixed(2)) : Math.trunc(raw);
    const prevValue = field === 'price' ? Number(Number(p.price || 0).toFixed(2)) : productStock(p);
    if (nextValue === prevValue) {
      window.renderInventoryTable();
      return;
    }
    input.disabled = true;
    try {
      const payload = field === 'price'
        ? { price: nextValue }
        : { stock: nextValue, ...(nextValue > prevValue ? { lastRestockedAt: new Date().toISOString() } : {}) };
      await updateDoc(doc(db, 'products', id), payload);
      await loadProducts();
      showAdminToast(
        field === 'price' ? `Precio de «${p.name}» actualizado a $${nextValue.toFixed(2)}.` : `Stock de «${p.name}» actualizado a ${nextValue}.`,
        'success'
      );
    } catch (error) {
      console.error('Error en edición rápida inline:', error);
      showAdminToast('No se pudo guardar el cambio rápido.', 'error');
      window.renderInventoryTable();
    }
  };
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); commit(); }
    if (event.key === 'Escape') { event.preventDefault(); cancel(); }
  });
  input.addEventListener('blur', commit);
};

function renderInventoryPager(total, pageSize) {
  const pager = document.getElementById('inventoryPager');
  if (!pager) return;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total ? (inventoryView.page - 1) * pageSize + 1 : 0;
  const to = Math.min(total, inventoryView.page * pageSize);
  const label = document.createElement('span');
  label.textContent = `Mostrando ${from}–${to} de ${total}`;
  const controls = document.createElement('div');
  controls.className = 'flex items-center gap-1';
  const makeButton = (text, page, disabled, ariaLabel) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'admin-pager-btn';
    button.textContent = text;
    button.disabled = disabled;
    if (ariaLabel) button.setAttribute('aria-label', ariaLabel);
    button.addEventListener('click', () => { inventoryView.page = page; window.renderInventoryTable(); document.getElementById('inventory-list')?.scrollIntoView({ block: 'start' }); });
    return button;
  };
  const position = document.createElement('span');
  position.className = 'px-2';
  position.textContent = `Página ${inventoryView.page} de ${pages}`;
  controls.append(
    makeButton('«', 1, inventoryView.page <= 1, 'Primera página'),
    makeButton('‹', inventoryView.page - 1, inventoryView.page <= 1, 'Página anterior'),
    position,
    makeButton('›', inventoryView.page + 1, inventoryView.page >= pages, 'Página siguiente'),
    makeButton('»', pages, inventoryView.page >= pages, 'Última página')
  );
  pager.replaceChildren(label, controls);
}

window.renderInventoryTable = function() {
  const tbody = document.getElementById('inventoryTableBody');
  const badge = document.getElementById('inventoryCountBadge');
  if (!tbody || !badge) return;

  window.updateInventorySubfamilyOptions();

  const products = window.AppState.products || [];
  const searchTerm = document.getElementById('inventorySearchInput')?.value || '';
  const familyFilter = document.getElementById('inventoryFamilyFilter')?.value || 'all';
  const subfamilyFilter = document.getElementById('inventorySubfamilyFilter')?.value || 'all';
  const statusSelect = document.getElementById('inventoryStatusFilter');
  if (window.AppState.lowStockOnly && statusSelect) { statusSelect.value = 'low'; window.AppState.lowStockOnly = false; }
  const statusFilter = statusSelect?.value || 'all';
  const sortMode = document.getElementById('inventorySort')?.value || 'name';
  const pageSize = [25, 50, 100].includes(Number(document.getElementById('inventoryPageSize')?.value)) ? Number(document.getElementById('inventoryPageSize').value) : 50;
  const brandSelect = document.getElementById('inventoryBrandFilter');
  const selectedBrand = brandSelect?.value || 'all';
  if (brandSelect) {
    const brands = [...new Set(products.map(p => p.brand).filter(Boolean))].sort((a,b) => a.localeCompare(b));
    brandSelect.replaceChildren(new Option('Todas las marcas', 'all'), ...brands.map(value => new Option(value, value)));
    brandSelect.value = brands.includes(selectedBrand) ? selectedBrand : 'all';
  }
  const brandFilter = brandSelect?.value || 'all';
  const codeCounts = productCodeCounts(products);

  const filteredProducts = sortInventoryProducts(products.filter((p) => {
    const matchesSearch = matchesProductSearch(p, searchTerm);
    const matchesFamily = familyFilter === 'all' || normalizeSubfamilyValue(p.family) === normalizeSubfamilyValue(familyFilter);
    const matchesSubfamily = subfamilyFilter === 'all' || normalizeSubfamilyValue(p.subfamily) === normalizeSubfamilyValue(subfamilyFilter);
    const matchesBrand = brandFilter === 'all' || (p.brand || '') === brandFilter;
    return matchesSearch && matchesFamily && matchesSubfamily && matchesBrand && matchesInventoryStatus(p, statusFilter, codeCounts);
  }), sortMode);
  inventoryView.lastFiltered = filteredProducts;
  const validIds = new Set(products.map(p => String(p.id)));
  inventoryView.selected.forEach(id => { if (!validIds.has(id)) inventoryView.selected.delete(id); });
  updateInventorySelectionUi();

  badge.innerText = `${filteredProducts.length} productos`;
  const pages = Math.max(1, Math.ceil(filteredProducts.length / pageSize));
  inventoryView.page = Math.min(Math.max(1, inventoryView.page || 1), pages);
  renderInventoryPager(filteredProducts.length, pageSize);
  const selectPage = document.getElementById('inventorySelectPage');

  if (filteredProducts.length === 0) {
    tbody.innerHTML = '<tr><td colspan="11" class="px-6 py-4 text-center text-xs text-gray-400">No hay productos con estos filtros.</td></tr>';
    if (selectPage) { selectPage.checked = false; selectPage.indeterminate = false; }
    return;
  }

  const pageProducts = filteredProducts.slice((inventoryView.page - 1) * pageSize, inventoryView.page * pageSize);
  const statusBadges = p => {
    const stock = productStock(p);
    const badges = [];
    if (!productHasPhoto(p)) badges.push('<span class="admin-badge admin-badge-warn">Sin foto</span>');
    else if (p.hidden === true) badges.push('<span class="admin-badge">Oculto</span>');
    else badges.push('<span class="admin-badge admin-badge-ok">Visible</span>');
    if (stock <= 0) badges.push('<span class="admin-badge admin-badge-danger">Agotado</span>');
    else if (stock <= 5) badges.push('<span class="admin-badge admin-badge-warn">Pocas uds.</span>');
    productReviewIssues(p, codeCounts).forEach(issue => badges.push(`<span class="admin-badge admin-badge-danger">${escapeHtml(issue)}</span>`));
    return badges.join(' ');
  };
  tbody.innerHTML = pageProducts.map(p => {
    const encodedId = escapeHtml(encodeURIComponent(p.id));
    const variants = Array.isArray(p.variants) ? p.variants : [];
    const isFeatured = p.destacado === true || p.featured === true;
    const prioVal = p.prioridad !== null && p.prioridad !== undefined && p.prioridad !== '' && Number.isFinite(Number(p.prioridad)) ? Number(p.prioridad) : null;
    return `
    <tr class="hover:bg-gray-50">
      <td data-label="Seleccionar" class="px-3 py-3"><input type="checkbox" data-select-product="${encodedId}" ${inventoryView.selected.has(String(p.id)) ? 'checked' : ''} aria-label="Seleccionar ${escapeHtml(p.name)}"></td>
      <td data-label="Foto" class="px-3 py-3"><div class="inventory-product-thumbnail">${productHasPhoto(p) ? `<img src="${escapeHtml(resolveProductImage(p.image))}" alt="" loading="lazy" decoding="async" class="w-full h-full object-cover rounded-lg">` : `<span class="inventory-no-photo" aria-label="Sin fotografía">${lucideIconMarkup('image')}</span>`}</div></td>
      <td data-label="Código" class="px-3 py-3 font-mono text-xs text-slate-700">${escapeHtml(p.code || 'Sin código')}</td>
      <td data-label="Producto" class="px-3 py-3"><div class="flex items-start gap-2"><button type="button" data-toggle-featured="${encodedId}" class="inventory-star-btn ${isFeatured ? 'is-featured' : ''}" aria-pressed="${isFeatured}" title="${isFeatured ? 'Quitar de destacados en vitrina' : 'Destacar en primeras filas de la vitrina'}">${isFeatured ? '★' : '☆'}</button><div class="min-w-0"><p class="font-bold text-gray-900">${escapeHtml(p.name)}</p>${isFeatured ? `<span class="inline-flex items-center gap-1 rounded-full bg-pink-50 border border-pink-200 px-2 py-0.5 text-[10px] font-extrabold text-pink-700 mt-0.5">Destacado${prioVal !== null ? ` · #${prioVal}` : ''}</span>` : ''}</div></div></td>
      <td data-label="Marca" class="px-3 py-3 text-xs font-semibold text-gray-600">${escapeHtml(p.brand || 'Sin marca')}</td>
      <td data-label="Categoría" class="px-3 py-3 text-xs text-gray-600"><span class="font-semibold">${escapeHtml(normalizeSubfamilyValue(p.family || ''))}</span><br><span class="inline-flex items-center rounded-full bg-brand-50 text-brand-700 px-2 py-0.5 font-semibold">${escapeHtml(normalizeSubfamilyValue(p.subfamily || 'General'))}</span></td>
      <td data-label="Precio" class="px-3 py-3 font-bold text-gray-800"><button type="button" data-inline-price="${encodedId}" class="inventory-inline-btn" title="Clic para editar precio rápidamente">$${Number(p.price || 0).toFixed(2)}</button></td>
      <td data-label="Stock" class="px-3 py-3 text-center">
        <div class="inline-flex items-center gap-1.5">
          <button type="button" data-stock-change="-1" data-stock-product="${encodedId}" class="inventory-stock-button" aria-label="Restar una unidad a ${escapeHtml(p.name)}" title="Restar una unidad">-</button>
          <button type="button" data-inline-stock="${encodedId}" class="inventory-inline-btn text-xs" title="Clic para escribir stock directo">${productStock(p)}</button>
          <button type="button" data-stock-change="1" data-stock-product="${encodedId}" class="inventory-stock-button" aria-label="Sumar una unidad a ${escapeHtml(p.name)}" title="Sumar una unidad">+</button>
        </div>
      </td>
      <td data-label="Variantes" class="px-3 py-3 text-[11px] text-slate-600">${variants.length ? `<details><summary class="cursor-pointer font-semibold">${variants.length} ${variants.length === 1 ? 'tono' : 'tonos'}</summary><div class="mt-1 space-y-1">${variants.map(variant => {
          const stockLabel = variant.stock === 0 ? 'Agotado' : variant.stock === null || variant.stock === undefined || variant.stock === '' ? `${productStock(p)} disp. (general)` : `${variant.stock} disp.`;
          return `<div class="${variant.stock === 0 ? 'font-bold text-red-600' : 'text-slate-500'}">${escapeHtml(variant.name)}: ${escapeHtml(stockLabel)}</div>`;
        }).join('')}</div></details>` : '<span class="text-slate-400">—</span>'}</td>
      <td data-label="Estado" class="px-3 py-3"><div class="flex flex-wrap gap-1">${statusBadges(p)}</div></td>
      <td data-label="Acciones" class="px-3 py-3 text-right">
        <div class="inventory-row-actions">
          <button type="button" data-edit-product="${encodedId}" class="inventory-action-edit">Editar${lucideIconMarkup('pencil')}</button>
          <button type="button" data-duplicate-product="${encodedId}" class="inventory-action-duplicate">Duplicar</button>
          <button type="button" data-delete-product="${encodedId}" class="inventory-action-delete">Eliminar${lucideIconMarkup('trash-2')}</button>
        </div>
      </td>
    </tr>`;
  }).join('');
  if (selectPage) {
    const selectedOnPage = pageProducts.filter(p => inventoryView.selected.has(String(p.id))).length;
    selectPage.checked = selectedOnPage > 0 && selectedOnPage === pageProducts.length;
    selectPage.indeterminate = selectedOnPage > 0 && selectedOnPage < pageProducts.length;
  }
  tbody.querySelectorAll('[data-stock-change]').forEach(button => button.addEventListener('click', () => {
    window.quickStockChange(decodeURIComponent(button.dataset.stockProduct), Number(button.dataset.stockChange));
  }));
  tbody.querySelectorAll('[data-inline-price]').forEach(button => button.addEventListener('click', () => {
    window.quickInlineEditField(decodeURIComponent(button.dataset.inlinePrice), 'price', button);
  }));
  tbody.querySelectorAll('[data-inline-stock]').forEach(button => button.addEventListener('click', () => {
    window.quickInlineEditField(decodeURIComponent(button.dataset.inlineStock), 'stock', button);
  }));
  tbody.querySelectorAll('[data-toggle-featured]').forEach(button => button.addEventListener('click', () => {
    window.toggleProductFeatured(decodeURIComponent(button.dataset.toggleFeatured));
  }));
  tbody.querySelectorAll('[data-duplicate-product]').forEach(button => button.addEventListener('click', () => {
    window.duplicateProduct(decodeURIComponent(button.dataset.duplicateProduct));
  }));
  tbody.querySelectorAll('[data-delete-product]').forEach(button => button.addEventListener('click', () => {
    window.deleteProduct(decodeURIComponent(button.dataset.deleteProduct));
  }));
  tbody.querySelectorAll('[data-select-product]').forEach(box => box.addEventListener('change', () => {
    const id = decodeURIComponent(box.dataset.selectProduct);
    if (box.checked) inventoryView.selected.add(id); else inventoryView.selected.delete(id);
    updateInventorySelectionUi();
    if (selectPage) {
      const selectedOnPage = pageProducts.filter(p => inventoryView.selected.has(String(p.id))).length;
      selectPage.checked = selectedOnPage === pageProducts.length;
      selectPage.indeterminate = selectedOnPage > 0 && selectedOnPage < pageProducts.length;
    }
  }));
  if (selectPage) selectPage.onchange = () => {
    pageProducts.forEach(p => { if (selectPage.checked) inventoryView.selected.add(String(p.id)); else inventoryView.selected.delete(String(p.id)); });
    window.renderInventoryTable();
  };
};
window.showAdminToast = function(message, type = 'success') {
  const safeMessage = String(message || '').trim();
  if (!safeMessage) return;
  let container = document.getElementById('adminToastContainer');
  if (!container) {
    container = document.createElement('div');
    container.id = 'adminToastContainer';
    container.setAttribute('role', 'status');
    container.setAttribute('aria-live', 'polite');
    document.body.appendChild(container);
  }
  const normalizedType = ['success', 'error', 'warning', 'info'].includes(type) ? type : 'success';
  const icons = {
    success: 'fa-circle-check',
    error: 'fa-circle-exclamation',
    warning: 'fa-triangle-exclamation',
    info: 'fa-circle-info'
  };
  const toast = document.createElement('div');
  toast.className = `admin-toast is-${normalizedType}`;
  const icon = document.createElement('i');
  icon.className = `fa-solid ${icons[normalizedType]} admin-toast-icon`;
  icon.setAttribute('aria-hidden', 'true');
  const text = document.createElement('span');
  text.className = 'admin-toast-text';
  text.textContent = safeMessage;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'admin-toast-close';
  closeBtn.setAttribute('aria-label', 'Cerrar notificación');
  closeBtn.textContent = '×';
  const dismiss = () => {
    toast.classList.remove('is-visible');
    setTimeout(() => toast.remove(), 240);
  };
  closeBtn.addEventListener('click', dismiss);
  toast.append(icon, text, closeBtn);
  container.appendChild(toast);
  while (container.children.length > 4) container.firstElementChild?.remove();
  requestAnimationFrame(() => toast.classList.add('is-visible'));
  const duration = normalizedType === 'error' ? 5200 : normalizedType === 'warning' ? 4200 : 3200;
  setTimeout(dismiss, duration);
};

window.duplicateProduct = async function(id) {
  if (!window.adminAccess?.require()) return;
  const source = (window.AppState.products || []).find(product => product.id === id);
  if (!source) return;
  try {
    const { id: ignoredId, ...copy } = source;
    copy.name = `${source.name} (copia)`;
  copy.code = generateUniqueProductCode(copy.name, copy.family, window.AppState.products || []);
    copy.createdAt = new Date().toISOString();
    copy.newAt = copy.createdAt;
    delete copy.lastRestockedAt;
    await addDoc(collection(db, 'products'), copy);
    await loadProducts();
    showAdminToast('Producto duplicado correctamente.');
  } catch (error) {
    console.error('No se pudo duplicar el producto:', error);
    showAdminToast('No se pudo duplicar el producto.', 'error');
  }
};

async function confirmInventoryResetPassword() {
  if (!window.adminAccess?.require()) return false;
  try {
    await window.adminAccess.reauthenticate();
    return true;
  } catch (err) {
    console.warn('Error al confirmar la cuenta Google para vaciar inventario:', err);
    showAdminToast('No se pudo confirmar tu cuenta de administrador. No se modificó el inventario.', 'error');
    return false;
  }
}

window.resetInventoryStockToZero = async function() {
  const canReset = await confirmInventoryResetPassword();
  if (!canReset) return;

  const typed = await window.showCustomInputModal({
    title: 'Poner stock en cero',
    message: 'Todos los productos pasarán a tener 0 unidades disponibles. Escribe CONFIRMAR para continuar.',
    confirmLabel: 'Poner en cero'
  });
  if (typed === null) return;
  if (typed.trim().toUpperCase() !== 'CONFIRMAR') {
    showAdminToast('Acción cancelada: debes escribir CONFIRMAR exactamente.', 'warning');
    return;
  }

  try {
    const products = Array.isArray(window.AppState.products) ? window.AppState.products : [];
    for (const product of products) {
      if (!product?.id) continue;
      await updateDoc(doc(db, 'products', product.id), { stock: 0 });
    }

    await loadProducts();
    showAdminToast('Se puso el stock de todos los productos en cero.', 'success');
  } catch (err) {
    console.error('Error al poner el inventario en cero:', err);
    showAdminToast('No se pudo actualizar el inventario. Inténtalo de nuevo.', 'error');
  }
};

window.clearInventory = async function() {
  const canReset = await confirmInventoryResetPassword();
  if (!canReset) return;

  const typed = await window.showCustomInputModal({
    title: 'Vaciar todo el inventario',
    message: '¡Atención! Se eliminarán todos los productos y sus fotografías del catálogo. Escribe CONFIRMAR para continuar.',
    confirmLabel: 'Vaciar inventario'
  });
  if (typed === null) return;
  if (typed.trim().toUpperCase() !== 'CONFIRMAR') {
    showAdminToast('Acción cancelada: debes escribir CONFIRMAR exactamente.', 'warning');
    return;
  }

  try {
    const products = Array.isArray(window.AppState.products) ? window.AppState.products : [];
    for (const product of products) {
      if (!product?.id) continue;
      await deleteCloudinaryImagesForProduct(product);
      await deleteDoc(doc(db, 'products', product.id));
    }

    window.AppState.products = [];
    syncSubfamiliesFromProducts();
    renderInventoryTable();
    if (typeof renderCatalog === 'function') renderCatalog();
    if (typeof window.updateInventorySummaryStats === 'function') window.updateInventorySummaryStats();
    showAdminToast('Inventario vaciado correctamente.', 'success');
  } catch (err) {
    console.error('Error al vaciar el inventario:', err);
    showAdminToast('No se pudo vaciar el inventario. Inténtalo de nuevo.', 'error');
  }
};

const resetInventoryPage = () => { inventoryView.page = 1; renderInventoryTable(); };
document.getElementById('inventorySearchInput')?.addEventListener('input', resetInventoryPage);
['inventoryStatusFilter', 'inventorySort', 'inventoryPageSize'].forEach(id => document.getElementById(id)?.addEventListener('change', resetInventoryPage));
document.getElementById('inventoryExportSelected')?.addEventListener('click', () => window.exportInventoryCsv((window.AppState.products || []).filter(p => inventoryView.selected.has(String(p.id))), 'seleccion'));
document.getElementById('inventoryExportFiltered')?.addEventListener('click', () => window.exportInventoryCsv(inventoryView.lastFiltered, 'listado'));
document.getElementById('inventoryClearSelection')?.addEventListener('click', () => { inventoryView.selected.clear(); renderInventoryTable(); });
document.getElementById('inventoryBulkAction')?.addEventListener('change', syncInventoryBulkControls);
document.getElementById('inventoryBulkFamily')?.addEventListener('change', syncInventoryBulkControls);
document.getElementById('inventoryBulkApplyBtn')?.addEventListener('click', applyInventoryBulkAction);
document.getElementById('inventoryFamilyFilter')?.addEventListener('change', () => {
  updateInventorySubfamilyOptions();
  renderInventoryTable();
});
document.getElementById('inventorySubfamilyFilter')?.addEventListener('change', renderInventoryTable);
document.getElementById('inventoryBrandFilter')?.addEventListener('change', renderInventoryTable);

document.getElementById('inventoryTableBody').addEventListener('click', (event) => {
  const button = event.target.closest('[data-edit-product]');
  if (button) window.editProduct(decodeURIComponent(button.dataset.editProduct));
});

window.editProduct = function(id) {
  if (!window.adminAccess?.require()) return;
  if (window.productImageEditor?.busy) return;
  const p = window.AppState.products.find(x => String(x.id) === String(id));
  if (!p) {
    showAdminToast('No se encontró el producto seleccionado. Actualiza el inventario e inténtalo de nuevo.', 'warning');
    return;
  }
  document.getElementById('productForm').reset();
  document.getElementById('productSaveFeedback')?.classList.add('hidden');
  document.getElementById('editProductId').value = p.id;
  document.getElementById('formProdName').value = p.name ?? '';
  document.getElementById('formProdCode').value = p.code ?? p.productCode ?? '';
  updateFormSubfamilies(p.family ?? 'General', p.subfamily ?? 'General');
  document.getElementById('formProdBrand').value = p.brand ?? '';
  document.getElementById('formProdPrice').value = p.price ?? '';
  document.getElementById('formProdStock').value = p.stock ?? '';
  document.getElementById('formProdDescription').value = p.description ?? p.comment ?? '';
  const featuredCheckbox = document.getElementById('formProdFeatured');
  if (featuredCheckbox) featuredCheckbox.checked = Boolean(p.destacado === true || p.featured === true);
  const priorityInput = document.getElementById('formProdPriority');
  if (priorityInput) priorityInput.value = (p.prioridad !== null && p.prioridad !== undefined && p.prioridad !== '') ? String(p.prioridad) : '';
  window.productVariantEditor?.set(p.variants || p.colors || p.tones || []);
  document.getElementById('formProdSizes').value = (window.normalizeProductSizes?.(p.sizes || p.tallas || []) || []).join(', ');
  const images = (Array.isArray(p.images) ? p.images : [])
    .filter(image => typeof image === 'string' && image.trim() && !isPlaceholderProductImage(image));
  const savedImages = images.length ? images : (isPlaceholderProductImage(p.image) ? [] : [p.image]);
  if (window.productImageEditor) {
    window.productImageEditor.set(savedImages);
  } else {
    const imageInput = document.getElementById('formProdImageUrl');
    imageInput.type = 'text';
    imageInput.value = JSON.stringify(savedImages);
  }

  showAdminTab('inventory');
  document.getElementById('saveProdBtn').innerText = 'Guardar cambios del producto';
  document.getElementById('productFormTitle').innerText = 'Editar Producto';
  document.getElementById('productFormMode').innerText = 'Editando · Cambia los campos necesarios y guarda';
  document.getElementById('cancelEditBtn').classList.remove('hidden');
  document.getElementById('productForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
};

window.resetProductForm = function() {
  if (window.productImageEditor?.busy) return;
  document.getElementById('productForm').reset();
  document.getElementById('productSaveFeedback')?.classList.add('hidden');
  window.productImageEditor?.set([]);
  window.productVariantEditor?.reset();
  document.getElementById('saveProdBtn').innerText = 'Guardar Producto en Firebase';
  document.getElementById('editProductId').value = "";
  document.getElementById('productFormTitle').innerText = "Crear Nuevo Producto";
  document.getElementById('productFormMode').innerText = 'Nuevo producto · Completa la ficha y guarda';
  document.getElementById('cancelEditBtn').classList.add('hidden');
  const imageFiles = document.getElementById('formProdImageFiles');
  if (imageFiles) imageFiles.value = '';
  const featuredCheckbox = document.getElementById('formProdFeatured');
  if (featuredCheckbox) featuredCheckbox.checked = false;
  const priorityInput = document.getElementById('formProdPriority');
  if (priorityInput) priorityInput.value = '';
  updateFormSubfamilies();
};

window.toggleProductFeatured = async function(id) {
  if (!window.adminAccess?.require()) return;
  const p = (window.AppState.products || []).find(item => String(item.id) === String(id));
  if (!p) return;
  const nextFeatured = !(p.destacado === true || p.featured === true);
  try {
    await updateDoc(doc(db, 'products', id), { destacado: nextFeatured, featured: nextFeatured });
    await loadProducts();
    showAdminToast(nextFeatured ? `«${p.name}» fijado como destacado en vitrina.` : `«${p.name}» quitado de destacados.`, 'success');
  } catch (error) {
    console.error('No se pudo actualizar estado destacado:', error);
    showAdminToast('No se pudo actualizar el estado destacado.', 'error');
  }
};


function cleanupEmptySubfamilies() {
  const nextMap = {};
  Object.keys(window.AppState.subfamilies || {}).forEach((family) => {
    const cleaned = (window.AppState.subfamilies[family] || [])
      .map(normalizeSubfamilyValue)
      .filter(Boolean);
    if (cleaned.length) {
      nextMap[family] = [...new Set(cleaned)];
    }
  });
  window.AppState.subfamilies = nextMap;
  persistSubfamilies();
}

window.updateFormSubfamilies = function(preferredFamily, preferredSubfamily) {
  const familySelect = document.getElementById('formProdFamily');
  const subSelect = document.getElementById('formProdSubfamily');
  if (!familySelect || !subSelect) return;
  const family = normalizeSubfamilyValue(preferredFamily ?? familySelect.value) || 'General';
  const subfamily = normalizeSubfamilyValue(preferredSubfamily ?? subSelect.value);
  const products = window.AppState.products || [];
  const familyOptions = [...new Set([
    ...Object.keys(getDefaultSubfamilies()),
    ...Object.keys(window.AppState.subfamilies || {}),
    ...products.map(product => product.family),
    family
  ].map(value => normalizeSubfamilyValue(value ?? '')).filter(Boolean))];
  familySelect.replaceChildren(...familyOptions.map(value => new Option(value, value)));
  familySelect.value = family;

  const subfamilyOptions = [...new Set([
    ...(window.AppState.subfamilies?.[family] || []),
    ...products.filter(product => normalizeSubfamilyValue(product.family ?? '') === family)
      .map(product => product.subfamily),
    ...(preferredSubfamily !== undefined ? [subfamily] : [])
  ].map(value => normalizeSubfamilyValue(value ?? '')).filter(Boolean))];
  if (!subfamilyOptions.length) subfamilyOptions.push('General');
  subSelect.replaceChildren(...subfamilyOptions.map(value => new Option(value, value)));
  subSelect.value = subfamilyOptions.includes(subfamily) ? subfamily : subfamilyOptions[0];
};

window.addFamilyFromProductForm = async function() {
  if (!window.adminAccess?.require()) return;
  const familyName = await askForTextInput({
    title: 'Nueva familia',
    message: 'Escribe el nombre de la nueva familia para el catálogo.',
    defaultValue: '',
    placeholder: 'Ej: Cosméticos premium'
  });

  if (familyName === null) return;

  const family = normalizeSubfamilyValue(familyName);
  if (!family) {
    showAdminToast('La familia no puede estar vacía.', 'warning');
    return;
  }

  if (window.AppState.subfamilies && window.AppState.subfamilies[family]) {
    showAdminToast('Esa familia ya existe.', 'warning');
    return;
  }

  if (!window.AppState.subfamilies) {
    window.AppState.subfamilies = {};
  }

  window.AppState.subfamilies[family] = [];
  persistSubfamilies();

  try {
    await saveSubfamiliesToFirebase();
  } catch (err) {
    console.warn('No se pudo guardar la familia en Firebase:', err);
  }

  const familySelect = document.getElementById('formProdFamily');
  if (familySelect) {
    familySelect.value = family;
  }
  syncSubfamiliesFromProducts();
  updateFormSubfamilies();
  showAdminToast('Familia creada correctamente.', 'success');
};

window.addSubfamilyFromProductForm = async function() {
  if (!window.adminAccess?.require()) return;
  const familySelect = document.getElementById('formProdFamily');
  const family = familySelect?.value || 'Cosméticos';
  const rawValue = await askForTextInput({
    title: 'Nueva subfamilia',
    message: `Escribe el nombre de la nueva subfamilia para ${family}.`,
    defaultValue: '',
    placeholder: 'Ej: Bases premium'
  });

  if (rawValue === null) return;

  const value = normalizeSubfamilyValue(rawValue);
  if (!value) {
    showAdminToast('La subfamilia no puede estar vacía.', 'warning');
    return;
  }

  if (!window.AppState.subfamilies[family]) {
    window.AppState.subfamilies[family] = [];
  }

  const exists = (window.AppState.subfamilies[family] || []).some(item => normalizeSubfamilyValue(item) === value);
  if (exists) {
    showAdminToast('Esa subfamilia ya existe para esta familia.', 'warning');
    const subSelect = document.getElementById('formProdSubfamily');
    if (subSelect) subSelect.value = value;
    return;
  }

  try {
    window.AppState.subfamilies[family] = [...new Set([...(window.AppState.subfamilies[family] || []), value].map(normalizeSubfamilyValue).filter(Boolean))];
    persistSubfamilies();
    await saveSubfamiliesToFirebase();
    syncSubfamiliesFromProducts();
    updateInventorySubfamilyOptions();
    updateFormSubfamilies();

    const subSelect = document.getElementById('formProdSubfamily');
    if (subSelect) subSelect.value = value;

    showAdminToast('La nueva subfamilia se guardó correctamente en Firebase.', 'success');
  } catch (err) {
    console.error('No se pudo guardar la subfamilia en Firebase:', err);
    showAdminToast('No se pudo guardar la subfamilia. Revisa la conexión o la configuración de Firebase.', 'error');
  }
};

window.quickStockChange = async function(id, delta) {
  const allowed = window.adminAccess?.requirePermission
    ? window.adminAccess.requirePermission('inventory', 'edit', 'Tu rol no tiene permiso para ajustar existencias.')
    : Boolean(window.adminAccess?.require());
  if (!allowed) return;
  const p = window.AppState.products.find(x => x.id === id);
  if (!p) return;
  const newStock = Math.max(0, Number(p.stock || 0) + Number(delta || 0));
  await updateDoc(doc(db, "products", id), {
    stock: newStock,
    ...(newStock > Number(p.stock || 0) ? {lastRestockedAt: new Date().toISOString()} : {})
  });
  await loadProducts();
};

window.deleteProduct = async function(id) {
  if (!window.adminAccess?.requirePermission?.('products', 'delete', 'Tu rol no tiene permiso para eliminar productos.')) return;
  if (!confirm("¿Estás seguro de eliminar este producto?")) return;
  const product = (window.AppState.products || []).find(item => item.id === id);
  try {
    if (product) await deleteCloudinaryImagesForProduct(product);
    await deleteDoc(doc(db, "products", id));
    cleanupEmptySubfamilies();
    await loadProducts();
  } catch (error) {
    console.error('No se pudo eliminar el producto y sus fotografías:', error);
    showAdminToast(`No se completó el borrado. El producto permanece en Firestore para que puedas reintentar. ${error.message}`, 'error');
  }
};

window.renderSubfamilyManager = function() {
  return;
};

function renderSubfamilyManager() {
  window.renderSubfamilyManager();
}

window.openOrderDetailModal = function(order) {
  window.currentOrderDetail = order;
  document.getElementById('modalOrderCode').textContent = String(order?.code || '');
  const createdAt = new Date(order?.createdAt);
  document.getElementById('modalOrderDate').textContent =
    Number.isNaN(createdAt.getTime()) ? 'Fecha inválida' : createdAt.toLocaleString();
  const total = Number(order?.total);
  document.getElementById('modalOrderTotal').textContent =
    `$${(Number.isFinite(total) && total >= 0 ? total : 0).toFixed(2)}`;
  const statusSelect = document.getElementById('modalOrderStatusSelect');
  statusSelect.value = ['Pendiente', 'Confirmado', 'Despachado', 'Entregado', 'Anulado'].includes(order?.status)
    ? order.status : 'Pendiente';
  const customerNameEl = document.getElementById('modalOrderCustomerName');
  const customerPhoneEl = document.getElementById('modalOrderCustomerPhone');
  const customerWaLink = document.getElementById('modalOrderWhatsappLink');
  const customerName = String(order?.customerName || '').trim();
  const customerPhone = String(order?.customerPhone || '').trim();
  if (customerNameEl) customerNameEl.textContent = customerName || 'No registrado';
  if (customerPhoneEl) customerPhoneEl.textContent = `WhatsApp: ${customerPhone || 'No registrado'}`;
  if (customerWaLink) {
    const waUrl = buildCustomerOrderWhatsAppUrl(order);
    if (waUrl && waUrl.startsWith('https://wa.me/')) {
      customerWaLink.href = waUrl;
      customerWaLink.classList.remove('hidden');
    } else {
      customerWaLink.href = '#';
      customerWaLink.classList.add('hidden');
    }
  }

  const itemsContainer = document.getElementById('modalOrderItems');
  itemsContainer.replaceChildren();
  (Array.isArray(order?.items) ? order.items : []).slice(0, 40).forEach(item => {
    if (!item || typeof item !== 'object') return;
    const row = document.createElement('div');
    row.className = 'flex items-center justify-between p-2.5 rounded-lg border bg-white';
    const details = document.createElement('div');
    details.className = 'flex items-center gap-2';
    const imageWrap = document.createElement('div');
    imageWrap.className = 'w-10 h-10 shrink-0 overflow-hidden';
    const image = document.createElement('img');
    image.src = resolveProductImage(typeof item.image === 'string' ? item.image : '');
    image.alt = '';
    image.className = 'w-full h-full object-cover rounded-md';
    imageWrap.appendChild(image);
    const text = document.createElement('div');
    const name = document.createElement('p');
    name.className = 'text-xs font-bold text-gray-800';
    name.textContent = String(item.name || '');
    const metadata = document.createElement('p');
    metadata.className = 'text-[11px] text-gray-400';
    const itemPrice = Number(item.price);
    metadata.textContent = `Código: ${String(item.code || item.id || '')}${item.selectedTone ? (/^Talla: /.test(String(item.selectedTone)) ? ` · ${String(item.selectedTone)}` : ` · Tono: ${String(item.selectedTone)}`) : ''} · $${(Number.isFinite(itemPrice) && itemPrice >= 0 ? itemPrice : 0).toFixed(2)} c/u`;
    text.append(name, metadata);
    details.append(imageWrap, text);
    const quantity = document.createElement('span');
    quantity.className = 'text-xs font-bold text-gray-700 bg-gray-100 px-2 py-1 rounded';
    quantity.textContent = `Cant: ${String(item.quantity ?? '')}`;
    row.append(details, quantity);
    itemsContainer.appendChild(row);
  });

  document.getElementById('orderDetailModal').classList.remove('hidden');
};

window.saveCurrentOrderStatus = async function() {
  if (!window.adminAccess?.requirePermission?.('orders', 'edit', 'Tu rol no tiene permiso para modificar pedidos.')) return;
  if (!window.currentOrderDetail) return;
  const nextStatus = document.getElementById('modalOrderStatusSelect').value;
  const orderId = window.currentOrderDetail.id || window.currentOrderDetail.code;
  if (window.currentOrderDetail.isRequest) {
    if (nextStatus === 'Anulado') await window.rejectWhatsAppRequest(orderId);
    else if (nextStatus === 'Despachado') await window.confirmWhatsAppRequest(orderId);
    else showAdminToast('Esta solicitud aún debe confirmarse desde el panel de pedidos.', 'warning');
    return;
  }
  await window.updateOrderStatus(orderId, nextStatus, { silent: false });
  if (window.currentOrderDetail) {
    window.currentOrderDetail.status = nextStatus;
  }
};

window.printOrderDetail = function() {
  if (!window.currentOrderDetail) return;

  const printWindow = window.open('', '_blank', 'width=900,height=700');
  if (!printWindow) {
    showAdminToast('El navegador bloqueó la ventana de impresión. Permite las ventanas emergentes para imprimir la orden.', 'warning');
    return;
  }

  const order = window.currentOrderDetail;
  printWindow.document.write(`
    <html>
      <head>
        <title>Detalle de pedido</title>
        <style>
          body { font-family: Arial, sans-serif; padding: 24px; color: #111827; }
          h1 { margin-bottom: 8px; }
          .meta { margin-bottom: 20px; color: #4b5563; }
          table { width: 100%; border-collapse: collapse; margin-top: 18px; }
          th, td { border: 1px solid #e5e7eb; padding: 10px; text-align: left; }
          th { background: #f3f4f6; }
          .total { margin-top: 18px; font-size: 20px; font-weight: bold; }
        </style>
      </head>
      <body>
        <h1 id="printOrderCode"></h1>
        <div class="meta"><span id="printOrderCustomer"></span><br><span id="printOrderPhone"></span><br><span id="printOrderDate"></span><br><span id="printOrderStatus"></span></div>
        <table>
          <thead>
            <tr>
              <th>Artículo</th>
              <th>Cantidad</th>
              <th>Precio</th>
              <th>Subtotal</th>
            </tr>
          </thead>
          <tbody id="printOrderItems"></tbody>
        </table>
        <div class="total" id="printOrderTotal"></div>
      </body>
    </html>
  `);
  printWindow.document.close();
  const orderDate = new Date(order.createdAt);
  printWindow.document.getElementById('printOrderCode').textContent = `Pedido ${String(order.code || '')}`;
  printWindow.document.getElementById('printOrderCustomer').textContent = `Cliente: ${String(order.customerName || '').trim() || 'No registrado'}`;
  printWindow.document.getElementById('printOrderPhone').textContent = `WhatsApp: ${String(order.customerPhone || '').trim() || 'No registrado'}`;
  printWindow.document.getElementById('printOrderDate').textContent =
    `Fecha: ${Number.isNaN(orderDate.getTime()) ? 'Fecha inválida' : orderDate.toLocaleString()}`;
  printWindow.document.getElementById('printOrderStatus').textContent = `Estado: ${String(order.status || 'Pendiente')}`;
  const printItems = printWindow.document.getElementById('printOrderItems');
  (Array.isArray(order.items) ? order.items : []).slice(0, 40).forEach(item => {
    if (!item || typeof item !== 'object') return;
    const row = printWindow.document.createElement('tr');
    const itemPrice = Number(item.price);
    const quantity = Number(item.quantity);
    const price = Number.isFinite(itemPrice) && itemPrice >= 0 ? itemPrice : 0;
    const count = Number.isFinite(quantity) && quantity >= 0 ? quantity : 0;
    [String(item.name || ''), String(item.quantity ?? ''), `$${price.toFixed(2)}`, `$${(price * count).toFixed(2)}`]
      .forEach(value => {
        const cell = printWindow.document.createElement('td');
        cell.textContent = value;
        row.appendChild(cell);
      });
    printItems.appendChild(row);
  });
  const total = Number(order.total);
  printWindow.document.getElementById('printOrderTotal').textContent =
    `Total: $${(Number.isFinite(total) && total >= 0 ? total : 0).toFixed(2)}`;
  printWindow.focus();
  printWindow.print();
};

window.closeOrderDetailModal = function() {
  document.getElementById('orderDetailModal').classList.add('hidden');
  window.currentOrderDetail = null;
};

const dayBannerPickerState = { search: '', onlySelected: false };

function renderDayBannerVisualPicker() {
  const listEl = document.getElementById('dayBannerVisualList');
  const select = document.getElementById('dayBannerProductSelect');
  const countEl = document.getElementById('dayBannerSelectedCount');
  const searchInput = document.getElementById('dayBannerSearchInput');
  const onlyBtn = document.getElementById('dayBannerOnlySelectedBtn');
  const clearBtn = document.getElementById('dayBannerClearBtn');
  if (!listEl || !select) return;

  if (searchInput && !searchInput.dataset.bound) {
    searchInput.dataset.bound = 'true';
    searchInput.addEventListener('input', () => {
      dayBannerPickerState.search = searchInput.value || '';
      renderDayBannerVisualPicker();
    });
  }
  if (onlyBtn && !onlyBtn.dataset.bound) {
    onlyBtn.dataset.bound = 'true';
    onlyBtn.addEventListener('click', () => {
      dayBannerPickerState.onlySelected = !dayBannerPickerState.onlySelected;
      onlyBtn.classList.toggle('is-active', dayBannerPickerState.onlySelected);
      onlyBtn.setAttribute('aria-pressed', String(dayBannerPickerState.onlySelected));
      renderDayBannerVisualPicker();
    });
  }
  if (clearBtn && !clearBtn.dataset.bound) {
    clearBtn.dataset.bound = 'true';
    clearBtn.addEventListener('click', () => {
      window.AppState.dayBannerSelection = [];
      [...select.options].forEach(opt => { opt.selected = false; });
      renderDayBannerVisualPicker();
    });
  }

  const selectedSet = new Set(Array.isArray(window.AppState.dayBannerSelection) ? window.AppState.dayBannerSelection.map(String) : []);
  if (countEl) countEl.textContent = `${selectedSet.size} ${selectedSet.size === 1 ? 'seleccionado' : 'seleccionados'}`;
  const products = (window.AppState.products || []).filter(p => {
    if (dayBannerPickerState.onlySelected && !selectedSet.has(String(p.id))) return false;
    return matchesProductSearch(p, dayBannerPickerState.search);
  });

  if (!products.length) {
    listEl.innerHTML = '<p class="text-xs text-slate-500 col-span-full py-4 text-center">No hay productos con ese filtro.</p>';
    return;
  }

  listEl.replaceChildren(...products.map(product => {
    const id = String(product.id);
    const checked = selectedSet.has(id);
    const label = document.createElement('label');
    label.className = checked ? 'day-banner-picker-item is-selected' : 'day-banner-picker-item';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = checked;
    box.addEventListener('change', () => {
      const next = new Set(Array.isArray(window.AppState.dayBannerSelection) ? window.AppState.dayBannerSelection.map(String) : []);
      if (box.checked) next.add(id); else next.delete(id);
      window.AppState.dayBannerSelection = [...next];
      [...select.options].forEach(opt => { opt.selected = next.has(String(opt.value)); });
      label.classList.toggle('is-selected', box.checked);
      if (countEl) countEl.textContent = `${next.size} ${next.size === 1 ? 'seleccionado' : 'seleccionados'}`;
      if (dayBannerPickerState.onlySelected && !box.checked) renderDayBannerVisualPicker();
    });
    const thumb = document.createElement('span');
    thumb.className = 'day-banner-picker-thumb';
    if (productHasPhoto(product)) {
      const img = document.createElement('img');
      img.src = resolveProductImage(product.image);
      img.alt = '';
      img.loading = 'lazy';
      thumb.appendChild(img);
    } else {
      thumb.innerHTML = lucideIconMarkup('image');
    }
    const meta = document.createElement('span');
    meta.className = 'day-banner-picker-meta';
    const name = document.createElement('span');
    name.className = 'day-banner-picker-name';
    name.textContent = product.name || 'Sin nombre';
    const sub = document.createElement('span');
    sub.className = 'day-banner-picker-sub';
    sub.textContent = `${product.brand || product.family || 'Catálogo'} · $${Number(product.price || 0).toFixed(2)}`;
    meta.append(name, sub);
    label.append(box, thumb, meta);
    return label;
  }));
}

window.populateDayBannerSelector = function() {
  const select = document.getElementById('dayBannerProductSelect');
  if (!select) return;

  select.innerHTML = '';
  const selectedSet = new Set(Array.isArray(window.AppState.dayBannerSelection) ? window.AppState.dayBannerSelection.map(String) : []);
  window.AppState.products.forEach(product => {
    const option = document.createElement('option');
    option.value = product.id;
    option.textContent = product.name;
    option.selected = selectedSet.has(String(product.id));
    select.appendChild(option);
  });
  renderDayBannerVisualPicker();
};

window.saveDayBannerSelection = async function() {
  const allowed = window.adminAccess?.requirePermission
    ? window.adminAccess.requirePermission('storeDesign', 'edit', 'Tu rol no tiene permiso para modificar el banner principal.')
    : Boolean(window.adminAccess?.require());
  if (!allowed) return;
  const select = document.getElementById('dayBannerProductSelect');
  if (!select) return;

  const selectedIds = [...select.selectedOptions].map(option => option.value);
  window.AppState.dayBannerSelection = selectedIds;
  localStorage.setItem('aura_day_banner', JSON.stringify(selectedIds));
  await setDoc(doc(db, 'catalogConfig', 'storefront'), { dayBannerSelection: selectedIds, updatedAt: new Date().toISOString() }, { merge: true });
  showAdminToast(`Selección guardada (${selectedIds.length} productos destacados).`, 'success');
};

window.renderAdminDashboard = function() {
  window.CrisDiagnostics?.refresh();
  const products = window.AppState.products || [];
  const orders = (window.AppState.orders || []).filter(order => !order.isRequest && order.status !== 'Anulado');
  const now = new Date();
  const isSameDay = value => { const date = new Date(value); return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate(); };
  const todayOrders = orders.filter(order => isSameDay(order.createdAt));
  const todaySales = todayOrders.reduce((sum, order) => sum + Number(order.total || 0), 0);
  const lowStock = products.filter(product => Number(product.stock || 0) <= 5).sort((a, b) => Number(a.stock || 0) - Number(b.stock || 0));
  const setText = (id, value) => { const element = document.getElementById(id); if (element) element.textContent = value; };
  setText('dashboardTodaySales', `$${todaySales.toFixed(2)}`);
  setText('dashboardTodayOrders', `${todayOrders.length} ${todayOrders.length === 1 ? 'pedido' : 'pedidos'}`);
  setText('dashboardLowStock', lowStock.length);
  const summary = window.classifyAdminProducts(products);
  const productsReady = window.AppState.adminProductsLoaded === true;
  const kpi = value => productsReady ? String(value) : '—';
  setText('kpiTotal', kpi(summary.total));
  setText('kpiVisible', kpi(summary.visible));
  setText('kpiNoPhoto', kpi(summary.nophoto));
  setText('kpiAvailable', kpi(summary.available));
  setText('kpiOut', kpi(summary.out));
  setText('kpiLow', kpi(summary.low));
  setText('kpiReview', productsReady && summary.review ? String(summary.review) : '');
  setText('adminNavNoPhotoCount', productsReady && summary.nophoto ? String(summary.nophoto) : '');
  // Los pedidos solo se cuentan si ya se cargaron; no se hace una lectura adicional para el tablero.
  const ordersReady = Boolean(window.AppState.ordersLoadedAt);
  const allOrders = window.AppState.orders || [];
  setText('kpiRequests', ordersReady ? String(allOrders.filter(order => order.isRequest).length) : '—');
  setText('kpiDelivered', ordersReady ? String(allOrders.filter(order => !order.isRequest && order.status === 'Entregado').length) : '—');
  setText('kpiRequestsHint', ordersReady ? 'Solicitudes recibidas por WhatsApp' : 'Abre Pedidos para actualizar');

  const lowStockList = document.getElementById('dashboardLowStockList');
  if (lowStockList) {
    lowStockList.replaceChildren(...(lowStock.slice(0, 6).map(product => {
      const row = document.createElement('button'); row.type = 'button'; row.className = 'flex w-full items-center justify-between rounded-lg border border-slate-100 p-3 text-left hover:bg-amber-50';
      row.addEventListener('click', () => { showAdminTab('inventory'); editProduct(product.id); });
      const info = document.createElement('span'); const name = document.createElement('strong'); name.className = 'block text-xs text-slate-800'; name.textContent = product.name; const code = document.createElement('small'); code.className = 'text-[10px] text-slate-400'; code.textContent = product.code || 'Sin código'; info.append(name, code);
      const stock = document.createElement('span'); stock.className = 'rounded-full bg-amber-100 px-2 py-1 text-xs font-black text-amber-800'; stock.textContent = `${Number(product.stock || 0)} uds.`; row.append(info, stock); return row;
    })));
    if (!lowStock.length) { const empty = document.createElement('p'); empty.className = 'py-10 text-center text-xs text-slate-400'; empty.textContent = 'No hay alertas de stock.'; lowStockList.appendChild(empty); }
  }

  const months = Array.from({ length: 6 }, (_, index) => { const date = new Date(now.getFullYear(), now.getMonth() - (5 - index), 1); return { year: date.getFullYear(), month: date.getMonth(), label: date.toLocaleDateString('es', { month: 'short' }), total: 0 }; });
  orders.forEach(order => { const date = new Date(order.createdAt); const bucket = months.find(item => item.year === date.getFullYear() && item.month === date.getMonth()); if (bucket) bucket.total += Number(order.total || 0); });
  months.forEach(item => {
    if (!Number.isFinite(item.total) || item.total < 0) item.total = 0;
  });
  const maximum = Math.max(...months.map(item => item.total), 1);
  const chart = document.getElementById('dashboardMonthlyChart');
  if (chart) {
    chart.replaceChildren(...months.map(item => {
      const column = document.createElement('div');
      column.className = 'seller-chart-column';
      column.title = `${item.label}: $${item.total.toFixed(2)}`;
      const value = document.createElement('strong');
      value.className = 'text-[10px] text-slate-500';
      value.textContent = `$${item.total.toFixed(0)}`;
      const bar = document.createElement('div');
      bar.className = 'seller-chart-bar';
      bar.style.height = `${Math.max(3, (item.total / maximum) * 85)}%`;
      const label = document.createElement('small');
      label.textContent = item.label;
      column.append(value, bar, label);
      return column;
    }));
  }
  setText('dashboardPeriodTotal', `$${months.reduce((sum, item) => sum + item.total, 0).toFixed(2)}`);
};

window.openNewProductFromDashboard = function() { showAdminTab('inventory'); resetProductForm(); document.getElementById('productForm')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
window.showAdminLowStock = function() { window.openInventoryFilter('low'); };
function ordersCsv(orders) {
  const cell = value => { const text = String(value ?? ''); const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text; return `"${safe.replace(/"/g, '""')}"`; };
  const header = ['Código', 'Fecha', 'Estado', 'Total', 'Artículos', 'Tipo'];
  const rows = orders.map(order => [
    order.code, order.createdAt ? new Date(order.createdAt).toLocaleString('es-EC') : '',
    order.isRequest ? 'Por confirmar' : (order.status === 'Pendiente' ? 'Recibido' : order.status || 'Recibido'),
    Number(order.total || 0).toFixed(2),
    (Array.isArray(order.items) ? order.items : []).reduce((sum, item) => sum + (Number(item.quantity) || 0), 0),
    order.isRequest ? 'Solicitud WhatsApp' : 'Pedido'
  ].map(cell).join(';'));
  return '\uFEFF' + [header.map(cell).join(';'), ...rows].join('\r\n');
}
document.getElementById('settings-reports')?.addEventListener('click', async event => {
  const button = event.target.closest('[data-admin-report]');
  if (!button || !window.adminAccess?.require()) return;
  const status = document.getElementById('adminReportsStatus');
  const products = window.AppState.products || [];
  const codeCounts = productCodeCounts(products);
  const report = button.dataset.adminReport;
  if (report === 'orders') {
    // Solo se leen pedidos si aún no se habían cargado en esta sesión.
    if (!window.AppState.ordersLoadedAt) { if (status) status.textContent = 'Cargando pedidos…'; await window.fetchOrders(); }
    const orders = window.AppState.orders || [];
    if (!orders.length) { if (status) status.textContent = 'No hay pedidos para exportar.'; return; }
    window.downloadAdminCsv(`cris-pedidos-${new Date().toISOString().slice(0, 10)}.csv`, ordersCsv(orders));
    if (status) status.textContent = `Se exportaron ${orders.length} pedidos.`;
    return;
  }
  const filters = {
    all: () => true,
    nophoto: p => matchesInventoryStatus(p, 'nophoto', codeCounts),
    stock: p => productStock(p) <= 5,
    review: p => matchesInventoryStatus(p, 'review', codeCounts)
  };
  const list = sortInventoryProducts(products.filter(filters[report] || filters.all), report === 'stock' ? 'stock-asc' : 'code');
  window.exportInventoryCsv(list, { all: 'inventario', nophoto: 'sin-fotografias', stock: 'stock-bajo', review: 'datos-por-revisar' }[report] || 'inventario');
  if (status) status.textContent = list.length ? `Se exportaron ${list.length} productos.` : 'No hay productos para este reporte.';
});

function closeAdminSidebar() {
  const shell = document.querySelector('.admin-shell');
  const toggle = document.getElementById('adminSidebarToggle');
  const icon = document.getElementById('adminSidebarToggleIcon');
  shell?.classList.remove('admin-menu-open');
  document.body.classList.remove('admin-menu-open');
  toggle?.setAttribute('aria-expanded', 'false');
  toggle?.setAttribute('aria-label', 'Abrir menú de administración');
  if (icon) icon.className = 'fa-solid fa-bars';
}

function toggleAdminSidebar() {
  const shell = document.querySelector('.admin-shell');
  const toggle = document.getElementById('adminSidebarToggle');
  const icon = document.getElementById('adminSidebarToggleIcon');
  const isOpen = shell?.classList.toggle('admin-menu-open') || false;
  document.body.classList.toggle('admin-menu-open', isOpen);
  toggle?.setAttribute('aria-expanded', String(isOpen));
  toggle?.setAttribute('aria-label', isOpen ? 'Cerrar menú de administración' : 'Abrir menú de administración');
  if (icon) icon.className = isOpen ? 'fa-solid fa-xmark' : 'fa-solid fa-bars';
}

window.toggleAdminSubmenu = function(name, forceOpen) {
  const submenu = document.getElementById(`adminSubmenu${name.charAt(0).toUpperCase() + name.slice(1)}`);
  const toggle = document.querySelector(`[data-admin-submenu-toggle="${name}"]`);
  if (!submenu || !toggle) return;
  const opening = forceOpen ?? submenu.classList.contains('hidden');
  submenu.classList.toggle('hidden', !opening);
  toggle.setAttribute('aria-expanded', String(opening));
};

function markAdminNavItem(tab, sectionId = '', filter) {
  const items = [...document.querySelectorAll('#adminSidebar [data-admin-go]')];
  const sameTarget = button => button.dataset.adminGo === tab && (button.dataset.adminTarget || '') === (sectionId || '');
  const match = items.find(button => sameTarget(button) && (button.dataset.adminFilter || '') === (filter || ''))
    || items.find(button => sameTarget(button) && !button.dataset.adminFilter)
    || items.find(sameTarget);
  items.forEach(button => button.classList.toggle('is-active', button === match));
  const group = match?.closest('[data-admin-group]')?.dataset.adminGroup || '';
  document.querySelectorAll('[data-admin-submenu-toggle]').forEach(button => button.classList.toggle('is-active', button.dataset.adminSubmenuToggle === group));
  if (group) toggleAdminSubmenu(group, true);
}

// Punto único de navegación del menú: vista, sección y filtro opcional (sin lecturas adicionales).
window.openAdminView = function(tab, sectionId = '', filter) {
  if (!window.adminAccess?.require()) return;
  if (window.adminAccess.canAccessRoute && !window.adminAccess.canAccessRoute(tab, sectionId, filter)) {
    showAdminToast('Tu cuenta no tiene permiso para acceder a esta sección.', 'warning');
    return;
  }
  if (tab === 'orders') {
    const statusFilter = document.getElementById('orderStatusFilter');
    if (statusFilter && filter) statusFilter.value = filter;
    showAdminTab('orders');
    markAdminNavItem('orders', '', filter);
    return;
  }
  if (tab === 'inventory' && filter) {
    window.openInventoryFilter(filter);
    markAdminNavItem('inventory', sectionId, filter);
    return;
  }
  if (sectionId) window.openAdminSection(tab, sectionId);
  else showAdminTab(tab);
};

window.openAdminSection = function(tab, sectionId) {
  if (!window.adminAccess?.require()) return;
  if (window.adminAccess.canAccessRoute && !window.adminAccess.canAccessRoute(tab, sectionId)) {
    showAdminToast('Tu cuenta no tiene permiso para acceder a esta sección.', 'warning');
    return;
  }
  closeAdminSidebar();
  showAdminTab(tab);
  markAdminNavItem(tab, sectionId);
  if (tab === 'dashboard' && sectionId === 'crisDiagnostics') {
    const details = document.getElementById('crisDiagnosticsDetails');
    if (details) details.open = true;
  }
  if (tab === 'settings') {
    document.querySelectorAll('#adminTabSettings .settings-card').forEach(card => card.classList.toggle('hidden', card.id !== sectionId));
    if (sectionId === 'settings-categories') renderCategoryLogosAdmin();
    if (sectionId === 'settings-security') adminUsersUI?.renderSecurityHub?.();
  }
  window.requestAnimationFrame(() => document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
};

window.showAdminTab = function(tab) {
  if (!window.adminAccess?.require()) return;
  if (window.adminAccess.canAccessRoute && !window.adminAccess.canAccessRoute(tab)) {
    showAdminToast('Tu cuenta no tiene permiso para acceder a este módulo.', 'warning');
    return;
  }
  closeAdminSidebar();
  const titles = {
    dashboard: 'Panel administrativo',
    orders: 'Pedidos y solicitudes',
    inventory: 'Productos e inventario',
    settings: 'Diseño y configuración',
    users: 'Usuarios y permisos'
  };
  const crumbs = {
    dashboard: 'Inicio',
    orders: 'Pedidos',
    inventory: 'Productos e inventario',
    settings: 'Configuración',
    users: 'Usuarios y permisos'
  };
  const sectionLabel = document.getElementById('adminV2Section');
  if (sectionLabel) sectionLabel.textContent = titles[tab] || 'Panel administrativo';
  const crumbLabel = document.getElementById('adminBreadcrumbSection');
  if (crumbLabel) crumbLabel.textContent = crumbs[tab] || 'Inicio';
  ['dashboard', 'orders', 'inventory', 'settings', 'users'].forEach(t => {
    document.getElementById(`adminTab${t.charAt(0).toUpperCase() + t.slice(1)}`)?.classList.toggle('hidden', t !== tab);
  });
  document.querySelectorAll('[data-admin-nav]').forEach(button => button.classList.toggle('is-active', button.dataset.adminNav === tab));
  document.querySelectorAll('#adminSidebar [data-admin-go].is-active, #adminSidebar [data-admin-submenu-toggle].is-active').forEach(button => button.classList.remove('is-active'));
  if (tab === 'orders') window.loadOrdersIfStale();
  if (tab === 'inventory') {
    window.renderInventoryTable?.();
    renderPendingStockItems();
  }
  if (tab === 'dashboard') window.loadOrdersIfStale();
  if (tab === 'users') adminUsersUI?.onTabOpened?.('users');
};

window.saveAdminSettings = async function() {
  if (!window.adminAccess?.require()) return;
  if (!window.adminAccess.can('storeDesign', 'edit') && !window.adminAccess.can('settings', 'edit')) {
    showAdminToast('Tu rol no tiene permiso para modificar la configuración de la tienda.', 'warning');
    return;
  }
  const saveBtn = document.getElementById('saveSettingsBtn');
  const storeName = document.getElementById('settingStoreName')?.value?.trim() || 'Cris Cosmétics y Accesorios';
  if (saveBtn && saveBtn.dataset.busy === 'true') return;

  if (saveBtn) {
    saveBtn.dataset.busy = 'true';
    saveBtn.disabled = true;
    saveBtn.innerText = "Guardando cambios...";
  }

  const wa = STORE_WHATSAPP_PHONE;
  const primaryLabel = document.getElementById('settingSocialPrimaryLabel')?.value?.trim() || '';
  const primaryUrl = document.getElementById('settingSocialPrimaryUrl')?.value?.trim() || '';
  const secondaryLabel = document.getElementById('settingSocialSecondaryLabel')?.value?.trim() || '';
  const secondaryUrl = document.getElementById('settingSocialSecondaryUrl')?.value?.trim() || '';
  const tikTokUrl = document.getElementById('settingSocialTikTokUrl')?.value?.trim() || '';
  const tikTokSecondaryUrl = document.getElementById('settingSocialTikTokSecondaryUrl')?.value?.trim() || '';
  const footerConfig = { description: document.getElementById('settingFooterDescription')?.value?.trim() || '', location: document.getElementById('settingFooterLocation')?.value?.trim() || '', phone: document.getElementById('settingFooterPhone')?.value?.trim() || '', businessHours: document.getElementById('settingBusinessHours')?.value?.trim() || '', aboutUrl: './nosotros.html', contactUrl: './contacto.html', privacyUrl: './politicas.html' };
  const brandLogosText = document.getElementById('settingBrandLogos')?.value || '';
  const configuredBrandNames = brandLogosText.split(/\r?\n/).map(line => line.split('|')[0].trim()).filter(Boolean);
  const inventoryBrandNames = (window.AppState.products || []).map(item => String(item.brand || '').trim()).filter(Boolean);
  const brandCarouselSelection = Array.isArray(window.AppState.brandCarouselSelection) ? window.AppState.brandCarouselSelection : [...new Set([...configuredBrandNames, ...inventoryBrandNames])];
  const brandBannerExcluded = window.AppState.brandBannerExcluded || [];
  const brandLogoFiles = Array.from(document.getElementById('settingBrandLogoFiles')?.files || []);
  const brandMarqueeSpeed = Math.min(120, Math.max(5, Number(document.getElementById('settingBrandMarqueeSpeed')?.value) || 90));
  const brandMarqueeAutoplay = document.getElementById('settingBrandMarqueeAutoplay')?.checked !== false;
  const logoFileInput = document.getElementById('settingLogoFile');
  const previousStoreLogo = window.AppState.logoUrl || '';
  const logoUrlInput = document.getElementById('settingLogoUrl');
  let logoUrl = (logoUrlInput?.value || '').trim();
  const customBannerInputs = Array.from(document.querySelectorAll('.day-banner-upload-input') || []);

  try {
    if (logoFileInput && logoFileInput.files && logoFileInput.files.length > 0) {
      const file = logoFileInput.files[0];
      try {
        logoUrl = await uploadImageToCloudinary(file, 'store-logos');
      } catch (storageError) {
        console.error('No se pudo subir el nuevo logo a Cloudinary:', storageError);
        throw storageError;
      }
    }

    if (logoUrl && !isValidImageUrl(logoUrl)) {
      throw new Error('El logo debe ser una imagen alojada en una URL HTTPS válida.');
    }
    if (logoUrl) {
      window.AppState.logoUrl = logoUrl;
      localStorage.setItem('aura_brand_logo', logoUrl);
      updateLogoUI(logoUrl);
      if (logoUrlInput) logoUrlInput.value = logoUrl;
      if (logoFileInput) logoFileInput.value = '';
    }

    window.AppState.whatsappPhone = wa;
    updateCheckoutButton();

    const nextSocialLinks = {
      primary: {
        label: primaryLabel || '@criscosmeticos',
        url: primaryUrl || 'https://instagram.com/criscosmeticos'
      },
      secondary: {
        label: secondaryLabel || '@crisaccesorios',
        url: secondaryUrl || 'https://instagram.com/crisaccesorios'
      },
      tiktok: { url: tikTokUrl },
      tiktokSecondary: { url: tikTokSecondaryUrl }
    };
    window.AppState.socialLinks = nextSocialLinks;
    localStorage.setItem('aura_social_links', JSON.stringify(nextSocialLinks));
    updateSocialLinks();
    localStorage.setItem('aura_footer', JSON.stringify(footerConfig));
    window.AppState.storeName = storeName;
    localStorage.setItem('aura_store_name', storeName);
    updateAdminSidebarIdentity();
    const configuredBrands = brandLogosText.split(/\r?\n/).map(line => { const [name = '', logo = ''] = line.split('|'); return { name: name.trim(), logo: logo.trim() }; }).filter(item => item.name);
    const productBrands = [...new Set((window.AppState.products || []).map(item => String(item.brand || '').trim()).filter(Boolean))];
    const brandLogos = [...configuredBrands, ...productBrands.filter(name => !brandBannerExcluded.some(value => value.toLocaleLowerCase('es') === name.toLocaleLowerCase('es')) && !configuredBrands.some(item => item.name.toLocaleLowerCase('es') === name.toLocaleLowerCase('es'))).map(name => ({ name, logo: '' }))];
    for (const file of brandLogoFiles) {
      const name = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      if (!name) continue;
      const uploadedUrl = await uploadImageToCloudinary(file, 'brand-logos');
      const existing = brandLogos.find(item => item.name.toLocaleLowerCase('es') === name.toLocaleLowerCase('es'));
      if (existing) existing.logo = uploadedUrl; else brandLogos.push({ name, logo: uploadedUrl });
    }
    localStorage.setItem('aura_brand_logos', JSON.stringify(brandLogos));
    window.AppState.brandCarouselSelection = brandCarouselSelection;
    localStorage.setItem('aura_brand_carousel_selection', JSON.stringify(brandCarouselSelection));
    window.AppState.brandMarqueeSpeed = brandMarqueeSpeed;
    localStorage.setItem('aura_brand_marquee_speed', String(brandMarqueeSpeed));
    window.AppState.brandMarqueeAutoplay = brandMarqueeAutoplay;
    localStorage.setItem('aura_brand_marquee_autoplay', brandMarqueeAutoplay ? '1' : '0');
    const assetVersion = Date.now();
    localStorage.setItem('aura_asset_version', String(assetVersion));
    if (window.AppState.logoUrl) updateLogoUI(window.AppState.logoUrl);
    await setDoc(doc(db, 'catalogConfig', 'storefront'), {
      storeName,
      logoUrl: window.AppState.logoUrl || '',
      whatsappPhone: STORE_WHATSAPP_PHONE,
      socialLinks: window.AppState.socialLinks || {},
      footer: footerConfig,
      brandLogos,
      brandCarouselSelection,
      brandBannerExcluded,
      brandMarqueeSpeed,
      brandMarqueeAutoplay,
      assetVersion,
      updatedAt: new Date().toISOString()
    }, { merge: true });
    await setDoc(doc(db, 'configuracion', 'tienda'), {
      descripcion: footerConfig.description,
      direccion: footerConfig.location,
      telefono: footerConfig.phone,
      telefonos: footerConfig.phone ? footerConfig.phone.split(/[,;\n]/).map(value => value.trim()).filter(Boolean) : [],
      whatsappPhone: STORE_WHATSAPP_PHONE,
      horarioAtencion: footerConfig.businessHours,
      redesSociales: {
        instagram: nextSocialLinks.primary.url,
        instagramSecundario: nextSocialLinks.secondary.url,
        tiktok: nextSocialLinks.tiktok.url,
        tiktokSecundario: nextSocialLinks.tiktokSecondary.url
      },
      socialLinks: nextSocialLinks,
      footer: footerConfig,
      logoUrl: window.AppState.logoUrl || '',
      updatedAt: new Date().toISOString()
    }, { merge: true });

    // «Guardar Cambios» también guarda las fotos del banner añadidas o reordenadas y aún sin guardar.
    if (window.hasPendingHeroPhotos?.()) await window.saveHeroPhotoDraft();

    const customBannerFiles = customBannerInputs
      .map(input => (input && input.files && input.files[0] ? input.files[0] : null))
      .filter(Boolean);

    if (customBannerFiles.length) {
      const uploadedImages = [];
      const invalidFiles = [];

      for (const file of customBannerFiles) {
        try {
          if (!file.type.startsWith('image/')) throw new Error('El archivo no es una imagen válida.');
          uploadedImages.push(await uploadImageToCloudinary(file, 'banners'));
        } catch (err) {
          console.warn('Imagen descartada del carrusel:', err.message || err);
          invalidFiles.push(`${file.name}: ${err.message || 'error de carga'}`);
        }
      }

      if (uploadedImages.length) {
        const previousBannerImages = [...(window.AppState.dayBannerCustomImages || [])];
        window.AppState.dayBannerCustomImages = uploadedImages.slice(0, 6);
        localStorage.setItem('aura_day_banner_custom_images', JSON.stringify(uploadedImages.slice(0, 6)));
        await setDoc(doc(db, 'catalogConfig', 'storefront'), { dayBannerCustomImages: uploadedImages.slice(0, 6), dayBannerSelection: window.AppState.dayBannerSelection || [], assetVersion: Date.now(), updatedAt: new Date().toISOString() }, { merge: true });
      }

      if (invalidFiles.length) {
        showAdminToast(`Se guardaron ${uploadedImages.length} imágenes del carrusel. Se ignoraron: ${invalidFiles.join(', ')}`, 'warning');
      }
    }

    setAdminSettingsDirty(false);
    showAdminToast('Ajustes guardados correctamente.', 'success');
  } catch (err) {
    console.error('Error al guardar ajustes:', err);
  showAdminToast(`Ocurrió un error al guardar los ajustes: ${err?.message || 'error de Firebase.'}`, 'error');
  } finally {
    if (saveBtn) {
      saveBtn.dataset.busy = 'false';
    saveBtn.disabled = false;
      saveBtn.innerText = 'Guardar Cambios';
    }
    customBannerInputs.forEach(input => {
      if (input) input.value = '';
    });
  }
};

window.toggleCartDrawer = function(show) {
  const drawer = document.getElementById('cartDrawer');
  if (!drawer) return;
  if (show) {
    drawer.classList.remove('hidden');
    drawer.classList.add('flex');
    renderCartDrawerItems();
  } else {
    drawer.classList.add('hidden');
    drawer.classList.remove('flex');
  }
};

function renderBrandAdminPreview() {
  const input = document.getElementById('settingBrandLogos'); const preview = document.getElementById('brandLogoAdminPreview');
  if (!input || !preview) return;
  const configured = input.value.split(/\r?\n/).map(line => { const [name = '', logo = ''] = line.split('|'); return { name: name.trim(), logo: logo.trim() }; }).filter(item => item.name);
  const productBrands = [...new Set((window.AppState.products || []).map(item => String(item.brand || '').trim()).filter(Boolean))];
  const excluded = window.AppState.brandBannerExcluded || [];
  const brands = [...configured, ...productBrands.filter(name => !configured.some(item => item.name.toLocaleLowerCase('es') === name.toLocaleLowerCase('es'))).map(name => ({ name, logo: '' }))].filter(item => !excluded.some(name => name.toLocaleLowerCase('es') === item.name.toLocaleLowerCase('es'))).sort((a, b) => a.name.localeCompare(b.name, 'es'));
  preview.replaceChildren(...brands.map(item => {
    const card = document.createElement('div'); card.className = 'rounded-xl border bg-white p-3 text-center shadow-sm transition hover:-translate-y-0.5 hover:border-brand-400 hover:shadow-md';
    const editButton = document.createElement('button'); editButton.type = 'button'; editButton.className = 'block w-full'; editButton.setAttribute('aria-label', `Editar ${item.name}`);
    const icon = document.createElement('div'); icon.className = 'mx-auto mb-0.5 flex h-20 w-full items-center justify-center overflow-hidden rounded-xl border-2 border-brand-100 bg-white';
    const safeLogo = isValidImageUrl(item.logo) ? cacheBustAssetUrl(item.logo) : '';
    if (safeLogo) { const image = document.createElement('img'); image.src = safeLogo; image.alt = item.name; image.className = 'h-full w-full object-cover'; icon.appendChild(image); } else { icon.innerHTML = '<i class="fa-solid fa-camera text-xl text-brand-500"></i>'; }
    editButton.appendChild(icon);
    const hint = document.createElement('p'); hint.className = 'mt-1 text-[10px] text-brand-600'; hint.textContent = item.logo ? 'Cambiar fotografía' : 'Agregar fotografía'; editButton.appendChild(hint);
    editButton.addEventListener('click', () => window.openBrandEditor(item.name));
    card.appendChild(editButton);
    const selection = window.AppState.brandCarouselSelection;
    const visible = !Array.isArray(selection) || selection.some(value => value.toLocaleLowerCase('es') === item.name.toLocaleLowerCase('es'));
    const controls = document.createElement('div'); controls.className = 'mt-1.5 flex items-center justify-between gap-1';
    const marker = document.createElement('label'); marker.className = 'inline-flex min-w-0 cursor-pointer items-center gap-1 text-[10px] font-semibold text-gray-700';
    const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.checked = visible; checkbox.className = 'h-3.5 w-3.5 accent-brand-600'; checkbox.setAttribute('aria-label', `Mostrar ${item.name} en el banner`);
    checkbox.addEventListener('change', () => window.setBrandBannerVisibility(item.name, checkbox.checked, checkbox));
    const nameLabel = document.createElement('span'); nameLabel.className = 'truncate'; nameLabel.textContent = item.name;
    marker.append(checkbox, nameLabel);
    const removeButton = document.createElement('button'); removeButton.type = 'button'; removeButton.className = 'flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-red-500 hover:bg-red-50 hover:text-red-700'; removeButton.title = `Eliminar ${item.name} del banner`; removeButton.setAttribute('aria-label', removeButton.title); removeButton.innerHTML = lucideIconMarkup('trash-2');
    removeButton.addEventListener('click', () => window.deleteBrandFromBanner(item.name, removeButton));
    controls.append(marker, removeButton);
    card.appendChild(controls);
    return card;
  }));
}

window.setBrandBannerVisibility = async function(name, visible, checkbox) {
  if (!window.adminAccess?.require()) { if (checkbox) checkbox.checked = !visible; return; }
  const input = document.getElementById('settingBrandLogos');
  const entries = (input?.value || '').split(/\r?\n/).map(line => { const [entryName = '', logo = ''] = line.split('|'); return { name: entryName.trim(), logo: logo.trim() }; }).filter(item => item.name);
  if (!entries.some(item => item.name.toLocaleLowerCase('es') === name.toLocaleLowerCase('es'))) entries.push({ name, logo: '' });
  const configured = entries.map(item => item.name);
  const productBrands = (window.AppState.products || []).map(item => String(item.brand || '').trim()).filter(Boolean);
  const allBrands = [...new Set([...configured, ...productBrands])];
  const current = Array.isArray(window.AppState.brandCarouselSelection) ? window.AppState.brandCarouselSelection : allBrands;
  const next = current.filter(value => value.toLocaleLowerCase('es') !== name.toLocaleLowerCase('es'));
  if (visible) next.push(name);
  if (checkbox) checkbox.disabled = true;
  try {
    await setDoc(doc(db, 'catalogConfig', 'storefront'), { brandLogos: entries, brandCarouselSelection: next, updatedAt: new Date().toISOString() }, { merge: true });
    if (input) input.value = entries.map(item => `${item.name} | ${item.logo || ''}`).join('\n');
    window.AppState.brandLogos = entries;
    window.AppState.brandCarouselSelection = next;
    localStorage.setItem('aura_brand_logos', JSON.stringify(entries));
    localStorage.setItem('aura_brand_carousel_selection', JSON.stringify(next));
    if (typeof renderBrandMarquee === 'function') renderBrandMarquee();
  } catch (error) {
    console.error('No se pudo cambiar la visibilidad de la marca:', error);
    if (checkbox) checkbox.checked = !visible;
    showAdminToast('No se pudo actualizar el banner. Inténtalo nuevamente.', 'error');
  } finally {
    if (checkbox) checkbox.disabled = false;
  }
};

window.openBrandEditor = function(name = '') {
  window.__brandEditorPhotoRemovedName = '';
  const entries = (document.getElementById('settingBrandLogos')?.value || '').split(/\r?\n/).map(line => { const [entryName = '', logo = ''] = line.split('|'); return { name: entryName.trim(), logo: logo.trim() }; });
  const entry = entries.find(item => item.name.toLocaleLowerCase('es') === String(name).toLocaleLowerCase('es')) || { name, logo: '' };
  const nameInput = document.getElementById('brandEditorName');
  nameInput.value = entry.name || '';
  nameInput.dataset.originalName = entry.name || '';
  document.getElementById('brandEditorLogoUrl').value = entry.logo || '';
  document.getElementById('brandEditorLogoFile').value = '';
  const logoUrlInput = document.getElementById('brandEditorLogoUrl');
  const logoFileInput = document.getElementById('brandEditorLogoFile');
  if (typeof window.__brandEditorUrlListener === 'function') logoUrlInput?.removeEventListener('input', window.__brandEditorUrlListener);
  if (typeof window.__brandEditorFileListener === 'function') logoFileInput?.removeEventListener('change', window.__brandEditorFileListener);
  window.__brandEditorUrlListener = () => {
    if (logoUrlInput.value.trim()) window.__brandEditorPhotoRemovedName = '';
  };
  window.__brandEditorFileListener = () => {
    if (logoFileInput.files?.length) window.__brandEditorPhotoRemovedName = '';
  };
  logoUrlInput?.addEventListener('input', window.__brandEditorUrlListener);
  logoFileInput?.addEventListener('change', window.__brandEditorFileListener);
  const deleteButton = document.getElementById('deleteBrandPhotoBtn');
  deleteButton?.classList.toggle('hidden', !entry.logo);
  if (deleteButton) deleteButton.dataset.brandName = entry.name || '';
  const deleteBrandButton = document.getElementById('deleteBrandBtn');
  deleteBrandButton?.classList.toggle('hidden', !entry.name);
  if (deleteBrandButton) deleteBrandButton.dataset.brandName = entry.name || '';
  const panel = document.getElementById('brandEditorPanel'); panel.classList.remove('hidden');
  panel.scrollIntoView({ behavior: 'smooth', block: 'center' });
  setTimeout(() => document.getElementById('brandEditorName')?.focus(), 250);
};

window.closeBrandEditor = function() {
  document.getElementById('brandEditorPanel')?.classList.add('hidden');
};

window.deleteBrandFromBanner = async function(nameOverride = '', triggerButton = null) {
  if (!window.adminAccess?.require()) return;
  const button = triggerButton || document.getElementById('deleteBrandBtn');
  if (!button || button.dataset.busy === 'true') return;
  const name = nameOverride || button.dataset.brandName || document.getElementById('brandEditorName')?.value.trim();
  if (!name || !confirm(`¿Eliminar ${name} de la sección de marcas? El inventario no se modificará.`)) return;
  const input = document.getElementById('settingBrandLogos');
  const entries = input.value.split(/\r?\n/).map(line => { const [entryName = '', logo = ''] = line.split('|'); return { name: entryName.trim(), logo: logo.trim() }; }).filter(item => item.name && item.name.toLocaleLowerCase('es') !== name.toLocaleLowerCase('es'));
  const configuredNames = (document.getElementById('settingBrandLogos')?.value || '').split(/\r?\n/).map(line => line.split('|')[0].trim()).filter(Boolean);
  const inventoryNames = (window.AppState.products || []).map(item => String(item.brand || '').trim()).filter(Boolean);
  const currentSelection = Array.isArray(window.AppState.brandCarouselSelection) ? window.AppState.brandCarouselSelection : [...new Set([...configuredNames, ...inventoryNames])];
  const selection = currentSelection.filter(value => value.toLocaleLowerCase('es') !== name.toLocaleLowerCase('es'));
  const excluded = [...new Set([...(window.AppState.brandBannerExcluded || []), name])];
  const originalContent = button.innerHTML;
  button.dataset.busy = 'true'; button.disabled = true; button.textContent = 'Eliminando...';
  try {
    await setDoc(doc(db, 'catalogConfig', 'storefront'), { brandLogos: entries, brandCarouselSelection: selection, brandBannerExcluded: excluded, updatedAt: new Date().toISOString() }, { merge: true });
    input.value = entries.map(item => `${item.name} | ${item.logo || ''}`).join('\n');
    window.AppState.brandLogos = entries;
    window.AppState.brandCarouselSelection = selection;
    window.AppState.brandBannerExcluded = excluded;
    localStorage.setItem('aura_brand_logos', JSON.stringify(entries));
    localStorage.setItem('aura_brand_carousel_selection', JSON.stringify(selection));
    localStorage.setItem('aura_brand_banner_excluded', JSON.stringify(excluded));
    renderBrandAdminPreview();
    if (typeof renderBrandMarquee === 'function') renderBrandMarquee();
    window.closeBrandEditor();
    showAdminToast(`${name} se eliminó del banner. El inventario permanece intacto.`, 'success');
  } catch (error) {
    console.error('No se pudo eliminar la marca del banner:', error);
    showAdminToast('No se pudo eliminar la marca del banner. Inténtalo nuevamente.', 'error');
  } finally {
    button.dataset.busy = 'false'; button.disabled = false;
    button.innerHTML = originalContent;
  }
};

window.deleteBrandPhoto = async function() {
  if (!window.adminAccess?.require()) return;
  const button = document.getElementById('deleteBrandPhotoBtn');
  if (!button || button.dataset.busy === 'true') return;
  const name = button.dataset.brandName || document.getElementById('brandEditorName')?.value.trim();
  if (!name) return;
  if (!confirm(`¿Eliminar la fotografía de ${name}? También se eliminará de Firebase.`)) return;

  button.dataset.busy = 'true';
  button.disabled = true;
  const originalContent = button.innerHTML;
  button.textContent = 'Eliminando...';
  try {
    const input = document.getElementById('settingBrandLogos');
    const entries = input.value.split(/\r?\n/).map(line => {
      const [entryName = '', entryLogo = ''] = line.split('|');
      return { name: entryName.trim(), logo: entryLogo.trim() };
    }).filter(item => item.name);
    const normalizedName = name.toLocaleLowerCase('es');
    entries.forEach(entry => {
      if (entry.name.toLocaleLowerCase('es') === normalizedName) entry.logo = '';
    });

    const assetVersion = Date.now();
    await setDoc(doc(db, 'catalogConfig', 'storefront'), {
      brandLogos: entries,
      assetVersion,
      updatedAt: new Date().toISOString()
    }, { merge: true });

    input.value = entries.map(item => `${item.name} | ${item.logo || ''}`).join('\n');
    window.AppState.brandLogos = entries;
    localStorage.setItem('aura_brand_logos', JSON.stringify(entries));
    localStorage.setItem('aura_asset_version', String(assetVersion));
    document.getElementById('brandEditorLogoUrl').value = '';
    document.getElementById('brandEditorLogoFile').value = '';
    window.__brandEditorPhotoRemovedName = name;
    button.classList.add('hidden');
    renderBrandAdminPreview();
    if (typeof renderBrandMarquee === 'function') renderBrandMarquee();
    showAdminToast(`La fotografía de ${name} se eliminó de Firebase.`, 'success');
  } catch (error) {
    console.error('No se pudo eliminar la fotografía de la marca:', error);
    showAdminToast('No se pudo eliminar la fotografía de Firebase. Inténtalo nuevamente.', 'error');
  } finally {
    button.dataset.busy = 'false';
    button.disabled = false;
    button.innerHTML = originalContent;
  }
};

window.saveBrandEditor = async function() {
  if (!window.adminAccess?.require()) return;
  const button = document.getElementById('saveBrandEditorBtn');
  if (button.dataset.busy === 'true') return;
  const name = document.getElementById('brandEditorName').value.trim();
  const originalName = document.getElementById('brandEditorName').dataset.originalName || name;
  let logo = document.getElementById('brandEditorLogoUrl').value.trim();
  const file = document.getElementById('brandEditorLogoFile').files?.[0];
  const normalizedName = name.toLocaleLowerCase('es');
  const removedName = String(window.__brandEditorPhotoRemovedName || '').toLocaleLowerCase('es');
  if (removedName === normalizedName && !file) logo = '';
  if (!name) { showAdminToast('Escribe el nombre de la marca.', 'warning'); return; }
  if (file && !file.type.startsWith('image/')) { showAdminToast('Selecciona un archivo de imagen válido.', 'warning'); return; }
  button.dataset.busy = 'true'; button.disabled = true; button.textContent = 'Guardando marca...';
  try {
    if (file) {
      logo = await uploadImageToCloudinary(file, 'brand-logos');
    }
    const input = document.getElementById('settingBrandLogos');
    const entries = input.value.split(/\r?\n/).map(line => { const [entryName = '', entryLogo = ''] = line.split('|'); return { name: entryName.trim(), logo: entryLogo.trim() }; }).filter(item => item.name);
    const normalizedOriginalName = String(originalName || '').toLocaleLowerCase('es');
    for (let index = entries.length - 1; index >= 0; index--) {
      const entryName = entries[index].name.toLocaleLowerCase('es');
      if (entryName === normalizedName || (normalizedOriginalName && entryName === normalizedOriginalName)) entries.splice(index, 1);
    }
    entries.push({ name, logo });
    const productBrands = [...new Set((window.AppState.products || []).map(item => String(item.brand || '').trim()).filter(Boolean))];
    const excludedBeforeSave = window.AppState.brandBannerExcluded || [];
    productBrands.forEach(productBrand => { if (!excludedBeforeSave.some(value => value.toLocaleLowerCase('es') === productBrand.toLocaleLowerCase('es')) && !entries.some(item => item.name.toLocaleLowerCase('es') === productBrand.toLocaleLowerCase('es'))) entries.push({ name: productBrand, logo: '' }); });
    input.value = entries.map(item => `${item.name} | ${item.logo || ''}`).join('\n');
    const allBrands = [...new Set([...entries.map(item => item.name), ...productBrands])];
    const currentSelection = Array.isArray(window.AppState.brandCarouselSelection) ? window.AppState.brandCarouselSelection : allBrands;
    const wasVisible = !originalName || currentSelection.some(value => value.toLocaleLowerCase('es') === originalName.toLocaleLowerCase('es'));
    const nextSelection = currentSelection.filter(value => value.toLocaleLowerCase('es') !== originalName.toLocaleLowerCase('es'));
    if (wasVisible && !nextSelection.some(value => value.toLocaleLowerCase('es') === name.toLocaleLowerCase('es'))) nextSelection.push(name);
    const excluded = (window.AppState.brandBannerExcluded || []).filter(value => value.toLocaleLowerCase('es') !== name.toLocaleLowerCase('es'));
    window.AppState.brandLogos = entries;
    window.AppState.brandCarouselSelection = nextSelection;
    window.AppState.brandBannerExcluded = excluded;
    localStorage.setItem('aura_brand_logos', JSON.stringify(entries));
    localStorage.setItem('aura_brand_carousel_selection', JSON.stringify(nextSelection));
    localStorage.setItem('aura_brand_banner_excluded', JSON.stringify(excluded));
    const assetVersion = Date.now();
    localStorage.setItem('aura_asset_version', String(assetVersion));
    await setDoc(doc(db, 'catalogConfig', 'storefront'), { brandLogos: entries, brandCarouselSelection: nextSelection, brandBannerExcluded: excluded, assetVersion, updatedAt: new Date().toISOString() }, { merge: true });
    window.__brandEditorPhotoRemovedName = '';
    renderBrandAdminPreview(); renderBrandCarouselSelection(); window.closeBrandEditor();
    showAdminToast(`La marca ${name} se guardó correctamente.`, 'success');
  } catch (error) {
    console.error('No se pudo guardar la marca:', error);
    showAdminToast(`No se pudo guardar la marca o subir su imagen: ${error?.message || 'error de Firebase.'}`, 'error');
  } finally {
    button.dataset.busy = 'false'; button.disabled = false; button.textContent = 'Guardar esta marca';
  }
};

function renderBrandCarouselSelection() {
  const container = document.getElementById('brandCarouselSelection');
  if (!container) return;
  const inputBrands = (document.getElementById('settingBrandLogos')?.value || '').split(/\r?\n/).map(line => line.split('|')[0].trim()).filter(Boolean);
  const productBrands = (window.AppState.products || []).map(item => String(item.brand || '').trim()).filter(Boolean);
  const brands = [...new Set([...inputBrands, ...productBrands])].sort((a, b) => a.localeCompare(b, 'es'));
  const selected = window.AppState.brandCarouselSelection;
  container.innerHTML = brands.length ? brands.map(name => `<label class="flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold text-gray-700"><input type="checkbox" data-brand-carousel-name="${escapeHtml(name)}" class="accent-brand-600" ${!Array.isArray(selected) || selected.some(value => value.toLocaleLowerCase('es') === name.toLocaleLowerCase('es')) ? 'checked' : ''}> <span>${escapeHtml(name)}</span></label>`).join('') : '<span class="col-span-full text-xs text-gray-500">Agrega marcas a tus productos para seleccionarlas.</span>';
}

const homeFields = [["heroAuto", "check"], ["heroSeconds", "number"], ["heroArrows", "check"], ["brandEnabled", "check"], ["brandDirection", "direction"], ["brandArrows", "check"], ["arrivals", "check"], ["arrivalsAuto", "check"], ["arrivalsSeconds", "number"], ["arrivalsDirection", "direction"], ["arrivalsArrows", "check"], ["arrivalsLimit", "number"], ["offers", "check"], ["offersAuto", "check"], ["offersSeconds", "number"], ["offersDirection", "direction"], ["offersArrows", "check"], ["offersLimit", "number"]];
let homeLocationRows=[];let homeDesignDirty=false;
const homeEditor=document.getElementById('homeLocationsEditor');
function renderHomeLocationEditor(){
  homeEditor.replaceChildren();homeLocationRows.forEach((row,i)=>{
    const box=document.createElement('fieldset');box.className='cris-location-editor';const legend=document.createElement('legend');legend.textContent='Local '+(i+1);box.append(legend);
    for(const [key,label] of [['name','Nombre'],['address','Dirección'],['hours','Horario'],['maps','Enlace Google Maps'],['whatsapp','Enlace WhatsApp'],['instagram','Instagram'],['facebook','Facebook'],['tiktok','TikTok']]){const l=document.createElement('label');l.textContent=label;const inp=document.createElement('input');inp.type=['name','address','hours'].includes(key)?'text':'url';inp.value=row[key]||'';inp.oninput=()=>{row[key]=inp.value;homeDesignDirty=true;};l.append(inp);box.append(l);}
    const photos=document.createElement('textarea');photos.rows=3;photos.value=(row.photos||[]).join('\n');photos.oninput=()=>{row.photos=photos.value.split(/\r?\n/).filter(Boolean);homeDesignDirty=true;};const pl=document.createElement('label');pl.textContent='URLs HTTPS de fotografías (una por línea)';pl.append(photos);box.append(pl);
    const file=document.createElement('input');file.type='file';file.accept='image/*';file.multiple=true;const fl=document.createElement('label');fl.textContent='Subir fotografías del local';fl.append(file);box.append(fl);
    const upload=document.createElement('button');upload.type='button';upload.className='settings-secondary';upload.textContent='Añadir fotos (sin borrar anteriores)';upload.onclick=async()=>{if(!window.adminAccess?.require())return;upload.disabled=true;try{for(const f of [...file.files].slice(0,Math.max(0,12-(row.photos||[]).length))){const url=await uploadImageToCloudinary(f,'banners');row.photos=[...(row.photos||[]),url];homeDesignDirty=true;photos.value=row.photos.join('\n');}file.value='';document.getElementById('homeSaveStatus').textContent='Fotos añadidas; guarda la configuración.';}catch(e){document.getElementById('homeSaveStatus').textContent='No se pudo completar la carga: '+e.message;}finally{upload.disabled=false;}};box.append(upload);
    const remove=document.createElement('button');remove.type='button';remove.className='settings-secondary';remove.textContent='Quitar local de la página (conservar fotos)';remove.onclick=()=>{homeLocationRows.splice(i,1);homeDesignDirty=true;renderHomeLocationEditor();};box.append(remove);homeEditor.append(box);
  });
}
function loadHomeDesign(data){if(homeDesignDirty)return;const c=CrisHome.settings(data);for(const [k,t] of homeFields){const el=document.getElementById('home_'+k);if(t==='check')el.checked=c[k];else el.value=c[k];}homeLocationRows=c.locations;renderHomeLocationEditor();}
loadHomeDesign({});
for(const [k] of homeFields)document.getElementById('home_'+k).addEventListener('input',()=>{homeDesignDirty=true;});
document.getElementById('homeAddLocation').onclick=()=>{if(homeLocationRows.length>=12)return;homeLocationRows.push({name:'',photos:[]});homeDesignDirty=true;renderHomeLocationEditor();};
document.getElementById('homeSaveDesign').onclick=async()=>{if(!window.adminAccess?.require())return;const btn=document.getElementById('homeSaveDesign'),status=document.getElementById('homeSaveStatus');btn.disabled=true;try{const value={locations:homeLocationRows};for(const [k,t] of homeFields){const el=document.getElementById('home_'+k);value[k]=t==='check'?el.checked:t==='textarea'?el.value.split(/\r?\n/):el.value;}const normalized=CrisHome.settings(value);await setDoc(doc(db,'catalogConfig','storefront'),{homeDesign:normalized},{merge:true});homeDesignDirty=false;loadHomeDesign(normalized);status.textContent='Configuración guardada.';}catch(e){status.textContent='No se pudo guardar: '+e.message;}finally{btn.disabled=false;}};
let heroPhotoDraft=[],heroPhotoDirty=false;
function renderHeroPhotoEditor(){const root=document.getElementById('heroPhotoEditor');root.replaceChildren();heroPhotoDraft.forEach((url,i)=>{const row=document.createElement('div');row.className='cris-hero-photo-row';const img=document.createElement('img');img.src=url;img.alt='Fotografía '+(i+1);row.append(img);for(const [label,dir] of [['Subir',-1],['Bajar',1],['Quitar de la vista',0]]){const b=document.createElement('button');b.type='button';b.className='settings-secondary';b.textContent=label;b.disabled=dir!==0&&(i+dir<0||i+dir>=heroPhotoDraft.length);b.onclick=()=>{if(dir===0)heroPhotoDraft.splice(i,1);else [heroPhotoDraft[i],heroPhotoDraft[i+dir]]=[heroPhotoDraft[i+dir],heroPhotoDraft[i]];heroPhotoDirty=true;renderHeroPhotoEditor();};row.append(b);}root.append(row);});if(heroPhotoDirty){const status=document.getElementById('heroPhotoStatus');status.textContent='Cambios del banner sin guardar: pulsa «Guardar orden y selección» para verlos en la tienda.';status.dataset.pending='true';}}
function loadHeroPhotoEditor(images){if(heroPhotoDirty)return;heroPhotoDraft=(Array.isArray(images)?images:[]).map(CrisHome.url).filter(Boolean).slice(0,6);renderHeroPhotoEditor();}
document.getElementById('heroPhotoUpload').onclick=async()=>{if(!window.adminAccess?.require())return;const b=document.getElementById('heroPhotoUpload'),input=document.getElementById('heroPhotoFiles'),status=document.getElementById('heroPhotoStatus');b.disabled=true;try{for(const file of [...input.files].slice(0,Math.max(0,6-heroPhotoDraft.length))){const url=await uploadImageToCloudinary(file,'banners');if(!heroPhotoDraft.includes(url))heroPhotoDraft.push(url);heroPhotoDirty=true;renderHeroPhotoEditor();}input.value='';status.textContent='Fotos añadidas, pero aún NO se ven en la tienda: pulsa «Guardar orden y selección».';status.dataset.pending='true';}catch(e){status.textContent='Error al cargar: '+e.message;}finally{b.disabled=false;}};
// Guarda en Firebase las fotos del banner que muestra la tienda (sin repetidas, máximo 6).
window.saveHeroPhotoDraft=async()=>{
  const images=[...new Set(heroPhotoDraft)].slice(0,6);
  await setDoc(doc(db,'catalogConfig','storefront'),{dayBannerCustomImages:images,assetVersion:Date.now(),updatedAt:new Date().toISOString()},{merge:true});
  heroPhotoDraft=images;heroPhotoDirty=false;window.AppState.dayBannerCustomImages=[...images];
  localStorage.setItem('aura_day_banner_custom_images',JSON.stringify(images));
  const status=document.getElementById('heroPhotoStatus');status.textContent='Banner guardado: ya se ve en la tienda. Los archivos originales se conservan.';delete status.dataset.pending;
  renderHeroPhotoEditor();
};
window.hasPendingHeroPhotos=()=>heroPhotoDirty;
document.getElementById('heroPhotoSave').onclick=async()=>{if(!window.adminAccess?.require())return;const b=document.getElementById('heroPhotoSave'),status=document.getElementById('heroPhotoStatus');b.disabled=true;try{await window.saveHeroPhotoDraft();}catch(e){status.textContent='Error al guardar: '+e.message;}finally{b.disabled=false;}};
function subscribeAdminStorefrontSettings() {
  return subscribeRealtimeListener('storefront-settings', doc(db, 'catalogConfig', 'storefront'), snapshot => {
    if (!snapshot.exists()) return;
    const data = snapshot.data() || {};
    loadHomeDesign(data.homeDesign);
    loadHeroPhotoEditor(data.dayBannerCustomImages);
    if (data.assetVersion !== undefined && Number.isFinite(Number(data.assetVersion))) {
      localStorage.setItem('aura_asset_version', String(data.assetVersion));
    }
    window.AppState.whatsappPhone = STORE_WHATSAPP_PHONE;
    const whatsappInput = document.getElementById('settingWhatsappNumber');
    if (whatsappInput) whatsappInput.value = STORE_WHATSAPP_PHONE;
    if (data.socialLinks && typeof data.socialLinks === 'object') {
      window.AppState.socialLinks = data.socialLinks;
      updateSocialLinks();
    }
    if (data.footer && typeof data.footer === 'object') {
      const footer = { ...data.footer };
      const legacyDescription = 'Descubre Cris Cosmetics y Cris Accesorios en El Coca. Visítanos en la Av. 9 de Octubre y Miguel Gamboa. Ofrecemos gran variedad de maquillaje, skincare, accesorios y productos de cuidado capilar de alta calidad.';
      if (footer.description === legacyDescription) footer.description = 'Descubre Cris Cosmetics y Cris Accesorios. Ofrecemos gran variedad de maquillaje, skincare, accesorios y productos de cuidado capilar de alta calidad.';
      window.AppState.footer = { ...window.AppState.footer, ...footer };
      const fields = { settingFooterDescription: 'description', settingFooterLocation: 'location', settingFooterPhone: 'phone', settingBusinessHours: 'businessHours' };
      Object.entries(fields).forEach(([id, key]) => {
        const input = document.getElementById(id);
        if (input && document.activeElement !== input) input.value = String(data.footer[key] || '');
      });
    }
    const logos = Array.isArray(data.brandLogos) ? data.brandLogos.map(item => ({ name: String(item?.name || '').trim(), logo: String(item?.logo || '').trim() })).filter(item => item.name) : [];
    const selection = Array.isArray(data.brandCarouselSelection) ? data.brandCarouselSelection.map(String) : null;
    const excluded = Array.isArray(data.brandBannerExcluded) ? data.brandBannerExcluded.map(String) : [];
    const logoField = document.getElementById('settingBrandLogos');
    if (logoField) logoField.value = logos.map(item => `${item.name} | ${item.logo}`).join('\n');
    window.AppState.brandCarouselSelection = selection;
    window.AppState.brandBannerExcluded = excluded;
    if (data.logoUrl !== undefined) { window.AppState.logoUrl = String(data.logoUrl || ''); localStorage.setItem('aura_brand_logo', window.AppState.logoUrl); updateLogoUI(window.AppState.logoUrl); const logoUrlField = document.getElementById('settingLogoUrl'); if (logoUrlField) logoUrlField.value = window.AppState.logoUrl; }
    if (Array.isArray(data.dayBannerSelection)) window.AppState.dayBannerSelection = data.dayBannerSelection.map(String);
    if (Array.isArray(data.dayBannerCustomImages)) window.AppState.dayBannerCustomImages = data.dayBannerCustomImages.filter(Boolean).slice(0, 6);
    localStorage.setItem('aura_day_banner', JSON.stringify(window.AppState.dayBannerSelection || []));
    localStorage.setItem('aura_day_banner_custom_images', JSON.stringify(window.AppState.dayBannerCustomImages || []));
    localStorage.setItem('aura_brand_logos', JSON.stringify(logos));
    localStorage.setItem('aura_brand_carousel_selection', JSON.stringify(selection));
    localStorage.setItem('aura_brand_banner_excluded', JSON.stringify(excluded));
    if (data.brandMarqueeSpeed !== undefined) {
      const speed = Math.min(120, Math.max(5, Number(data.brandMarqueeSpeed) || 90));
      window.AppState.brandMarqueeSpeed = speed;
      localStorage.setItem('aura_brand_marquee_speed', String(speed));
      const speedField = document.getElementById('settingBrandMarqueeSpeed'); if (speedField) speedField.value = String(speed);
    }
    if (data.brandMarqueeAutoplay !== undefined) {
      const autoplay = data.brandMarqueeAutoplay !== false;
      window.AppState.brandMarqueeAutoplay = autoplay;
      localStorage.setItem('aura_brand_marquee_autoplay', autoplay ? '1' : '0');
      const autoplayField = document.getElementById('settingBrandMarqueeAutoplay'); if (autoplayField) autoplayField.checked = autoplay;
    }
    const categoryLogos = data.categoryLogos && typeof data.categoryLogos === 'object' && !Array.isArray(data.categoryLogos)
      ? Object.fromEntries(Object.entries(data.categoryLogos).filter(([k, v]) => k && typeof v === 'string' && isValidImageUrl(v)).map(([k, v]) => [String(k), v.trim()]))
      : {};
    window.AppState.categoryLogos = categoryLogos;
    window.AppState.categoryOrder = Array.isArray(data.categoryOrder)
      ? data.categoryOrder.map(k => String(k || '').trim()).filter(Boolean)
      : [];
    renderBrandAdminPreview();
    renderBrandCarouselSelection();
    populateDayBannerSelector();
    renderCategoryLogosAdmin();
  }, error => console.warn('No se pudo sincronizar la configuración de marcas:', error));
}

function bindProductFormFamilyControls() {
  const familySelect = document.getElementById('formProdFamily');
  const addFamilyBtn = document.querySelector('[data-action="add-family"]');
  const addSubfamilyBtn = document.querySelector('[data-action="add-subfamily"]');

  if (familySelect && !familySelect.dataset.boundFamilyListener) {
    familySelect.addEventListener('change', () => {
      updateFormSubfamilies();
    });
    familySelect.dataset.boundFamilyListener = 'true';
  }

  if (addFamilyBtn && !addFamilyBtn.dataset.boundAddFamily) {
    addFamilyBtn.addEventListener('click', () => {
      addFamilyFromProductForm();
    });
    addFamilyBtn.dataset.boundAddFamily = 'true';
  }

  if (addSubfamilyBtn && !addSubfamilyBtn.dataset.boundAddSubfamily) {
    addSubfamilyBtn.addEventListener('click', async () => {
      const family = document.getElementById('formProdFamily')?.value || 'Cosméticos';
      const nextName = await askForTextInput({
        title: 'Nueva subfamilia',
        message: `Escribe el nombre de la nueva subfamilia para ${family}.`,
        defaultValue: '',
        placeholder: 'Ej: Bases premium'
      });

      if (nextName === null) return;

      const value = normalizeSubfamilyValue(nextName);
      if (!value) {
        showAdminToast('La subfamilia no puede estar vacía.', 'warning');
        return;
      }

      if (!window.AppState.subfamilies[family]) {
        window.AppState.subfamilies[family] = [];
      }

      const exists = (window.AppState.subfamilies[family] || []).some((item) => normalizeSubfamilyValue(item) === value);
      if (exists) {
        showAdminToast('Esa subfamilia ya existe para esta familia.', 'warning');
        return;
      }

      try {
        window.AppState.subfamilies[family] = [...new Set([...(window.AppState.subfamilies[family] || []), value].map(normalizeSubfamilyValue).filter(Boolean))];
        persistSubfamilies();
        await saveSubfamiliesToFirebase();
        syncSubfamiliesFromProducts();
        updateInventorySubfamilyOptions();
        updateFormSubfamilies();
        showAdminToast('Subfamilia agregada correctamente.', 'success');
      } catch (err) {
        console.error('Error al insertar la subfamilia:', err);
        showAdminToast('No se pudo agregar la subfamilia.', 'error');
      }
    });
    addSubfamilyBtn.dataset.boundAddSubfamily = 'true';
  }
}

document.addEventListener('DOMContentLoaded', () => {
  window.productVariantEditor = window.createProductVariantEditor?.({ checkboxId: 'formProdVariantsEnabled', listId: 'formProdVariantsList', addButtonId: 'addProductVariantBtn' });
  document.querySelector('[data-admin-nav="dashboard"]')?.classList.add('is-active');
  document.querySelectorAll('[data-admin-submenu-toggle]').forEach(button => button.addEventListener('click', () => {
    const section = button.dataset.adminSubmenuToggle;
    // El encabezado del grupo despliega o recoge sus opciones; cada opción abre su vista.
    toggleAdminSubmenu(section);
  }));
  document.getElementById('adminView')?.addEventListener('click', event => {
    const item = event.target.closest('[data-admin-go]');
    if (item) window.openAdminView(item.dataset.adminGo, item.dataset.adminTarget || '', item.dataset.adminFilter);
  });
  // adminSidebarLogoutBtn ya cierra la sesión desde admin-access.js; no se duplica el evento.
  document.getElementById('adminSidebarToggle')?.addEventListener('click', toggleAdminSidebar);
  document.getElementById('adminSidebarBackdrop')?.addEventListener('click', closeAdminSidebar);
  // Al pasar a escritorio el menú queda fijo: retirar el estado deslizable y la capa oscura.
  const desktopSidebarQuery = window.matchMedia('(min-width: 1024px)');
  const syncSidebarMode = () => { if (desktopSidebarQuery.matches) closeAdminSidebar(); };
  desktopSidebarQuery.addEventListener?.('change', syncSidebarMode);
  syncSidebarMode();
  document.getElementById('adminSidebar')?.addEventListener('click', event => {
    const action = event.target.closest('button, a');
    if (action && !action.hasAttribute('data-admin-submenu-toggle')) closeAdminSidebar();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeAdminSidebar();
  });
  updateAdminSidebarIdentity();
  if (window.AppState.logoUrl) {
    updateLogoUI(window.AppState.logoUrl);
    const urlInput = document.getElementById('settingLogoUrl');
    if (urlInput) urlInput.value = window.AppState.logoUrl;
  }

  updateSocialLinks();
  try {
    const footer = { description: '', location: '', phone: '', businessHours: '', aboutUrl: './nosotros.html', contactUrl: './contacto.html', privacyUrl: './politicas.html', ...JSON.parse(localStorage.getItem('aura_footer') || '{}') };
    const legacyDescription = 'Descubre Cris Cosmetics y Cris Accesorios en El Coca. Visítanos en la Av. 9 de Octubre y Miguel Gamboa. Ofrecemos gran variedad de maquillaje, skincare, accesorios y productos de cuidado capilar de alta calidad.';
    if (footer.description === legacyDescription) footer.description = 'Descubre Cris Cosmetics y Cris Accesorios. Ofrecemos gran variedad de maquillaje, skincare, accesorios y productos de cuidado capilar de alta calidad.';
    const fields = { settingFooterDescription:'description', settingFooterLocation:'location', settingFooterPhone:'phone', settingBusinessHours:'businessHours', settingFooterAboutUrl:'aboutUrl', settingFooterContactUrl:'contactUrl', settingFooterPrivacyUrl:'privacyUrl' };
    Object.entries(fields).forEach(([id,key]) => { const el = document.getElementById(id); if (el) el.value = footer[key] || ''; });
    const defaultLogos = [];
    const storedLogos = localStorage.getItem('aura_brand_logos');
    const logos = storedLogos ? JSON.parse(storedLogos) : defaultLogos;
    const logoField = document.getElementById('settingBrandLogos'); if (logoField && Array.isArray(logos)) logoField.value = logos.map(item => `${item.name} | ${item.logo || ''}`).join('\n');
    const speedField = document.getElementById('settingBrandMarqueeSpeed'); if (speedField) speedField.value = String(window.AppState.brandMarqueeSpeed || 90);
    const autoplayField = document.getElementById('settingBrandMarqueeAutoplay'); if (autoplayField) autoplayField.checked = window.AppState.brandMarqueeAutoplay !== false;
    logoField?.addEventListener('input', renderBrandAdminPreview);
    logoField?.addEventListener('input', renderBrandCarouselSelection);
    renderBrandAdminPreview();
    renderBrandCarouselSelection();
  } catch (err) { console.warn('No se pudo cargar la configuración del pie de página:', err); }
  bindProductFormFamilyControls();
  subscribeAdminStorefrontSettings();
  // Plan Spark: el catálogo completo solo se lee cuando el administrador ya está verificado.
  if (window.adminAccess?.authenticated) subscribeProductsRealtime();
  document.addEventListener('cris:admin-unlocked', () => subscribeProductsRealtime());
  renderSubfamilyPills();
  renderSubfamilyManager();
  updateCartBadge();
  updateFormSubfamilies();
  updateCheckoutButton();

  const adminView = document.getElementById('adminView');
  if (adminView && window.adminAccess.authenticated) adminView.classList.remove('hidden');

  const searchInput = document.getElementById('searchInput');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      window.AppState.searchQuery = e.target.value;
      renderCatalog();
    });

    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        window.AppState.searchQuery = e.target.value.trim();
        renderCatalog();
      }
    });
  }

  const cartBtn = document.getElementById('cartBtn');
  if (cartBtn) {
    cartBtn.addEventListener('click', () => toggleCartDrawer(true));
  }

  const orderPolicyCheckbox = document.getElementById('orderPolicyCheckbox');
  if (orderPolicyCheckbox) {
    orderPolicyCheckbox.addEventListener('change', updateCheckoutButton);
  }

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeProductImageViewer();
      closeProductModal();
    }
  });
});

// ==================== LOGOS DE CATEGORÍAS (EXPLORA POR CATEGORÍA) ====================
function collectAdminCategories() {
  const map = new Map();
  const products = Array.isArray(window.AppState.products) ? window.AppState.products : [];
  for (const product of products) {
    const family = String(product.family || '').trim();
    const subfamily = String(product.subfamily || '').trim();
    if (!family || !subfamily) continue;
    const key = `${normalizeSearchValue(family)}|${normalizeSearchValue(subfamily)}`;
    if (!map.has(key)) {
      const photos = typeof getProductImages === 'function' ? getProductImages(product) : (Array.isArray(product.images) ? product.images : []);
      map.set(key, { key, family, label: typeof CrisHome?.category === 'function' ? CrisHome.category(subfamily) : subfamily, autoLogo: photos[0] || '' });
    } else if (!map.get(key).autoLogo) {
      const photos = typeof getProductImages === 'function' ? getProductImages(product) : (Array.isArray(product.images) ? product.images : []);
      if (photos[0]) map.get(key).autoLogo = photos[0];
    }
  }
  const familiesMap = window.AppState.subfamilies && typeof window.AppState.subfamilies === 'object' ? window.AppState.subfamilies : {};
  for (const [family, list] of Object.entries(familiesMap)) {
    if (!Array.isArray(list)) continue;
    for (const sub of list) {
      const label = typeof CrisHome?.category === 'function' ? CrisHome.category(sub) : String(sub || '').trim();
      if (!label) continue;
      const key = `${normalizeSearchValue(family)}|${normalizeSearchValue(label)}`;
      if (!map.has(key)) map.set(key, { key, family, label, autoLogo: '' });
    }
  }
  const order = Array.isArray(window.AppState.categoryOrder) ? window.AppState.categoryOrder : [];
  const orderIndex = new Map(order.map((k, idx) => [k, idx]));
  return [...map.values()].sort((a, b) => {
    const ia = orderIndex.has(a.key) ? orderIndex.get(a.key) : Number.POSITIVE_INFINITY;
    const ib = orderIndex.has(b.key) ? orderIndex.get(b.key) : Number.POSITIVE_INFINITY;
    if (ia !== ib) return ia - ib;
    return a.family.localeCompare(b.family, 'es') || a.label.localeCompare(b.label, 'es');
  });
}

async function persistCategoryLogos(nextMap, statusMessage) {
  if (!window.adminAccess?.require()) return;
  const status = document.getElementById('categoryLogoAdminStatus');
  if (status) status.textContent = 'Guardando cambios de categoría…';
  await setDoc(doc(db, 'catalogConfig', 'storefront'), {
    categoryLogos: nextMap,
    assetVersion: Date.now()
  }, { merge: true });
  window.AppState.categoryLogos = { ...nextMap };
  renderCategoryLogosAdmin();
  if (status) status.textContent = statusMessage || 'Logo de categoría actualizado en la tienda.';
  if (statusMessage) showAdminToast(statusMessage, 'success');
}

async function moveAdminCategoryOrder(itemKey, delta, scopedCategories) {
  if (!window.adminAccess?.require()) return;
  const list = Array.isArray(scopedCategories) ? scopedCategories : collectAdminCategories();
  const idx = list.findIndex(item => item.key === itemKey);
  const targetIdx = idx + delta;
  if (idx < 0 || targetIdx < 0 || targetIdx >= list.length) return;

  const fullList = collectAdminCategories().map(item => item.key);
  const posA = fullList.indexOf(list[idx].key);
  const posB = fullList.indexOf(list[targetIdx].key);
  if (posA < 0 || posB < 0) return;
  [fullList[posA], fullList[posB]] = [fullList[posB], fullList[posA]];

  try {
    await setDoc(doc(db, 'catalogConfig', 'storefront'), {
      categoryOrder: fullList,
      assetVersion: Date.now()
    }, { merge: true });
    window.AppState.categoryOrder = fullList;
    renderCategoryLogosAdmin();
    showAdminToast('Orden de categorías actualizado.', 'success');
  } catch (error) {
    console.error('No se pudo actualizar el orden de categorías:', error);
    showAdminToast('No se pudo guardar el orden de categorías.', 'error');
  }
}

async function renameAdminCategory(item) {
  if (!window.adminAccess?.require()) return;
  const entered = await window.showCustomInputModal({
    title: 'Renombrar categoría',
    message: `Escribe el nuevo nombre para «${item.label}» (${item.family}). Se actualizarán todos sus productos.`,
    defaultValue: item.label,
    confirmLabel: 'Renombrar'
  });
  if (entered === null) return;
  const nextLabel = entered.trim().replace(/\s+/g, ' ');
  if (!nextLabel) { showAdminToast('El nombre de la categoría no puede estar vacío.', 'warning'); return; }
  if (nextLabel === item.label) return;

  const oldKey = item.key;
  const newKey = `${normalizeSearchValue(item.family)}|${normalizeSearchValue(nextLabel)}`;
  const matchingProducts = (window.AppState.products || []).filter(p =>
    normalizeSearchValue(p.family) === normalizeSearchValue(item.family) &&
    normalizeSearchValue(typeof CrisHome?.category === 'function' ? CrisHome.category(p.subfamily) : p.subfamily) === normalizeSearchValue(item.label)
  );
  const status = document.getElementById('categoryLogoAdminStatus');
  if (status) status.textContent = `Renombrando «${item.label}» a «${nextLabel}»…`;

  try {
    for (let i = 0; i < matchingProducts.length; i += 400) {
      const batch = writeBatch(db);
      matchingProducts.slice(i, i + 400).forEach(p => batch.update(doc(db, 'products', p.id), { subfamily: nextLabel }));
      await batch.commit();
    }

    const nextSubfamilies = { ...(window.AppState.subfamilies || {}) };
    if (Array.isArray(nextSubfamilies[item.family])) {
      const replaced = nextSubfamilies[item.family].map(sub =>
        normalizeSearchValue(sub) === normalizeSearchValue(item.label) ? nextLabel : sub
      );
      nextSubfamilies[item.family] = [...new Set(replaced)];
    }

    const nextLogos = { ...(window.AppState.categoryLogos || {}) };
    if (nextLogos[oldKey] && !nextLogos[newKey]) nextLogos[newKey] = nextLogos[oldKey];
    if (oldKey !== newKey) delete nextLogos[oldKey];

    const nextOrder = (Array.isArray(window.AppState.categoryOrder) ? window.AppState.categoryOrder : [])
      .map(k => (k === oldKey ? newKey : k));

    await setDoc(doc(db, 'catalogConfig', 'storefront'), {
      subfamilies: nextSubfamilies,
      categoryLogos: nextLogos,
      categoryOrder: [...new Set(nextOrder)],
      assetVersion: Date.now()
    }, { merge: true });

    window.AppState.subfamilies = nextSubfamilies;
    window.AppState.categoryLogos = nextLogos;
    window.AppState.categoryOrder = [...new Set(nextOrder)];
    await loadProducts();
    updateInventorySubfamilyOptions();
    updateFormSubfamilies();
    renderCategoryLogosAdmin();
    const msg = `Categoría «${item.label}» renombrada a «${nextLabel}» (${matchingProducts.length} productos actualizados).`;
    if (status) status.textContent = msg;
    showAdminToast(msg, 'success');
  } catch (error) {
    console.error('Error al renombrar categoría:', error);
    const errMsg = `No se pudo renombrar la categoría: ${error?.message || 'error de Firebase.'}`;
    if (status) status.textContent = errMsg;
    showAdminToast(errMsg, 'error');
  }
}

function renderCategoryLogosAdmin() {
  const grid = document.getElementById('categoryLogoAdminGrid');
  if (!grid) return;
  const customMap = window.AppState.categoryLogos && typeof window.AppState.categoryLogos === 'object' ? window.AppState.categoryLogos : {};
  const allCategories = collectAdminCategories();
  const familySelect = document.getElementById('categoryLogoFamilyFilter');
  const searchInput = document.getElementById('categoryLogoSearchInput');
  if (familySelect) {
    const previous = familySelect.value || 'all';
    const families = [...new Set(allCategories.map(item => item.family))].sort((a, b) => a.localeCompare(b, 'es'));
    familySelect.replaceChildren(
      new Option('Todas las familias', 'all'),
      ...families.map(f => new Option(f, f))
    );
    familySelect.value = families.includes(previous) ? previous : 'all';
    if (!familySelect.dataset.bound) {
      familySelect.dataset.bound = 'true';
      familySelect.addEventListener('change', renderCategoryLogosAdmin);
    }
  }
  if (searchInput && !searchInput.dataset.bound) {
    searchInput.dataset.bound = 'true';
    searchInput.addEventListener('input', renderCategoryLogosAdmin);
  }
  const chosenFamily = familySelect?.value || 'all';
  const query = normalizeSearchValue(searchInput?.value || '');
  const categories = allCategories.filter(item => {
    if (chosenFamily !== 'all' && item.family !== chosenFamily) return false;
    if (query && !normalizeSearchValue(`${item.label} ${item.family}`).includes(query)) return false;
    return true;
  });
  if (!categories.length) {
    grid.innerHTML = '<p class="text-xs text-gray-500 col-span-full">No se encontraron categorías con ese filtro.</p>';
    return;
  }
  grid.replaceChildren(...categories.map((item, idx) => {
    const customUrl = isValidImageUrl(customMap[item.key]) ? customMap[item.key] : '';
    const autoLogoUri = getCategoryAutoLogoUri(item.label, item.family);
    const card = document.createElement('div');
    card.className = 'cris-cat-admin-card';

    const top = document.createElement('div');
    top.className = 'cris-cat-admin-top';
    const circle = document.createElement('div');
    circle.className = 'cris-cat-admin-circle';
    const img = document.createElement('img');
    img.src = customUrl ? optimizeCloudinaryImageUrl(customUrl) : autoLogoUri;
    img.alt = item.label;
    img.loading = 'lazy';
    circle.appendChild(img);
    const meta = document.createElement('div');
    meta.className = 'min-w-0 flex-1';
    const title = document.createElement('strong');
    title.className = 'block truncate text-sm font-bold text-gray-900';
    title.textContent = item.label;
    const sub = document.createElement('span');
    sub.className = 'block truncate text-xs text-gray-500';
    sub.textContent = item.family;
    const badge = document.createElement('span');
    badge.className = customUrl ? 'cris-cat-admin-badge is-custom' : 'cris-cat-admin-badge';
    badge.textContent = customUrl ? 'Logo personalizado' : 'Automático (generado)';
    meta.append(title, sub, badge);

    const orderControls = document.createElement('div');
    orderControls.className = 'cris-cat-admin-order';
    const upBtn = document.createElement('button');
    upBtn.type = 'button';
    upBtn.className = 'cris-cat-order-btn';
    upBtn.textContent = '↑';
    upBtn.title = 'Mover hacia arriba';
    upBtn.setAttribute('aria-label', `Mover ${item.label} hacia arriba`);
    upBtn.disabled = idx === 0;
    upBtn.addEventListener('click', () => moveAdminCategoryOrder(item.key, -1, categories));
    const downBtn = document.createElement('button');
    downBtn.type = 'button';
    downBtn.className = 'cris-cat-order-btn';
    downBtn.textContent = '↓';
    downBtn.title = 'Mover hacia abajo';
    downBtn.setAttribute('aria-label', `Mover ${item.label} hacia abajo`);
    downBtn.disabled = idx === categories.length - 1;
    downBtn.addEventListener('click', () => moveAdminCategoryOrder(item.key, 1, categories));
    orderControls.append(upBtn, downBtn);

    top.append(circle, meta, orderControls);

    const actions = document.createElement('div');
    actions.className = 'cris-cat-admin-actions';

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/*';
    fileInput.className = 'hidden';
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (!file || !window.adminAccess?.require()) return;
      const status = document.getElementById('categoryLogoAdminStatus');
      uploadBtn.disabled = true;
      if (status) status.textContent = `Subiendo logo para «${item.label}»…`;
      try {
        const uploadedUrl = await uploadImageToCloudinary(file, 'category-logos');
        const nextMap = { ...(window.AppState.categoryLogos || {}), [item.key]: uploadedUrl };
        await persistCategoryLogos(nextMap, `Logo personalizado guardado para «${item.label}».`);
      } catch (error) {
        const msg = `No se pudo subir el logo: ${error?.message || 'error inesperado'}`;
        if (status) status.textContent = msg;
        showAdminToast(msg, 'error');
      } finally {
        uploadBtn.disabled = false;
      }
    });

    const uploadBtn = document.createElement('button');
    uploadBtn.type = 'button';
    uploadBtn.className = 'cris-cat-admin-btn is-primary';
    uploadBtn.textContent = customUrl ? 'Cambiar logo' : 'Subir logo';
    uploadBtn.addEventListener('click', () => fileInput.click());

    const urlBtn = document.createElement('button');
    urlBtn.type = 'button';
    urlBtn.className = 'cris-cat-admin-btn';
    urlBtn.textContent = 'Pegar URL';
    urlBtn.addEventListener('click', async () => {
      if (!window.adminAccess?.require()) return;
      const entered = await window.showCustomInputModal({
        title: `Enlace del logo para «${item.label}»`,
        message: 'Pega una URL HTTPS válida de la imagen.',
        defaultValue: customUrl || '',
        confirmLabel: 'Guardar logo'
      });
      if (entered === null) return;
      const trimmed = entered.trim();
      if (!trimmed || !isValidImageUrl(trimmed)) {
        showAdminToast('Ingresa una URL HTTPS válida (https://...).', 'warning');
        return;
      }
      try {
        const nextMap = { ...(window.AppState.categoryLogos || {}), [item.key]: trimmed };
        await persistCategoryLogos(nextMap, `Logo actualizado para «${item.label}».`);
      } catch (error) {
        showAdminToast(`No se pudo guardar: ${error?.message || 'error inesperado'}`, 'error');
      }
    });

    const renameBtn = document.createElement('button');
    renameBtn.type = 'button';
    renameBtn.className = 'cris-cat-admin-btn';
    renameBtn.textContent = 'Renombrar';
    renameBtn.addEventListener('click', () => renameAdminCategory(item));

    actions.append(fileInput, uploadBtn, urlBtn, renameBtn);

    if (customUrl) {
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'cris-cat-admin-btn is-reset';
      resetBtn.textContent = 'Usar automático';
      resetBtn.addEventListener('click', async () => {
        if (!window.adminAccess?.require()) return;
        const nextMap = { ...(window.AppState.categoryLogos || {}) };
        delete nextMap[item.key];
        try {
          await persistCategoryLogos(nextMap, `«${item.label}» volvió al logo automático.`);
        } catch (error) {
          showAdminToast(`No se pudo restablecer: ${error?.message || 'error inesperado'}`, 'error');
        }
      });
      actions.appendChild(resetBtn);
    }

    card.append(top, actions);
    return card;
  }));
}
window.renderCategoryLogosAdmin = renderCategoryLogosAdmin;

// Indicador de cambios sin guardar en la pestaña de Configuración
let adminSettingsDirty = false;
function setAdminSettingsDirty(dirty) {
  adminSettingsDirty = Boolean(dirty);
  const badge = document.getElementById('settingsUnsavedBadge');
  const saveBtn = document.getElementById('saveSettingsBtn');
  if (badge) badge.hidden = !adminSettingsDirty;
  if (saveBtn) saveBtn.classList.toggle('has-unsaved', adminSettingsDirty);
}
window.setAdminSettingsDirty = setAdminSettingsDirty;
const watchedSettingsSectionIds = ['settings-brand', 'settings-contact', 'settings-social', 'settings-footer'];
watchedSettingsSectionIds.forEach(sectionId => {
  const section = document.getElementById(sectionId);
  if (!section) return;
  section.addEventListener('input', () => setAdminSettingsDirty(true));
  section.addEventListener('change', () => setAdminSettingsDirty(true));
});
['settingBrandMarqueeSpeed', 'settingBrandMarqueeAutoplay'].forEach(id => {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener('input', () => setAdminSettingsDirty(true));
  el.addEventListener('change', () => setAdminSettingsDirty(true));
});
window.addEventListener('beforeunload', event => {
  if (!adminSettingsDirty) return;
  event.preventDefault();
  event.returnValue = '';
});
