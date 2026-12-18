import { getCatalogImageUrls, suppressSharedProductPhotos } from "./catalog-images.js";
import { normalizeBrandKey, matchesProductSearch, escapeHtml, getDefaultSubfamilies, LUCIDE_ICON_PATHS, lucideIconMarkup, getFamilyLucideIconName, getCategoryAutoLogoUri, sortCatalogProductsStrategically, parseProductPriority, isProductFeatured } from "./catalog-shared.js";
import { isValidImageUrl, isValidCloudinaryImageUrl, optimizeCloudinaryImageUrl, optimizeBrandLogoUrl, cloudinarySizedUrl, cloudinarySrcset } from "./cloudinary-image-storage.js";
import {
  buildWhatsAppUrl as buildConfiguredWhatsAppUrl,
  sanitizePublicWebUrl,
  STORE_WHATSAPP_PHONE,
  validateCustomerName,
  validateCustomerWhatsApp,
  validateCustomerCheckoutData,
  CUSTOMER_NAME_ERROR_MESSAGE,
  CUSTOMER_PHONE_ERROR_MESSAGE
} from "./store-contact.js";
import { firebaseConfig } from "./firebase-config.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js";
import { 
  getFirestore, initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  collection, query, where, getDocFromServer, doc, setDoc, onSnapshot
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";

const app = initializeApp(firebaseConfig);
// Caché local persistente (IndexedDB) solo con datos públicos del catálogo: las visitas
// posteriores muestran el catálogo al instante mientras el servidor confirma los cambios.
// Si el navegador no la admite (modo privado, IndexedDB bloqueado), se usa la memoria.
let db;
try {
  db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
} catch (error) {
  console.warn('[CATALOGO] Caché persistente no disponible; se usa caché en memoria.', error?.code || error);
  db = getFirestore(app);
}
// Lecturas verificables de esta pestaña (documentos entregados por el servidor).
window.crisStorefrontReadStats = { documents: 0, fromCacheSnapshots: 0, serverSnapshots: 0 };
// La tienda pública no carga Firebase Auth: el acceso administrativo vive solo en admin.html.
const realtimeUnsubscribers = new Map();

const DEFAULT_PRODUCT_IMAGE = './product-placeholder.svg';
// Fotografía de Cloudinary al ancho necesario (conjunto fijo de anchos, sin recortes).
// Antes, las URL ya normalizadas con f_auto,q_auto se devolvían a resolución completa.
function fastPhotoUrl(value, size) {
  return typeof value === 'string' ? cloudinarySizedUrl(value, size) : value;
}
// Atributos srcset/sizes para que cada pantalla descargue solo la resolución que muestra.
const PHOTO_SIZES = {
  card: { widths: [320, 480, 640], sizes: '(max-width: 359px) 290px, (max-width: 767px) 46vw, 210px' },
  detail: { widths: [480, 640, 960, 1280], sizes: '(max-width: 767px) 94vw, 46vw' },
  hero: { widths: [640, 960, 1280], sizes: '(max-width: 1279px) 96vw, 1246px' },
  related: { widths: [320, 480], sizes: '240px' },
  icon: { widths: [160, 320], sizes: '72px' }
};
function applyResponsivePhoto(img, value, kind) {
  const profile = PHOTO_SIZES[kind] || PHOTO_SIZES.card;
  const srcset = typeof value === 'string' ? cloudinarySrcset(value, profile.widths) : '';
  img.src = fastPhotoUrl(value, profile.widths.at(-1));
  if (srcset) { img.srcset = srcset; img.sizes = profile.sizes; img.dataset.fullSrc = value; }
  else { img.removeAttribute('srcset'); img.removeAttribute('sizes'); delete img.dataset.fullSrc; }
  return img;
}
function responsivePhotoAttributes(value, kind) {
  const profile = PHOTO_SIZES[kind] || PHOTO_SIZES.card;
  const srcset = typeof value === 'string' ? cloudinarySrcset(value, profile.widths) : '';
  return `src="${escapeHtml(fastPhotoUrl(value, profile.widths.at(-1)))}"` +
    (srcset ? ` srcset="${escapeHtml(srcset)}" sizes="${profile.sizes}" data-full-src="${escapeHtml(value)}"` : '');
}
function resolveProductImage(image) {
  const rawImage = typeof image === 'string' ? image.trim() : '';
  if (!rawImage || rawImage === DEFAULT_PRODUCT_IMAGE) return DEFAULT_PRODUCT_IMAGE;
  if (isValidCloudinaryImageUrl(rawImage)) {
    return optimizeCloudinaryImageUrl(rawImage);
  }
  if (isValidImageUrl(rawImage)) {
    return rawImage;
  }
  return DEFAULT_PRODUCT_IMAGE;
}


function getProductImages(product = {}) {
  return getCatalogImageUrls(product, isValidImageUrl, optimizeCloudinaryImageUrl);
}

function normalizeProduct(raw) {
  // La imagen principal específica del producto tiene prioridad frente a galerías antiguas.
  // Nunca se selecciona una fotografía de otro producto.
  const normalizedImages = getCatalogImageUrls(raw, isValidImageUrl, optimizeCloudinaryImageUrl);
  const imageList = normalizedImages;
  const primaryImage = normalizedImages[0] || DEFAULT_PRODUCT_IMAGE;
  return {
    ...raw,
    imageSources: imageList,
    code: (raw.code || raw.productCode || '').toString().trim().toUpperCase(),
    brand: (raw.brand || raw.marca || '').toString().trim(),
    description: String(raw.description || raw.descripcion || raw.comment || raw.comentario || '').trim(),
    variants: window.normalizeProductVariants?.(raw.variants || raw.colors || raw.tones || raw.tonos || []) || [],
    sizes: window.normalizeProductSizes?.(raw.sizes || raw.tallas || []) || [],
    image: primaryImage,
    images: normalizedImages,
    destacado: isProductFeatured(raw),
    featured: isProductFeatured(raw),
    prioridad: parseProductPriority(raw),
    price: Number.isFinite(Number(raw.price)) && Number(raw.price) >= 0 ? Number(raw.price) : 0,
    stock: Number.isSafeInteger(Number(raw.stock)) && Number(raw.stock) >= 0 ? Number(raw.stock) : 0
  };
}

function subscribeRealtimeListener(key, reference, onUpdate, onError) {
  const existingUnsubscribe = realtimeUnsubscribers.get(key);
  if (existingUnsubscribe) return existingUnsubscribe;
  let unsubscribe = () => {};
  const managedUnsubscribe = () => {
    if (realtimeUnsubscribers.get(key) !== managedUnsubscribe) return;
    realtimeUnsubscribers.delete(key);
    unsubscribe();
  };
  unsubscribe = onSnapshot(reference, { includeMetadataChanges: key === 'storefront-settings' }, onUpdate, error => {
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
  subscribeStorefrontSettings();
  subscribeProductsRealtime();
});

function normalizeSubfamilyValue(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ');
}

function persistShopState(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch (_) { /* El estado en memoria sigue disponible durante la visita. */ }
}

let storeToastTimer = null;
function showStoreToast(message, tone = 'info') {
  const el = document.getElementById('crisStoreToast');
  if (!el) { alert(message); return; }
  el.textContent = String(message || '');
  el.dataset.tone = tone;
  el.hidden = false;
  requestAnimationFrame(() => { el.dataset.visible = 'true'; });
  clearTimeout(storeToastTimer);
  storeToastTimer = setTimeout(() => {
    el.dataset.visible = 'false';
    storeToastTimer = setTimeout(() => { el.hidden = true; }, 220);
  }, 3200);
}

// Stock efectivo compartido entre validaciones de compra y la etiqueta discreta «Última unidad».
// Devuelve null si los datos de inventario no son válidos para evitar avisos engañosos.
function getEffectiveProductStock(product, variant = null) {
  if (!product || product.stock === null || product.stock === undefined || product.stock === '') return null;
  const globalStock = Number(product.stock);
  if (!Number.isFinite(globalStock) || globalStock < 0) return null;
  const effectiveGlobal = Math.floor(globalStock);
  if (variant && variant.stock !== null && variant.stock !== undefined && variant.stock !== '') {
    const variantStock = Number(variant.stock);
    if (!Number.isFinite(variantStock) || variantStock < 0) return null;
    return Math.min(effectiveGlobal, Math.floor(variantStock));
  }
  return effectiveGlobal;
}

function isProductFavorite(productId) {
  const key = String(productId ?? '');
  if (!key) return false;
  return (window.AppState?.favorites || []).some(id => String(id) === key);
}

function getProductCartSummary(productId) {
  const key = String(productId ?? '');
  if (!key) return { inCart: false, totalQty: 0, entriesCount: 0, entries: [] };
  const entries = (window.AppState?.cart || []).filter(item => String(item?.id ?? '') === key && Number(item?.quantity || 0) > 0);
  const totalQty = entries.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  return { inCart: totalQty > 0, totalQty, entriesCount: entries.length, entries };
}

function pulseCartHeaderButton() {
  const cartButton = document.getElementById('cartBtn');
  if (!cartButton || window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return;
  cartButton.classList.remove('cart-just-added');
  requestAnimationFrame(() => cartButton.classList.add('cart-just-added'));
}

function triggerTransientClass(element, className, durationMs = 300) {
  if (!element || window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return;
  element.classList.remove(className);
  void element.offsetWidth;
  element.classList.add(className);
  window.setTimeout(() => element.classList.remove(className), durationMs);
}

let activeModalRefreshFavorite = null;
let activeModalRefreshPurchase = null;

// Sincronización centralizada del estado visual de favoritos y carrito en todas las tarjetas sin redibujar el catálogo.
function syncProductCardStates(targetProductId = null, options = {}) {
  const filterId = targetProductId === null || targetProductId === undefined || targetProductId === '' ? null : String(targetProductId);
  const productsById = new Map((window.AppState?.products || []).map(product => [String(product.id), product]));

  document.querySelectorAll('[data-favorite-product]').forEach(button => {
    const id = String(button.dataset.favoriteProduct || '');
    if (!id || (filterId !== null && id !== filterId)) return;
    const product = productsById.get(id);
    const name = String(product?.name || button.dataset.productName || 'este producto');
    const active = isProductFavorite(id);
    button.classList.toggle('is-favorite', active);
    button.setAttribute('aria-pressed', String(active));
    button.setAttribute('aria-label', active ? `Quitar ${name} de favoritos` : `Guardar ${name} en favoritos`);
    button.title = active ? 'Quitar de favoritos' : 'Guardar en favoritos';
    if (!button.querySelector('svg.cris-lucide')) {
      button.innerHTML = lucideIconMarkup('heart');
    }
    if (options.animateFavorite && filterId === id) {
      triggerTransientClass(button, 'is-fav-pop', 320);
    }
  });

  document.querySelectorAll('[data-cart-product]').forEach(button => {
    const id = String(button.dataset.cartProduct || '');
    if (!id || (filterId !== null && id !== filterId)) return;
    const product = productsById.get(id);
    const name = String(product?.name || button.dataset.productName || 'Producto');
    const available = product ? Number(product.stock) > 0 : !button.disabled;
    const hasVariants = Boolean(product && Array.isArray(product.variants) && product.variants.length > 0);
    const hasSizes = Boolean(product && Array.isArray(product.sizes) && product.sizes.length > 0);
    const summary = getProductCartSummary(id);
    const wasInCart = button.dataset.inCart === 'true';

    if (!available) {
      button.disabled = true;
      button.dataset.inCart = 'false';
      button.classList.remove('is-in-cart');
      button.innerHTML = `${lucideIconMarkup('shopping-bag')}<span>Agotado</span>`;
      button.setAttribute('aria-label', `Agotado ${name}`);
      button.removeAttribute('title');
      return;
    }

    button.disabled = false;
    if (summary.inCart) {
      button.dataset.inCart = 'true';
      button.classList.add('is-in-cart');
      button.innerHTML = `${lucideIconMarkup('shopping-cart')}<span>En el carrito</span>`;
      button.setAttribute('aria-label', `En el carrito: ${name}. Abrir carrito`);
      button.title = 'Abrir carrito';
      if (options.animateCart && (!wasInCart || filterId === id)) {
        triggerTransientClass(button, 'is-cart-pop', 300);
      }
      return;
    }

    button.dataset.inCart = 'false';
    button.classList.remove('is-in-cart');
    button.removeAttribute('title');
    const quickTone = String(button.dataset.quickTone || '').trim();
    let label = 'Agregar al carrito';
    let ariaLabel = `Agregar al carrito: ${name}`;
    if (quickTone) {
      label = 'Agregar al carrito';
      ariaLabel = `Agregar al carrito ${quickTone} de ${name}`;
    } else if (hasVariants) {
      label = 'Elegir tono';
      ariaLabel = `Elegir tono de ${name}`;
    } else if (hasSizes) {
      label = 'Elegir talla';
      ariaLabel = `Elegir talla de ${name}`;
    }
    button.innerHTML = `${lucideIconMarkup('shopping-bag')}<span>${escapeHtml(label)}</span>`;
    button.setAttribute('aria-label', ariaLabel);
  });

  if (modalProduct && !document.getElementById('productDetailModal')?.classList.contains('hidden')) {
    if (filterId === null || String(modalProduct.id) === filterId) {
      activeModalRefreshFavorite?.();
      activeModalRefreshPurchase?.();
    }
  }
}
window.syncProductCardStates = syncProductCardStates;

// Primer clic agrega (o abre selector si requiere tono/talla). Segundo clic cuando ya está en el carrito abre el panel lateral sin duplicar unidades.
function handleExteriorCartButtonClick(productId, button, forcedTone = null) {
  const id = String(productId ?? '');
  if (!id || button?.disabled) return;
  if (getProductCartSummary(id).inCart) {
    window.toggleCartDrawer(true);
    return;
  }
  const quickTone = forcedTone !== null ? (String(forcedTone || '').trim() || null) : (String(button?.dataset?.quickTone || '').trim() || null);
  window.addToCart(id, quickTone, button);
}

function normalizeSubfamilyMap(rawMap = {}) {
  const normalized = Object.create(null);
  for (const [family, list] of [...Object.entries(getDefaultSubfamilies()), ...Object.entries(rawMap || {})]) {
    const key = CrisHome.category(family);
    if(!key || !Array.isArray(list)) continue;
    normalized[key] = CrisHome.uniqueCategories([...(normalized[key] || []),...list]);
  }
  return normalized;
}

window.AppState = {
  products: [],
  inventoryLoaded: false,
  favorites: (()=>{try{const f=JSON.parse(localStorage.getItem('aura_favorites')||'[]');return Array.isArray(f)?[...new Set(f.filter(x=>typeof x==='string' && x.length <= 256))].slice(0, 1000):[];}catch{return [];}})(),
  cart: (() => {
    try {
      const savedCart = JSON.parse(localStorage.getItem('aura_cart') || '[]');
      return Array.isArray(savedCart) ? savedCart.filter(item => item && typeof item === 'object' && item.id !== undefined && item.id !== null)
        .map(item => {
          const quantity = Number(item.quantity);
          const price = Number(item.price);
          return { ...item, quantity: Number.isSafeInteger(quantity) && quantity > 0 ? quantity : 1, price: Number.isFinite(price) && price >= 0 ? price : 0 };
        }) : [];
    } catch (err) { return []; }
  })(),
  currentFamily: 'all',
  currentSubfamily: 'all',
  currentBrand: 'all',
  catalogMode: 'all',
  searchQuery: '',
  whatsappPhone: STORE_WHATSAPP_PHONE,
  logoUrl: '', // Firestore es la autoridad; no recuperar el logo antiguo de localStorage.
  socialLinks: (() => {
    try {
      const stored = JSON.parse(localStorage.getItem('aura_social_links') || '{}');
      return {
        primary: { label: stored?.primary?.label || '@criscosmeticos', url: stored?.primary?.url || 'https://instagram.com/criscosmeticos' },
        secondary: { label: stored?.secondary?.label || '@crisaccesorios', url: stored?.secondary?.url || 'https://instagram.com/crisaccesorios' },
        tiktok: stored?.tiktok || { url: '' },
        tiktokSecondary: stored?.tiktokSecondary || { url: '' }
      };
    } catch (err) {
      return {
        primary: { label: '@criscosmeticos', url: 'https://instagram.com/criscosmeticos' },
        secondary: { label: '@crisaccesorios', url: 'https://instagram.com/crisaccesorios' },
        tiktok: { url: '' },
        tiktokSecondary: { url: '' }
      };
    }
  })(),
  footer: (() => {
    const requestedFooter = {
      description: 'Descubre Cris Cosmetics y Cris Accesorios. Ofrecemos gran variedad de maquillaje, skincare, accesorios y productos de cuidado capilar de alta calidad.',
      location: 'Av. 9 de Octubre y Miguel Gamboa, El Coca'
    };
    try {
      const stored = JSON.parse(localStorage.getItem('aura_footer') || '{}');
      const legacyDescription = 'Descubre Cris Cosmetics y Cris Accesorios en El Coca. Visítanos en la Av. 9 de Octubre y Miguel Gamboa. Ofrecemos gran variedad de maquillaje, skincare, accesorios y productos de cuidado capilar de alta calidad.';
      if (stored.description === legacyDescription) stored.description = requestedFooter.description;
      return { description: requestedFooter.description, location: requestedFooter.location, phone: '099 024 4939', aboutUrl: './nosotros.html', contactUrl: './contacto.html', privacyUrl: './politicas.html', ...stored };
    } catch (err) {
      return { description: requestedFooter.description, location: requestedFooter.location, phone: '099 024 4939', aboutUrl: './nosotros.html', contactUrl: './contacto.html', privacyUrl: './politicas.html' };
    }
  })(),
  brandLogos: [],
  assetVersion: 0,
  brandBannerExcluded: [],
  brandCarouselSelection: null,
  brandMarqueeSpeed: 90,
  brandMarqueeAutoplay: true,
  dayBannerSelection: [],
  dayBannerCustomImages: [],
  subfamilies: normalizeSubfamilyMap({})
};

function buildWhatsAppUrl(phone, message) {
  return buildConfiguredWhatsAppUrl(phone, message);
}

// FUNCIÓN CORREGIDA: Filtra redes vacías para que no aparezcan links ni iconos vacíos
function getStoreSocialProfiles() {
  const links = window.AppState?.socialLinks || {};
  const profiles = [
    { label: links.primary?.label || '@criscosmeticos', url: links.primary?.url, icon: 'fa-instagram', kind: 'instagram' },
    { label: links.secondary?.label || '@crisaccesorios', url: links.secondary?.url, icon: 'fa-instagram', kind: 'instagram' },
    { label: links.tiktok?.label || 'TikTok', url: links.tiktok?.url, icon: 'fa-tiktok', kind: 'tiktok' },
    { label: links.tiktokSecondary?.label || 'TikTok secundario', url: links.tiktokSecondary?.url, icon: 'fa-tiktok', kind: 'tiktok' },
    { label: 'WhatsApp', url: buildWhatsAppUrl(STORE_WHATSAPP_PHONE, 'Hola, quisiera información sobre sus productos.'), icon: 'fa-whatsapp', kind: 'whatsapp' }
  ];
  return profiles.map(profile => ({
    ...profile,
    url: profile.kind === 'whatsapp' ? profile.url : sanitizePublicWebUrl(profile.url)
  })).filter(profile => typeof profile.url === 'string' && profile.url.trim() !== '' && profile.url !== '#');
}

function renderSocialAnchors(container, compact = false) {
  if (!container) return;
  container.innerHTML = getStoreSocialProfiles().map(profile => `
    <a class="${compact ? 'footer-social-icon footer-social-' + profile.kind : 'flex items-center gap-1.5 text-gray-200 hover:text-white transition'}"
       href="${escapeHtml(profile.url)}" ${profile.kind === 'whatsapp' ? '' : 'target="_blank" rel="noopener noreferrer"'}
       aria-label="${escapeHtml(profile.label)}" title="${escapeHtml(profile.label)}">
      <i class="fa-brands ${profile.icon}" aria-hidden="true"></i>${compact ? '' : `<span>${escapeHtml(profile.label)}</span>`}
    </a>`).join('');
}

function syncStoreLogoImages() {
  window.CrisStoreLogo.sync(window.AppState.logoUrl, window.AppState.assetVersion);
}

function renderFooter() {
  const cfg = window.AppState.footer || {};
  const setText = (id, value) => { const el = document.getElementById(id); if (el) el.textContent = value || ''; };
  const cleanLocation = String(cfg.location || '').replace(/,?\s*\by\s+y\b/gi, ' y').replace(/\s{2,}/g, ' ').trim();
  setText('footerDescription', cfg.description); setText('footerLocation', cleanLocation); setText('footerPhone', cfg.phone); setText('footerYear', new Date().getFullYear());
  syncStoreLogoImages();
  const phone = document.getElementById('footerPhone'); if (phone) phone.href = `tel:${String(cfg.phone || '').replace(/[^+\d]/g, '')}`;
  [['footerAboutLink','./nosotros.html'],['footerContactLink','./contacto.html'],['footerPrivacyLink','./politicas.html']].forEach(([id,url]) => { const el = document.getElementById(id); if (el) el.href = url; });
  const supportMessage = '¡Hola! Quisiera obtener información o soporte sobre sus productos, ¿podrían ayudarme?';
  const footerMessage = '¡Hola! Quisiera más información sobre los productos, ¿podrían ayudarme con algunas dudas?';
  const floatingLink = document.getElementById('floatingWhatsappLink');
  if (floatingLink) {
    floatingLink.href = buildWhatsAppUrl(STORE_WHATSAPP_PHONE, supportMessage);
  }
  const footerWhatsapp = document.getElementById('footerWhatsappLink');
  if (footerWhatsapp) {
    footerWhatsapp.href = buildWhatsAppUrl(STORE_WHATSAPP_PHONE, footerMessage);
  }
  const social = document.getElementById('footerSocialLinks');
  renderSocialAnchors(social, true);
  // Los enlaces del pie se construyen a partir de las familias y subfamilias
  // reales del catálogo, nunca de categorías inventadas en la maqueta.
  const footerProducts = window.AppState.products || [];
  const footerCategories = [
    ['Tecnología', 'footerTechnologyLinks'],
    ['Accesorios', 'footerAccessoriesLinks'],
    ['Cosméticos', 'footerCosmeticsLinks']
  ];
  const assignedFamilies = new Set();
  footerCategories.forEach(([category, id]) => {
    const nav = document.getElementById(id);
    if (!nav) return;
    nav.replaceChildren();
    const familyNames = CrisHome.uniqueCategories(footerProducts.map(product => product.family));
    const realFamily = familyNames.find(name => normalizeBrandKey(name) === normalizeBrandKey(category));
    if (realFamily) assignedFamilies.add(realFamily);
    const allButton = document.createElement('button');
    allButton.type = 'button';
    allButton.textContent = `Ver ${category.toLowerCase()}`;
    allButton.dataset.footerFamily = realFamily || category;
    allButton.className = 'footer-nav-link';
    nav.appendChild(allButton);
    const subfamilies = realFamily ? CrisHome.uniqueCategories(footerProducts.filter(product => normalizeBrandKey(product.family) === normalizeBrandKey(realFamily)).map(product => product.subfamily)) : [];
    subfamilies.slice(0, 6).forEach(subfamily => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'footer-nav-link';
      button.textContent = CrisHome.category(subfamily);
      button.dataset.footerFamily = realFamily;
      button.dataset.footerSubfamily = subfamily;
      nav.appendChild(button);
    });
  });
  const otherFamilies = CrisHome.uniqueCategories(footerProducts.map(product => product.family))
    .filter(family => ![...assignedFamilies].some(assigned => normalizeBrandKey(assigned) === normalizeBrandKey(family)));
  const extraNav = document.getElementById('footerFamilies');
  if (extraNav) {
    extraNav.replaceChildren();
    if (otherFamilies.length) {
      const heading = document.createElement('span');
      heading.textContent = 'Más categorías:';
      extraNav.appendChild(heading);
      otherFamilies.forEach(family => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = CrisHome.category(family);
        button.dataset.footerFamily = family;
        button.className = 'footer-nav-link';
        extraNav.appendChild(button);
      });
    }
  }
  document.querySelectorAll('#storeFooter [data-footer-family]').forEach(button => button.addEventListener('click', () => {
    const family = button.dataset.footerFamily;
    setMainFamily(family);
    if (button.dataset.footerSubfamily) window.AppState.currentSubfamily = button.dataset.footerSubfamily;
    else window.AppState.currentSubfamily = 'all';
    window.AppState.searchQuery = '';
    const search = document.getElementById('searchInput');
    if (search) search.value = '';
    renderCatalog();
    document.getElementById('catalogSection')?.scrollIntoView({behavior:'smooth',block:'start'});
  }));
}

// Desplazamiento continuo de las marcas configuradas desde Administración.
// Se usan copias idénticas para que el retorno al inicio sea imperceptible.
let brandMarqueeFrame = 0;
let brandMarqueePauseUntil = 0;
let brandMarqueeSingleWidth = 0;
let brandMarqueeMouseInside = false;
let brandMarqueePointerActive = false;
let brandMarqueeLastFrame = 0;
let brandMarqueeFraction = 0;

function stopBrandMarqueeMotion() {
  if (brandMarqueeFrame) cancelAnimationFrame(brandMarqueeFrame);
  brandMarqueeFrame = 0;
  brandMarqueeLastFrame = 0;
  brandMarqueeFraction = 0;
}

function renderBrandMarquee() {
  const track = document.getElementById('brandMarqueeTrack');
  if (!track) return;
  const marquee = track.closest('.brand-marquee');
  if (!marquee) return;
  stopBrandMarqueeMotion();
  const home = CrisHome.settings(window.AppState.homeDesign);
  document.getElementById("subfamilyBar").hidden = !home.brandEnabled;
  if(!home.brandEnabled)return;
  brandMarqueeMouseInside=false;brandMarqueePointerActive=false;
  const previousOffset = brandMarqueeSingleWidth > 0
    ? marquee.scrollLeft % brandMarqueeSingleWidth : 0;
  const namesByKey = new Map();
  (window.AppState.products || []).forEach(product => {
    const name = String(product.brand || '').trim().replace(/\s+/g, ' ');
    const key = normalizeBrandKey(name);
    if (key && !namesByKey.has(key)) namesByKey.set(key, name);
  });
  const configured = (window.AppState.brandLogos || []).filter(item => item && String(item.name || '').trim());
  const configuredByKey = new Map(configured.map(item => [normalizeBrandKey(item.name), item]));
  const excluded = new Set((window.AppState.brandBannerExcluded || []).map(normalizeBrandKey));
  const selection = window.AppState.brandCarouselSelection;
  const selectedKeys = Array.isArray(selection)
    ? new Set(selection.map(normalizeBrandKey).filter(Boolean)) : null;
  const brandKeys = [...new Set([...configuredByKey.keys(), ...namesByKey.keys()])]
    .filter(key => key && !excluded.has(key) && (!selectedKeys || selectedKeys.has(key)));
  const brands = brandKeys.map(key => ({
    name: String(configuredByKey.get(key)?.name || namesByKey.get(key) || '').trim(),
    logo: String(configuredByKey.get(key)?.logo || '').trim()
  })).filter(item => item.name);
  if (!brands.length) {
    track.innerHTML = '<span class="px-4 py-3 text-sm text-gray-500">Las marcas configuradas aparecerán aquí cuando estén disponibles.</span>';
    marquee.scrollLeft = 0;
    brandMarqueeSingleWidth = 0;
    return;
  }
  const renderItem = (item, copyIndex) => {
    const active = normalizeBrandKey(window.AppState.currentBrand) === normalizeBrandKey(item.name);
    const accessibility = copyIndex ? ' tabindex="-1" aria-hidden="true"' : '';
    let logoUrl = isValidImageUrl(item.logo) ? optimizeBrandLogoUrl(item.logo) : '';
    if (logoUrl && Number.isFinite(Number(window.AppState.assetVersion)) && Number(window.AppState.assetVersion) > 0) {
      try {
        const versionedUrl = new URL(logoUrl, window.location.href);
        versionedUrl.searchParams.set('v', String(window.AppState.assetVersion));
        logoUrl = versionedUrl.href;
      } catch (error) {
        console.warn('No se pudo actualizar la versión de caché del logo de marca:', error);
      }
    }
    const brandWords = String(item.name || '').trim().split(/\s+/).filter(Boolean);
    const brandMonogram = (brandWords.length >= 2 ? brandWords[0][0] + brandWords[1][0] : String(item.name || '').trim().slice(0, 2)).toUpperCase() || '★';
    return `<button type="button" data-brand="${encodeURIComponent(item.name)}" aria-label="${escapeHtml(item.name)}" aria-pressed="${active}"${accessibility} title="${active ? 'Quitar filtro de ' : 'Ver productos de '}${escapeHtml(item.name)}" class="brand-marquee-item ${active ? 'is-active' : ''}"><span class="brand-marquee-icon">${logoUrl ? `<img src="${escapeHtml(logoUrl)}" alt="" width="110" height="50" loading="lazy">` : `<span class="brand-marquee-monogram" aria-hidden="true">${escapeHtml(brandMonogram)}</span>`}</span><span class="brand-marquee-active-bar" aria-hidden="true"></span></button>`;
  };
  const firstSet = brands.map(item => renderItem(item, 0)).join('');
  track.innerHTML = firstSet;
  track.style.animation = 'none';
  // La distancia equivale a un ciclo completo, incluso con una sola marca.
  brandMarqueeSingleWidth = track.scrollWidth;
  const repeatCount = Math.max(2, Math.ceil(marquee.clientWidth / Math.max(1, brandMarqueeSingleWidth)) + 2);
  track.innerHTML = firstSet + Array.from({length: repeatCount - 1}, () =>
    brands.map(item => renderItem(item, 1)).join('')).join('');
  marquee.scrollLeft = previousOffset % Math.max(1, brandMarqueeSingleWidth);
  const normalizePosition = () => {
    if (brandMarqueeSingleWidth <= 0) return;
    const position = marquee.scrollLeft;
    if (position >= brandMarqueeSingleWidth || position < 0) {
      marquee.scrollLeft = ((position % brandMarqueeSingleWidth) + brandMarqueeSingleWidth) % brandMarqueeSingleWidth;
    }
  };
  // Tiempo configurado en Administración: segundos para completar una vuelta.
  const tick = (now) => {
    if (!marquee.isConnected) { stopBrandMarqueeMotion(); return; }
    const elapsed = brandMarqueeLastFrame ? Math.min(64, now - brandMarqueeLastFrame) : 0;
    brandMarqueeLastFrame = now;
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    const paused = brandMarqueeMouseInside || brandMarqueePointerActive || !marquee.clientWidth ||
      document.hidden || now < brandMarqueePauseUntil ||
      (window.matchMedia?.("(hover: hover)")?.matches && marquee.contains(document.activeElement));
    if (window.AppState.brandMarqueeAutoplay !== false && !reducedMotion &&
        brands.length > 1 && !paused && brandMarqueeSingleWidth > 0) {
      const seconds = Math.max(5, Math.min(120, Number(window.AppState.brandMarqueeSpeed) || 90));
      brandMarqueeFraction += elapsed * brandMarqueeSingleWidth / (seconds * 1000);
      const step = Math.floor(brandMarqueeFraction);
      if(step){brandMarqueeFraction -= step; const direction=home.brandDirection === "right" ? -1 : 1; marquee.scrollLeft = ((marquee.scrollLeft+step*direction)%brandMarqueeSingleWidth+brandMarqueeSingleWidth)%brandMarqueeSingleWidth;}
      normalizePosition();
    }
    brandMarqueeFrame = requestAnimationFrame(tick);
  };
  [['brandMarqueePrev', -1], ['brandMarqueeNext', 1]].forEach(([id, direction]) => {
    const control = document.getElementById(id);
    if (!control) return;
    control.hidden = !home.brandArrows;
    control.onclick = () => {
      const step = Math.max(140, Math.round((marquee.clientWidth || 0) * .4));
      const next = marquee.scrollLeft + direction * step;
      marquee.scrollLeft = brandMarqueeSingleWidth > 0
        ? ((next % brandMarqueeSingleWidth) + brandMarqueeSingleWidth) % brandMarqueeSingleWidth
        : 0;
      brandMarqueePauseUntil = performance.now() + 1800;
    };
  });
  // Una sola delegación evita agregar cientos de escuchas si hay muchas marcas.
  track.onclick = event => {
    const button = event.target.closest?.('[data-brand]');
    if (!button) return;
    const name = decodeURIComponent(button.dataset.brand);
    window.AppState.currentBrand = normalizeBrandKey(window.AppState.currentBrand) === normalizeBrandKey(name) ? 'all' : name;
    window.AppState.searchQuery = '';
    const searchInput = document.getElementById('searchInput');
    if (searchInput) searchInput.value = '';
    window.AppState.catalogMode = 'all';
    renderBrandMarquee();
    renderCatalog();
    document.getElementById('catalogSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  marquee.onmouseenter = () => { if (window.matchMedia?.('(hover: hover)')?.matches) brandMarqueeMouseInside = true; };
  marquee.onmouseleave = () => { brandMarqueeMouseInside = false; brandMarqueePauseUntil = performance.now() + 300; };
  marquee.onpointerdown = () => { brandMarqueePointerActive = true; };
  marquee.onpointerup = marquee.onpointercancel = () => {
    brandMarqueePointerActive = false;
    brandMarqueePauseUntil = performance.now() + 1400;
  };
  // Mantener la pausa mientras el cliente utiliza teclado o toca el carrusel.
  marquee.onfocusin = () => { brandMarqueePauseUntil = performance.now() + 500; };
  marquee.onfocusout = () => { brandMarqueePauseUntil = performance.now() + 500; };
  marquee.onpointerleave = () => { brandMarqueePointerActive=false; };
  marquee.onlostpointercapture = () => {brandMarqueePointerActive=false;};
  if (brands.length > 1) brandMarqueeFrame = requestAnimationFrame(tick);
}

function subscribeStorefrontSettings() {
  return subscribeRealtimeListener('storefront-settings', doc(db, 'catalogConfig', 'storefront'), snapshot => {
    if (!snapshot.exists()) {
      if (!snapshot.metadata.fromCache) { window.AppState.logoUrl = ''; syncStoreLogoImages(); }
      return;
    }
    const data = snapshot.data() || {};
    if (!snapshot.metadata.fromCache) window.AppState.logoUrl = String(data.logoUrl || '');
    if (data.assetVersion !== undefined && Number.isFinite(Number(data.assetVersion))) {
      window.AppState.assetVersion = Number(data.assetVersion);
    }
    window.AppState.whatsappPhone = STORE_WHATSAPP_PHONE;
    if (data.socialLinks && typeof data.socialLinks === 'object') window.AppState.socialLinks = data.socialLinks;
    if (data.footer && typeof data.footer === 'object') {
      const footer = { ...data.footer };
      const legacyDescription = 'Descubre Cris Cosmetics y Cris Accesorios en El Coca. Visítanos en la Av. 9 de Octubre y Miguel Gamboa. Ofrecemos gran variedad de maquillaje, skincare, accesorios y productos de cuidado capilar de alta calidad.';
      if (footer.description === legacyDescription) footer.description = 'Descubre Cris Cosmetics y Cris Accesorios. Ofrecemos gran variedad de maquillaje, skincare, accesorios y productos de cuidado capilar de alta calidad.';
      window.AppState.footer = { ...window.AppState.footer, ...footer };
    }
    // El banner de marcas se administra desde Firestore. Sin estos campos se vaciaba
    // el carrusel al recargar, aunque las marcas siguieran guardadas correctamente.
    if (Array.isArray(data.brandLogos)) window.AppState.brandLogos = data.brandLogos.filter(item => item && typeof item.name === 'string' && item.name.trim()).map(item => ({ name: item.name.trim(), logo: typeof item.logo === 'string' ? item.logo.trim() : '' }));
    if (Array.isArray(data.brandBannerExcluded)) window.AppState.brandBannerExcluded = data.brandBannerExcluded.filter(item => typeof item === 'string');
    if (data.brandCarouselSelection !== undefined) window.AppState.brandCarouselSelection = data.brandCarouselSelection;
    if (Array.isArray(data.dayBannerSelection)) window.AppState.dayBannerSelection = data.dayBannerSelection.map(String);
    if (Array.isArray(data.dayBannerCustomImages)) window.AppState.dayBannerCustomImages = data.dayBannerCustomImages.filter(url => typeof url === 'string' && /^https:\/\//i.test(url)).slice(0, 6);
    if (data.brandMarqueeSpeed !== undefined) {
      const speed = Number(data.brandMarqueeSpeed);
      if (Number.isFinite(speed)) window.AppState.brandMarqueeSpeed = Math.max(5, Math.min(120, speed));
    }
    if (data.brandMarqueeAutoplay !== undefined) window.AppState.brandMarqueeAutoplay = data.brandMarqueeAutoplay !== false;
    window.AppState.categoryLogos = data.categoryLogos && typeof data.categoryLogos === 'object' && !Array.isArray(data.categoryLogos)
      ? data.categoryLogos : {};
    window.AppState.categoryOrder = Array.isArray(data.categoryOrder)
      ? data.categoryOrder.map(k => String(k || '').trim()).filter(Boolean) : [];
    window.AppState.homeDesign = CrisHome.settings(data.homeDesign);
    applyHomeDesign();
    renderFooter();
    renderBrandMarquee();
    renderFeaturedProductsCarousel();
    updateCheckoutButton();
  }, error => { console.warn('No se pudo sincronizar configuración de storefront:', error); document.getElementById('catalogCount')?.setAttribute('data-settings-sync-error', 'true'); });
}

let sharedProductLinkHandled = false;
function openSharedProductLink(fromCache = false) {
  if (sharedProductLinkHandled) return;
  const params = new URLSearchParams(window.location.search);
  const id = params.get('producto');
  if (!id) { sharedProductLinkHandled = true; return; }
  const product = window.AppState.products.find(item => item.id === id);
  const eligible = product && (window.isPubliclyEligibleRelatedProduct?.(product) ?? true);
  if (!eligible) {
    if (!fromCache) sharedProductLinkHandled = true;
    return;
  }
  sharedProductLinkHandled = true;
  window.openProductModal(id);
  const tone = params.get('tono');
  if (tone) {
    const buttons = document.querySelectorAll('#productDetailVariantSwatches button');
    Array.from(buttons).find(button => !button.disabled && button.getAttribute('aria-label') === tone)?.click();
  }
  const size = params.get('talla');
  if (size) {
    const sizeButtons = document.querySelectorAll('#productDetailSizes button');
    Array.from(sizeButtons).find(button => !button.disabled && button.textContent?.trim() === size)?.click();
  }
}

let lastCatalogCacheState = null;
function subscribeProductsRealtime() {
  if (!realtimeUnsubscribers.has('products')) lastCatalogCacheState = null;
  // La tienda solo muestra productos con fotografía: la consulta pide únicamente esos
  // documentos (images distinto de lista vacía) en vez de los 871 de la colección.
  // Funciona con el índice automático de Firestore y con las reglas actuales (lectura pública).
  // Todas las escrituras del administrador guardan "images" junto a "image".
  const visibleProductsQuery = query(collection(db, 'products'), where('images', '!=', []));
  return subscribeRealtimeListener('products', visibleProductsQuery, snapshot => {
    const cacheState = snapshot.metadata?.fromCache === true;
    const stats = window.crisStorefrontReadStats;
    if (cacheState) stats.fromCacheSnapshots++;
    else { stats.serverSnapshots++; stats.documents += snapshot.docChanges().length; stats.lastServerSync = new Date().toISOString(); }
    if (lastCatalogCacheState !== null && window.AppState.inventoryLoaded && lastCatalogCacheState === cacheState && snapshot.docChanges().length === 0) return;
    lastCatalogCacheState = cacheState;
    const catalogProducts = suppressSharedProductPhotos(snapshot.docs.map(item => ({ ...normalizeProduct(item.data()), id: item.id })), DEFAULT_PRODUCT_IMAGE);
    // Fotografías compartidas: se ocultan las repeticiones SOLO en la tienda.
    // Los enlaces originales permanecen en Firestore para revisarlos en Admin.
    const affected = catalogProducts.filter(product => product.imagesSharedRemoved > 0);
    if (affected.length) console.warn('[CATALOGO] Productos con fotos compartidas ocultadas. Corregir desde Administración:',
      affected.map(product => ({ id: product.id, codigo: product.code, fotosOcultas: product.imagesSharedRemoved })));
    // El listener en tiempo real vuelve a incluir estos productos en cuanto reciben una foto válida.
    window.AppState.products = catalogProducts.filter(product => product.images.length > 0);
    window.__crisCatalogReady = true;
    document.getElementById('mainProductsGrid')?.setAttribute('aria-busy', 'false');
    window.AppState.inventoryLoaded = true;
    // Los productos eliminados o retirados de la tienda no deben permanecer en favoritos.
    // Solo se depura con datos confirmados por el servidor, nunca con la caché local.
    const validIds = new Set(catalogProducts.map(product => product.id));
    const validFavorites = cacheState ? window.AppState.favorites : window.AppState.favorites.filter(id => validIds.has(id));
    if (validFavorites.length !== window.AppState.favorites.length) {
      window.AppState.favorites = validFavorites;
      persistShopState('aura_favorites', validFavorites);
    }
    renderCatalog();
    renderFeaturedProductsCarousel();
    renderNewArrivals();
    renderHomeOffers();
    renderHomeCategories();
    renderBrandMarquee();
    updateFavoritesBadge();
    renderFooter();
    renderFamilyNavigation();
    renderMobileCategoryMenu();
    openSharedProductLink(snapshot.metadata?.fromCache === true);
  }, error => {
    window.__crisCatalogReady = true;
    console.error('Error en sincronización de productos:', error);
    document.getElementById('mainProductsGrid')?.setAttribute('aria-busy', 'false');
    const count = document.getElementById('catalogCount');
    const grid = document.getElementById('mainProductsGrid');
    if(count) count.textContent = 'Error de conexión con el catálogo';
    if(grid) grid.innerHTML = '<div class="col-span-full py-12 text-center text-red-600 text-sm" role="alert">No pudimos cargar los productos. <button type="button" id="retryCatalogBtn" class="underline font-semibold">Reintentar</button></div>';
    document.getElementById('retryCatalogBtn')?.addEventListener('click', () => subscribeProductsRealtime());
  });
}

function renderFamilyNavigation() {
  const nav = document.getElementById('desktopFamilyNav');
  if (!nav) return;
  const families = window.AppState.inventoryLoaded ? CrisHome.uniqueCategories((window.AppState.products || []).map(product => product.family)) : ['Cosméticos', 'Accesorios', 'Tecnología'];
  const values = ['all', ...families];
  nav.innerHTML = values.map(family => {
    const active = normalizeBrandKey(window.AppState.currentFamily) === normalizeBrandKey(family);
    const label = family === 'all' ? 'Todos los productos' : CrisHome.category(family);
    const encodedFamily = encodeURIComponent(family);
    return `<button type="button" data-catalog-family="${encodedFamily}" id="tab-${encodedFamily}" class="family-nav-button whitespace-nowrap ${active ? 'is-active' : ''}" aria-current="${active ? 'page' : 'false'}"><span class="family-nav-icon">${lucideIconMarkup(getFamilyLucideIconName(family))}</span><span>${escapeHtml(label)}</span></button>`;
  }).join('');
  nav.querySelectorAll('[data-catalog-family]').forEach(button => button.addEventListener('click', () => setMainFamily(decodeURIComponent(button.dataset.catalogFamily))));
}

const CATALOG_BATCH_SIZE = 24;
const CATALOG_PRELOAD_MARGIN_PX = 420;
let catalogPageSize = 24;
let catalogFilterKey = '';
let catalogFilteredProducts = [];
let catalogRenderedCount = 0;
let catalogRenderGeneration = 0;
let catalogBatchLoading = false;
let catalogBatchRafId = 0;
let catalogAutoLoadObserver = null;
let catalogScrollFallbackBound = false;
let catalogScrollFallbackScheduled = false;
let catalogScrollFallbackRafId = 0;

function buildCatalogCardMarkup(p, index) {
  const primaryImage = p.images[0] || DEFAULT_PRODUCT_IMAGE;
  return `
      <div data-product-card-slider class="premium-product-card group bg-white rounded-2xl border border-gray-100 p-3 shadow-xs hover:shadow-md transition-all duration-200 flex flex-col justify-between h-full">
        <div class="space-y-2 flex-1 min-w-0">
          <div class="cris-product-media w-full h-64 overflow-hidden relative flex items-center justify-center rounded-xl bg-white">
            <div class="cris-card-badges">
              ${p.destacado ? '<span class="premium-featured-badge">Destacado</span>' : ''}
              ${window.isProductNew(p) ? '<span class="premium-new-badge">Nuevo</span>' : ''}
            </div>
            <button type="button" data-favorite-product="${escapeHtml(p.id)}" data-product-name="${escapeHtml(p.name)}" aria-pressed="false" aria-label="Guardar ${escapeHtml(p.name)} en favoritos" class="absolute right-2 top-2 z-20 flex h-9 w-9 items-center justify-center rounded-full bg-white/90 text-lg shadow">${lucideIconMarkup('heart')}</button>
            <img ${responsivePhotoAttributes(primaryImage, 'card')} alt="${escapeHtml(p.name)}" width="640" height="640" loading="${index < 4 ? 'eager' : 'lazy'}" ${index < 2 ? 'fetchpriority="high"' : ''} decoding="async" class="cris-product-photo w-full h-full object-contain" onerror="window.handleProductImageError(this)" data-open-product="${escapeHtml(p.id)}">
          </div>
          <div class="min-w-0">
            <span class="text-[10px] font-bold tracking-wider text-brand-700 bg-brand-50 px-2 py-0.5 rounded-md">${escapeHtml(CrisHome.category(p.subfamily || 'General'))}</span>
            ${p.brand ? `<span class="cris-card-brand">${escapeHtml(p.brand)}</span>` : ''}
            <h3 class="text-xs sm:text-sm font-semibold text-gray-800 line-clamp-2 mt-1 min-h-[2.5em]"><button type="button" data-open-product="${escapeHtml(p.id)}" class="text-left hover:text-brand-700 focus-visible:outline-none focus-visible:underline cursor-pointer">${escapeHtml(p.name)}</button></h3>
          </div>
        </div>
        <div class="mt-4 pt-2 border-t flex items-center justify-between gap-2">
          <div class="cris-card-price-group">
            <span class="text-base font-extrabold text-gray-900 whitespace-nowrap" data-quick-price>$${p.price.toFixed(2)}</span>
            <span class="cris-last-unit" data-last-unit${getEffectiveProductStock(p) === 1 ? '' : ' hidden'}>Última unidad</span>
          </div>
          <button type="button" data-cart-product="${escapeHtml(p.id)}" data-product-name="${escapeHtml(p.name)}" ${p.variants.length ? 'data-choose-variant="true"' : ''} aria-label="${p.variants.length ? `Elegir tono de ${escapeHtml(p.name)}` : p.sizes?.length && p.stock > 0 ? `Elegir talla de ${escapeHtml(p.name)}` : `${p.stock > 0 ? 'Agregar' : 'Agotado'} ${escapeHtml(p.name)}`}" ${p.stock <= 0 ? 'disabled' : ''} class="store-add-to-cart ${p.stock > 0 ? 'bg-brand-500 hover:bg-brand-600 text-white' : 'bg-gray-200 text-gray-400 cursor-not-allowed'} px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition shrink-0">
            ${lucideIconMarkup('shopping-bag')}
            <span>${p.stock > 0 ? (p.variants.length ? 'Elegir tono' : p.sizes?.length ? 'Elegir talla' : 'Agregar al carrito') : 'Agotado'}</span>
          </button>
        </div>
      </div>
    `;
}

function bindCatalogCardsInRoot(root, productsById) {
  root.querySelectorAll('[data-open-product]').forEach(element => {
    element.addEventListener('click', () => openProductModal(element.dataset.openProduct));
  });
  root.querySelectorAll('[data-cart-product]').forEach(button => {
    button.addEventListener('click', () => handleExteriorCartButtonClick(button.dataset.cartProduct, button, button.dataset.quickTone || null));
    const product = productsById.get(button.dataset.cartProduct);
    if (product) installQuickTones(product, button.closest('[data-product-card-slider]'), button);
  });
  root.querySelectorAll('[data-favorite-product]').forEach(button => {
    const id = button.dataset.favoriteProduct;
    button.addEventListener('click', () => toggleFavorite(id));
  });
}

function appendCatalogBatch(grid, startIndex, endIndex) {
  const batch = catalogFilteredProducts.slice(startIndex, endIndex);
  if (!batch.length) return 0;
  const template = document.createElement('template');
  template.innerHTML = batch.map((p, offset) => buildCatalogCardMarkup(p, startIndex + offset)).join('');
  const fragment = template.content;
  const productsById = new Map(batch.map(p => [String(p.id), p]));
  bindCatalogCardsInRoot(fragment, productsById);
  grid.appendChild(fragment);
  catalogRenderedCount = startIndex + batch.length;
  catalogPageSize = Math.max(CATALOG_BATCH_SIZE, catalogRenderedCount);
  const countEl = document.getElementById('catalogCount');
  if (countEl) countEl.innerText = `${catalogRenderedCount} de ${catalogFilteredProducts.length} productos`;
  syncProductCardStates();
  return batch.length;
}

function isCatalogSentinelNearViewport(sentinel) {
  if (!sentinel || sentinel.hidden) return false;
  const rect = sentinel.getBoundingClientRect?.();
  if (!rect) return false;
  const viewportHeight = window.innerHeight || document.documentElement?.clientHeight || 800;
  return rect.top <= viewportHeight + CATALOG_PRELOAD_MARGIN_PX;
}

function onCatalogFallbackScroll() {
  if (catalogScrollFallbackScheduled) return;
  catalogScrollFallbackScheduled = true;
  catalogScrollFallbackRafId = window.requestAnimationFrame(() => {
    catalogScrollFallbackScheduled = false;
    catalogScrollFallbackRafId = 0;
    const sentinel = document.getElementById('crisCatalogSentinel');
    if (isCatalogSentinelNearViewport(sentinel)) loadNextCatalogBatch();
  });
}

function teardownCatalogAutoLoad() {
  if (catalogBatchRafId) {
    window.cancelAnimationFrame(catalogBatchRafId);
    catalogBatchRafId = 0;
  }
  catalogBatchLoading = false;
  if (catalogAutoLoadObserver) {
    catalogAutoLoadObserver.disconnect();
    catalogAutoLoadObserver = null;
  }
  if (catalogScrollFallbackBound) {
    window.removeEventListener('scroll', onCatalogFallbackScroll);
    window.removeEventListener('resize', onCatalogFallbackScroll);
    catalogScrollFallbackBound = false;
  }
  catalogScrollFallbackScheduled = false;
  if (catalogScrollFallbackRafId) {
    window.cancelAnimationFrame(catalogScrollFallbackRafId);
    catalogScrollFallbackRafId = 0;
  }
  const loader = document.getElementById('crisCatalogAutoLoader');
  if (loader) loader.hidden = true;
}

function syncCatalogAutoLoadSentinel() {
  const sentinel = document.getElementById('crisCatalogSentinel');
  const loader = document.getElementById('crisCatalogAutoLoader');
  const hasMore = catalogRenderedCount < catalogFilteredProducts.length;
  if (!sentinel || !hasMore) {
    teardownCatalogAutoLoad();
    if (sentinel) sentinel.hidden = true;
    if (loader) loader.hidden = true;
    return;
  }
  sentinel.hidden = false;
  if (typeof window.IntersectionObserver === 'function') {
    if (!catalogAutoLoadObserver) {
      catalogAutoLoadObserver = new window.IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          loadNextCatalogBatch();
        }
      }, { root: null, rootMargin: `0px 0px ${CATALOG_PRELOAD_MARGIN_PX}px 0px`, threshold: 0 });
      catalogAutoLoadObserver.observe(sentinel);
    }
  } else if (!catalogScrollFallbackBound) {
    window.addEventListener('scroll', onCatalogFallbackScroll, { passive: true });
    window.addEventListener('resize', onCatalogFallbackScroll, { passive: true });
    catalogScrollFallbackBound = true;
    onCatalogFallbackScroll();
  }
}

function loadNextCatalogBatch() {
  if (catalogBatchLoading) return false;
  if (catalogRenderedCount >= catalogFilteredProducts.length) {
    syncCatalogAutoLoadSentinel();
    return false;
  }
  const grid = document.getElementById('mainProductsGrid');
  if (!grid) return false;

  catalogBatchLoading = true;
  const generation = catalogRenderGeneration;
  const loader = document.getElementById('crisCatalogAutoLoader');
  if (loader) loader.hidden = false;

  const commitBatch = () => {
    catalogBatchRafId = 0;
    catalogBatchLoading = false;
    if (generation !== catalogRenderGeneration) return;
    const nextEnd = Math.min(catalogFilteredProducts.length, catalogRenderedCount + CATALOG_BATCH_SIZE);
    appendCatalogBatch(grid, catalogRenderedCount, nextEnd);
    if (loader) loader.hidden = true;
    syncCatalogAutoLoadSentinel();
    const sentinel = document.getElementById('crisCatalogSentinel');
    if (sentinel && !sentinel.hidden && catalogRenderedCount < catalogFilteredProducts.length) {
      if (catalogAutoLoadObserver) {
        catalogAutoLoadObserver.unobserve(sentinel);
        catalogAutoLoadObserver.observe(sentinel);
      } else if (catalogScrollFallbackBound && isCatalogSentinelNearViewport(sentinel)) {
        onCatalogFallbackScroll();
      }
    }
  };

  if (typeof window.requestAnimationFrame === 'function') {
    catalogBatchRafId = window.requestAnimationFrame(commitBatch);
  } else {
    commitBatch();
  }
  return true;
}

window.addEventListener('pagehide', teardownCatalogAutoLoad);

function renderCatalog() {
  const grid = document.getElementById('mainProductsGrid');
  const countEl = document.getElementById('catalogCount');
  if (!window.AppState.inventoryLoaded) {
    grid.innerHTML = Array.from({length: 8}, () => `<div class="rounded-2xl border border-pink-100 bg-white p-3 animate-pulse" aria-hidden="true"><div class="h-44 rounded-xl bg-slate-100"></div><div class="mt-3 h-3 w-2/3 rounded bg-slate-100"></div><div class="mt-3 h-3 w-1/3 rounded bg-pink-100"></div></div>`).join('');
    if (countEl) countEl.innerText = 'Cargando productos…';
    teardownCatalogAutoLoad();
    return;
  }
  // Una búsqueda escrita tiene prioridad sobre familia, subfamilia, marca y ofertas.
  // Si se borra el texto se vuelven a aplicar los filtros que estaban seleccionados.
  const searchTerm = String(window.AppState.searchQuery || '').trim();
  const isGlobalSearch = searchTerm.length > 0;
  let filtered = (window.AppState.products || []).filter(p => {
    if (isGlobalSearch) return matchesProductSearch(p, searchTerm);
    // Un clic en una marca consulta todas las familias y también encuentra
    // coincidencias de la marca en el nombre de productos cuyo campo marca esté vacío.
    const brandQuery = normalizeBrandKey(window.AppState.currentBrand);
    const isBrandFilter = window.AppState.currentBrand !== 'all' && brandQuery.length > 0;
    const brandMatch = !isBrandFilter || [p.brand, p.name].some(value => normalizeBrandKey(value).includes(brandQuery));
    const familyMatch = isBrandFilter || window.AppState.currentFamily === 'all' || normalizeBrandKey(p.family) === normalizeBrandKey(window.AppState.currentFamily);
    const subfamilyMatch = isBrandFilter || window.AppState.currentSubfamily === 'all' || normalizeBrandKey(p.subfamily) === normalizeBrandKey(window.AppState.currentSubfamily);
    const modeMatch = window.AppState.catalogMode === 'new' ? Number(p.stock)>0 && window.isProductNew(p) && window.isPubliclyEligibleRelatedProduct(p) : window.AppState.catalogMode === 'offers'
      ? (Number(p.discount || p.discountPercent || 0) > 0 || p.onSale === true)
      : window.AppState.catalogMode === 'popular'
        ? (p.isPopular === true || p.destacado === true || p.featured === true || Number(p.salesCount || 0) > 0)
        : true;
    return familyMatch && subfamilyMatch && brandMatch && modeMatch;
  });
  // Ordenamiento estratégico 100% en memoria (0 lecturas extra):
  // foto válida primero -> destacados/prioridad -> nuevos (<15 días) -> intercalado variado por familia y categoría.
  const shouldInterleave = !isGlobalSearch && window.AppState.currentSubfamily === 'all' && window.AppState.currentBrand === 'all';
  filtered = sortCatalogProductsStrategically(filtered, {
    brokenImageIds: window.__crisBrokenProductImages,
    isNewFn: window.isProductNew,
    getDateFn: window.productNewnessDate,
    interleave: shouldInterleave
  });
  const filterKey = JSON.stringify([searchTerm, window.AppState.currentFamily, window.AppState.currentSubfamily, window.AppState.currentBrand, window.AppState.catalogMode]);
  if (filterKey !== catalogFilterKey) {
    catalogFilterKey = filterKey;
    catalogPageSize = CATALOG_BATCH_SIZE;
  }
  catalogRenderGeneration++;
  teardownCatalogAutoLoad();
  catalogFilteredProducts = filtered;
  catalogRenderedCount = 0;

  const titleEl = document.getElementById('catalogTitle');
  if (titleEl) titleEl.innerText = isGlobalSearch ? 'Resultados de búsqueda en toda la tienda'
    : window.AppState.catalogMode === 'new' ? 'Nuevos ingresos' : window.AppState.currentBrand === 'all' ? 'Catálogo completo' : `Productos de ${window.AppState.currentBrand}`;
  grid.setAttribute('aria-busy', 'false');
  if (filtered.length === 0) {
    if (countEl) countEl.innerText = '0 de 0 productos';
    grid.innerHTML = `<div class="col-span-full py-12 text-center text-gray-400 text-sm">${isGlobalSearch ? 'No encontramos productos que coincidan con tu búsqueda.' : 'No encontramos productos en esta categoría.'}</div>`;
    syncCatalogAutoLoadSentinel();
    return;
  }
  grid.replaceChildren();
  const initialLimit = Math.min(filtered.length, Math.max(CATALOG_BATCH_SIZE, catalogPageSize));
  appendCatalogBatch(grid, 0, initialLimit);
  syncCatalogAutoLoadSentinel();
}

// Selección rápida: reutiliza las validaciones y el carrito existentes.
function installQuickTones(product, card, action) {
  if (!card || !Array.isArray(product.variants) || !product.variants.length) return;
  // Con tallas, la elección completa (tono + talla) se hace en la ficha del producto.
  if (Array.isArray(product.sizes) && product.sizes.length) return;
  const select = document.createElement('select');
  select.className = 'cris-quick-tone';
  select.setAttribute('aria-label', 'Tono de ' + product.name);
  select.add(new Option('Seleccionar tono', ''));
  product.variants.forEach((variant, index) => {
    const unavailable = Number(product.stock) <= 0 || (variant.stock != null && variant.stock !== '' && Number(variant.stock) <= 0);
    const option = new Option(variant.name + (unavailable ? ' · Agotado' : ''), String(index));
    option.disabled = unavailable;
    select.add(option);
  });
  select.disabled = Number(product.stock) <= 0;
  const img = card.querySelector('img');
  const baseImage = img?.dataset?.fullSrc || img?.getAttribute('src');
  const price = card.querySelector('[data-quick-price], .home-price');
  const label = action.querySelector('span') || action;
  select.addEventListener('change', () => {
    const variant = select.value === '' ? null : product.variants[Number(select.value)];
    action.dataset.quickTone = variant?.name || '';
    if (action.dataset.inCart !== 'true') {
      label.textContent = variant ? 'Agregar al carrito' : 'Elegir tono';
      action.setAttribute('aria-label', (variant ? 'Agregar ' + variant.name : 'Elegir tono') + ' de ' + product.name);
    }
    if (price) price.textContent = '$' + Number(variant?.price ?? product.price).toFixed(2);
    const lastUnitEl = card.querySelector('[data-last-unit]');
    if (lastUnitEl && typeof getEffectiveProductStock === 'function') lastUnitEl.hidden = getEffectiveProductStock(product, variant) !== 1;
    const urls = variant ? (window.getProductVariantImageUrls?.(variant) || []) : [];
    const photo = urls.find(url => isValidImageUrl(url));
    if (img && baseImage) applyResponsivePhoto(img, photo || baseImage, 'card');
    if (typeof window.syncProductCardStates === 'function') window.syncProductCardStates(product.id);
  });
  if (card.matches('[data-product-card-slider]')) card.firstElementChild.append(select);
  else action.before(select);
}

let crisBannerAutoplay = null;
let crisBannerTouchStart = null;
let crisBannerPausedUntil = 0;
function clearCrisBannerAutoplay() {
  if (crisBannerAutoplay !== null) window.clearInterval(crisBannerAutoplay);
  crisBannerAutoplay = null;
}
// Si alguna fotografía falla al cargarse desde Cloudinary, relegamos esa tarjeta al final en memoria.
let brokenImageReorderTimer = 0;
window.addEventListener('cris:product-image-failed', () => {
  if (!window.AppState.inventoryLoaded) return;
  window.clearTimeout(brokenImageReorderTimer);
  brokenImageReorderTimer = window.setTimeout(() => renderCatalog(), 300);
});

window.addEventListener('pagehide', clearCrisBannerAutoplay);
window.addEventListener('pagehide', stopBrandMarqueeMotion);
async function renderFeaturedProductsCarousel() {
  clearCrisBannerAutoplay();
  const track = document.getElementById('featuredProductsTrack');
  const dots = document.getElementById('featuredProductsDots');
  if (!track || !dots) return;
  const defaultBanner = 'https://images.unsplash.com/photo-1522335789203-aabd1fc54bc9?auto=format&fit=crop&w=1200&q=80';
  const productList = window.AppState.products || [];
  const customImages = (Array.isArray(window.AppState.dayBannerCustomImages) ? window.AppState.dayBannerCustomImages : [])
    .filter(url => isValidImageUrl(url));
  const selectedIds = (Array.isArray(window.AppState.dayBannerSelection) ? window.AppState.dayBannerSelection : [])
    .filter(id => typeof id === 'string');
  const selectedImages = selectedIds.length ? productList.filter(p => selectedIds.includes(String(p.id))).map(p => getProductImages(p)[0]).filter(Boolean) : [];
  const fallbackImages = productList.map(p => getProductImages(p)[0]).filter(Boolean).slice(0, 3);
  const images = [...new Set(customImages.length ? customImages : selectedImages.length ? selectedImages : fallbackImages)].slice(0, 6);
  const bannerImages = images.length ? images : [defaultBanner];
  const bannerSignature = JSON.stringify([bannerImages, CrisHome.settings(window.AppState.homeDesign)]);
  if (track.dataset.bannerSignature === bannerSignature && track.children.length) { /* Reuse images while restoring carousel controls below. */ } else {
  track.dataset.bannerSignature = bannerSignature;
  track.innerHTML = bannerImages.map((image, index) => `
    <div class="w-full flex-shrink-0 relative">
      <div class="premium-hero-slide">
        <div class="premium-hero-image-wrap"><div class="cris-hero-image-backdrop" aria-hidden="true"></div><img ${responsivePhotoAttributes(image, 'hero')} alt="Producto destacado ${index + 1}" width="850" height="550" loading="${index === 0 ? 'eager' : 'lazy'}" fetchpriority="${index === 0 ? 'high' : 'low'}" decoding="async" onerror="window.handleProductImageError(this)" class="premium-hero-image"></div>
      </div>
    </div>
  `).join('');
  const firstBanner = track.querySelector('img');
  firstBanner?.addEventListener('load', () => requestAnimationFrame(() => {
    const frame = track.closest('.premium-featured-frame')?.getBoundingClientRect();
    if (!frame?.height || !frame.width) return;
    try {
      const saved = JSON.parse(localStorage.getItem('cris_hero_aspect') || '{}');
      saved[Math.round(innerWidth / 64)] = +(frame.width / frame.height).toFixed(3);
      localStorage.setItem('cris_hero_aspect', JSON.stringify(saved));
    } catch (_) {}
  }), { once: true });
  }
  dots.innerHTML = bannerImages.map((_, index) => `
    <button type="button" class="h-2.5 w-2.5 rounded-full ${index === 0 ? 'bg-brand-500' : 'bg-white/80'} shadow-sm transition-all" aria-label="Diapositiva ${index + 1}"></button>
  `).join('');
  let activeSlide = 0;
  track.style.transform = 'translateX(0%)';
  const showSlide = index => {
    activeSlide = (index + bannerImages.length) % bannerImages.length;
    track.style.transform = `translateX(-${activeSlide * 100}%)`;
    dots.querySelectorAll('button').forEach((b,i)=>b.classList.toggle('bg-brand-500',i===activeSlide));
  };
  const manualSlide = index => { showSlide(index); crisBannerPausedUntil = Date.now() + 8000; };
  document.getElementById('bannerPrevBtn').onclick = () => manualSlide(activeSlide - 1);
  document.getElementById('bannerNextBtn').onclick = () => manualSlide(activeSlide + 1);
  dots.querySelectorAll('button').forEach((b,i)=>b.onclick=()=>manualSlide(i));
  // El contenido y orden de banners se comparte con PC; sólo se añade movimiento.
  // Evitar acumulación de intervalos al recibir nuevas configuraciones desde Firebase.
  const home = CrisHome.settings(window.AppState.homeDesign);
  document.getElementById("bannerPrevBtn").hidden = document.getElementById("bannerNextBtn").hidden = bannerImages.length < 2 || !home.heroArrows;
  dots.hidden = bannerImages.length < 2;
  if (home.heroAuto && bannerImages.length > 1 && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    crisBannerAutoplay = window.setInterval(() => {
      const hidden = document.hidden || !track.isConnected;
      const busy = Date.now() < crisBannerPausedUntil ||
        (window.matchMedia('(hover:hover)').matches && !!track.closest('#dailyProductsSection')?.matches(':hover'));
      if (!hidden && !busy) showSlide(activeSlide + 1);
    }, home.heroSeconds * 1000);
  }
  // Swipe horizontal nativo: sin alterar las flechas, los puntos ni el catálogo.
  track.ontouchstart = event => {
    const touch = event.changedTouches?.[0];
    crisBannerTouchStart = touch ? { x:touch.clientX, y:touch.clientY } : null;
  };
  track.ontouchend = event => {
    const touch = event.changedTouches?.[0];
    if (!touch || !crisBannerTouchStart) return;
    const dx = touch.clientX - crisBannerTouchStart.x;
    const dy = touch.clientY - crisBannerTouchStart.y;
    crisBannerTouchStart = null;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.3) manualSlide(activeSlide + (dx < 0 ? 1 : -1));
  };
  track.querySelectorAll('[data-scroll-catalog]').forEach(button => button.addEventListener('click', () => document.getElementById('catalogSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' })));
}

