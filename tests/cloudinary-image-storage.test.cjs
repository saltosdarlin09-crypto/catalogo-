const test = require('node:test');
const assert = require('node:assert/strict');

test('Cloudinary delivery URLs request automatic format and quality exactly once', async () => {
  const { optimizeCloudinaryImageUrl, optimizeBrandLogoUrl, getCloudinaryPublicId, isValidCloudinaryImageUrl } = await import('../public/cloudinary-image-storage.js');
  const original = 'https://res.cloudinary.com/demo/image/upload/v123/catalog/item.jpg';

  assert.equal(
    optimizeCloudinaryImageUrl(original),
    'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto/v123/catalog/item.jpg'
  );
  assert.equal(
    optimizeCloudinaryImageUrl('https://res.cloudinary.com/demo/image/upload/f_auto,q_auto/v123/item.jpg'),
    'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto/v123/item.jpg'
  );
  assert.equal(optimizeCloudinaryImageUrl('https://example.com/image.jpg'), 'https://example.com/image.jpg');
  assert.equal(
    optimizeCloudinaryImageUrl('https://res.cloudinary.com/demo/image/upload/f_auto/c_fill,w_300/v123/catalog/item.jpg'),
    'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto/c_fill,w_300/v123/catalog/item.jpg'
  );
  assert.equal(isValidCloudinaryImageUrl(original), true);
  assert.equal(getCloudinaryPublicId(original), 'catalog/item');
  assert.equal(getCloudinaryPublicId('https://res.cloudinary.com/demo/image/upload/f_auto,q_auto/catalog/old-item.png'), 'catalog/old-item');
  assert.equal(optimizeBrandLogoUrl(original), 'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto,e_trim/v123/catalog/item.jpg');
  assert.equal(optimizeBrandLogoUrl('https://res.cloudinary.com/demo/image/upload/f_auto,q_auto,e_trim/v123/logo.png'), 'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto,e_trim/v123/logo.png');
  assert.equal(optimizeBrandLogoUrl('https://example.com/logo.png'), 'https://example.com/logo.png');
  assert.equal(isValidCloudinaryImageUrl('https://firebasestorage.googleapis.com/v0/b/store/o/item.jpg'), false);
});

test('brand logo upload trims blank white borders', async () => {
  const { trimBrandLogoWhitespace } = await import('../public/cloudinary-image-storage.js');
  const originalDocument = globalThis.document;
  const originalCreateImageBitmap = globalThis.createImageBitmap;
  let outputDimensions;
  const makeCanvas = () => {
    const canvas = {
      width: 0,
      height: 0,
      getContext() {
        return {
          drawImage(_bitmap, ...args) {
            if (args.length === 8) outputDimensions = [canvas.width, canvas.height, args[0], args[1], args[2], args[3]];
          },
          getImageData(_x, _y, width, height) {
            const data = new Uint8ClampedArray(width * height * 4);
            for (let y = 0; y < height; y++) {
              for (let x = 0; x < width; x++) {
                const offset = (y * width + x) * 4;
                const hasLogo = x >= 20 && x < 80 && y >= 15 && y < 65;
                data[offset] = hasLogo ? 30 : 255;
                data[offset + 1] = hasLogo ? 30 : 255;
                data[offset + 2] = hasLogo ? 30 : 255;
                data[offset + 3] = 255;
              }
            }
            return { data };
          }
        };
      },
      toBlob(callback) { callback(new Blob(['trimmed'], { type: 'image/png' })); }
    };
    return canvas;
  };
  globalThis.document = { createElement: makeCanvas };
  globalThis.createImageBitmap = async () => ({ width: 100, height: 80, close() {} });
  try {
    const image = new Blob(['logo'], { type: 'image/png' });
    Object.defineProperty(image, 'name', { value: 'brand.png' });
    const result = await trimBrandLogoWhitespace(image);
    assert.equal(result.type, 'image/png');
    assert.equal(result.name, 'brand.png');
    assert.deepEqual(outputDimensions, [60, 50, 20, 15, 60, 50]);
  } finally {
    globalThis.document = originalDocument;
    globalThis.createImageBitmap = originalCreateImageBitmap;
  }
});

