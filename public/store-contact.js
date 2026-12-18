export const STORE_WHATSAPP_PHONE = '0990244939';

export const OFFICIAL_STORE_ADDRESS = 'Av. 9 de Octubre y Miguel Gamboa, 220150 Francisco de Orellana';
export const OFFICIAL_STORE_HOURS = 'Lunes a Sábado: 9:00h a 20:00h · Domingo: 10:00h a 18:00h';

export const OFFICIAL_STORE_LOCATIONS = Object.freeze([
  Object.freeze({
    id: 'local-1',
    slotLabel: 'Local 1',
    name: 'Cris Cosmetics',
    address: OFFICIAL_STORE_ADDRESS,
    hours: OFFICIAL_STORE_HOURS,
    phone: '+593 99 024 4939',
    maps: 'https://maps.app.goo.gl/rEkGrsqE12Lbjcky6',
    whatsapp: 'https://wa.me/593990244939',
    instagram: '',
    facebook: '',
    tiktok: '',
    photos: ['./local-cris-cosmetics.jpg']
  }),
  Object.freeze({
    id: 'local-2',
    slotLabel: 'Local 2',
    name: 'Cris Accesorios',
    address: OFFICIAL_STORE_ADDRESS,
    hours: OFFICIAL_STORE_HOURS,
    phone: '+593 99 065 2654',
    maps: 'https://maps.app.goo.gl/yWzAgPygqB73odz69',
    whatsapp: 'https://wa.me/593990652654',
    instagram: '',
    facebook: '',
    tiktok: '',
    photos: ['./local-cris-accesorios.jpg']
  })
]);

const DEFAULT_STORE_CONTACT = {
  description: 'Cris Cosmétics y Accesorios ofrece productos de belleza, joyería y accesorios en El Coca.',
  location: OFFICIAL_STORE_ADDRESS,
  phone: '+593 99 024 4939',
  phones: ['+593 99 024 4939', '+593 99 065 2654'],
  whatsappPhone: STORE_WHATSAPP_PHONE,
  hours: OFFICIAL_STORE_HOURS,
  instagram: 'https://instagram.com/criscosmeticos',
  instagramSecondary: 'https://instagram.com/crisaccesorios',
  tiktok: '',
  aboutUrl: './nosotros.html',
  contactUrl: './contacto.html',
  locationsUrl: './locales.html',
  privacyUrl: './politicas.html'
};

function firstValue(...values) {
  return values.find(value => value !== undefined && value !== null && String(value).trim() !== '');
}

function firstConfiguredValue(...values) {
  return values.find(value => value !== undefined && value !== null);
}

export function sanitizePublicWebUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (url.username || url.password) return '';
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

export function normalizeEcuadorPhone(value) {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('593')) return digits.length >= 11 && digits.length <= 15 ? digits : '';
  if (digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 9) return `593${digits}`;
  return digits.length >= 8 && digits.length <= 12 ? `593${digits}` : '';
}

export const CUSTOMER_NAME_ERROR_MESSAGE = 'Por favor, ingresa tu nombre';
export const CUSTOMER_PHONE_ERROR_MESSAGE = 'Por favor, ingresa tu número de WhatsApp';

