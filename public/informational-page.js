import { firebaseConfig } from './firebase-config.js';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js';
import { doc, getFirestore, onSnapshot } from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js';
import { buildWhatsAppUrl, normalizeStoreContactSettings, sanitizePublicWebUrl } from './store-contact.js';

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const config = { storefront: {}, tienda: {} };

function setText(id, value) {
  const element = document.getElementById(id);
  if (element) element.textContent = value || '';
}

function setExternalLink(element, href) {
  const safeHref = href.startsWith('https://wa.me/') || href.startsWith('https://www.google.com/maps?')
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
      : 'inline-flex items-center gap-2 rounded-full border border-pink-100 bg-pink-50 px-4 py-2 text-sm font-semibold text-pink-800 hover:bg-pink-100';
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

function renderContact() {
  const settings = normalizeStoreContactSettings(config.storefront, config.tienda);
  const status = document.getElementById('contactConfigStatus');
  if (status) status.textContent = '';
  setText('storeDescription', settings.description);
  setText('storeDescriptionFooter', settings.description);
  const cleanLocation = String(settings.location || '').replace(/,?\s*\by\s+y\b/gi, ' y').replace(/\s{2,}/g, ' ').trim();
  setText('storeAddress', cleanLocation);
  setText('storeHours', settings.hours || 'Consulta nuestros horarios de atención por WhatsApp.');
  setText('storePhoneList', settings.phones.join(' · '));
  const primaryPhone = settings.phones[0] || settings.phone;
  const phoneLink = document.getElementById('storePhoneLink');
  if (phoneLink && primaryPhone) {
    phoneLink.href = `tel:${primaryPhone.replace(/[^\d+]/g, '')}`;
    phoneLink.textContent = primaryPhone;
  }
  const whatsapp = buildWhatsAppUrl(settings.whatsappPhone, 'Hola, quisiera información sobre Cris Cosmétics y Accesorios.');
  setExternalLink(document.getElementById('storeWhatsAppLink'), whatsapp);
  renderSocialLinks('contactSocialLinks', settings.socialProfiles, whatsapp);
  renderSocialLinks('socialFooterLinks', settings.socialProfiles, whatsapp, true);
  const mapUrl = `https://www.google.com/maps?q=${encodeURIComponent(settings.location)}`;
  setExternalLink(document.getElementById('storeMapLink'), mapUrl);
  const map = document.getElementById('storeMap');
  if (map) map.src = `${mapUrl}&output=embed`;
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
  if (status) status.textContent = 'No se pudo actualizar la información de contacto. Se muestran los datos disponibles.';
}

renderContact();
onSnapshot(doc(db, 'catalogConfig', 'storefront'), snapshot => setConfig('storefront', snapshot), showConfigError);
onSnapshot(doc(db, 'configuracion', 'tienda'), snapshot => setConfig('tienda', snapshot), showConfigError);