test('unsigned upload sends preset, category, and stores the HTTPS secure URL', async () => {
  const { createImageUploader } = await import('../public/cloudinary-image-storage.js');
  const originalFetch = globalThis.fetch;
  let uploadedFormData;
  let requestUrl;
  globalThis.fetch = async (url, options) => {
    requestUrl = url;
    uploadedFormData = options.body;
    return new Response(JSON.stringify({ secure_url: 'https://res.cloudinary.com/demo/image/upload/sample.jpg' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };

  try {
    const upload = createImageUploader({ cloudName: 'demo-shop', uploadPreset: 'unsigned-preset' });
    const url = await upload(new Blob(['image bytes'], { type: 'image/png' }), 'products');

    assert.equal(requestUrl, 'https://api.cloudinary.com/v1_1/demo-shop/image/upload');
    assert.equal(uploadedFormData.get('upload_preset'), 'unsigned-preset');
    assert.equal(uploadedFormData.get('folder'), 'catalog/products');
    assert.equal(url, 'https://res.cloudinary.com/demo/image/upload/sample.jpg');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('bulk photo upload preserves source bytes and returns Cloudinary public_id metadata', async () => {
  const { createImageUploader } = await import('../public/cloudinary-image-storage.js');
  const originalFetch = globalThis.fetch;
  const originalBytes = new Uint8Array([0, 9, 18, 27, 36, 45]);
  let uploadedFile;
  globalThis.fetch = async (_url, options) => {
    uploadedFile = options.body.get('file');
    return new Response(JSON.stringify({
      secure_url: 'https://res.cloudinary.com/demo/image/upload/v1/catalog/products/0359.webp',
      public_id: 'catalog/products/0359',
      bytes: originalBytes.length,
      format: 'webp'
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const upload = createImageUploader({
      cloudName: 'demo-shop',
      uploadPreset: 'unsigned-preset',
      preserveOriginal: true,
      includeMetadata: true
    });
    const asset = await upload(new Blob([originalBytes], { type: 'image/webp' }), 'products');
    assert.equal(asset.public_id, 'catalog/products/0359');
    assert.equal(asset.url, 'https://res.cloudinary.com/demo/image/upload/v1/catalog/products/0359.webp');
    assert.deepEqual([...new Uint8Array(await uploadedFile.arrayBuffer())], [...originalBytes]);
    assert.equal(uploadedFile.type, 'image/webp');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('unsigned upload accepts product variant image categories', async () => {
  const { createImageUploader } = await import('../public/cloudinary-image-storage.js');
  const originalFetch = globalThis.fetch;
  const uploadedFolders = [];
  globalThis.fetch = async (_url, options) => {
    uploadedFolders.push(options.body.get('folder'));
    return new Response(JSON.stringify({ secure_url: 'https://res.cloudinary.com/demo/image/upload/sample.jpg' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };

  try {
    const upload = createImageUploader({ cloudName: 'demo-shop', uploadPreset: 'unsigned-preset' });
    const image = new Blob(['image bytes'], { type: 'image/png' });
    await upload(image, 'variant-products');
    await upload(image, 'variant-swatches');

    assert.deepEqual(uploadedFolders, ['catalog/variant-products', 'catalog/variant-swatches']);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('invalid upload preset, category, and Cloudinary failures are explicit', async () => {
  const { createImageUploader } = await import('../public/cloudinary-image-storage.js');
  const image = new Blob(['image bytes'], { type: 'image/png' });
  await assert.rejects(
    createImageUploader({ cloudName: 'demo', uploadPreset: 'YOUR_UNSIGNED_UPLOAD_PRESET' })(image, 'products'),
    /CLOUDINARY_UPLOAD_PRESET/
  );
  await assert.rejects(createImageUploader({ cloudName: 'demo', uploadPreset: 'preset' })(image, 'unknown'), /categoría/);

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'Preset is disabled' } }), {
    status: 400,
    headers: { 'Content-Type': 'application/json' }
  });
  try {
    const upload = createImageUploader({ cloudName: 'demo', uploadPreset: 'preset' });
    await assert.rejects(upload(image, 'products'), /Preset is disabled/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('la subida reintenta una sola vez ante fallos temporales y nunca ante cuotas', async () => {
  const { createImageUploader, CLOUDINARY_UPLOAD_MAX_ATTEMPTS } = await import('../public/cloudinary-image-storage.js');
  assert.equal(CLOUDINARY_UPLOAD_MAX_ATTEMPTS, 2);
  const image = new Blob(['image bytes'], { type: 'image/png' });
  const originalFetch = globalThis.fetch;
  const ok = () => new Response(JSON.stringify({ secure_url: 'https://res.cloudinary.com/demo/image/upload/sample.jpg' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  try {
    let calls = 0;
    globalThis.fetch = async () => (++calls === 1 ? new Response('{}', { status: 503 }) : ok());
    const upload = createImageUploader({ cloudName: 'demo', uploadPreset: 'preset' });
    assert.equal(await upload(image, 'products'), 'https://res.cloudinary.com/demo/image/upload/sample.jpg');
    assert.equal(calls, 2, 'un error 503 se reintenta una vez');

    calls = 0;
    globalThis.fetch = async () => { calls++; return new Response(JSON.stringify({ error: { message: 'Monthly credits exceeded' } }), { status: 420 }); };
    await assert.rejects(upload(image, 'products'), /límite o cuota/);
    assert.equal(calls, 1, 'una cuota agotada no se reintenta');

    calls = 0;
    globalThis.fetch = async () => { calls++; throw new TypeError('network down'); };
    await assert.rejects(upload(image, 'products'), /No fue posible conectar con Cloudinary/);
    assert.equal(calls, 2, 'los fallos de red se reintentan como máximo una vez');

    calls = 0;
    const controller = new AbortController();
    controller.abort();
    globalThis.fetch = async () => { calls++; return ok(); };
    await assert.rejects(upload(image, 'products', { signal: controller.signal }), /Subida cancelada/);
    assert.equal(calls, 0, 'una subida cancelada no se envía');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('la carga masiva permite detener las subidas pendientes', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '../public/bulk-photo-import.js'), 'utf8');
  assert.match(source, /stopButton\.textContent = 'Detener subida';/);
  assert.match(source, /if \(cancelRequested\) \{\s*for \(const record of task\.group\) record\.uploadError = /);
  assert.match(source, /const UPLOAD_CONCURRENCY = 3;/);
});