function homeCard(p, isNew, index = 0) {
  const card=document.createElement('article');card.className='cris-home-card';
  const media=document.createElement('span');media.className='cris-home-card-media';
  const img=document.createElement('img');img.width=640;img.height=640;img.loading=isNew&&index<4?'eager':'lazy';img.decoding='async';applyResponsivePhoto(img,getProductImages(p)[0]||DEFAULT_PRODUCT_IMAGE,'card');img.alt=p.name;img.onerror=()=>window.handleProductImageError(img);
  media.append(img);
  const name=document.createElement('strong');name.textContent=p.name;
  const detail=document.createElement('button');detail.type='button';detail.append(media,name);detail.addEventListener('click',()=>openProductModal(p.id));
  const footer=document.createElement('div');footer.className='cris-home-card-footer';
  const priceRow=document.createElement('div');priceRow.className='cris-card-price-group';
  const price=document.createElement('span');price.className='home-price';price.textContent='$'+Number(p.price||0).toFixed(2);
  const lastUnit=document.createElement('span');lastUnit.className='cris-last-unit';lastUnit.dataset.lastUnit='';lastUnit.textContent='Última unidad';lastUnit.hidden=getEffectiveProductStock(p)!==1;
  priceRow.append(price,lastUnit);
  const fav=document.createElement('button');fav.type='button';fav.className='home-fav';fav.dataset.productId=p.id;fav.dataset.favoriteProduct=p.id;fav.dataset.productName=p.name;fav.setAttribute('aria-pressed',String(isProductFavorite(p.id)));fav.innerHTML=lucideIconMarkup('heart');fav.setAttribute('aria-label','Guardar '+p.name+' en favoritos');fav.onclick=event=>{event.stopPropagation();toggleFavorite(p.id);};
  const action=document.createElement('button');action.type='button';action.className='home-action';action.dataset.cartProduct=p.id;action.dataset.productName=p.name;const actionLabel=p.variants?.length?'Elegir tono':p.sizes?.length?'Elegir talla':'Agregar al carrito';action.innerHTML=`${lucideIconMarkup('shopping-bag')}<span>${actionLabel}</span>`;action.onclick=event=>{event.stopPropagation();handleExteriorCartButtonClick(p.id,action,action.dataset.quickTone || null);};
  const badge=document.createElement('span');badge.className='premium-new-badge';const discount=Number(p.discountPercent);badge.textContent=isNew?'Nuevo':Number.isFinite(discount)&&discount>0&&discount<=100?`-${discount}%`:'Oferta';card.append(badge);
  footer.append(priceRow,action);
  card.append(detail,fav,footer);installQuickTones(p,card,action);return card;
}
function homeEligible(p){return Number(p.stock)>0 && p.hidden!==true && window.isPubliclyEligibleRelatedProduct(p);}
let arrivalsRenderSignature = null;
let newArrivalsResizeObserver = null;
let newArrivalsAllowArrows = true;
function syncNewArrivalsAdaptiveLayout() {
  const section = document.getElementById('newArrivalsSection');
  const track = document.getElementById('newArrivalsTrack');
  const prevBtn = document.getElementById('newArrivalsPrevious');
  const nextBtn = document.getElementById('newArrivalsNext');
  if (!section || !track || section.classList.contains('hidden')) {
    if (prevBtn) prevBtn.hidden = true;
    if (nextBtn) nextBtn.hidden = true;
    return;
  }
  const children = Array.from(track.children);
  const count = children.length;
  const styles = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(track) : null;
  const gap = parseFloat(styles?.columnGap || styles?.gap || '16') || 16;
  const contentWidth = children.reduce((sum, child) => sum + (child.getBoundingClientRect?.().width || child.offsetWidth || 0), 0)
    + Math.max(0, count - 1) * gap;
  const availableWidth = track.clientWidth || track.getBoundingClientRect?.().width || 0;
  const hasOverflow = count > 1 && availableWidth > 0
    ? (contentWidth > availableWidth + 4 || track.scrollWidth > availableWidth + 4)
    : false;
  section.dataset.arrivalsCount = String(count);
  section.dataset.arrivalsMode = count <= 1 ? 'single' : count <= 3 ? 'group' : 'carousel';
  section.dataset.arrivalsOverflow = hasOverflow ? 'true' : 'false';
  const showArrows = Boolean(hasOverflow && newArrivalsAllowArrows);
  if (prevBtn) prevBtn.hidden = !showArrows;
  if (nextBtn) nextBtn.hidden = !showArrows;
}
let newArrivalsResizeFallbackBound = false;
function ensureNewArrivalsResizeObserver(track) {
  if (!track) return;
  if (typeof window.ResizeObserver === 'function') {
    if (newArrivalsResizeObserver) return;
    newArrivalsResizeObserver = new window.ResizeObserver(() => {
      syncNewArrivalsAdaptiveLayout();
    });
    newArrivalsResizeObserver.observe(track);
  } else if (!newArrivalsResizeFallbackBound) {
    newArrivalsResizeFallbackBound = true;
    window.addEventListener('resize', syncNewArrivalsAdaptiveLayout, { passive: true });
  }
}
window.addEventListener('pagehide', () => {
  if (newArrivalsResizeObserver) {
    newArrivalsResizeObserver.disconnect();
    newArrivalsResizeObserver = null;
  }
  if (newArrivalsResizeFallbackBound) {
    window.removeEventListener('resize', syncNewArrivalsAdaptiveLayout);
    newArrivalsResizeFallbackBound = false;
  }
});
function renderNewArrivals() {
  const section=document.getElementById('newArrivalsSection'),track=document.getElementById('newArrivalsTrack');if(!section||!track)return;
  const c=CrisHome.settings(window.AppState.homeDesign);
  newArrivalsAllowArrows = c.arrivalsArrows !== false;
  const arrivals=[...(window.AppState.products||[])].filter(product=>homeEligible(product)&&window.isProductNew(product)).sort((a,b)=>window.productNewnessDate(b)-window.productNewnessDate(a)).slice(0,c.arrivalsLimit);
  section.classList.toggle('hidden',!c.arrivals||!arrivals.length);
  const signature=JSON.stringify([c.arrivals,c.arrivalsAuto,c.arrivalsSeconds,c.arrivalsDirection,c.arrivalsArrows,arrivals.map(p=>[p.id,p.name,p.price,p.stock,p.image,p.images,p.variants])]);
  if(signature===arrivalsRenderSignature){syncNewArrivalsAdaptiveLayout();syncProductCardStates();return;}
  arrivalsRenderSignature=signature;track.replaceChildren(...arrivals.map((p,idx)=>homeCard(p,true,idx)));
  track.scrollLeft = 0;
  CrisHome.carousel(track,document.getElementById('newArrivalsPrevious'),document.getElementById('newArrivalsNext'),{auto:c.arrivalsAuto&&arrivals.length>1,seconds:c.arrivalsSeconds,direction:c.arrivalsDirection,arrows:c.arrivalsArrows});
  ensureNewArrivalsResizeObserver(track);
  syncNewArrivalsAdaptiveLayout();
  if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(syncNewArrivalsAdaptiveLayout);
  syncProductCardStates();
}
function renderHomeOffers(){const c=CrisHome.settings(window.AppState.homeDesign),section=document.getElementById('homeOffers'),track=document.getElementById('offersTrack');const products=(window.AppState.products||[]).filter(p=>homeEligible(p)&&(Number(p.discount||p.discountPercent||0)>0||p.onSale===true)).slice(0,c.offersLimit);section.hidden=!c.offers||!products.length;track.replaceChildren(...products.map(p=>homeCard(p,false)));CrisHome.carousel(track,document.getElementById('offersPrev'),document.getElementById('offersNext'),{auto:c.offersAuto&&c.offers,seconds:c.offersSeconds,direction:c.offersDirection,arrows:c.offersArrows});syncProductCardStates();}
function renderHomeCategories(){
  const section=document.getElementById('homeCategories'),track=document.getElementById('homeCategoryTrack');
  if(!section||!track)return;
  const activeFamily = String(window.AppState.currentFamily || 'all');
  const activeFamilyKey = activeFamily !== 'all' ? normalizeBrandKey(activeFamily) : '';
  const activeSubKey = window.AppState.currentSubfamily && window.AppState.currentSubfamily !== 'all'
    ? normalizeBrandKey(window.AppState.currentSubfamily) : '';
  const map=new Map();
  for(const p of window.AppState.products||[]){
    const label=CrisHome.category(p.subfamily);
    if(!label||!homeEligible(p))continue;
    if(activeFamilyKey && normalizeBrandKey(p.family)!==activeFamilyKey)continue;
    const key=normalizeBrandKey(p.family)+'|'+normalizeBrandKey(label);
    if(!map.has(key))map.set(key,{p,label,key});
  }
  const orderList = Array.isArray(window.AppState.categoryOrder) ? window.AppState.categoryOrder : [];
  const orderMap = new Map(orderList.map((k, idx) => [k, idx]));
  const entries=[...map.values()].sort((a, b) => {
    const ia = orderMap.has(a.key) ? orderMap.get(a.key) : Number.POSITIVE_INFINITY;
    const ib = orderMap.has(b.key) ? orderMap.get(b.key) : Number.POSITIVE_INFINITY;
    if (ia !== ib) return ia - ib;
    return 0;
  });
  section.hidden=window.AppState.inventoryLoaded?!map.size:false;
  const prevBtn = document.getElementById('homeCategoriesPrev');
  const nextBtn = document.getElementById('homeCategoriesNext');
  if(!entries.length){
    track.replaceChildren();
    if (prevBtn) prevBtn.hidden = true;
    if (nextBtn) nextBtn.hidden = true;
    return;
  }
  let draggedRecently = false;
  const buildCard = ({p,label}) => {
    const isActive = Boolean(activeSubKey && normalizeBrandKey(p.subfamily) === activeSubKey && (!activeFamilyKey || normalizeBrandKey(p.family) === activeFamilyKey));
    const b=document.createElement('button');
    b.type='button';
    b.className=isActive ? 'cris-cat-card is-active' : 'cris-cat-card';
    b.setAttribute('aria-pressed', String(isActive));
    const circle=document.createElement('span');
    circle.className='cris-cat-circle';
    const img=document.createElement('img');
    img.loading='lazy';img.decoding='async';img.draggable=false;
    const key = normalizeBrandKey(p.family) + '|' + normalizeBrandKey(label);
    const customCategoryLogo = window.AppState.categoryLogos?.[key] || '';
    if (isValidImageUrl(customCategoryLogo)) {
      applyResponsivePhoto(img, customCategoryLogo, 'icon');
    } else {
      img.src = getCategoryAutoLogoUri(label, p.family);
    }
    img.alt='';
    circle.append(img);
    const title=document.createElement('span');
    title.className='cris-cat-title';
    title.textContent=label;
    b.append(circle,title);
    b.onclick=()=>{
      if (draggedRecently) return;
      if (isActive) {
        window.AppState.currentSubfamily = 'all';
        renderCatalog();
        renderHomeCategories();
        return;
      }
      setMainFamily(p.family);
      window.AppState.currentSubfamily=p.subfamily;
      window.AppState.searchQuery='';
      const input=document.getElementById('searchInput');
      if(input)input.value='';
      renderCatalog();
      renderHomeCategories();
      document.getElementById('catalogSection').scrollIntoView({block:'start'});
    };
    return b;
  };
  track.replaceChildren(...entries.map(item => buildCard(item)));
  if (track.dataset.familyKey !== activeFamilyKey) {
    track.dataset.familyKey = activeFamilyKey;
    track.scrollLeft = 0;
  }
  const syncArrows = () => {
    const canScroll = track.scrollWidth > track.clientWidth + 4;
    if (prevBtn) prevBtn.hidden = !canScroll;
    if (nextBtn) nextBtn.hidden = !canScroll;
  };
  requestAnimationFrame(syncArrows);
  let dragging = false;
  let startX = 0;
  let startScroll = 0;
  let moved = 0;
  track.onpointerdown = event => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    dragging = true;
    moved = 0;
    startX = event.clientX;
    startScroll = track.scrollLeft;
    track.classList.add('is-dragging');
  };
  track.onpointermove = event => {
    if (!dragging) return;
    const dx = event.clientX - startX;
    moved = Math.max(moved, Math.abs(dx));
    track.scrollLeft = startScroll - dx;
  };
  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    track.classList.remove('is-dragging');
    if (moved > 8) {
      draggedRecently = true;
      setTimeout(() => { draggedRecently = false; }, 120);
    }
  };
  track.onpointerup = endDrag;
  track.onpointercancel = endDrag;
  track.onpointerleave = endDrag;
  const stepBy = dir => {
    const cardW = (track.firstElementChild?.getBoundingClientRect().width || 124) + 12;
    track.scrollBy({ left: dir * cardW * 2, behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ? 'auto' : 'smooth' });
  };
  if (prevBtn) prevBtn.onclick = () => stepBy(-1);
  if (nextBtn) nextBtn.onclick = () => stepBy(1);
}
function applyHomeDesign(){renderNewArrivals();renderHomeOffers();renderHomeCategories();}
window.addEventListener('load',()=>{applyHomeDesign();setInterval(renderNewArrivals,60000);},{once:true});
let homeResizeTimer;window.addEventListener('resize',()=>{clearTimeout(homeResizeTimer);homeResizeTimer=setTimeout(()=>{renderBrandMarquee();},200);},{passive:true});

