export const STORE_WHATSAPP_PHONE = '0990244939';

const DEFAULT_STORE_CONTACT = {
  description: 'Cris Cosmétics y Accesorios ofrece productos de belleza, joyería y accesorios en El Coca.',
  location: 'Av. 9 de Octubre y Miguel Gamboa, El Coca, Orellana, Ecuador',
  phone: '099 024 4939',
  phones: ['099 024 4939'],
  whatsappPhone: STORE_WHATSAPP_PHONE,
  hours: '',
  instagram: 'https://instagram.com/criscosmeticos',
  instagramSecondary: 'https://instagram.com/crisaccesorios',
  tiktok: '',
  aboutUrl: './nosotros.html',
  contactUrl: './contacto.html',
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

export function buildWhatsAppUrl(phone, message = '') {
  const normalizedPhone = normalizeEcuadorPhone(phone);
  if (!normalizedPhone) return '';
  const query = String(message || '').trim();
  return `https://wa.me/${normalizedPhone}${query ? `?text=${encodeURIComponent(query)}` : ''}`;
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
  const rawPhones = firstValue(
    tienda.telefonos, oldContact.telefonos, tiendaFooter.phones, storefrontFooter.phones,
    tienda.telefono, oldContact.telefono, tiendaFooter.phone, storefrontFooter.phone
  );
  const phones = (Array.isArray(rawPhones) ? rawPhones : String(rawPhones || '').split(/[,;\n]/))
    .map(phone => String(phone || '').trim())
    .filter(Boolean);
  const rawPhone = firstValue(
    tienda.telefono, oldContact.telefono, tiendaFooter.phone, storefrontFooter.phone,
    phones[0], DEFAULT_STORE_CONTACT.phone
  );
  return {
    description: String(pick(tienda.descripcion, tiendaFooter.description, storefrontFooter.description) || DEFAULT_STORE_CONTACT.description),
    location: String(pick(tienda.direccion, oldContact.direccion, tiendaFooter.location, storefrontFooter.location) || DEFAULT_STORE_CONTACT.location),
    phone: String(rawPhone),
    phones: phones.length ? phones : [String(rawPhone)],
    whatsappPhone: DEFAULT_STORE_CONTACT.whatsappPhone,
    hours: String(pick(tienda.horarioAtencion, oldContact.horario, tiendaFooter.businessHours, storefrontFooter.businessHours) || ''),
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
    aboutUrl: DEFAULT_STORE_CONTACT.aboutUrl,
    contactUrl: DEFAULT_STORE_CONTACT.contactUrl,
    privacyUrl: DEFAULT_STORE_CONTACT.privacyUrl
  };
}
