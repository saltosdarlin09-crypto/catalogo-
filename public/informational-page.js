import { firebaseConfig } from './firebase-config.js';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js';
import { doc, getFirestore, onSnapshot } from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js';
import {
  buildWhatsAppUrl,
  mergeStoreLocations,
  normalizeStoreContactSettings,
  sanitizePublicWebUrl
} from './store-contact.js';

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const config = { storefront: {}, tienda: {} };

const LUCIDE_SVG = {
  'map-pin': '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  navigation: '<polygon points="3 11 22 2 13 21 11 13 3 11"/>',
  phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>',
  'external-link': '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>'
};

function createLucideSvg(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'cris-info-lucide');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = LUCIDE_SVG[name] || '';
  return svg;
}

function setText(id, value) {
  const element = document.getElementById(id);
  if (element) element.textContent = value || '';
}

function setExternalLink(element, href) {
  const safeHref = href && (href.startsWith('https://wa.me/') || href.startsWith('https://www.google.com/maps'))
    ? href
    : sanitizePublicWebUrl(href);
  if (!element || !safeHref) {
    element?.classList.add('hidden');
    return;
  }
  element.href = safeHref;
  element.target = '_blank';
  element.rel = 'noopener noreferrer';
  element.classList.remove('hidden');
}

function renderSocialLinks(containerId, profiles, whatsappUrl, compact = false) {
  const container = document.getElementById(containerId);
  if (!container) return;
  const items = [
    ...profiles,
    { platform: 'whatsapp', label: 'WhatsApp', url: whatsappUrl }
  ].filter(item => item.url);
  container.replaceChildren(...items.map(item => {
    const link = document.createElement('a');
    link.className = compact
      ? 'inline-flex h-10 w-10 items-center justify-center rounded-full bg-white text-pink-700 shadow-sm hover:bg-pink-50'
      : 'inline-flex items-center gap-2 rounded-full border border-pink-200 bg-pink-50 px-4 py-2 text-sm font-semibold text-pink-800 hover:bg-pink-100';
    link.href = item.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.setAttribute('aria-label', item.label);
    link.title = item.label;
    const icon = document.createElement('i');
    icon.className = `fa-brands ${item.platform === 'instagram' ? 'fa-instagram' : item.platform === 'tiktok' ? 'fa-tiktok' : 'fa-whatsapp'}`;
    icon.setAttribute('aria-hidden', 'true');
    link.appendChild(icon);
    if (!compact) {
      const label = document.createElement('span');
      label.textContent = item.label;
      link.appendChild(label);
    }
    return link;
  }));
}

function renderLocationsInto(containerId, locations, options = {}) {
  const container = document.getElementById(containerId);
  if (!container) return;
  const showPhotos = Boolean(options.showPhotos);
  const compact = Boolean(options.compact);

  container.replaceChildren(...locations.map(loc => {
    const card = document.createElement('article');
    card.className = compact ? 'cris-info-card is-soft' : 'cris-info-card';

    const head = document.createElement('div');
    head.className = 'cris-info-card-head';
    const badge = document.createElement('span');
    badge.className = 'cris-info-icon-badge';
    badge.appendChild(createLucideSvg('map-pin'));
    const titleWrap = document.createElement('div');
    if (loc.slotLabel) {
      const pill = document.createElement('span');
      pill.className = 'cris-info-slot-pill';
      pill.textContent = loc.slotLabel;
      titleWrap.appendChild(pill);
    }
    const heading = document.createElement('h3');
    heading.textContent = loc.name || loc.slotLabel || 'Local CRIS';
    titleWrap.appendChild(heading);
    head.append(badge, titleWrap);
    card.appendChild(head);

    if (showPhotos && Array.isArray(loc.photos) && loc.photos.length) {
      const gallery = document.createElement('div');
      gallery.className = 'cris-location-photos';
      for (const src of loc.photos) {
        const img = document.createElement('img');
        img.src = src;
        img.alt = `Fotografía de ${loc.name || loc.slotLabel || 'local CRIS'}`;
        img.loading = 'lazy';
        img.decoding = 'async';
        gallery.appendChild(img);
      }
      card.appendChild(gallery);
    }

    const metaList = document.createElement('ul');
    metaList.className = 'cris-info-meta-list';
    if (loc.address) {
      const li = document.createElement('li');
      li.className = 'cris-info-meta-item';
      li.append(createLucideSvg('map-pin'), Object.assign(document.createElement('span'), { textContent: loc.address }));
      metaList.appendChild(li);
    }
    if (loc.hours) {
      const li = document.createElement('li');
      li.className = 'cris-info-meta-item';
      li.append(createLucideSvg('clock'), Object.assign(document.createElement('span'), { textContent: loc.hours }));
      metaList.appendChild(li);
    }
    if (loc.phone) {
      const li = document.createElement('li');
      li.className = 'cris-info-meta-item';
      const tel = document.createElement('a');
      tel.href = `tel:${loc.phone.replace(/[^\d+]/g, '')}`;
      tel.className = 'font-bold text-pink-700 hover:underline';
      tel.textContent = loc.phone;
      li.append(createLucideSvg('phone'), tel);
      metaList.appendChild(li);
    }
    if (metaList.childElementCount > 0) {
      card.appendChild(metaList);
    }

    const actions = document.createElement('div');
    actions.className = 'cris-info-actions';
    if (loc.maps) {
      const mapBtn = document.createElement('a');
      mapBtn.className = 'cris-info-btn cris-info-btn-primary';
      mapBtn.href = loc.maps;
      mapBtn.target = '_blank';
      mapBtn.rel = 'noopener noreferrer';
      mapBtn.append(createLucideSvg('navigation'), Object.assign(document.createElement('span'), { textContent: 'Cómo llegar' }));
      actions.appendChild(mapBtn);
    }
    if (loc.whatsapp) {
      const waBtn = document.createElement('a');
      waBtn.className = 'cris-info-btn cris-info-btn-secondary';
      waBtn.href = loc.whatsapp;
      waBtn.target = '_blank';
      waBtn.rel = 'noopener noreferrer';
      waBtn.textContent = 'WhatsApp del local';
      actions.appendChild(waBtn);
    }
    card.appendChild(actions);
    return card;
  }));
}