let modalImages = [];
let modalGalleryItems = [];
let modalGalleryData = null;
let modalImageIndex = 0;
let modalGallerySignature = '';
let modalProduct = null;
let selectedTone = '';
let modalPreviousScrollState = null;
let productModalReturnFocus = null;
let imageViewerReturnFocus = null;
let activeModalSyncToneFromGallery = null;

function normalizeGalleryUrlKey(rawUrl) {
  const clean = String(rawUrl || '').trim();
  if (!clean) return '';
  if (/^data:image\//i.test(clean)) return clean;
  if (isValidImageUrl(clean)) return optimizeCloudinaryImageUrl(clean);
  return clean;
}

// Galería unificada permanente: combina foto principal, generales y fotos reales de todas las variantes.
// Elimina duplicados visuales por URL normalizada sin perder las asociaciones con sus variantes.
function buildUnifiedProductGallery(product = {}) {
  const entries = [];
  const byKey = new Map();
  const variantFirstIndex = new Map();
  const variantPhotoCounts = new Map();

  const registerImage = (rawUrl, meta) => {
    const originalUrl = String(rawUrl || '').trim();
    if (!originalUrl || originalUrl === DEFAULT_PRODUCT_IMAGE) return;
    const isData = /^data:image\//i.test(originalUrl);
    if (!isData && !isValidImageUrl(originalUrl)) return;
    const optimizedUrl = isData ? originalUrl : optimizeCloudinaryImageUrl(originalUrl);
    const key = normalizeGalleryUrlKey(originalUrl);
    if (!key) return;

    let entryIndex = byKey.get(key);
    if (entryIndex === undefined) {
      entryIndex = entries.length;
      byKey.set(key, entryIndex);
      entries.push({
        originalUrl,
        optimizedUrl,
        type: meta.type,
        variantId: meta.variantId || '',
        toneName: meta.toneName || '',
        variantPhotoIndex: meta.variantPhotoIndex ?? null,
        hasGeneral: meta.type === 'general',
        variants: []
      });
    } else if (meta.type === 'general') {
      entries[entryIndex].hasGeneral = true;
    }

    if (meta.type === 'variant' && meta.toneName) {
      const entry = entries[entryIndex];
      const alreadyLinked = entry.variants.some(item => item.variantId === meta.variantId && item.toneName === meta.toneName);
      if (!alreadyLinked) {
        entry.variants.push({
          variantId: meta.variantId,
          toneName: meta.toneName,
          variantPhotoIndex: meta.variantPhotoIndex
        });
      }
      if (!entry.toneName) {
        entry.variantId = meta.variantId;
        entry.toneName = meta.toneName;
        entry.variantPhotoIndex = meta.variantPhotoIndex;
      }
      if (!variantFirstIndex.has(meta.toneName)) {
        variantFirstIndex.set(meta.toneName, entryIndex);
      }
      variantPhotoCounts.set(meta.toneName, (variantPhotoCounts.get(meta.toneName) || 0) + 1);
    }
  };

  // 1. Fotografía principal y fotografías generales restantes en su orden original.
  const generalImages = getProductImages(product).filter(url => url && url !== DEFAULT_PRODUCT_IMAGE);
  generalImages.forEach(url => {
    registerImage(url, { type: 'general', variantId: '', toneName: '', variantPhotoIndex: null });
  });

  // 2. Fotografías reales de cada tono/variante en el orden configurado (sin muestras de solo color).
  const variants = Array.isArray(product.variants) ? product.variants : [];
  variants.forEach((variant, variantIdx) => {
    const toneName = String(variant?.name || '').trim();
    if (!toneName) return;
    const variantId = String(variant?.sku || variant?.id || `variant-${variantIdx}`).trim();
    const variantUrls = (window.getProductVariantImageUrls?.(variant) || [])
      .filter(src => src && (isValidImageUrl(src) || /^data:image\//i.test(src)));
    variantUrls.forEach((url, photoIdx) => {
      registerImage(url, {
        type: 'variant',
        variantId,
        toneName,
        variantPhotoIndex: photoIdx
      });
    });
  });

  if (!entries.length) {
    entries.push({
      originalUrl: DEFAULT_PRODUCT_IMAGE,
      optimizedUrl: DEFAULT_PRODUCT_IMAGE,
      type: 'general',
      variantId: '',
      toneName: '',
      variantPhotoIndex: null,
      hasGeneral: true,
      variants: []
    });
  }

  return { entries, variantFirstIndex, variantPhotoCounts };
}

function scrollThumbnailIntoHorizontalView(gallery, activeBtn) {
  if (!gallery || !activeBtn || gallery.scrollWidth <= gallery.clientWidth + 2) return;
  const targetLeft = Math.max(
    0,
    Math.min(
      activeBtn.offsetLeft - (gallery.clientWidth - activeBtn.offsetWidth) / 2,
      gallery.scrollWidth - gallery.clientWidth
    )
  );
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  if (typeof gallery.scrollTo === 'function') {
    gallery.scrollTo({ left: targetLeft, behavior: reduced ? 'auto' : 'smooth' });
  } else {
    gallery.scrollLeft = targetLeft;
  }
}

function analyzeProductDetail(product = {}) {
  const variants = Array.isArray(product.variants) ? product.variants : [];
  const sizes = Array.isArray(product.sizes) ? product.sizes : [];
  const hasVisualVariants = variants.some(variant => Boolean(
    variant?.hasHex ||
    (variant?.swatchImage && isValidImageUrl(variant.swatchImage)) ||
    (window.getProductVariantImageUrls?.(variant) || []).some(src => src && isValidImageUrl(src))
  ));
  let variantLayout = 'none';
  if (variants.length > 0) {
    if (!hasVisualVariants) variantLayout = 'pills';
    else if (variants.length <= 4) variantLayout = 'compact-cards';
    else variantLayout = 'swatch-grid';
  }
  const familyKey = normalizeBrandKey(product.family || '');
  const subKey = normalizeBrandKey(product.subfamily || '');
  const isCosmeticContext = /cosm|maquill|labial|base|rubor|sombra|polvo|corrector|deline|esmalte|ceja|pesta|tinte/.test(`${familyKey} ${subKey}`);
  const hasHexVariants = variants.some(variant => Boolean(variant?.hasHex));
  const useToneLabel = isCosmeticContext || hasHexVariants;
  return {
    variants,
    sizes,
    hasVisualVariants,
    variantLayout,
    variantLabel: useToneLabel ? 'Tono' : 'Opción',
    variantPlaceholder: useToneLabel ? 'Selecciona un tono' : 'Selecciona una opción',
    variantPrompt: useToneLabel ? 'Debes seleccionar un tono para continuar.' : 'Debes seleccionar una opción para continuar.',
    variantGroupAria: useToneLabel ? 'Tonos disponibles' : 'Opciones disponibles'
  };
}

function syncZoomButtonState(isZoomed) {
  const zoomBtn = document.getElementById('productZoomToggle');
  if (!zoomBtn) return;
  zoomBtn.setAttribute('aria-pressed', String(Boolean(isZoomed)));
  zoomBtn.setAttribute('aria-label', isZoomed ? 'Reducir imagen' : 'Acercar imagen');
  zoomBtn.innerHTML = `${lucideIconMarkup(isZoomed ? 'zoom-out' : 'zoom-in')}<span class="sr-only">Zoom</span>`;
}

const DETAIL_IMAGE_CACHE_LIMIT = 80;
const modalDecodedImageCache = new Map();
const modalInflightImageLoads = new Map();
let modalMainImageRequestId = 0;
let modalViewerImageRequestId = 0;

function getDetailImageCacheKey(value, mode = 'detail') {
  const src = String(value || '').trim();
  if (!src || src === DEFAULT_PRODUCT_IMAGE) return DEFAULT_PRODUCT_IMAGE;
  if (mode === 'viewer') return `viewer::${src}`;
  return fastPhotoUrl(src, PHOTO_SIZES.detail.widths.at(-1)) || src;
}

function rememberDecodedDetailImage(cacheKey, meta) {
  if (!cacheKey || cacheKey === DEFAULT_PRODUCT_IMAGE) return;
  if (modalDecodedImageCache.has(cacheKey)) modalDecodedImageCache.delete(cacheKey);
  modalDecodedImageCache.set(cacheKey, meta);
  while (modalDecodedImageCache.size > DETAIL_IMAGE_CACHE_LIMIT) {
    const oldestKey = modalDecodedImageCache.keys().next().value;
    modalDecodedImageCache.delete(oldestKey);
  }
}

function setModalImageLoadingState(image, isLoading) {
  if (image) {
    image.classList.toggle('is-loading', Boolean(isLoading));
    image.setAttribute('aria-busy', String(Boolean(isLoading)));
  }
  const loader = document.getElementById('productDetailImageLoader');
  if (loader) loader.hidden = !isLoading;
}

function setViewerImageLoadingState(image, isLoading) {
  if (image) {
    image.classList.toggle('is-loading', Boolean(isLoading));
    image.setAttribute('aria-busy', String(Boolean(isLoading)));
  }
  const loader = document.getElementById('productImageViewerLoader');
  if (loader) loader.hidden = !isLoading;
}

function loadAndDecodeDetailImage(value, { priority = 'low', fallbackOriginal = '', mode = 'detail' } = {}) {
  const src = String(value || '').trim() || DEFAULT_PRODUCT_IMAGE;
  const cacheKey = getDetailImageCacheKey(src, mode);
  if (cacheKey === DEFAULT_PRODUCT_IMAGE) {
    return Promise.resolve({ ok: true, usedOriginal: false, resolvedUrl: DEFAULT_PRODUCT_IMAGE });
  }
  if (modalDecodedImageCache.has(cacheKey)) {
    const cached = modalDecodedImageCache.get(cacheKey);
    rememberDecodedDetailImage(cacheKey, cached);
    return Promise.resolve({ ok: true, ...cached });
  }
  if (modalInflightImageLoads.has(cacheKey)) {
    return modalInflightImageLoads.get(cacheKey);
  }
  const promise = new Promise(resolve => {
    const probe = new Image();
    probe.decoding = 'async';
    try { probe.fetchPriority = priority; } catch (_) {}
    let triedOriginal = false;
    const finishSuccess = () => {
      const decodePromise = typeof probe.decode === 'function'
        ? probe.decode().catch(() => {})
        : Promise.resolve();
      decodePromise.then(() => {
        if (!probe.naturalWidth) {
          resolve({ ok: false });
          return;
        }
        const meta = {
          usedOriginal: triedOriginal,
          resolvedUrl: probe.currentSrc || probe.src || src
        };
        rememberDecodedDetailImage(cacheKey, meta);
        resolve({ ok: true, ...meta });
      });
    };
    probe.onload = finishSuccess;
    probe.onerror = () => {
      const original = String(fallbackOriginal || '').trim();
      if (!triedOriginal && original && original !== probe.src && isValidImageUrl(original)) {
        triedOriginal = true;
        probe.removeAttribute('srcset');
        probe.removeAttribute('sizes');
        probe.src = original;
        return;
      }
      resolve({ ok: false });
    };
    if (mode === 'viewer') {
      probe.src = src;
    } else {
      applyResponsivePhoto(probe, src, 'detail');
    }
    if (probe.complete && probe.naturalWidth > 0) {
      probe.onload = null;
      probe.onerror = null;
      finishSuccess();
    }
  }).finally(() => {
    modalInflightImageLoads.delete(cacheKey);
  });
  modalInflightImageLoads.set(cacheKey, promise);
  return promise;
}

function preloadAdjacentModalImages(activeIndex, mode = 'detail') {
  const total = modalImages.length;
  if (total < 2) return;
  const neighbors = new Set([
    (activeIndex + 1) % total,
    (activeIndex - 1 + total) % total
  ]);
  neighbors.delete(activeIndex);
  for (const neighborIndex of neighbors) {
    const neighborSrc = modalImages[neighborIndex];
    if (!neighborSrc || neighborSrc === DEFAULT_PRODUCT_IMAGE) continue;
    const cacheKey = getDetailImageCacheKey(neighborSrc, mode);
    if (modalDecodedImageCache.has(cacheKey) || modalInflightImageLoads.has(cacheKey)) continue;
    const neighborEntry = modalGalleryItems[neighborIndex];
    loadAndDecodeDetailImage(neighborSrc, {
      priority: 'low',
      fallbackOriginal: neighborEntry?.originalUrl || neighborSrc,
      mode
    });
  }
}

function syncProductImageViewerUi() {
  const viewer = document.getElementById('productImageViewer');
  if (!viewer || viewer.classList.contains('hidden')) return;
  const viewerRequestId = ++modalViewerImageRequestId;
  const image = document.getElementById('productImageViewerImage');
  const prevBtn = document.getElementById('productImageViewerPrevBtn');
  const nextBtn = document.getElementById('productImageViewerNextBtn');
  const counter = document.getElementById('productImageViewerCounter');
  const multiple = modalImages.length > 1;
  const activeIndex = modalImageIndex;
  const activeEntry = modalGalleryItems[activeIndex] || null;
  if (prevBtn) prevBtn.hidden = !multiple;
  if (nextBtn) nextBtn.hidden = !multiple;
  if (counter) {
    counter.textContent = `${activeIndex + 1} / ${modalImages.length}`;
    counter.hidden = !multiple;
  }
  if (!image) return;
  const targetSrc = modalImages[activeIndex] || DEFAULT_PRODUCT_IMAGE;
  const viewerCacheKey = getDetailImageCacheKey(targetSrc, 'viewer');
  const activeToneLabel = selectedTone || (activeEntry && !activeEntry.hasGeneral && activeEntry.variants.length === 1 ? activeEntry.toneName : '');
  image.alt = `${modalProduct?.name || 'Producto'}${activeToneLabel ? `, tono ${activeToneLabel}` : ''}, fotografía ${activeIndex + 1} de ${modalImages.length}`;
  const targetAlt = image.alt;

  const commitViewerImage = (meta = null) => {
    delete image.dataset.imageFailed;
    delete image.dataset.crisFullTried;
    image.onerror = function () {
      if (viewerRequestId !== modalViewerImageRequestId) return;
      setViewerImageLoadingState(this, false);
      window.handleProductImageError(this);
    };
    if (meta?.usedOriginal && meta.resolvedUrl) {
      image.src = meta.resolvedUrl;
    } else {
      image.src=modalImages[modalImageIndex]||DEFAULT_PRODUCT_IMAGE;
    }
    image.alt = targetAlt;
    image.dataset.activeViewerKey = viewerCacheKey;
    setViewerImageLoadingState(image, false);
    preloadAdjacentModalImages(activeIndex, 'viewer');
  };

  const cachedMeta = modalDecodedImageCache.get(viewerCacheKey);
  const sameLoadedInViewer = image.dataset.activeViewerKey === viewerCacheKey && image.complete && image.naturalWidth > 0 && !image.dataset.imageFailed;
  if (viewerCacheKey === DEFAULT_PRODUCT_IMAGE || cachedMeta || sameLoadedInViewer) {
    if (cachedMeta) rememberDecodedDetailImage(viewerCacheKey, cachedMeta);
    commitViewerImage(cachedMeta || null);
    return;
  }

  image.alt = targetAlt;
  image.onerror = null;
  setViewerImageLoadingState(image, true);
  loadAndDecodeDetailImage(targetSrc, {
    priority: 'high',
    fallbackOriginal: activeEntry?.originalUrl || targetSrc,
    mode: 'viewer'
  }).then(result => {
    if (viewerRequestId !== modalViewerImageRequestId || viewer.classList.contains('hidden') || !modalProduct) return;
    if (result.ok) {
      commitViewerImage(result);
      return;
    }
    delete image.dataset.imageFailed;
    delete image.dataset.fullSrc;
    image.dataset.crisFullTried = 'true';
    image.dataset.activeViewerKey = '';
    image.alt = targetAlt;
    setViewerImageLoadingState(image, false);
    window.handleProductImageError(image);
    preloadAdjacentModalImages(activeIndex, 'viewer');
  });
}

const showModalImage = (index, options = {}) => {
  if (!modalImages.length) return;
  // 1. Invalidar cualquier solicitud anterior mediante un identificador de versión creciente.
  const requestId = ++modalMainImageRequestId;
  const shouldSyncTone = options.syncTone === true;
  modalImageIndex = (index + modalImages.length) % modalImages.length;
  const activeIndex = modalImageIndex;
  const activeEntry = modalGalleryItems[activeIndex] || null;
  if (shouldSyncTone && activeEntry) {
    activeModalSyncToneFromGallery?.(activeEntry);
  }
  const image = document.getElementById('productDetailMainImage');
  const activeToneLabel = selectedTone || (activeEntry && !activeEntry.hasGeneral && activeEntry.variants.length === 1 ? activeEntry.toneName : '');
  const activeAlt = `${modalProduct?.name || 'Producto'}${activeToneLabel ? `, tono ${activeToneLabel}` : ''}, fotografía ${activeIndex + 1} de ${modalImages.length}`;
  const targetSrc = modalImages[activeIndex] || DEFAULT_PRODUCT_IMAGE;
  const cacheKey = getDetailImageCacheKey(targetSrc);
  const multipleImages = modalImages.length > 1;
  const mediaWrap = image.closest('.cris-detail-media');
  if (mediaWrap) mediaWrap.dataset.singleImage = String(!multipleImages);
  const counter = document.getElementById('productDetailImageCounter');
  counter.textContent = `${activeIndex + 1} de ${modalImages.length}`;
  counter.hidden = !multipleImages;
  image.classList.remove('cris-zoomed');
  image.style.transform = '';
  syncZoomButtonState(false);
  document.getElementById('productDetailPrevBtn').hidden = !multipleImages;
  document.getElementById('productDetailNextBtn').hidden = !multipleImages;
  document.getElementById('productZoomToggle').hidden = false;
  const gallery = document.getElementById('productDetailGallery');
  gallery.hidden = !multipleImages;
  const nextSignature = multipleImages ? `${modalProduct?.id || ''}::${JSON.stringify(modalImages)}` : '';
  if (nextSignature !== modalGallerySignature) {
    modalGallerySignature = nextSignature;
    gallery.replaceChildren();
    if (multipleImages) {
      modalImages.forEach((src, i) => {
        const entry = modalGalleryItems[i];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'product-detail-thumbnail h-14 w-14 shrink-0 overflow-hidden rounded-lg border';
        const thumbHint = entry && !entry.hasGeneral && entry.variants.length === 1 ? entry.toneName : '';
        btn.setAttribute('aria-label', thumbHint ? `Mostrar fotografía ${i + 1} de ${modalImages.length}: ${thumbHint}` : `Mostrar fotografía ${i + 1} de ${modalImages.length}`);
        if (thumbHint) btn.title = thumbHint;
        btn.dataset.galleryIndex = String(i);
        btn.dataset.galleryType = entry?.type || 'general';
        if (thumbHint) btn.dataset.variantTone = thumbHint;
        btn.setAttribute('aria-current', String(i === activeIndex));
        const thumb = document.createElement('img');
        thumb.loading = i < 6 ? 'eager' : 'lazy';
        thumb.decoding = 'async';
        thumb.src = fastPhotoUrl(src, 160);
        thumb.alt = thumbHint ? `${thumbHint} (${i + 1})` : 'Fotografía ' + (i + 1);
        thumb.className = 'h-full w-full object-contain bg-white';
        thumb.onerror = () => window.handleProductImageError(thumb);
        btn.append(thumb);
        btn.onclick = () => showModalImage(i, { syncTone: true });
        gallery.append(btn);
      });
    }
  } else if (!multipleImages) {
    if (gallery.childElementCount) gallery.replaceChildren();
  } else if (multipleImages) {
    let activeThumb = null;
    gallery.querySelectorAll('.product-detail-thumbnail').forEach((btn, i) => {
      const current = i === activeIndex;
      btn.setAttribute('aria-current', String(current));
      if (current) activeThumb = btn;
    });
    if (activeThumb) scrollThumbnailIntoHorizontalView(gallery, activeThumb);
  }

  const commitReadyImage = (meta = null) => {
    delete image.dataset.imageFailed;
    delete image.dataset.crisFullTried;
    image.onerror = () => {
      if (requestId !== modalMainImageRequestId) return;
      setModalImageLoadingState(image, false);
      window.handleProductImageError(image);
    };
    if (meta?.usedOriginal && meta.resolvedUrl) {
      image.removeAttribute('srcset');
      image.removeAttribute('sizes');
      delete image.dataset.fullSrc;
      image.src = meta.resolvedUrl;
    } else {
      // La ficha usa 480–1280 px según la pantalla; el visor ampliado conserva la original.
      applyResponsivePhoto(image, modalImages[modalImageIndex], 'detail');
    }
    image.alt = activeAlt;
    image.dataset.activeImageKey = cacheKey;
    setModalImageLoadingState(image, false);
    preloadAdjacentModalImages(activeIndex);
  };

  // 2 y 3. Si ya está cargada y decodificada (caché o misma imagen lista), mostrarla de inmediato.
  const cachedMeta = modalDecodedImageCache.get(cacheKey);
  const sameLoadedInDom = image.dataset.activeImageKey === cacheKey && image.complete && image.naturalWidth > 0 && !image.dataset.imageFailed;
  if (cacheKey === DEFAULT_PRODUCT_IMAGE || cachedMeta || sameLoadedInDom) {
    if (cachedMeta) rememberDecodedDetailImage(cacheKey, cachedMeta);
    commitReadyImage(cachedMeta || null);
  } else {
    // 4. Ocultar la fotografía anterior y mostrar el indicador discreto mientras carga la nueva.
    image.alt = activeAlt;
    image.onerror = null;
    setModalImageLoadingState(image, true);
    loadAndDecodeDetailImage(targetSrc, {
      priority: 'high',
      fallbackOriginal: activeEntry?.originalUrl || targetSrc
    }).then(result => {
      // 5 y 6. Presentar únicamente la última selección vigente; descartar cargas antiguas.
      if (requestId !== modalMainImageRequestId || !modalProduct) return;
      if (result.ok) {
        commitReadyImage(result);
        return;
      }
      // 8. Error sin bloqueos, bucles ni fotografía obsoleta.
      delete image.dataset.imageFailed;
      delete image.dataset.fullSrc;
      image.dataset.crisFullTried = 'true';
      image.dataset.activeImageKey = '';
      image.alt = activeAlt;
      setModalImageLoadingState(image, false);
      window.handleProductImageError(image);
      preloadAdjacentModalImages(activeIndex);
    });
  }
  syncProductImageViewerUi();
};
// Reutiliza el catálogo ya cargado: no consulta ni modifica Firestore.
let relatedCarouselWired = false;
let relatedCarouselObserver = null;

function syncRelatedCarouselUi() {
  const grid = document.getElementById('productDetailRelatedGrid');
  const controls = document.getElementById('productDetailRelatedControls');
  const prevBtn = document.getElementById('productDetailRelatedPrev');
  const nextBtn = document.getElementById('productDetailRelatedNext');
  const progressWrap = document.getElementById('productDetailRelatedProgressWrap');
  const progressBar = document.getElementById('productDetailRelatedProgressBar');
  const positionLabel = document.getElementById('productDetailRelatedPosition');
  if (!grid) return;

  const totalCards = grid.children.length;
  const maxScroll = Math.max(0, grid.scrollWidth - grid.clientWidth);
  const canScroll = totalCards > 1 && maxScroll > 4;

  if (controls) controls.hidden = !canScroll;
  if (progressWrap) progressWrap.hidden = !canScroll;
  if (!canScroll) {
    if (prevBtn) prevBtn.disabled = true;
    if (nextBtn) nextBtn.disabled = true;
    return;
  }

  const currentScroll = Math.max(0, Math.min(grid.scrollLeft, maxScroll));
  if (prevBtn) prevBtn.disabled = currentScroll <= 2;
  if (nextBtn) nextBtn.disabled = currentScroll >= maxScroll - 2;

  const progress = maxScroll > 0 ? currentScroll / maxScroll : 0;
  if (progressBar) {
    const thumbWidth = Math.max(18, Math.min(100, (grid.clientWidth / Math.max(1, grid.scrollWidth)) * 100));
    const offsetLeft = progress * (100 - thumbWidth);
    progressBar.style.width = `${thumbWidth.toFixed(2)}%`;
    progressBar.style.transform = `translateX(${(offsetLeft / thumbWidth) * 100}%)`;
  }
  if (positionLabel) {
    const firstCard = grid.firstElementChild;
    const cardW = firstCard ? firstCard.getBoundingClientRect().width + 12 : 210;
    const visibleCount = Math.max(1, Math.min(totalCards, Math.round(grid.clientWidth / Math.max(1, cardW))));
    const firstVisible = Math.min(totalCards, Math.max(1, Math.round(currentScroll / Math.max(1, cardW)) + 1));
    const lastVisible = Math.min(totalCards, firstVisible + visibleCount - 1);
    positionLabel.textContent = `${lastVisible} de ${totalCards}`;
  }
}

function wireRelatedCarouselOnce() {
  if (relatedCarouselWired) return;
  const grid = document.getElementById('productDetailRelatedGrid');
  const prevBtn = document.getElementById('productDetailRelatedPrev');
  const nextBtn = document.getElementById('productDetailRelatedNext');
  if (!grid) return;
  relatedCarouselWired = true;

  const stepBy = direction => {
    const firstCard = grid.firstElementChild;
    const cardStep = firstCard ? Math.round(firstCard.getBoundingClientRect().width) + 12 : 220;
    const distance = Math.max(cardStep, Math.floor(grid.clientWidth * 0.8));
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    grid.scrollBy({ left: direction * distance, behavior: reduced ? 'auto' : 'smooth' });
  };

  prevBtn?.addEventListener('click', () => stepBy(-1));
  nextBtn?.addEventListener('click', () => stepBy(1));

  let scrollRaf = 0;
  grid.addEventListener('scroll', () => {
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      syncRelatedCarouselUi();
    });
  }, { passive: true });

  grid.addEventListener('keydown', event => {
    if (event.key === 'ArrowRight') { event.preventDefault(); stepBy(1); }
    else if (event.key === 'ArrowLeft') { event.preventDefault(); stepBy(-1); }
  });

  if (typeof ResizeObserver !== 'undefined') {
    relatedCarouselObserver = new ResizeObserver(() => syncRelatedCarouselUi());
    relatedCarouselObserver.observe(grid);
  } else {
    window.addEventListener('resize', syncRelatedCarouselUi, { passive: true });
  }
}

function renderRelatedProducts(product) {
  const section = document.getElementById('productDetailRelated');
  const grid = document.getElementById('productDetailRelatedGrid');
  if (!section || !grid) return;
  wireRelatedCarouselOnce();
  grid.replaceChildren();
  section.hidden = true;
  const related = window.getRelatedProducts?.(product, window.AppState.products, 12) || [];
  if (!related.length) {
    syncRelatedCarouselUi();
    return;
  }
  related.forEach((relatedProduct, index) => {
    const name = String(relatedProduct.name || 'Producto');
    const hasVariants = Array.isArray(relatedProduct.variants) && relatedProduct.variants.length > 0;
    const hasSizes = Array.isArray(relatedProduct.sizes) && relatedProduct.sizes.length > 0;
    const available = Number(relatedProduct.stock) > 0;
    const price = Number(relatedProduct.price);
    const card = document.createElement('article');
    card.className = 'related-product-card';

    const fav = document.createElement('button');
    fav.type = 'button';
    fav.className = 'related-product-fav';
    fav.dataset.favoriteProduct = relatedProduct.id;
    fav.dataset.productName = name;
    fav.setAttribute('aria-pressed', String(isProductFavorite(relatedProduct.id)));
    fav.setAttribute('aria-label', `Guardar ${name} en favoritos`);
    fav.innerHTML = lucideIconMarkup('heart');
    fav.addEventListener('click', event => {
      event.stopPropagation();
      toggleFavorite(relatedProduct.id);
    });

    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'related-product-open';
    open.setAttribute('aria-label', `Ver ${name}`);
    open.addEventListener('click', () => window.openProductModal(relatedProduct.id));

    const media = document.createElement('span');
    media.className = 'related-product-media';
    const image = document.createElement('img');
    const images = getProductImages(relatedProduct);
    image.loading = 'lazy';
    if (index < 3) image.loading = 'eager';
    image.decoding = 'async';
    applyResponsivePhoto(image, images[0] || DEFAULT_PRODUCT_IMAGE, 'related');
    image.alt = name;
    image.width = 240;
    image.height = 240;
    image.addEventListener('error', () => window.handleProductImageError(image), { once: true });
    media.append(image);

    const label = document.createElement('span');
    label.className = 'related-product-name';
    label.textContent = name;
    label.title = name;
    open.append(media, label);

    const amount = document.createElement('span');
    amount.className = 'related-product-price';
    amount.textContent = `$${(Number.isFinite(price) && price >= 0 ? price : 0).toFixed(2)}`;

    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'related-product-action';
    action.dataset.cartProduct = relatedProduct.id;
    action.dataset.productName = name;
    const baseActionLabel = hasVariants ? 'Elegir tono' : 'Agregar al carrito';
    action.textContent = available ? (hasSizes && !hasVariants ? 'Elegir talla' : baseActionLabel) : 'Agotado';
    action.setAttribute('aria-label', `${action.textContent}: ${name}`);
    action.disabled = !available;
    action.addEventListener('click', event => {
      event.stopPropagation();
      if (!available) return;
      if (getProductCartSummary(relatedProduct.id).inCart) {
        window.toggleCartDrawer(true);
        return;
      }
      if (hasVariants) window.openProductModal(relatedProduct.id);
      else if (hasSizes) window.openProductModal(relatedProduct.id);
      else window.addToCart(relatedProduct.id, null, action);
    });

    card.append(fav, open, amount, action);
    grid.append(card);
  });
  section.hidden = false;
  grid.scrollLeft = 0;
  syncProductCardStates();
  requestAnimationFrame(syncRelatedCarouselUi);
}
window.openProductModal = function(productId) {
  const product = window.AppState.products.find(p => p.id === productId);
  if (!product) return;
  modalMainImageRequestId++;
  modalViewerImageRequestId++;
  modalProduct = product; selectedTone = ''; let selectedSize = '';
  modalGallerySignature = null;
  const analysis = analyzeProductDetail(product);
  modalGalleryData = buildUnifiedProductGallery(product);
  modalGalleryItems = modalGalleryData.entries;
  modalImages = modalGalleryItems.map(entry => entry.optimizedUrl);
  if (!modalImages.length) modalImages = [DEFAULT_PRODUCT_IMAGE];
  const modal = document.getElementById('productDetailModal');
  if (modal.classList.contains('hidden')) {
    productModalReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    modalPreviousScrollState = {
      bodyOverflow: document.body.style.overflow,
      bodyPosition: document.body.style.position,
      bodyTop: document.body.style.top,
      bodyWidth: document.body.style.width,
      rootOverflow: document.documentElement.style.overflow,
      scrollY: window.scrollY
    };
    document.body.style.position = 'fixed';
    document.body.style.top = `-${modalPreviousScrollState.scrollY}px`;
    document.body.style.width = '100%';
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
  }
  document.getElementById('productDetailName').textContent = product.name;
  const brand = document.getElementById('productDetailBrand'); brand.textContent = product.brand || ''; brand.hidden = !product.brand;
  const codeEl = document.getElementById('productDetailCode');
  if (codeEl) {
    codeEl.textContent = product.code ? `Código: ${product.code}` : '';
    codeEl.hidden = !product.code;
    codeEl.classList.toggle('hidden', !product.code);
  }
  document.getElementById('productDetailPrice').textContent = `$${Number(product.price||0).toFixed(2)}`;
  const familyParts = [CrisHome.category(product.family), CrisHome.category(product.subfamily || 'General')].filter(Boolean);
  document.getElementById('productDetailFamily').textContent = familyParts.join(' / ');
  const stockLabel = document.getElementById('productDetailStock');
  const lastUnitLabel = document.getElementById('productDetailLastUnit');
  const syncDetailStockDisplay = (effectiveStock, isVariantScoped = false) => {
    const valid = effectiveStock !== null;
    const qty = valid ? effectiveStock : 0;
    const isLastUnit = valid && qty === 1;
    stockLabel.textContent = qty > 0 ? `${qty} disponibles` : 'Sin stock';
    stockLabel.dataset.stockScope = isVariantScoped ? 'variant' : 'global';
    stockLabel.hidden = !valid || isLastUnit;
    stockLabel.classList.toggle('bg-emerald-50', qty > 0);
    stockLabel.classList.toggle('text-emerald-700', qty > 0);
    stockLabel.classList.toggle('bg-red-50', qty <= 0);
    stockLabel.classList.toggle('text-red-700', qty <= 0);
    if (lastUnitLabel) lastUnitLabel.hidden = !isLastUnit;
  };
  syncDetailStockDisplay(getEffectiveProductStock(product), false);
  const description = document.getElementById('productDetailDescription');
  description.textContent = product.description || '';
  description.closest('.cris-detail-description').hidden = !product.description;
  const wrap=document.getElementById('productDetailVariantWrap');
  const swatches=document.getElementById('productDetailVariantSwatches');
  const selectedToneLabel=document.getElementById('productDetailSelectedTone');
  const variantLabelEl = document.getElementById('productDetailVariantLabel');
  const variantMessageEl = document.getElementById('productDetailVariantMessage');
  const variants = analysis.variants;
  wrap.classList.toggle('hidden',!variants.length);
  swatches.replaceChildren();
  swatches.classList.add('has-names');
  swatches.dataset.variantLayout = analysis.variantLayout;
  swatches.setAttribute('aria-label', analysis.variantGroupAria);
  if (variantLabelEl) variantLabelEl.textContent = `${analysis.variantLabel}:`;
  selectedToneLabel.textContent = analysis.variantPlaceholder;
  if (variantMessageEl) variantMessageEl.textContent = analysis.variantPrompt;
  const variantPhotoCount=document.getElementById('productDetailVariantPhotoCount');
  variantPhotoCount.hidden=true;
  variantPhotoCount.textContent='';
  const swatchImageCounts = new Map();
  variants.forEach(item => {
    const sw = String(item?.swatchImage || '').trim();
    if (sw && isValidImageUrl(sw)) swatchImageCounts.set(sw, (swatchImageCounts.get(sw) || 0) + 1);
  });
  const variantButtonByName = new Map();
  const applyVariantSelection = (variant, btn, { fromGallery = false } = {}) => {
    const soldOut = Number(product.stock) <= 0 || (variant.stock !== undefined && variant.stock !== null && variant.stock !== '' && Number(variant.stock) <= 0);
    if (soldOut) return false;
    selectedTone=variant.name;
    selectedToneLabel.textContent=variant.name;
    swatches.querySelectorAll('button').forEach(b=>{
      b.setAttribute('aria-checked',String(b===btn));
      b.tabIndex = b === btn ? 0 : -1;
    });
    document.getElementById('productDetailVariantMessage').classList.add('hidden');
    document.getElementById('productDetailPrice').textContent=`$${Number(variant.price??product.price).toFixed(2)}`;
    const hasVariantStock = variant.stock !== null && variant.stock !== undefined && variant.stock !== '';
    const effectiveVariantStock = getEffectiveProductStock(product, variant);
    const availableStock = effectiveVariantStock ?? 0;
    stockLabel.textContent = availableStock > 0 ? `${availableStock} disponibles` : 'Sin stock';
    stockLabel.dataset.stockScope = hasVariantStock ? 'variant' : 'global';
    stockLabel.hidden = effectiveVariantStock === null || effectiveVariantStock === 1;
    stockLabel.classList.toggle('bg-emerald-50', availableStock > 0);
    stockLabel.classList.toggle('text-emerald-700', availableStock > 0);
    stockLabel.classList.toggle('bg-red-50', availableStock <= 0);
    stockLabel.classList.toggle('text-red-700', availableStock <= 0);
    if (lastUnitLabel) lastUnitLabel.hidden = effectiveVariantStock !== 1;
    const variantPhotoTotal = modalGalleryData?.variantPhotoCounts?.get(variant.name) || 0;
    variantPhotoCount.textContent = variantPhotoTotal > 1 ? `${variantPhotoTotal} fotografías de esta opción` : '';
    variantPhotoCount.hidden = variantPhotoTotal <= 1;
    quantity = 1; refreshPurchase();
    if (!fromGallery) {
      // Galería unificada permanente: navegar a la fotografía del tono (o general si no tiene propia) sin reemplazar la galería.
      const targetIndex = modalGalleryData?.variantFirstIndex?.get(variant.name);
      showModalImage(targetIndex !== undefined ? targetIndex : 0, { syncTone: false });
    }
    return true;
  };
  variants.forEach(variant => {
    const btn=document.createElement('button'); btn.type='button'; btn.className='product-variant-swatch has-name';
    const soldOut = Number(product.stock) <= 0 || (variant.stock !== undefined && variant.stock !== null && variant.stock !== '' && Number(variant.stock) <= 0);
    btn.setAttribute('role','radio');btn.setAttribute('aria-checked','false');
    btn.title=soldOut ? `${variant.name} · Agotado` : variant.name;
    btn.setAttribute('aria-label', soldOut ? `${variant.name}, agotado` : variant.name);
    btn.disabled=soldOut;
    btn.tabIndex = !soldOut && !swatches.querySelector('button:not([disabled])') ? 0 : -1;
    const face=document.createElement('span');
    face.className='product-variant-swatch-face';
    face.style.backgroundColor=variant.hasHex ? variant.hex : '#E5E7EB';
    // Imagen del círculo: propia del tono; si no tiene o repite la misma muestra genérica
    // en varios tonos, usa automáticamente la foto subida de ese mismo tono.
    const ownVariantPhotos = window.getProductVariantImageUrls?.(variant) || [];
    const hasOwnPhoto = ownVariantPhotos.some(src => src && isValidImageUrl(src));
    const swatchRepeatedAcrossTones = Boolean(
      variant.swatchImage &&
      (swatchImageCounts.get(String(variant.swatchImage).trim()) || 0) > 1 &&
      hasOwnPhoto
    );
    const swatchCandidates = swatchRepeatedAcrossTones
      ? ownVariantPhotos
      : [variant.swatchImage, ...(window.getProductVariantImageUrls?.(variant) || [])];
    const swatchSource = swatchCandidates.find(src => src && isValidImageUrl(src));
    if (swatchSource) {
      const swatchImage=document.createElement('img');
      swatchImage.src=fastPhotoUrl(swatchSource,160);
      swatchImage.alt='';
      swatchImage.loading='lazy';
      swatchImage.decoding='async';
      swatchImage.setAttribute('aria-hidden','true');
      swatchImage.onerror=()=>swatchImage.remove();
      face.append(swatchImage);
    }
    const swatchName=document.createElement('span');
    swatchName.className='product-variant-swatch-name';
    swatchName.textContent=variant.name;
    swatchName.setAttribute('aria-hidden','true');
    btn.append(face, swatchName);
    if (soldOut) {
      btn.classList.add('cursor-not-allowed');
    }
    variantButtonByName.set(variant.name, { variant, btn });
    btn.addEventListener('click',()=>{
      applyVariantSelection(variant, btn, { fromGallery: false });
    });
    swatches.append(btn);
  });
  activeModalSyncToneFromGallery = entry => {
    if (!entry || entry.hasGeneral || !Array.isArray(entry.variants) || entry.variants.length !== 1) return;
    const toneName = entry.variants[0]?.toneName;
    if (!toneName || toneName === selectedTone) return;
    const target = variantButtonByName.get(toneName);
    if (!target || target.btn.disabled) return;
    applyVariantSelection(target.variant, target.btn, { fromGallery: true });
  };
  // Tallas: mismo precio y stock general del producto; el bloque se oculta si no hay tallas.
  const sizes = analysis.sizes;
  const sizeWrap=document.getElementById('productDetailSizeWrap');
  const sizeOptions=document.getElementById('productDetailSizes');
  const selectedSizeLabel=document.getElementById('productDetailSelectedSize');
  sizeWrap.classList.toggle('hidden',!sizes.length);
  sizeOptions.replaceChildren();
  selectedSizeLabel.textContent='Selecciona una talla';
  document.getElementById('productDetailSizeMessage').classList.add('hidden');
  sizes.forEach((size, index) => {
    const option=document.createElement('button');
    option.type='button';
    option.className='product-size-option';
    option.textContent=size;
    option.setAttribute('role','radio');
    option.setAttribute('aria-checked','false');
    option.tabIndex = index === 0 ? 0 : -1;
    option.addEventListener('click',()=>{
      selectedSize=size;
      selectedSizeLabel.textContent=size;
      sizeOptions.querySelectorAll('button').forEach(b=>{
        b.setAttribute('aria-checked',String(b===option));
        b.tabIndex = b === option ? 0 : -1;
      });
      quantity = 1; refreshPurchase();
    });
    sizeOptions.append(option);
  });
  const addBtn=document.getElementById('productDetailAddBtn');
  const stockHintEl = document.getElementById('productDetailStockHint');
  const cartStatusBtn = document.getElementById('productDetailCartStatus');
  let quantity = 1;
  const minus = document.getElementById('productDetailMinus'), plus = document.getElementById('productDetailPlus');
  const refreshPurchase = () => {
    const chosen = variants.find(v => v.name === selectedTone);
    const totalInCart = window.AppState.cart.filter(i=>i.id===productId).reduce((n,i)=>n+Number(i.quantity||0),0);
    const toneInCart = window.AppState.cart.filter(i=>i.id===productId && (i.selectedTone||'')===selectedTone).reduce((n,i)=>n+Number(i.quantity||0),0);
    const hasSpecificStock = chosen?.stock != null && chosen.stock !== '';
    const cap = hasSpecificStock ? Number(chosen.stock)-toneInCart : Infinity;
    const remaining = Math.max(0, Math.min(Number(product.stock)-totalInCart, cap));
    const sizeReady = !sizes.length || sizes.includes(selectedSize);
    const ready = (!variants.length || !!chosen) && sizeReady && remaining >= 1;
    quantity = Math.max(1, Math.min(quantity, remaining || 1));
    document.getElementById('productDetailQuantity').textContent = quantity;
    const allVariantsSoldOut = variants.length > 0 && variants.every(v => Number(product.stock) <= 0 || (v.stock !== null && v.stock !== undefined && v.stock !== '' && Number(v.stock) <= 0));
    if (variantMessageEl) {
      variantMessageEl.textContent = allVariantsSoldOut ? 'Todas las opciones están agotadas.' : analysis.variantPrompt;
    }
    document.getElementById('productDetailVariantMessage').classList.toggle('hidden', !variants.length || !!chosen);
    document.getElementById('productDetailSizeMessage').classList.toggle('hidden', sizeReady);
    addBtn.disabled = !ready; minus.disabled = !ready || quantity <= 1; plus.disabled = !ready || quantity >= remaining;
    if (stockHintEl) {
      const reachedCartLimit = Number(product.stock) > 0 && (!variants.length || !!chosen) && sizeReady && remaining <= 0;
      stockHintEl.textContent = reachedCartLimit ? 'Ya tienes el máximo disponible en tu carrito.' : '';
      stockHintEl.hidden = !reachedCartLimit;
    }
    if (cartStatusBtn) {
      if (totalInCart > 0) {
        const unitLabel = totalInCart === 1 ? '1 unidad en tu carrito' : `${totalInCart} unidades en tu carrito`;
        cartStatusBtn.innerHTML = `${lucideIconMarkup('shopping-cart')}<span>${escapeHtml(unitLabel)} · Ver carrito</span>`;
        cartStatusBtn.hidden = false;
        cartStatusBtn.onclick = () => window.toggleCartDrawer(true);
      } else {
        cartStatusBtn.hidden = true;
        cartStatusBtn.textContent = '';
      }
    }
  };
  activeModalRefreshPurchase = refreshPurchase;
  minus.onclick=()=>{quantity--;refreshPurchase();}; plus.onclick=()=>{quantity++;refreshPurchase();};
  addBtn.onclick=()=>{if(!addBtn.disabled) addToCart(productId,selectedTone,addBtn,quantity,selectedSize); refreshPurchase();};
  const favorite = document.getElementById('productDetailFavoriteBtn');
  const refreshFavorite = () => {
    const active = isProductFavorite(productId);
    favorite.classList.toggle('is-favorite', active);
    favorite.setAttribute('aria-pressed', String(active));
    favorite.setAttribute('aria-label', active ? `Quitar ${product.name} de favoritos` : `Guardar ${product.name} en favoritos`);
    favorite.innerHTML = `${lucideIconMarkup('heart')}<span>${active ? 'En favoritos' : 'Favorito'}</span>`;
  };
  activeModalRefreshFavorite = refreshFavorite;
  favorite.onclick=()=>{toggleFavorite(productId);refreshFavorite();}; refreshFavorite(); refreshPurchase();
  const buildProductShareUrl = () => {
    const url = new URL('https://cris-cosmeticos-accesorios.web.app/');
    url.searchParams.set('producto', String(productId));
    if (selectedTone) url.searchParams.set('tono', selectedTone);
    if (selectedSize) url.searchParams.set('talla', selectedSize);
    return url;
  };
  document.getElementById('productDetailShareBtn').onclick=()=>{
    const url = buildProductShareUrl();
    const selectedVariant = variants.find(variant => variant.name === selectedTone);
    const sharePrice = Number(selectedVariant?.price ?? product.price ?? 0);
    const shareStock = selectedVariant && selectedVariant.stock !== null && selectedVariant.stock !== undefined && selectedVariant.stock !== ''
      ? Math.min(Number(product.stock), Number(selectedVariant.stock))
      : Number(product.stock);
    const message = [
      `Mira este producto de Cris Cosmétics y Accesorios: ${product.name}`,
      `Precio: $${sharePrice.toFixed(2)}`,
      selectedTone ? `Tono: ${selectedTone}` : '',
      selectedSize ? `Talla: ${selectedSize}` : '',
      `Disponibilidad: ${shareStock > 0 ? `${shareStock} unidades` : 'Sin stock'}`,
      url.href
    ].filter(Boolean).join('\n');
    // Compartir con cualquier contacto; el checkout conserva el número de la tienda.
    // La única URL del mensaje es la ficha, nunca el archivo de Cloudinary.
    window.location.assign(`https://wa.me/?text=${encodeURIComponent(message)}`);
  };
  const copyLinkBtn = document.getElementById('productDetailCopyLinkBtn');
  if (copyLinkBtn) {
    copyLinkBtn.innerHTML = `${lucideIconMarkup('link-2')}<span>Copiar enlace</span>`;
    copyLinkBtn.onclick = async () => {
      const shareUrl = buildProductShareUrl().href;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(shareUrl);
        } else {
          const temp = document.createElement('input');
          temp.value = shareUrl;
          document.body.appendChild(temp);
          temp.select();
          document.execCommand('copy');
          temp.remove();
        }
        copyLinkBtn.innerHTML = `${lucideIconMarkup('check')}<span>Copiado</span>`;
        window.setTimeout(() => {
          copyLinkBtn.innerHTML = `${lucideIconMarkup('link-2')}<span>Copiar enlace</span>`;
        }, 1800);
        showStoreToast('Enlace del producto copiado.', 'success');
      } catch (_) {
        showStoreToast('No se pudo copiar el enlace automáticamente.', 'warning');
      }
    };
  }
  showModalImage(0, { syncTone: false });
  const galleryStrip = document.getElementById('productDetailGallery');
  if (galleryStrip) galleryStrip.scrollLeft = 0;
  renderRelatedProducts(product);
  modal.querySelector('.modal-scroll-content')?.scrollTo(0, 0);
  modal.classList.remove('hidden');modal.classList.add('flex');
  requestAnimationFrame(syncRelatedCarouselUi);
  document.getElementById('productDetailCloseBtn')?.focus({ preventScroll: true });
};
window.closeProductModal = function() {
  if (!document.getElementById('productImageViewer')?.classList.contains('hidden')) {
    window.closeProductImageViewer();
  }
  modalMainImageRequestId++;
  modalViewerImageRequestId++;
  setModalImageLoadingState(document.getElementById('productDetailMainImage'), false);
  const modal=document.getElementById('productDetailModal');modal.classList.add('hidden');modal.classList.remove('flex');
  activeModalRefreshFavorite = null;
  activeModalRefreshPurchase = null;
  activeModalSyncToneFromGallery = null;
  if (modalPreviousScrollState) {
    const scrollY = modalPreviousScrollState.scrollY;
    document.body.style.overflow = modalPreviousScrollState.bodyOverflow;
    document.body.style.position = modalPreviousScrollState.bodyPosition;
    document.body.style.top = modalPreviousScrollState.bodyTop;
    document.body.style.width = modalPreviousScrollState.bodyWidth;
    document.documentElement.style.overflow = modalPreviousScrollState.rootOverflow;
    window.scrollTo(0, scrollY);
    modalPreviousScrollState = null;
  }
  syncProductCardStates();
  if (productModalReturnFocus?.isConnected) productModalReturnFocus.focus({ preventScroll: true });
  productModalReturnFocus = null;
};
window.openProductImageViewer = function(){
  imageViewerReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const viewer=document.getElementById('productImageViewer');viewer.classList.remove('hidden');viewer.classList.add('flex');
  syncProductImageViewerUi();
  document.getElementById('productImageViewerCloseBtn')?.focus({ preventScroll: true });
};
window.showProductViewerStep = function(delta) {
  if (modalImages.length < 2) return;
  showModalImage(modalImageIndex + delta, { syncTone: true });
};
window.closeProductImageViewer = function(){
  modalViewerImageRequestId++;
  setViewerImageLoadingState(document.getElementById('productImageViewerImage'), false);
  const viewer=document.getElementById('productImageViewer');
  viewer.classList.add('hidden');viewer.classList.remove('flex');
  if (imageViewerReturnFocus?.isConnected) imageViewerReturnFocus.focus({ preventScroll: true });
  imageViewerReturnFocus = null;
};
window.toggleProductZoom = function(){
  const img=document.getElementById('productDetailMainImage');
  const zoomed = img?.classList.toggle('cris-zoomed');
  syncZoomButtonState(Boolean(zoomed));
};
function animateProductToCart(productId, sourceElement) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const relatedImage = sourceElement?.closest('.related-product-card')?.querySelector('img');
  const sourceImage = relatedImage || (sourceElement?.closest('#productDetailModal')
    ? document.getElementById('productDetailMainImage')
    : sourceElement?.closest('[data-product-card-slider]')?.querySelector('.cris-product-photo')
      || Array.from(document.querySelectorAll('#mainProductsGrid img[data-open-product]')).find(image => image.dataset.openProduct === productId));
  const cartButton = document.getElementById('cartBtn');
  if (!sourceImage || !cartButton || !sourceImage.getBoundingClientRect().width) return;

  const sourceRect = sourceImage.getBoundingClientRect();
  const cartRect = cartButton.getBoundingClientRect();
  const size = 64;
  const startX = sourceRect.left + sourceRect.width / 2 - size / 2;
  const startY = sourceRect.top + sourceRect.height / 2 - size / 2;
  const endX = cartRect.left + cartRect.width / 2 - size / 2;
  const endY = cartRect.top + cartRect.height / 2 - size / 2;
  const flyItem = document.createElement('div');
  const image = document.createElement('img');
  flyItem.className = 'cart-fly-item';
  flyItem.setAttribute('aria-hidden', 'true');
  flyItem.style.left = `${startX}px`;
  flyItem.style.top = `${startY}px`;
  image.src = sourceImage.currentSrc || sourceImage.src;
  image.alt = '';
  flyItem.append(image);
  document.body.append(flyItem);

  const animation = flyItem.animate([
    { transform: 'translate(0, 0) scale(1)', opacity: 1 },
    { transform: `translate(${endX - startX}px, ${endY - startY}px) scale(.35)`, opacity: .35 }
  ], { duration: 900, easing: 'cubic-bezier(.45, 0, .8, .55)', fill: 'forwards' });
  animation.onfinish = () => {
    flyItem.remove();
    cartButton.classList.remove('cart-just-added');
    requestAnimationFrame(() => cartButton.classList.add('cart-just-added'));
  };
  animation.oncancel = () => flyItem.remove();
}
window.addToCart = function(id, selectedVariant = null, sourceElement = null, quantity = 1, selectedSize = null) {
  const prod=window.AppState.products.find(p=>p.id===id);
  if(!prod || Number(prod.stock)<=0) return;
  const variants=Array.isArray(prod.variants)?prod.variants:[];
  const sizes=Array.isArray(prod.sizes)?prod.sizes:[];
  if((variants.length && !selectedVariant) || (sizes.length && !selectedSize)){
    window.openProductModal(id);
    if (variants.length && !selectedVariant) document.getElementById('productDetailVariantMessage').classList.remove('hidden');
    if (sizes.length) document.getElementById('productDetailSizeMessage').classList.remove('hidden');
    return;
  }
  const notify = (msg) => { if (typeof showStoreToast === 'function') showStoreToast(msg, 'warning'); else alert(msg); };
  const variant=variants.find(v=>v.name===selectedVariant);
  if(variants.length && !variant) {notify('Selecciona un tono válido.');return;}
  const size = sizes.length ? String(selectedSize || '') : '';
  if(sizes.length && !sizes.includes(size)) {notify('Selecciona una talla válida.');return;}
  if (variant && variant.stock !== undefined && variant.stock !== null && variant.stock !== '' && Number(variant.stock) <= 0) {
    notify(`La variante ${variant.name} está agotada.`);
    return;
  }
  if (!Number.isSafeInteger(quantity) || quantity < 1) return;
  const key=String(selectedVariant||'');
  const inCart=window.AppState.cart.find(i=>sameCartLine(i,id,key,size));
  const currentQty=window.AppState.cart.filter(i=>i.id===id).reduce((n,i)=>n+Number(i.quantity||0),0);
  // El stock por tono (si existe) se comparte entre todas sus tallas.
  const variantQty=window.AppState.cart.filter(i=>i.id===id && (i.selectedTone||'')===key).reduce((n,i)=>n+Number(i.quantity||0),0);
  const available=variant?.stock!==null && variant?.stock!==undefined && variant.stock!=='' ? Math.min(Number(prod.stock),Number(variant.stock)) : Number(prod.stock);
  if(currentQty+quantity>Number(prod.stock)||variantQty+quantity>available){notify('No hay más existencias disponibles.');return;}
  if(inCart) inCart.quantity+=quantity;
  else window.AppState.cart.push({...normalizeProduct(prod),quantity,selectedTone:key,selectedSize:size,price:Number(variant?.price??prod.price)});
  persistShopState('aura_cart', window.AppState.cart); updateCartBadge();renderCartDrawerItems();
  if (typeof window.syncProductCardStates === 'function') window.syncProductCardStates(id, { animateCart: true });
  if (typeof pulseCartHeaderButton === 'function') pulseCartHeaderButton();
  animateProductToCart(id, sourceElement);
};
// Una línea del carrito es producto + tono + talla.
function sameCartLine(row, id, tone, size) {
  return String(row.id) === String(id)
    && String(row.selectedTone || '') === String(tone || '') && String(row.selectedSize || '') === String(size || '');
}

