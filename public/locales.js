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

const statusEl = document.getElementById('status');
const container = document.getElementById('locations');

const LUCIDE_SVG = {
  'map-pin': '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>',
  navigation: '<polygon points="3 11 22 2 13 21 11 13 3 11"/>'
};

function createLucideSvg(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'cris-info-lucide');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = LUCIDE_SVG[name] || '';
  return svg;
}

function renderSocialFooter(profiles, whatsappUrl) {
  const footerSocial = document.getElementById('socialFooterLinks');
  if (!footerSocial) return;
  const items = [...profiles, { platform: 'whatsapp', label: 'WhatsApp', url: whatsappUrl }].filter(i => i.url);
  footerSocial.replaceChildren(...items.map(item => {
    const link = document.createElement('a');
    link.className = 'inline-flex h-10 w-10 items-center justify-center rounded-full bg-white text-pink-700 shadow-sm hover:bg-pink-50';
    link.href = item.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.setAttribute('aria-label', item.label);
    link.title = item.label;
    const icon = document.createElement('i');
    icon.className = `fa-brands ${item.platform === 'instagram' ? 'fa-instagram' : item.platform === 'tiktok' ? 'fa-tiktok' : 'fa-whatsapp'}`;
    icon.setAttribute('aria-hidden', 'true');
    link.appendChild(icon);
    return link;
  }));
}

function renderLocations() {
  const settings = normalizeStoreContactSettings(config.storefront, config.tienda);
  const rawHomeLocations = typeof window.CrisHome?.settings === 'function'
    ? window.CrisHome.settings(config.storefront?.homeDesign).locations
    : (config.storefront?.homeDesign?.locations || []);
  const locations = mergeStoreLocations(rawHomeLocations);

  if (statusEl) {
    statusEl.textContent = '';
    statusEl.classList.remove('is-warn');
  }

  const descFooter = document.getElementById('storeDescriptionFooter');
  if (descFooter) descFooter.textContent = settings.description;

  const whatsapp = buildWhatsAppUrl(settings.whatsappPhone, 'Hola, quisiera consultar por la ubicación y horario de sus locales.');
  renderSocialFooter(settings.socialProfiles, whatsapp);

  const waCta = document.getElementById('localesWhatsAppCta');
  if (waCta && whatsapp) {
    waCta.href = whatsapp;
    waCta.target = '_blank';
    waCta.rel = 'noopener noreferrer';
  }

  document.querySelectorAll('[data-store-logo]').forEach(image => {
    const logo = config.tienda.logoUrl || config.storefront.logoUrl;
    const safeLogo = sanitizePublicWebUrl(logo);
    if (safeLogo) image.src = safeLogo;
  });

  if (!container) return;
  container.replaceChildren(...locations.map(loc => {
    const card = document.createElement('article');
    card.className = 'cris-info-card';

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
    const h = document.createElement('h2');
    h.textContent = loc.name || loc.slotLabel || 'Local CRIS';
    titleWrap.appendChild(h);
    head.append(badge, titleWrap);
    card.appendChild(head);

    if (Array.isArray(loc.photos) && loc.photos.length) {
      const gallery = document.createElement('div');
      gallery.className = 'cris-location-photos';
      for (const src of loc.photos) {
        const img = document.createElement('img');
        img.src = src;
        img.alt = `Fotografía de ${loc.name || loc.slotLabel}`;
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
    const effectiveHours = loc.hours || settings.hours;
    if (effectiveHours) {
      const li = document.createElement('li');
      li.className = 'cris-info-meta-item';
      li.append(createLucideSvg('clock'), Object.assign(document.createElement('span'), { textContent: effectiveHours }));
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
    for (const [k, label] of [['whatsapp', 'WhatsApp'], ['instagram', 'Instagram'], ['facebook', 'Facebook'], ['tiktok', 'TikTok']]) {
      if (loc[k]) {
        const a = document.createElement('a');
        a.className = 'cris-info-btn cris-info-btn-secondary';
        a.href = loc[k];
        a.textContent = label;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        actions.appendChild(a);
      }
    }
    card.appendChild(actions);
    return card;
  }));
}

// Render inicial inmediato con los dos locales oficiales antes de esperar a Firestore
renderLocations();

const unsubStorefront = onSnapshot(
  doc(db, 'catalogConfig', 'storefront'),
  snap => {
    if (snap.exists()) {
      config.storefront = snap.data() || {};
      renderLocations();
    }
  },
  () => {
    if (statusEl) {
      statusEl.textContent = 'Se muestran las ubicaciones oficiales guardadas. Para horarios o indicaciones adicionales, escríbenos por WhatsApp.';
      statusEl.classList.add('is-warn');
    }
  }
);

const unsubTienda = onSnapshot(
  doc(db, 'configuracion', 'tienda'),
  snap => {
    if (snap.exists()) {
      config.tienda = snap.data() || {};
      renderLocations();
    }
  },
  () => {}
);

window.addEventListener('pagehide', () => {
  try { unsubStorefront(); } catch {}
  try { unsubTienda(); } catch {}
}, { once: true });