const CUSTOMER_NAME_ALLOWED_RE = /^[A-Za-zÁÉÍÓÚáéíóúÀÈÌÒÙàèìòùÂÊÎÔÛâêîôûÃÕãõÄËÏÖÜäëïöüÑñÇç'’.\- ]+$/;
const CUSTOMER_NAME_LETTERS_RE = /[A-Za-zÁÉÍÓÚáéíóúÀÈÌÒÙàèìòùÂÊÎÔÛâêîôûÃÕãõÄËÏÖÜäëïöüÑñÇç]/g;
const CUSTOMER_PHONE_ALLOWED_RE = /^\+?[0-9\s\-()]{8,20}$/;

export function normalizeCustomerNameInput(raw) {
  return String(raw ?? '').replace(/\s+/g, ' ').trim();
}

export function validateCustomerName(raw) {
  const value = normalizeCustomerNameInput(raw);
  if (!value || value.length < 2 || value.length > 100) {
    return { valid: false, value, error: CUSTOMER_NAME_ERROR_MESSAGE };
  }
  if (!CUSTOMER_NAME_ALLOWED_RE.test(value)) {
    return { valid: false, value, error: CUSTOMER_NAME_ERROR_MESSAGE };
  }
  const letters = value.match(CUSTOMER_NAME_LETTERS_RE) || [];
  if (letters.length < 2) {
    return { valid: false, value, error: CUSTOMER_NAME_ERROR_MESSAGE };
  }
  return { valid: true, value, error: '' };
}

export function normalizeCustomerPhoneInput(raw) {
  return String(raw ?? '').replace(/\s+/g, ' ').trim();
}

export function validateCustomerWhatsApp(raw) {
  const value = normalizeCustomerPhoneInput(raw);
  if (!value || value.length < 8 || value.length > 20 || !CUSTOMER_PHONE_ALLOWED_RE.test(value)) {
    return { valid: false, value, normalized: '', error: CUSTOMER_PHONE_ERROR_MESSAGE };
  }
  const digits = value.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) {
    return { valid: false, value, normalized: '', error: CUSTOMER_PHONE_ERROR_MESSAGE };
  }
  const normalized = normalizeEcuadorPhone(value) || digits;
  return { valid: true, value, normalized, error: '' };
}

/**
 * Validación secuencial obligatoria para el checkout:
 * 1. Nombre del cliente
 * 2. Número de WhatsApp
 */
export function validateCustomerCheckoutData(rawName, rawPhone) {
  const nameResult = validateCustomerName(rawName);
  if (!nameResult.valid) {
    return {
      valid: false,
      field: 'name',
      error: CUSTOMER_NAME_ERROR_MESSAGE,
      name: nameResult.value,
      phone: normalizeCustomerPhoneInput(rawPhone),
      normalizedPhone: ''
    };
  }
  const phoneResult = validateCustomerWhatsApp(rawPhone);
  if (!phoneResult.valid) {
    return {
      valid: false,
      field: 'phone',
      error: CUSTOMER_PHONE_ERROR_MESSAGE,
      name: nameResult.value,
      phone: phoneResult.value,
      normalizedPhone: ''
    };
  }
  return {
    valid: true,
    field: '',
    error: '',
    name: nameResult.value,
    phone: phoneResult.value,
    normalizedPhone: phoneResult.normalized
  };
}

export function buildWhatsAppUrl(phone, message = '') {
  const normalizedPhone = normalizeEcuadorPhone(phone);
  if (!normalizedPhone) return '';
  const query = String(message || '').trim();
  return `https://wa.me/${normalizedPhone}${query ? `?text=${encodeURIComponent(query)}` : ''}`;
}