window.updateCartBadge = function() {
  const count = (window.AppState.cart || []).reduce((acc, item) => acc + (item.quantity || 1), 0);
  const badge = document.getElementById('cartCountBadge');
  if (badge) badge.textContent = String(count);
};

window.renderCartDrawerItems = function() {
  const container = document.getElementById('cartItemsContainer');
  const totalEl = document.getElementById('cartDrawerTotal');
  const cart = window.AppState.cart;
  if (!container || !totalEl) return;
  if (cart.length === 0) {
    container.innerHTML = '<div class="py-12 text-center text-gray-400 text-xs">Tu bolsa está vacía.</div>';
    totalEl.innerText = '$0.00';
    updateCheckoutButton();
    return;
  }
  let total = 0;
  const catalogLoaded = Array.isArray(window.AppState.products) && window.AppState.products.length > 0;
  container.innerHTML = cart.map(item => {
    const qty = Math.max(0, Number(item.quantity) || 0);
    const unitPrice = Math.max(0, Number(item.price) || 0);
    total += unitPrice * qty;
    let availabilityNotice = '';
    let plusDisabled = false;
    if (catalogLoaded) {
      const liveProd = window.AppState.products.find(row => String(row.id) === String(item.id));
      if (!liveProd || Number(liveProd.stock) <= 0) {
        availabilityNotice = '<p class="text-[11px] font-bold text-red-600 mt-0.5">No disponible — quítalo para continuar</p>';
        plusDisabled = true;
      } else {
        const variant = (liveProd.variants || []).find(v => v.name === String(item.selectedTone || ''));
        const maxAvail = variant && variant.stock !== undefined && variant.stock !== null && variant.stock !== '' && Number.isFinite(Number(variant.stock))
          ? Math.min(Number(liveProd.stock), Number(variant.stock))
          : Number(liveProd.stock);
        if (maxAvail <= 0) {
          availabilityNotice = '<p class="text-[11px] font-bold text-red-600 mt-0.5">Tono agotado — quítalo para continuar</p>';
          plusDisabled = true;
        } else if (qty > maxAvail) {
          availabilityNotice = `<p class="text-[11px] font-bold text-amber-700 mt-0.5">Solo quedan ${maxAvail} disponibles</p>`;
          plusDisabled = true;
        }
      }
    }
    return `
      <div class="cart-item-card flex gap-3 bg-gray-50 p-2.5 rounded-xl border border-gray-100 items-center justify-between">
        <div class="w-12 h-12 shrink-0 overflow-hidden"><img src="${escapeHtml(resolveProductImage(item.image))}" alt="${escapeHtml(item.name)}" width="48" height="48" onerror="window.handleProductImageError(this)" class="w-full h-full object-cover rounded-lg"></div>
        <div class="flex-1 min-w-0">
          <h4 class="text-xs font-bold text-gray-800 truncate">${escapeHtml(item.name)}</h4>
          <p class="text-[11px] text-brand-600 font-semibold">$${unitPrice.toFixed(2)} c/u${item.selectedTone ? ` · Tono: ${escapeHtml(item.selectedTone)}` : ''}${item.selectedSize ? ` · Talla: ${escapeHtml(item.selectedSize)}` : ''}</p>
          ${availabilityNotice}
        </div>
        <div class="cart-actions" aria-label="Modificar cantidad">
          <button type="button" class="cart-action-btn" data-cart-qty="minus" data-cart-id="${escapeHtml(item.id)}" data-cart-tone="${encodeURIComponent(item.selectedTone || '')}" data-cart-size="${encodeURIComponent(item.selectedSize || '')}" aria-label="Quitar una unidad de ${escapeHtml(item.name)}">−</button>
          <span class="text-xs font-bold min-w-5 text-center" aria-live="polite">${qty}</span>
          <button type="button" class="cart-action-btn" data-cart-qty="plus" data-cart-id="${escapeHtml(item.id)}" data-cart-tone="${encodeURIComponent(item.selectedTone || '')}" data-cart-size="${encodeURIComponent(item.selectedSize || '')}" aria-label="Agregar una unidad de ${escapeHtml(item.name)}"${plusDisabled ? ' disabled' : ''}>+</button>
          <button type="button" class="cart-remove-btn" data-cart-remove data-cart-id="${escapeHtml(item.id)}" data-cart-tone="${encodeURIComponent(item.selectedTone || '')}" data-cart-size="${encodeURIComponent(item.selectedSize || '')}" aria-label="Eliminar ${escapeHtml(item.name)} del carrito" title="Eliminar producto">${lucideIconMarkup('trash-2')}<span>Eliminar</span></button>
        </div>
      </div>
    `;
  }).join('');
  totalEl.innerText = `$${total.toFixed(2)}`;
  container.querySelectorAll('[data-cart-qty]').forEach(button => button.addEventListener('click', () => {
    const id = button.dataset.cartId;
    const tone = decodeURIComponent(button.dataset.cartTone || '');
    const size = decodeURIComponent(button.dataset.cartSize || '');
    const entry = window.AppState.cart.find(row => sameCartLine(row, id, tone, size));
    if (!entry) return;
    const product = window.AppState.products.find(row => String(row.id) === String(id));
    if (!product) { showStoreToast('Este producto ya no está disponible en el catálogo.', 'warning'); return; }
    if (button.dataset.cartQty === 'plus') {
      const totalInCart = window.AppState.cart.filter(row => String(row.id) === String(id)).reduce((sum,row) => sum + Number(row.quantity || 0), 0);
      const toneInCart = window.AppState.cart.filter(row => String(row.id) === String(id) && String(row.selectedTone || '') === tone).reduce((sum,row) => sum + Number(row.quantity || 0), 0);
      const variant = (product.variants || []).find(row => row.name === tone);
      const available = variant && Number.isFinite(Number(variant.stock)) && variant.stock !== '' && variant.stock != null
        ? Math.min(Number(product.stock), Number(variant.stock)) : Number(product.stock);
      if (totalInCart >= Number(product.stock) || toneInCart >= available) {
        showStoreToast('No hay más unidades disponibles de este producto o tono.', 'warning'); return;
      }
      entry.quantity += 1;
    } else if (Number(entry.quantity) > 1) entry.quantity -= 1;
    else window.AppState.cart.splice(window.AppState.cart.indexOf(entry), 1);
    persistShopState('aura_cart', window.AppState.cart);
    updateCartBadge();
    window.renderCartDrawerItems();
    syncProductCardStates(id);
  }));
  container.querySelectorAll('[data-cart-remove]').forEach(button => button.addEventListener('click', () => {
    const id = button.dataset.cartId;
    const tone = decodeURIComponent(button.dataset.cartTone || '');
    const size = decodeURIComponent(button.dataset.cartSize || '');
    const position = window.AppState.cart.findIndex(row => sameCartLine(row, id, tone, size));
    if (position === -1) return;
    // Se elimina únicamente esta línea (producto, tono y talla) sin afectar otros artículos.
    window.AppState.cart.splice(position, 1);
    persistShopState('aura_cart', window.AppState.cart);
    updateCartBadge();
    window.renderCartDrawerItems();
    syncProductCardStates(id);
  }));
  updateCheckoutButton();
};

