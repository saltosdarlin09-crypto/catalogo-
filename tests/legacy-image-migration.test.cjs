const test = require('node:test');
const assert = require('node:assert/strict');

test('legacy embedded product and storefront images move to Cloudinary URLs', async () => {
  const { migrateLegacyCatalogImages } = await import('../public/legacy-image-migration.js');
  const embeddedImage = 'data:image/png;base64,AA==';
  const products = [{
    id: 'product-1',
    ref: { id: 'product-1' },
    data: () => ({
      image: embeddedImage,
      images: [embeddedImage],
      variants: [{ name: 'Rojo', image: embeddedImage }],
      description: embeddedImage
    })
  }];
  const settings = {
    logoUrl: embeddedImage,
    brandLogos: [{ name: 'Marca', logo: embeddedImage }],
    dayBannerCustomImages: [embeddedImage],
    socialLinks: { primary: { url: 'https://instagram.com/store' } }
  };
  const productUpdates = [];
  let settingsUpdate;
  const uploadedCategories = [];
  const result = await migrateLegacyCatalogImages({
    db: {},
    collection: () => ({}),
    getDocs: async () => ({ docs: products, size: products.length }),
    getDoc: async () => ({ exists: () => true, data: () => settings }),
    doc: (_db, collectionName, id) => ({ collectionName, id }),
    updateDoc: async (_ref, updates) => { settingsUpdate = updates; },
    writeBatch: () => ({
      update: (ref, updates) => productUpdates.push({ ref, updates }),
      commit: async () => {}
    }),
    uploadImage: async (blob, category) => {
      assert.equal(blob.type, 'image/png');
      uploadedCategories.push(category);
      return `https://res.cloudinary.com/demo/image/upload/${category}/${uploadedCategories.length}.png`;
    }
  });

  assert.equal(result.errors.length, 0);
  assert.equal(result.scannedProducts, 1);
  assert.equal(result.legacyImageReferences, 3);
  assert.equal(result.migratedProducts, 1);
  assert.equal(result.migratedImages, 6);
  assert.deepEqual(uploadedCategories.sort(), ['brand-logos', 'banners', 'products', 'store-logos', 'variants'].sort());
  assert.match(productUpdates[0].updates.image, /^https:\/\/res\.cloudinary\.com\//);
  assert.match(productUpdates[0].updates.variants[0].image, /^https:\/\/res\.cloudinary\.com\//);
  assert.equal(productUpdates[0].updates.description, undefined);
  assert.match(settingsUpdate.logoUrl, /^https:\/\/res\.cloudinary\.com\//);
  assert.match(settingsUpdate.brandLogos[0].logo, /^https:\/\/res\.cloudinary\.com\//);
  assert.match(settingsUpdate.dayBannerCustomImages[0], /^https:\/\/res\.cloudinary\.com\//);
  assert.equal(settingsUpdate.socialLinks, undefined);
});

test('one failed legacy image is reported while successful images in the same product migrate', async () => {
  const { migrateLegacyCatalogImages } = await import('../public/legacy-image-migration.js');
  const failedImage = 'data:image/png;base64,QQ==';
  const successfulImage = 'data:image/png;base64,Qg==';
  const updates = [];
  const result = await migrateLegacyCatalogImages({
    db: {},
    collection: () => ({}),
    getDocs: async () => ({
      docs: [{
        id: 'product-with-one-bad-image',
        ref: { id: 'product-with-one-bad-image' },
        data: () => ({ image: successfulImage, gallery: [failedImage, successfulImage] })
      }],
      size: 1
    }),
    getDoc: async () => ({ exists: () => false }),
    doc: (_db, collectionName, id) => ({ collectionName, id }),
    updateDoc: async () => {},
    writeBatch: () => ({
      update: (ref, fields) => updates.push({ ref, fields }),
      commit: async () => {}
    }),
    uploadImage: async blob => {
      if (await blob.text() === 'A') throw new Error('Imagen supera el límite de Cloudinary.');
      return 'https://res.cloudinary.com/demo/image/upload/success.png';
    }
  });

  assert.equal(result.migratedImages, 2);
  assert.equal(result.migratedProducts, 1);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].source, 'Producto product-with-one-bad-image — gallery[0]');
  assert.match(result.errors[0].message, /límite de Cloudinary/);
  assert.equal(updates[0].fields.image, 'https://res.cloudinary.com/demo/image/upload/success.png');
  assert.equal(updates[0].fields.gallery[0], failedImage);
  assert.equal(updates[0].fields.gallery[1], 'https://res.cloudinary.com/demo/image/upload/success.png');
});

test('external image URLs are preserved and never fetched or uploaded', async () => {
  const { migrateLegacyCatalogImages } = await import('../public/legacy-image-migration.js');
  const originalFetch = global.fetch;
  global.fetch = async () => { throw new Error('No se deben descargar las URL externas'); };
  const updates = [];
  try {
    const result = await migrateLegacyCatalogImages({
      db: {}, collection: () => ({}),
      getDocs: async () => ({ size: 1, docs: [{
        id: 'item-1', ref: {id:'item-1'}, data: () => ({image:'https://site.example/product.jpg',images:['https://other.example/pic.png','https://res.cloudinary.com/demo/image/upload/a.jpg']})
      }] }),
      getDoc: async () => ({ exists: () => false }),
      doc: () => ({}), updateDoc: async () => {},
      writeBatch: () => ({update: (...args) => updates.push(args), commit: async () => {}}),
      uploadImage: async () => {throw new Error('No se deben subir URL externas')}
    });
    assert.equal(result.legacyImageReferences, 0);
    assert.equal(result.migratedImages, 0);
    assert.equal(result.errors.length, 0);
    assert.equal(updates.length, 0);
  } finally {global.fetch = originalFetch;}
});