function normalizeLocationKey(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizeMapsCompareUrl(value) {
  const clean = sanitizePublicWebUrl(value);
  if (!clean) return '';
  return clean.replace(/\/+$/, '').toLowerCase();
}

function matchesOfficialLocation(configured, official) {
  const cfgMaps = normalizeMapsCompareUrl(configured?.maps);
  const offMaps = normalizeMapsCompareUrl(official.maps);
  if (cfgMaps && offMaps && cfgMaps === offMaps) return true;
  const cfgName = normalizeLocationKey(configured?.name);
  const offName = normalizeLocationKey(official.name);
  const offSlot = normalizeLocationKey(official.slotLabel);
  if (!cfgName) return false;
  return cfgName === offName || cfgName === offSlot || cfgName.includes(offName);
}

function sanitizeConfiguredLocation(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = String(raw.name || '').trim().slice(0, 100);
  const address = String(raw.address || '').trim().slice(0, 400);
  const hours = String(raw.hours || '').trim().slice(0, 300);
  const phone = String(raw.phone || raw.telefono || '').trim().slice(0, 40);
  const maps = sanitizePublicWebUrl(raw.maps);
  const whatsapp = sanitizePublicWebUrl(raw.whatsapp);
  const instagram = sanitizePublicWebUrl(raw.instagram);
  const facebook = sanitizePublicWebUrl(raw.facebook);
  const tiktok = sanitizePublicWebUrl(raw.tiktok);
  const photos = Array.isArray(raw.photos)
    ? raw.photos.map(sanitizePublicWebUrl).filter(Boolean).slice(0, 12)
    : [];
  if (!name && !maps) return null;
  return { name, address, hours, phone, maps, whatsapp, instagram, facebook, tiktok, photos };
}

/**
 * Combina las ubicaciones configurables desde Firestore (`homeDesign.locations`)
 * con los dos locales oficiales verificados sin duplicar entradas equivalentes.
 * Garantiza que ambos enlaces oficiales de Google Maps siempre estén visibles y funcionales.
 */
export function mergeStoreLocations(configuredLocations = []) {
  const sanitized = (Array.isArray(configuredLocations) ? configuredLocations : [])
    .slice(0, 12)
    .map(sanitizeConfiguredLocation)
    .filter(Boolean);

  const usedIndices = new Set();
  const merged = OFFICIAL_STORE_LOCATIONS.map(official => {
    const matchIndex = sanitized.findIndex((item, idx) => !usedIndices.has(idx) && matchesOfficialLocation(item, official));
    if (matchIndex < 0) {
      return {
        ...official,
        photos: [...official.photos]
      };
    }
    usedIndices.add(matchIndex);
    const cfg = sanitized[matchIndex];
    return {
      id: official.id,
      slotLabel: official.slotLabel,
      name: cfg.name || official.name,
      address: cfg.address || official.address || '',
      hours: cfg.hours || official.hours || '',
      phone: cfg.phone || official.phone || '',
      maps: cfg.maps || official.maps,
      whatsapp: cfg.whatsapp || official.whatsapp || '',
      instagram: cfg.instagram || '',
      facebook: cfg.facebook || '',
      tiktok: cfg.tiktok || '',
      photos: cfg.photos.length ? cfg.photos : [...official.photos]
    };
  });

  // Incorporar locales adicionales (3.º en adelante) si el administrador los agrega en Firestore
  sanitized.forEach((cfg, idx) => {
    if (usedIndices.has(idx)) return;
    const cfgMaps = normalizeMapsCompareUrl(cfg.maps);
    const alreadyExists = merged.some(item =>
      (cfgMaps && normalizeMapsCompareUrl(item.maps) === cfgMaps) ||
      (cfg.name && normalizeLocationKey(item.name) === normalizeLocationKey(cfg.name))
    );
    if (alreadyExists) return;
    merged.push({
      id: `local-${merged.length + 1}`,
      slotLabel: `Local ${merged.length + 1}`,
      ...cfg
    });
  });

  return merged;
}

export function normalizeStoreContactSettings(storefront = {}, tienda = {}) {
  const storefrontFooter = storefront.footer && typeof storefront.footer === 'object' ? storefront.footer : {};
  const tiendaFooter = tienda.footer && typeof tienda.footer === 'object' ? tienda.footer : {};
  const oldContact = tienda.contacto && typeof tienda.contacto === 'object'
    ? tienda.contacto
    : tienda.contact && typeof tienda.contact === 'object' ? tienda.contact : {};
  const oldSocial = tienda.redesSociales && typeof tienda.redesSociales === 'object'
    ? tienda.redesSociales
    : {};
  const storeSocial = {
    ...(storefront.socialLinks && typeof storefront.socialLinks === 'object' ? storefront.socialLinks : {}),
    ...(tienda.socialLinks && typeof tienda.socialLinks === 'object' ? tienda.socialLinks : {})
  };
  const socialUrl = (fallback, ...values) => {
    const value = firstConfiguredValue(...values);
    if (value === undefined) return fallback;
    return sanitizePublicWebUrl(typeof value === 'object' ? value?.url : value);
  };
  const primaryInstagramUrl = socialUrl(DEFAULT_STORE_CONTACT.instagram,
    oldSocial.instagram?.url, oldSocial.instagram,
    storeSocial.primary?.url, storefront.socialLinks?.primary?.url);
  const secondaryInstagramUrl = socialUrl(DEFAULT_STORE_CONTACT.instagramSecondary,
    oldSocial.instagramSecundario?.url, oldSocial.instagramSecundario,
    storeSocial.secondary?.url, storefront.socialLinks?.secondary?.url);
  const primaryTikTokUrl = socialUrl('', oldSocial.tiktok?.url, oldSocial.tiktok,
    storeSocial.tiktok?.url, storefront.socialLinks?.tiktok?.url);
  const secondaryTikTokUrl = socialUrl('', oldSocial.tiktokSecundario?.url, oldSocial.tiktokSecundario,
    storeSocial.tiktokSecondary?.url, storefront.socialLinks?.tiktokSecondary?.url);
  const primaryInstagramLabel = String(firstValue(storeSocial.primary?.label, '@criscosmeticos') || '@criscosmeticos');
  const secondaryInstagramLabel = String(firstValue(storeSocial.secondary?.label, '@crisaccesorios') || '@crisaccesorios');
  const primaryTikTokLabel = String(firstValue(storeSocial.tiktok?.label, 'TikTok') || 'TikTok');
  const secondaryTikTokLabel = String(firstValue(storeSocial.tiktokSecondary?.label, 'TikTok secundario') || 'TikTok secundario');
  const pick = (canonical, existing, fallback) => firstValue(canonical, existing, fallback);
  const explicitMultiPhones = firstValue(
    tienda.telefonos, oldContact.telefonos, tiendaFooter.phones, storefrontFooter.phones
  );
  const rawPhones = explicitMultiPhones ?? firstValue(
    tienda.telefono, oldContact.telefono, tiendaFooter.phone, storefrontFooter.phone
  );
  const seenPhoneKeys = new Set();
  const phones = (Array.isArray(rawPhones) ? rawPhones : String(rawPhones || '').split(/[,;\n/]/))
    .map(phone => String(phone || '').trim())
    .filter(phone => {
      if (!phone) return false;
      const key = normalizeEcuadorPhone(phone) || phone.replace(/\D/g, '') || phone;
      if (seenPhoneKeys.has(key)) return false;
      seenPhoneKeys.add(key);
      return true;
    });
  if (!explicitMultiPhones) {
    for (const defaultPhone of DEFAULT_STORE_CONTACT.phones) {
      const key = normalizeEcuadorPhone(defaultPhone) || defaultPhone.replace(/\D/g, '') || defaultPhone;
      if (!seenPhoneKeys.has(key)) {
        seenPhoneKeys.add(key);
        phones.push(defaultPhone);
      }
    }
  }
  const rawPhone = firstValue(
    tienda.telefono, oldContact.telefono, tiendaFooter.phone, storefrontFooter.phone,
    phones[0], DEFAULT_STORE_CONTACT.phone
  );
  const configuredHomeLocations = Array.isArray(storefront.homeDesign?.locations)
    ? storefront.homeDesign.locations
    : [];

  return {
    description: String(pick(tienda.descripcion, tiendaFooter.description, storefrontFooter.description) || DEFAULT_STORE_CONTACT.description),
    location: String(pick(tienda.direccion, oldContact.direccion, tiendaFooter.location, storefrontFooter.location) || DEFAULT_STORE_CONTACT.location),
    phone: String(rawPhone),
    phones: phones.length ? phones : [...DEFAULT_STORE_CONTACT.phones],
    whatsappPhone: DEFAULT_STORE_CONTACT.whatsappPhone,
    hours: String(pick(tienda.horarioAtencion, oldContact.horario, tiendaFooter.businessHours, storefrontFooter.businessHours) || DEFAULT_STORE_CONTACT.hours),
    instagram: primaryInstagramUrl,
    instagramSecondary: secondaryInstagramUrl,
    instagramLabel: primaryInstagramLabel,
    instagramSecondaryLabel: secondaryInstagramLabel,
    tiktok: primaryTikTokUrl,
    tiktokLabel: primaryTikTokLabel,
    tiktokSecondary: secondaryTikTokUrl,
    tiktokSecondaryLabel: secondaryTikTokLabel,
    socialProfiles: [
      { platform: 'instagram', label: primaryInstagramLabel, url: primaryInstagramUrl },
      { platform: 'instagram', label: secondaryInstagramLabel, url: secondaryInstagramUrl },
      { platform: 'tiktok', label: primaryTikTokLabel, url: primaryTikTokUrl },
      { platform: 'tiktok', label: secondaryTikTokLabel, url: secondaryTikTokUrl }
    ].filter(profile => profile.url),
    locations: mergeStoreLocations(configuredHomeLocations),
    aboutUrl: DEFAULT_STORE_CONTACT.aboutUrl,
    contactUrl: DEFAULT_STORE_CONTACT.contactUrl,
    locationsUrl: DEFAULT_STORE_CONTACT.locationsUrl,
    privacyUrl: DEFAULT_STORE_CONTACT.privacyUrl
  };
}