const CUSTOMER_CHECKOUT_STORAGE_KEY = 'cris_checkout_customer';
let checkoutCustomerAutoFilled = false;
let checkoutValidationAttempted = false;

function readSavedCheckoutCustomer() {
  try {
    const raw = localStorage.getItem(CUSTOMER_CHECKOUT_STORAGE_KEY);
    if (!raw) return { name: '', phone: '' };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { name: '', phone: '' };
    return {
      name: typeof parsed.name === 'string' ? parsed.name.slice(0, 100) : '',
      phone: typeof parsed.phone === 'string' ? parsed.phone.slice(0, 20) : ''
    };
  } catch {
    return { name: '', phone: '' };
  }
}

function saveCheckoutCustomer(name, phone) {
  try {
    localStorage.setItem(CUSTOMER_CHECKOUT_STORAGE_KEY, JSON.stringify({
      name: String(name || '').trim().slice(0, 100),
      phone: String(phone || '').trim().slice(0, 20)
    }));
  } catch {
    // Modo privado o almacenamiento lleno: el pedido continúa sin bloquearse.
  }
}

function autofillCheckoutCustomerInputs(force = false) {
  const nameInput = document.getElementById('checkoutCustomerName');
  const phoneInput = document.getElementById('checkoutCustomerPhone');
  if (!nameInput || !phoneInput) return;
  if (checkoutCustomerAutoFilled && !force) return;
  const saved = readSavedCheckoutCustomer();
  // Autocompletar primero el nombre y después el número guardado; el cliente siempre puede editar ambos.
  if (saved.name && (force || !nameInput.value)) nameInput.value = saved.name;
  if (saved.phone && (force || !phoneInput.value)) phoneInput.value = saved.phone;
  checkoutCustomerAutoFilled = true;
}

