// Una única fuente lógica por producto: primero la galería actual, luego la portada.
// Firestore guarda las URL; las fotografías se entregan desde Cloudinary o su URL HTTPS externa.
// No realiza peticiones adicionales a Firebase Storage ni reescribe los datos existentes.
export function flattenImageReferences(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value.flatMap(flattenImageReferences);
  if (typeof value === 'object') {
    if (typeof value.url === 'string') return flattenImageReferences(value.url);
    return Array.isArray(value.images) ? flattenImageReferences(value.images) : [];
  }
  if (typeof value !== 'string') return [];
  const text = value.trim();
  if (!text) return [];
  if (/^data:image\//i.test(text) || /^https?:\/\//i.test(text)) return [text];
  if (text.startsWith('[')) {
    try { return flattenImageReferences(JSON.parse(text)); } catch { return []; }
  }
  return text.split(/[\n,]/).map(item => item.trim()).filter(Boolean);
}

export function canonicalImageKey(value) {
  const image = String(value || '').trim();
  try {
    const url = new URL(image);
    if (url.hostname.toLowerCase() !== 'res.cloudinary.com') return image;
    const segments = url.pathname.split('/').filter(Boolean);
    const ix = segments.findIndex((part, i) => part === 'image' && segments[i+1] === 'upload');
    if (ix < 0) return image;
    const afterUpload = segments.slice(ix+2);
    const transformations = part => part.split(',').every(piece => /^(?:a|b|c|d|e|f|fl|g|h|q|r|t|w|x|y|z|ac|ar|br|cs|dpr|du|eo|fps|ki|l|o|pg|sp|vc|vs|zoom)_[\w.:-]+$/i.test(piece));
    while (afterUpload.length && transformations(afterUpload[0])) afterUpload.shift();
    if (/^v\d+$/.test(afterUpload[0] || '')) afterUpload.shift();
    return `${url.hostname.toLowerCase()}/${segments[0]}/${afterUpload.join('/')}`;
  } catch { return image; }
}

export function getCatalogImageUrls(raw = {}, isValidImageUrl, optimizeImageUrl) {
  // Fuentes actuales válidas primero; si la galería es inválida, se intenta
  // la portada y después los campos antiguos. Nunca se muestran datos Base64.
  const modernGallery = flattenImageReferences(raw.images).filter(isValidImageUrl);
  const sources = modernGallery.length ? modernGallery : [
    ...flattenImageReferences(raw.image),
    ...['imageUrl','imageURL','photos','gallery','fotos','imagen','imagenes','imageSources']
      .flatMap(field => flattenImageReferences(raw[field]))
  ];
  const seen = new Set();
  const images = [];
  for (const image of sources) {
    if (!isValidImageUrl(image)) continue;
    const key = canonicalImageKey(image);
    if (seen.has(key)) continue;
    seen.add(key);
    images.push(optimizeImageUrl(image));
  }
  return images;
}


/**
 * Evita que una foto compartida se atribuya a productos distintos en el catálogo.
 * No escribe en Firestore ni borra imágenes de Cloudinary. El primer producto
 * (orden estable por id) conserva la URL; los demás muestran espacio sin foto
 * hasta que el administrador les asigne una fotografía propia.
 */
export function suppressSharedProductPhotos(products = [], emptyImage = '') {
  const owners = new Map();
  return [...products].sort((a, b) => String(a.id || '').localeCompare(String(b.id || ''))).map(product => {
    const ownKeys = new Set();
    const images = (Array.isArray(product.images) ? product.images : [])
      .filter(url => typeof url === 'string' && /^https?:\/\//i.test(url))
      .filter(url => {
        const key = canonicalImageKey(url);
        if (ownKeys.has(key)) return false;
        ownKeys.add(key);
        if (owners.has(key) && owners.get(key) !== product.id) return false;
        owners.set(key, product.id);
        return true;
      });
    return { ...product, images, imageSources: images, image: images[0] || emptyImage,
      imagesSharedRemoved: (product.images || []).length - images.length };
  });
}