function renderContact() {
  const settings = normalizeStoreContactSettings(config.storefront, config.tienda);
  const status = document.getElementById('contactConfigStatus');
  if (status) {
    status.textContent = '';
    status.classList.remove('is-warn');
  }

  setText('storeDescription', settings.description);
  setText('storeDescriptionFooter', settings.description);

  const cleanLocation = String(settings.location || '')
    .replace(/,?\s*\by\s+y\b/gi, ' y')
    .replace(/\s{2,}/g, ' ')
    .trim();
  setText('storeAddress', cleanLocation);

  const hoursEl = document.getElementById('storeHours');
  const hoursRow = document.getElementById('storeHoursRow');
  if (hoursEl) {
    if (settings.hours) {
      hoursEl.textContent = settings.hours;
      hoursRow?.classList.remove('hidden');
    } else {
      hoursEl.textContent = 'Consulta los horarios vigentes por WhatsApp.';
      hoursRow?.classList.remove('hidden');
    }
  }

  const primaryPhone = settings.phones[0] || settings.phone;
  const phoneLink = document.getElementById('storePhoneLink');
  if (phoneLink && primaryPhone) {
    phoneLink.href = `tel:${primaryPhone.replace(/[^\d+]/g, '')}`;
    phoneLink.textContent = primaryPhone;
  }
  const extraPhones = settings.phones.slice(1);
  const phoneList = document.getElementById('storePhoneList');
  if (phoneList) {
    phoneList.textContent = extraPhones.length ? `Otros teléfonos: ${extraPhones.join(' · ')}` : '';
    phoneList.classList.toggle('hidden', extraPhones.length === 0);
  }

  const whatsapp = buildWhatsAppUrl(settings.whatsappPhone, 'Hola, quisiera información sobre Cris Cosmétics y Accesorios.');
  setExternalLink(document.getElementById('storeWhatsAppLink'), whatsapp);
  renderSocialLinks('contactSocialLinks', settings.socialProfiles, whatsapp);
  renderSocialLinks('socialFooterLinks', settings.socialProfiles, whatsapp, true);

  const locations = mergeStoreLocations(config.storefront?.homeDesign?.locations);
  renderLocationsInto('contactLocationsGrid', locations, { showPhotos: true, compact: false });
  renderLocationsInto('aboutLocationsGrid', locations, { showPhotos: true, compact: true });

  document.querySelectorAll('[data-store-logo]').forEach(image => {
    const logo = config.tienda.logoUrl || config.storefront.logoUrl;
    const safeLogo = sanitizePublicWebUrl(logo);
    if (safeLogo) image.src = safeLogo;
  });
}

function setConfig(source, snapshot) {
  if (!snapshot.exists()) return;
  const data = snapshot.data() || {};
  config[source] = data;
  renderContact();
}

function showConfigError(error) {
  console.error('No se pudo cargar la configuración de contacto:', error);
  const status = document.getElementById('contactConfigStatus');
  if (status) {
    status.textContent = 'No se pudo actualizar la información en línea. Se muestran los canales y ubicaciones oficiales disponibles.';
    status.classList.add('is-warn');
  }
}

renderContact();
const unsubStorefront = onSnapshot(doc(db, 'catalogConfig', 'storefront'), snapshot => setConfig('storefront', snapshot), showConfigError);
const unsubTienda = onSnapshot(doc(db, 'configuracion', 'tienda'), snapshot => setConfig('tienda', snapshot), showConfigError);
window.addEventListener('pagehide', () => {
  try { unsubStorefront(); } catch {}
  try { unsubTienda(); } catch {}
}, { once: true });