function setCheckoutCustomerFeedback(message, invalidField = '') {
  const nameInput = document.getElementById('checkoutCustomerName');
  const phoneInput = document.getElementById('checkoutCustomerPhone');
  const errorEl = document.getElementById('checkoutCustomerError');
  if (nameInput) nameInput.setAttribute('aria-invalid', invalidField === 'name' ? 'true' : 'false');
  if (phoneInput) phoneInput.setAttribute('aria-invalid', invalidField === 'phone' ? 'true' : 'false');
  if (!errorEl) return;
  if (message) {
    errorEl.textContent = message;
    errorEl.hidden = false;
  } else {
    errorEl.textContent = '';
    errorEl.hidden = true;
  }
}

function validateCheckoutCustomerFields({ showFeedback = false, focusInvalid = false } = {}) {
  const nameInput = document.getElementById('checkoutCustomerName');
  const phoneInput = document.getElementById('checkoutCustomerPhone');
  const result = validateCustomerCheckoutData(nameInput?.value ?? '', phoneInput?.value ?? '');
  if (!result.valid) {
    if (showFeedback) {
      setCheckoutCustomerFeedback(result.error, result.field);
    }
    if (focusInvalid) {
      if (result.field === 'name') nameInput?.focus();
      else if (result.field === 'phone') phoneInput?.focus();
    }
    return result;
  }
  setCheckoutCustomerFeedback('', '');
  return result;
}

function updateCheckoutButton() {
  const checkbox = document.getElementById('orderPolicyCheckbox');
  const button = document.getElementById('checkoutSubmitBtn');
  if (!button || !checkbox) return;
  const nameInput = document.getElementById('checkoutCustomerName');
  const phoneInput = document.getElementById('checkoutCustomerPhone');
  const customerValid = (!nameInput && !phoneInput)
    ? true
    : validateCustomerCheckoutData(nameInput?.value ?? '', phoneInput?.value ?? '').valid;
  const canCheckout = customerValid && checkbox.checked && window.AppState.cart.length > 0 && !button.dataset.busy;
  button.disabled = !canCheckout;
  button.setAttribute('aria-disabled', String(!canCheckout));
}

function closeMobileMenu() {
  const panel = document.getElementById('hamburgerMenuPanel');
  const backdrop = document.getElementById('hamburgerMenuBackdrop');
  const button = document.getElementById('hamburgerMenuBtn');
  panel?.classList.add('hidden');
  backdrop?.classList.add('hidden');
  panel?.setAttribute('aria-hidden', 'true');
  button?.setAttribute('aria-expanded', 'false');
  if (panel && 'inert' in panel) panel.inert = true;
}

function renderMobileCategoryMenu() {
  const menu = document.getElementById('mobileCategoryMenu');
  if (!menu) return;
  menu.replaceChildren();
  const state = window.AppState;
  const shortcuts = [['Inicio','all','house'],['Ofertas del día','offers','tag'],['Lo más vendido','popular','sparkles']];
  shortcuts.forEach(([label, mode, iconName]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.className = 'cris-mobile-nav-item w-full text-left rounded-lg px-3 py-2 text-sm font-semibold hover:bg-pink-50';
    if (typeof lucideIconMarkup === 'function' && typeof button.insertAdjacentHTML === 'function') {
      button.insertAdjacentHTML('afterbegin', lucideIconMarkup(iconName, 'cris-mobile-nav-icon'));
    }
    button.addEventListener('click', () => {
      state.currentFamily='all'; state.currentSubfamily='all';
      state.currentBrand='all'; state.catalogMode=mode; state.searchQuery='';
      const search=document.getElementById('searchInput'); if(search) search.value='';
      renderCatalog(); closeMobileMenu();
      document.getElementById('catalogSection')?.scrollIntoView({block:'start',behavior:'smooth'});
    });
    menu.appendChild(button);
  });
  const defaults = typeof getDefaultSubfamilies === 'function' ? getDefaultSubfamilies() : {};
  const stored = state.subfamilies || {};
  const families = CrisHome.uniqueCategories([...Object.keys(defaults), ...Object.keys(stored), ...(state.products || []).map(p=>p.family)]);
  const allDetails=[];
  families.forEach(family => {
    const details=document.createElement('details');
    details.className='rounded-xl border border-gray-100';
    const summary=document.createElement('summary');
    summary.textContent = family;
    summary.className='cris-mobile-nav-item cursor-pointer p-3 text-sm font-semibold';
    if (typeof lucideIconMarkup === 'function' && typeof getFamilyLucideIconName === 'function' && typeof summary.insertAdjacentHTML === 'function') {
      summary.insertAdjacentHTML('afterbegin', lucideIconMarkup(getFamilyLucideIconName(family), 'cris-mobile-nav-icon'));
    }
    details.appendChild(summary);
    const familyButton=document.createElement('button');
    familyButton.type='button'; familyButton.textContent='Todos los productos';
    familyButton.className='block w-full px-4 py-2 text-left text-sm hover:bg-pink-50';
    familyButton.addEventListener('click',()=>selectMobileCategory(family,'all'));
    details.appendChild(familyButton);
    const subfamilies=CrisHome.uniqueCategories([...[...Object.entries(defaults),...Object.entries(stored)].filter(([k])=>normalizeBrandKey(k)===normalizeBrandKey(family)).flatMap(([,v])=>Array.isArray(v)?v:[]), ...(state.products || []).filter(p=>normalizeBrandKey(p.family)===normalizeBrandKey(family)).map(p=>p.subfamily)]);
    subfamilies.forEach(subfamily=>{
      const button=document.createElement('button'); button.type='button';
      button.textContent=subfamily;
      button.className='block w-full px-4 py-2 text-left text-sm hover:bg-pink-50';
      button.addEventListener('click',()=>selectMobileCategory(family,subfamily));
      details.appendChild(button);
    });
    details.addEventListener('toggle',()=>{
      if(details.open) allDetails.filter(item=>item!==details).forEach(item=>{item.open=false;});
    });
    allDetails.push(details);menu.appendChild(details);
  });
  function selectMobileCategory(family,subfamily){
    state.currentFamily=family; state.currentSubfamily=subfamily;
    state.catalogMode='all';state.currentBrand='all';state.searchQuery='';
    const search=document.getElementById('searchInput');if(search)search.value='';
    renderCatalog();closeMobileMenu();
    document.getElementById('catalogSection')?.scrollIntoView({block:'start',behavior:'smooth'});
  }
}

window.toggleHamburgerMenu = function(force) {
  const panel=document.getElementById('hamburgerMenuPanel');
  const backdrop=document.getElementById('hamburgerMenuBackdrop');
  const button=document.getElementById('hamburgerMenuBtn');
  if(!panel)return;
  const show = typeof force==='boolean' ? force : panel.classList.contains('hidden');
  if(show) renderMobileCategoryMenu();
  panel.classList.toggle('hidden',!show);
  backdrop?.classList.toggle('hidden',!show);
  panel.setAttribute('aria-hidden',String(!show));
  button?.setAttribute('aria-expanded',String(show));
  if('inert' in panel)panel.inert=!show;
};

window.setMainFamily = function(fam) {
  window.AppState.currentFamily = fam;
  window.AppState.currentSubfamily = 'all';
  window.AppState.catalogMode = 'all';
  window.AppState.currentBrand = 'all';
  renderCatalog();
  renderFamilyNavigation();
  renderHomeCategories();
};

let cartDrawerReturnFocus = null;
let cartDrawerPreviousOverflow = null;
window.toggleCartDrawer = function(show) {
  const drawer = document.getElementById('cartDrawer');
  if (!drawer) return;
  const isOpen = !drawer.classList.contains('hidden');
  if (show) {
    if (!isOpen) {
      cartDrawerReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (!modalPreviousScrollState) {
        cartDrawerPreviousOverflow = {
          bodyOverflow: document.body.style.overflow,
          rootOverflow: document.documentElement.style.overflow
        };
        document.body.style.overflow = 'hidden';
        document.documentElement.style.overflow = 'hidden';
      }
    }
    drawer.classList.remove('hidden');
    drawer.classList.add('flex');
    autofillCheckoutCustomerInputs();
    renderCartDrawerItems();
    if (!isOpen) {
      drawer.querySelector('button[aria-label="Cerrar carrito"], button')?.focus({ preventScroll: true });
    }
    return;
  }
  drawer.classList.add('hidden');
  drawer.classList.remove('flex');
  if (cartDrawerPreviousOverflow && !modalPreviousScrollState) {
    document.body.style.overflow = cartDrawerPreviousOverflow.bodyOverflow;
    document.documentElement.style.overflow = cartDrawerPreviousOverflow.rootOverflow;
    cartDrawerPreviousOverflow = null;
  }
  if (isOpen && cartDrawerReturnFocus?.isConnected) {
    cartDrawerReturnFocus.focus({ preventScroll: true });
  }
  cartDrawerReturnFocus = null;
};

window.toggleFavoritesDrawer = function(show) {
  const drawer = document.getElementById('favoritesDrawer');
  if (!drawer) return;
  drawer.classList.toggle('hidden', !show);
  drawer.classList.toggle('flex', show);
};

function updateFavoritesBadge() {
  const badge = document.getElementById('favoritesCountBadge');
  if (badge) badge.textContent = String(window.AppState.favorites.length);
  const container = document.getElementById('favoritesItemsContainer');
  if (!container) return;
  container.replaceChildren();
  const favoriteProducts = window.AppState.favorites
    .map(id => window.AppState.products.find(v => String(v.id) === String(id)))
    .filter(Boolean);
  if (!favoriteProducts.length) {
    container.innerHTML = `<div class="favorite-empty-state">${lucideIconMarkup('heart')} Aún no has guardado productos en esta lista.</div>`;
    return;
  }
  favoriteProducts.forEach(product => {
    const card = document.createElement('div');
    card.className = 'favorite-item-card';
    const image = resolveProductImage(getProductImages(product)[0] || product.image || DEFAULT_PRODUCT_IMAGE);
    const hasVariants = Array.isArray(product.variants) && product.variants.length > 0;
    const hasSizes = Array.isArray(product.sizes) && product.sizes.length > 0;
    const inCart = getProductCartSummary(product.id).inCart;
    const primaryLabel = inCart ? 'En el carrito' : hasVariants ? 'Elegir tono' : hasSizes ? 'Elegir talla' : 'Agregar al carrito';
    const primaryIcon = inCart ? 'shopping-cart' : 'shopping-bag';
    card.innerHTML = `
      <div class="favorite-item-thumb"><img src="${escapeHtml(image)}" onerror="window.handleProductImageError(this)" alt="${escapeHtml(product.name)}"></div>
      <div class="flex-1 min-w-0">
        <h4 class="favorite-item-title">${escapeHtml(product.name)}</h4>
        <p class="favorite-item-meta">${escapeHtml(product.family || 'Catálogo')} · ${escapeHtml(product.subfamily || 'General')}${product.brand ? ` · ${escapeHtml(product.brand)}` : ''}</p>
        <p class="favorite-item-price">$${Number(product.price || 0).toFixed(2)} c/u</p>
        <div class="favorite-item-actions">
          <button type="button" class="favorite-primary-btn" data-favorite-action="cart" data-favorite-id="${escapeHtml(product.id)}" data-cart-product="${escapeHtml(product.id)}" data-product-name="${escapeHtml(product.name)}">${lucideIconMarkup(primaryIcon)}<span>${primaryLabel}</span></button>
          <button type="button" class="favorite-secondary-btn" data-favorite-action="remove" data-favorite-id="${escapeHtml(product.id)}">${lucideIconMarkup('trash-2')}<span>Eliminar</span></button>
        </div>
      </div>`;
    card.addEventListener('dblclick', () => { toggleFavoritesDrawer(false); openProductModal(product.id); });
    container.append(card);
  });
  container.querySelectorAll('[data-favorite-action="cart"]').forEach(button => button.addEventListener('click', () => {
    const id = button.dataset.favoriteId;
    const product = window.AppState.products.find(v => String(v.id) === String(id));
    if (!product) return;
    if (getProductCartSummary(id).inCart) {
      toggleFavoritesDrawer(false);
      toggleCartDrawer(true);
      return;
    }
    const variants = Array.isArray(product.variants) ? product.variants : [];
    const sizes = Array.isArray(product.sizes) ? product.sizes : [];
    if (variants.length || sizes.length) {
      toggleFavoritesDrawer(false);
      openProductModal(id);
      if (variants.length) document.getElementById('productDetailVariantMessage')?.classList.remove('hidden');
      if (sizes.length) document.getElementById('productDetailSizeMessage')?.classList.remove('hidden');
      return;
    }
    addToCart(id, null, button);
  }));
  container.querySelectorAll('[data-favorite-action="remove"]').forEach(button => button.addEventListener('click', () => {
    const id = button.dataset.favoriteId;
    const idx = window.AppState.favorites.findIndex(item => String(item) === String(id));
    if (idx >= 0) {
      window.AppState.favorites.splice(idx, 1);
      persistShopState('aura_favorites', window.AppState.favorites);
      updateFavoritesBadge();
      syncProductCardStates(id);
    }
  }));
}
function toggleFavorite(id){
  const key = String(id ?? '');
  if (!key) return;
  const idx = window.AppState.favorites.findIndex(item => String(item) === key);
  if (idx < 0) window.AppState.favorites.push(key);
  else window.AppState.favorites.splice(idx, 1);
  persistShopState('aura_favorites', window.AppState.favorites);
  updateFavoritesBadge();
  syncProductCardStates(key, { animateFavorite: true });
}

document.addEventListener('DOMContentLoaded', () => {
  renderFooter();
  renderMobileCategoryMenu();
  document.getElementById('homeViewAllNew')?.addEventListener('click',()=>{window.AppState.currentFamily='all';window.AppState.currentSubfamily='all';window.AppState.currentBrand='all';window.AppState.catalogMode='new';window.AppState.searchQuery='';const search=document.getElementById('searchInput');if(search)search.value='';renderCatalog();renderFamilyNavigation();document.getElementById('catalogSection').scrollIntoView({block:'start'});});
  document.getElementById('homeViewAllOffers')?.addEventListener('click',()=>{window.AppState.currentFamily='all';window.AppState.currentSubfamily='all';window.AppState.currentBrand='all';window.AppState.catalogMode='offers';window.AppState.searchQuery='';const search=document.getElementById('searchInput');if(search)search.value='';renderCatalog();renderFamilyNavigation();document.getElementById('catalogSection').scrollIntoView({block:'start'});});
  document.getElementById('hamburgerMenuBtn')?.addEventListener('click', () => window.toggleHamburgerMenu());
  document.getElementById('hamburgerMenuCloseBtn')?.addEventListener('click', closeMobileMenu);
  document.getElementById('hamburgerMenuBackdrop')?.addEventListener('click', closeMobileMenu);
  document.addEventListener('keydown', event => {
    const iosInstallModal = document.getElementById('iosInstallModal');
    if (iosInstallModal && !iosInstallModal.hidden) return;
    const viewer = document.getElementById('productImageViewer');
    const cartDrawer = document.getElementById('cartDrawer');
    const productModal = document.getElementById('productDetailModal');
    const activeDialog = viewer && !viewer.classList.contains('hidden')
      ? viewer
      : cartDrawer && !cartDrawer.classList.contains('hidden')
        ? cartDrawer
        : productModal && !productModal.classList.contains('hidden') ? productModal : null;
    if (event.key === 'Escape') {
      if (activeDialog === viewer) window.closeProductImageViewer();
      else if (activeDialog === cartDrawer) window.toggleCartDrawer(false);
      else if (activeDialog === productModal) window.closeProductModal();
      else closeMobileMenu();
      return;
    }
    if (activeDialog === viewer && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      if (modalImages.length > 1) {
        event.preventDefault();
        window.showProductViewerStep(event.key === 'ArrowRight' ? 1 : -1);
      }
      return;
    }
    if (event.key !== 'Tab' || !activeDialog) return;
    const focusable = [...activeDialog.querySelectorAll(
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )].filter(element => !element.hidden && element.getClientRects().length > 0);
    if (!focusable.length) {
  event.preventDefault();
  activeDialog.focus();
  return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || !activeDialog.contains(document.activeElement))) {
  event.preventDefault();
  last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !activeDialog.contains(document.activeElement))) {
  event.preventDefault();
  first.focus();
    }
  });
  document.getElementById('productDetailModal')?.addEventListener('click', event => {
    if (event.target === event.currentTarget) window.closeProductModal();
  });
  document.getElementById('cartDrawer')?.addEventListener('click', event => {
    if (event.target === event.currentTarget) window.toggleCartDrawer(false);
  });
  ['productDetailVariantSwatches', 'productDetailSizes'].forEach(groupId => {
    document.getElementById(groupId)?.addEventListener('keydown', event => {
      const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
      if (!keys.includes(event.key)) return;
      const buttons = [...event.currentTarget.querySelectorAll('button:not([disabled])')];
      if (!buttons.length) return;
      const currentIndex = buttons.indexOf(document.activeElement);
      const direction = ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : -1;
      const nextIndex = (currentIndex + direction + buttons.length) % buttons.length;
      event.preventDefault();
      buttons[nextIndex].focus();
      buttons[nextIndex].click();
    });
  });
  document.getElementById('brandSectionToggle')?.addEventListener('click', event => {
    const button = event.currentTarget;
    const brands = document.getElementById('subfamilyBar');
    const expanded = button.getAttribute('aria-expanded') === 'true';
    button.setAttribute('aria-expanded', String(!expanded));
    button.querySelector('span').textContent = expanded ? 'Ver marcas' : 'Ocultar marcas';
    brands?.classList.toggle('is-mobile-collapsed', expanded);
    document.getElementById('brandShowcaseContent')?.setAttribute('aria-hidden', String(expanded));
    if(!expanded) requestAnimationFrame(renderBrandMarquee);
  });
  const brandSectionToggle = document.getElementById('brandSectionToggle');
  const syncBrandSectionAccessibility = () => {
    const isMobile = window.matchMedia('(max-width: 640px)').matches;
    const brands = document.getElementById('subfamilyBar');
    if (!brandSectionToggle || !brands) return;
    const wasHidden = brandSectionToggle.hidden;
    brandSectionToggle.hidden = !isMobile;
    if (!isMobile) {
  brands.classList.remove('is-mobile-collapsed');
  brandSectionToggle.setAttribute('aria-expanded', 'true');
  brandSectionToggle.querySelector('span').textContent = 'Ver marcas';
  document.getElementById('brandShowcaseContent')?.setAttribute('aria-hidden', 'false');
    } else if (wasHidden) {
  brands.classList.remove('is-mobile-collapsed');
  brandSectionToggle.setAttribute('aria-expanded', 'true');
  brandSectionToggle.querySelector('span').textContent = 'Ocultar marcas';
  document.getElementById('brandShowcaseContent')?.setAttribute('aria-hidden', 'false');
    }
  };
  syncBrandSectionAccessibility();
  window.addEventListener('resize', syncBrandSectionAccessibility, { passive: true });
  subscribeStorefrontSettings();
  subscribeProductsRealtime();
  document.getElementById('searchInput')?.addEventListener('input', (e) => {
    window.AppState.searchQuery = e.target.value;
    renderCatalog();
  });
  document.getElementById('cartBtn')?.addEventListener('click', () => toggleCartDrawer(true));
  document.getElementById('favoritesBtn')?.addEventListener('click', () => toggleFavoritesDrawer(true));
  document.getElementById('orderPolicyCheckbox')?.addEventListener('change', () => {
    const checkbox = document.getElementById('orderPolicyCheckbox');
    if (checkbox?.checked) {
      const check = validateCheckoutCustomerFields({ showFeedback: true, focusInvalid: true });
      if (!check.valid) checkoutValidationAttempted = true;
    }
    updateCheckoutButton();
  });
  const checkoutNameInput = document.getElementById('checkoutCustomerName');
  const checkoutPhoneInput = document.getElementById('checkoutCustomerPhone');
  autofillCheckoutCustomerInputs();
  checkoutNameInput?.addEventListener('input', () => {
    const rawName = String(checkoutNameInput.value || '');
    const nameCheck = validateCustomerName(rawName);
    if (nameCheck.valid) {
      const phoneCheck = validateCustomerWhatsApp(checkoutPhoneInput?.value ?? '');
      if (phoneCheck.valid) {
        setCheckoutCustomerFeedback('', '');
      } else if (checkoutValidationAttempted) {
        setCheckoutCustomerFeedback(CUSTOMER_PHONE_ERROR_MESSAGE, 'phone');
      } else {
        setCheckoutCustomerFeedback('', '');
      }
    } else if (checkoutValidationAttempted || rawName.trim().length > 0) {
      checkoutValidationAttempted = true;
      setCheckoutCustomerFeedback(CUSTOMER_NAME_ERROR_MESSAGE, 'name');
    }
    updateCheckoutButton();
  });
  checkoutNameInput?.addEventListener('blur', () => {
    const nameCheck = validateCustomerName(checkoutNameInput.value);
    if (!nameCheck.valid && window.AppState.cart.length > 0) {
      checkoutValidationAttempted = true;
      setCheckoutCustomerFeedback(CUSTOMER_NAME_ERROR_MESSAGE, 'name');
    }
    updateCheckoutButton();
  });
  checkoutNameInput?.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const nameCheck = validateCustomerName(checkoutNameInput.value);
    if (!nameCheck.valid) {
      checkoutValidationAttempted = true;
      setCheckoutCustomerFeedback(CUSTOMER_NAME_ERROR_MESSAGE, 'name');
      checkoutNameInput.focus();
      return;
    }
    setCheckoutCustomerFeedback('', '');
    checkoutPhoneInput?.focus();
  });
  const requireValidNameBeforePhone = event => {
    if (!checkoutNameInput) return;
    const nameCheck = validateCustomerName(checkoutNameInput.value);
    if (!nameCheck.valid) {
      if (event?.type === 'pointerdown') event.preventDefault();
      checkoutValidationAttempted = true;
      setCheckoutCustomerFeedback(CUSTOMER_NAME_ERROR_MESSAGE, 'name');
      checkoutNameInput.focus();
    }
  };
  checkoutPhoneInput?.addEventListener('pointerdown', requireValidNameBeforePhone);
  checkoutPhoneInput?.addEventListener('focus', requireValidNameBeforePhone);
  checkoutPhoneInput?.addEventListener('input', () => {
    const check = validateCustomerCheckoutData(checkoutNameInput?.value ?? '', checkoutPhoneInput.value);
    if (check.valid) {
      setCheckoutCustomerFeedback('', '');
    } else if (checkoutValidationAttempted) {
      setCheckoutCustomerFeedback(check.error, check.field);
    }
    updateCheckoutButton();
  });
  checkoutPhoneInput?.addEventListener('blur', () => {
    const nameCheck = validateCustomerName(checkoutNameInput?.value ?? '');
    if (!nameCheck.valid) return;
    const phoneCheck = validateCustomerWhatsApp(checkoutPhoneInput.value);
    if (!phoneCheck.valid && window.AppState.cart.length > 0) {
      checkoutValidationAttempted = true;
      setCheckoutCustomerFeedback(CUSTOMER_PHONE_ERROR_MESSAGE, 'phone');
    }
    updateCheckoutButton();
  });
  checkoutPhoneInput?.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    checkoutValidationAttempted = true;
    const check = validateCheckoutCustomerFields({ showFeedback: true, focusInvalid: true });
    updateCheckoutButton();
    if (check.valid) {
      const btn = document.getElementById('checkoutSubmitBtn');
      if (btn && !btn.disabled) btn.click();
    }
  });
  document.getElementById('checkoutSubmitWrap')?.addEventListener('click', () => {
    const btn = document.getElementById('checkoutSubmitBtn');
    if (!btn || !btn.disabled || btn.dataset.busy) return;
    if (!window.AppState.cart.length) return;
    checkoutValidationAttempted = true;
    validateCheckoutCustomerFields({ showFeedback: true, focusInvalid: true });
  });
  document.getElementById('productDetailPrevBtn')?.addEventListener('click',()=>showModalImage(modalImageIndex-1,{ syncTone: true }));
  document.getElementById('productDetailNextBtn')?.addEventListener('click',()=>showModalImage(modalImageIndex+1,{ syncTone: true }));
  const productDetailImage = document.getElementById('productDetailMainImage');
  let touchStartX = 0;
  productDetailImage?.addEventListener('touchstart', event => {
    touchStartX = event.changedTouches[0]?.clientX || 0;
  }, {passive:true});
  productDetailImage?.addEventListener('touchend', event => {
    const touchEndX = event.changedTouches[0]?.clientX || 0;
    const distance = touchEndX - touchStartX;
    if (Math.abs(distance) < 45 || modalImages.length < 2) return;
    showModalImage(modalImageIndex + (distance < 0 ? 1 : -1), { syncTone: true });
  }, {passive:true});
  const productViewerEl = document.getElementById('productImageViewer');
  let viewerTouchStartX = 0;
  productViewerEl?.addEventListener('touchstart', event => {
    viewerTouchStartX = event.changedTouches[0]?.clientX || 0;
  }, {passive:true});
  productViewerEl?.addEventListener('touchend', event => {
    const touchEndX = event.changedTouches[0]?.clientX || 0;
    const distance = touchEndX - viewerTouchStartX;
    if (Math.abs(distance) < 45 || modalImages.length < 2) return;
    window.showProductViewerStep(distance < 0 ? 1 : -1);
  }, {passive:true});
  updateFavoritesBadge();
  updateCartBadge();
  syncProductCardStates();
  window.addEventListener('storage', event => {
    if (event.key === 'aura_favorites') {
      try {
        const parsed = JSON.parse(event.newValue || '[]');
        window.AppState.favorites = Array.isArray(parsed) ? [...new Set(parsed.filter(x => typeof x === 'string' && x.length <= 256))].slice(0, 1000) : [];
      } catch { window.AppState.favorites = []; }
      updateFavoritesBadge();
      syncProductCardStates();
    } else if (event.key === 'aura_cart') {
      try {
        const parsed = JSON.parse(event.newValue || '[]');
        window.AppState.cart = Array.isArray(parsed) ? parsed.filter(item => item && typeof item === 'object' && item.id !== undefined && item.id !== null)
          .map(item => ({ ...item, quantity: Number.isSafeInteger(Number(item.quantity)) && Number(item.quantity) > 0 ? Number(item.quantity) : 1, price: Number.isFinite(Number(item.price)) && Number(item.price) >= 0 ? Number(item.price) : 0 })) : [];
      } catch { window.AppState.cart = []; }
      updateCartBadge();
      renderCartDrawerItems();
      syncProductCardStates();
    }
  });
let lastCheckoutSubmission = null;
  // Firebase Spark: la tienda pública registra solicitudes, sin modificar el stock.
  // La solicitud por WhatsApp no es una venta ni reserva existencias. El administrador la confirma.
  document.getElementById('checkoutSubmitBtn')?.addEventListener('click', async () => {
    const btn = document.getElementById('checkoutSubmitBtn');
    if (!btn || btn.dataset.busy) return;
    checkoutValidationAttempted = true;
    const customerCheck = validateCheckoutCustomerFields({ showFeedback: true, focusInvalid: true });
    updateCheckoutButton();
    if (!customerCheck.valid) return;
    if (btn.disabled || !document.getElementById('orderPolicyCheckbox')?.checked) return;
    saveCheckoutCustomer(customerCheck.name, customerCheck.phone);
    btn.dataset.busy = '1';
    updateCheckoutButton();
    try {
      const cart = window.AppState.cart;
      if (!Array.isArray(cart) || !cart.length) throw new Error('El carrito está vacío.');
      if (cart.length > 40) throw new Error('Una solicitud puede incluir como máximo 40 productos o tonos.');
      const amounts = new Map();
      const productSnapshots = new Map();
      const validItems = [];
      // Consultas a Firestore antes de abrir WhatsApp, sin confiar en el precio de localStorage.
      for (const item of cart) {
        if (typeof item.id !== 'string' || !item.id || item.id.includes('/')) throw new Error('Producto inválido en el carrito.');
        const qty = Number(item.quantity);
        if (!Number.isSafeInteger(qty) || qty <= 0 || qty > 1000) throw new Error('Cantidad inválida en el carrito.');
        if (!productSnapshots.has(item.id)) {
          // Siempre desde el servidor: con la caché persistente, getDoc podría devolver
          // precio o existencias guardados localmente si no hay conexión.
          let snapshot;
          try { snapshot = await getDocFromServer(doc(db, 'products', item.id)); }
          catch { throw new Error('No hay conexión para confirmar precios y existencias. Revisa tu internet e inténtalo de nuevo.'); }
          if (!snapshot.exists()) throw new Error('Uno de los productos ya no está disponible.');
          productSnapshots.set(item.id, snapshot.data());
        }
        const product = productSnapshots.get(item.id);
        const tone = String(item.selectedTone || '');
        const variants = Array.isArray(product.variants) ? product.variants : [];
        const variant = variants.find(v => v.name === tone);
        if (variants.length && !variant) throw new Error(`Selecciona un tono válido para ${product.name || 'el producto'}.`);
        // Talla validada contra el producto vigente en Firebase; si ya no usa tallas, se ignora.
        const productSizes = window.normalizeProductSizes?.(product.sizes || product.tallas || []) || [];
        const size = productSizes.length ? String(item.selectedSize || '') : '';
        if (productSizes.length && !productSizes.includes(size)) throw new Error(`Selecciona una talla válida para ${product.name || 'el producto'}.`);
        const selection = window.formatSelectedOption ? window.formatSelectedOption(tone, size) : tone;
        const price = Number(variant?.price ?? product.price);
        if (!Number.isFinite(price) || price < 0 || price > 100000) throw new Error('El precio actual del producto no es válido.');
        if (String(product.name || 'Producto').length > 200 || selection.length > 120) {
          throw new Error('El nombre del producto, tono o talla supera el tamaño permitido para una solicitud.');
        }
        const available = Number(product.stock);
        if (!Number.isSafeInteger(available) || available < 0) throw new Error('No se pudo verificar el inventario.');
        amounts.set(item.id, (amounts.get(item.id) || 0) + qty);
        const variantKey = `${item.id}::${tone}`;
        amounts.set(variantKey, (amounts.get(variantKey) || 0) + qty);
        if (amounts.get(item.id) > available) throw new Error(`No hay suficientes existencias de ${product.name || 'un producto'}.`);
        if (variant && variant.stock !== undefined && variant.stock !== null && variant.stock !== '') {
          const availableTone = Number(variant.stock);
          if (!Number.isSafeInteger(availableTone) || amounts.get(variantKey) > availableTone) {
            throw new Error(`No hay suficientes existencias del tono ${tone}.`);
          }
        }
        validItems.push({id:item.id,name:String(product.name || 'Producto'),quantity:qty,price,selectedTone:tone,selectedSize:size,selection});
      }
      const changes = validItems.some((item,i) => Number(cart[i].price) !== item.price);
      if (changes && !window.confirm('Algunos precios cambiaron. Se usará el precio actualizado. ¿Deseas continuar con tu consulta por WhatsApp?')) {
        return;
      }
      const total = validItems.reduce((sum,item) => sum + item.price * item.quantity, 0);
      if (!Number.isFinite(total) || total <= 0 || total > 100000) {
        throw new Error('El total de la solicitud supera el límite permitido.');
      }
      const requestItems = validItems.map(item => {
        const product = productSnapshots.get(item.id);
        const rawImage = typeof product.image === 'string' ? product.image : '';
        return {
          id:item.id,
          name:item.name,
          code:String(product.code || product.productCode || item.id).slice(0, 200),
          quantity:item.quantity,
          price:item.price,
          // Las reglas solo aceptan «selectedTone»: lleva el tono y, si hay, la talla.
          selectedTone:item.selection,
          image:rawImage.length <= 1500 && isValidImageUrl(rawImage) ? rawImage : ''
        };
      });
      // Control contra pedidos duplicados: si la misma solicitud exacta acaba de guardarse (< 2 min),
      // se reutiliza su código existente para reabrir WhatsApp sin crear otro documento en Firestore.
      const orderFingerprint = JSON.stringify({
        customerName: customerCheck.name,
        customerPhone: customerCheck.phone,
        total: Number(total.toFixed(2)),
        items: requestItems.map(i => [i.id, i.quantity, i.price, i.selectedTone])
      });
      const reusedCode = (
        lastCheckoutSubmission &&
        lastCheckoutSubmission.fingerprint === orderFingerprint &&
        typeof lastCheckoutSubmission.code === 'string' &&
        (Date.now() - Number(lastCheckoutSubmission.savedAt || 0)) < 120000
      ) ? lastCheckoutSubmission.code : '';
      const dateToken = new Intl.DateTimeFormat('en-GB',{timeZone:'America/Guayaquil',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()).replace(/\//g,'');
      const randomToken = () => Array.from(crypto.getRandomValues(new Uint8Array(5)), n => n.toString(16).padStart(2,'0')).join('').toUpperCase();
      const code = `SOL-${dateToken}-${randomToken()}`;
      if (!reusedCode) {
        // No se modifica el stock desde la tienda pública. El administrador confirmará la orden.
        const requestRef = doc(db,'orderRequests',code);
        await setDoc(requestRef, {
          code,
          customerName: customerCheck.name,
          customerPhone: customerCheck.phone,
          createdAt:new Date().toISOString(),
          total:Number(total.toFixed(2)),
          status:'Pendiente',
          source:'whatsapp',
          stockDeducted:false,
          stockRestored:false,
          items:requestItems
        });
        lastCheckoutSubmission = {
          fingerprint: orderFingerprint,
          code,
          savedAt: Date.now()
        };
      }
      const lines = requestItems.map((item,i) => [
        `${i+1}. ${item.quantity} x ${item.name}`,
        `Código: ${item.code}`,
        ...(validItems[i].selectedTone ? [`Color/tono: ${validItems[i].selectedTone}`] : []),
        ...(validItems[i].selectedSize ? [`Talla: ${validItems[i].selectedSize}`] : []),
        `Precio unitario: $${item.price.toFixed(2)}`,
        `Subtotal: $${(item.price*item.quantity).toFixed(2)}`
      ].join(' | ')).join('\n');
      const message = reusedCode
        ? `Hola, deseo gestionar mi pedido de Cris Cosmétics y Accesorios.\nNúmero de orden: ${reusedCode}\nCliente: ${customerCheck.name}\nWhatsApp: ${customerCheck.phone}\n\nDetalle de productos:\n${lines}\n\nTotal: $${total.toFixed(2)}\n\nSolicitud pendiente de confirmación en la tienda. Por favor indíquenme cómo realizar el pago.`
        : `Hola, deseo gestionar mi pedido de Cris Cosmétics y Accesorios.\nNúmero de orden: ${code}\nCliente: ${customerCheck.name}\nWhatsApp: ${customerCheck.phone}\n\nDetalle de productos:\n${lines}\n\nTotal: $${total.toFixed(2)}\n\nSolicitud pendiente de confirmación en la tienda. Por favor indíquenme cómo realizar el pago.`;
      const url = buildWhatsAppUrl(STORE_WHATSAPP_PHONE, message);
      if (!url.startsWith('https://wa.me/')) throw new Error('El número de WhatsApp configurado no es válido.');
      // Preservar carrito hasta que el cliente lo elimine; abrir WhatsApp no confirma la compra.
      window.AppState.cart = cart.map((item,i) => ({...item,price:validItems[i].price}));
      persistShopState('aura_cart', window.AppState.cart);
      renderCartDrawerItems();
      window.location.href = url;
    } catch (error) {
      console.error('No se pudo preparar la consulta de compra:', error);
      showStoreToast(`No se pudo verificar el pedido: ${error?.message || 'error de conexión'}. Inténtalo de nuevo.`, 'warning');
    } finally {
      delete btn.dataset.busy;
      updateCheckoutButton();
    }
  });
});

// PWA: registro del Service Worker ligero (solo tienda pública) y botón opcional de instalación.
if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: '/' }).catch(err => {
      console.warn('No se pudo registrar el Service Worker:', err);
    });
  }, { once: true });
}

let deferredInstallPrompt = null;
function isAppleMobileDevice() {
  const ua = navigator.userAgent || '';
  return /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && Number(navigator.maxTouchPoints || 0) > 1);
}
function isAndroidMobileDevice() {
  return /\bAndroid\b/i.test(navigator.userAgent || '');
}
function detectMobileInstallPlatform() {
  if (isAppleMobileDevice()) return 'ios';
  if (isAndroidMobileDevice()) return 'android';
  return 'other';
}
function isStandalonePwa() {
  return Boolean(window.navigator.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches);
}
function isIosInAppBrowser() {
  const ua = navigator.userAgent || '';
  return /Instagram|FBAN|FBAV|WhatsApp|BytedanceWebview|musical_ly|TikTok|Line\//i.test(ua);
}
function openIosInstallModal(forcedPlatform) {
  const modal = document.getElementById('iosInstallModal');
  if (!modal) return;
  const platform = forcedPlatform || detectMobileInstallPlatform();
  const isAndroid = platform === 'android';
  const subtitle = document.getElementById('installModalSubtitle');
  if (subtitle) {
    subtitle.textContent = isAndroid
      ? 'Accede a la tienda como una app desde tu celular Android'
      : 'Accede a la tienda como una app desde tu iPhone o iPad';
  }
  const iosSteps = document.getElementById('iosInstallSteps');
  const androidSteps = document.getElementById('androidInstallSteps');
  if (iosSteps) iosSteps.hidden = isAndroid;
  if (androidSteps) androidSteps.hidden = !isAndroid;

  const inAppWarning = document.getElementById('iosInAppWarning');
  const inAppText = document.getElementById('installInAppText');
  if (inAppWarning) inAppWarning.hidden = !isIosInAppBrowser();
  if (inAppText) {
    inAppText.innerHTML = isAndroid
      ? 'Primero toca el menú <strong>⋮</strong> arriba a la derecha y elige <strong>«Abrir en Chrome»</strong> para instalar la app fácilmente.'
      : 'Primero toca el menú <strong>⋯</strong> o el ícono de brújula y elige <strong>«Abrir en Safari»</strong> para que Apple te muestre la opción de instalar.';
  }
  modal.hidden = false;
  document.getElementById('iosInstallModalDone')?.focus();
}
function closeIosInstallModal() {
  const modal = document.getElementById('iosInstallModal');
  if (modal) modal.hidden = true;
}

function syncMobileInstallUi() {
  if (isStandalonePwa()) return;
  const platform = detectMobileInstallPlatform();
  const installBtn = document.getElementById('installAppBtn');
  const banner = document.getElementById('iosInstallBanner');
  const bannerSub = document.getElementById('installBannerSubtitle');
  const bannerCta = document.getElementById('iosInstallBannerOpen');
  const dismissedAt = Number(localStorage.getItem('cris_mobile_install_dismissed_at') || localStorage.getItem('cris_ios_install_dismissed_at') || 0);
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
  const canShowBanner = !dismissedAt || Date.now() - dismissedAt > sevenDaysMs;

  if (platform === 'ios') {
    if (installBtn) {
      installBtn.hidden = false;
      installBtn.textContent = 'Agregar a inicio (iPhone / iPad)';
    }
    if (bannerSub) bannerSub.textContent = 'Agrégala a tu pantalla de inicio en iPhone o iPad';
    if (bannerCta) bannerCta.textContent = 'Cómo agregar';
    if (banner && canShowBanner) banner.hidden = false;
  } else if (platform === 'android') {
    if (installBtn) {
      installBtn.hidden = false;
      installBtn.textContent = deferredInstallPrompt ? 'Instalar app (Android)' : 'Agregar a inicio (Android)';
    }
    if (bannerSub) bannerSub.textContent = 'Agrégala a tu pantalla de inicio en Android';
    if (bannerCta) bannerCta.textContent = deferredInstallPrompt ? 'Instalar ahora' : 'Cómo agregar';
    if (banner && canShowBanner) banner.hidden = false;
  } else if (deferredInstallPrompt && installBtn) {
    installBtn.hidden = false;
  }
}

async function handleInstallTrigger() {
  if (deferredInstallPrompt) {
    const promptEvent = deferredInstallPrompt;
    deferredInstallPrompt = null;
    try {
      promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice?.outcome === 'accepted') {
        const installBtn = document.getElementById('installAppBtn');
        const banner = document.getElementById('iosInstallBanner');
        if (installBtn) installBtn.hidden = true;
        if (banner) banner.hidden = true;
        return;
      }
    } catch (_) {}
    syncMobileInstallUi();
    return;
  }
  const platform = detectMobileInstallPlatform();
  if ((platform === 'ios' || platform === 'android') && !isStandalonePwa()) {
    openIosInstallModal(platform);
  }
}

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  deferredInstallPrompt = event;
  syncMobileInstallUi();
});
window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  const installBtn = document.getElementById('installAppBtn');
  if (installBtn) installBtn.hidden = true;
  const banner = document.getElementById('iosInstallBanner');
  if (banner) banner.hidden = true;
  showStoreToast('Aplicación instalada en tu dispositivo.', 'success');
});

// Detecta automáticamente iPhone/iPad o Android y muestra la notificación correspondiente.
syncMobileInstallUi();

document.getElementById('iosInstallBannerOpen')?.addEventListener('click', handleInstallTrigger);
document.getElementById('iosInstallBannerClose')?.addEventListener('click', () => {
  const banner = document.getElementById('iosInstallBanner');
  if (banner) banner.hidden = true;
  try {
    const now = String(Date.now());
    localStorage.setItem('cris_mobile_install_dismissed_at', now);
    localStorage.setItem('cris_ios_install_dismissed_at', now);
  } catch (_) {}
});
document.getElementById('iosInstallModalClose')?.addEventListener('click', closeIosInstallModal);
document.getElementById('iosInstallModalDone')?.addEventListener('click', closeIosInstallModal);
document.getElementById('iosInstallModal')?.addEventListener('click', event => {
  if (event.target === event.currentTarget) closeIosInstallModal();
});
window.addEventListener('keydown', event => {
  if (event.key === 'Escape') closeIosInstallModal();
});

document.getElementById('installAppBtn')?.addEventListener('click', handleInstallTrigger);
