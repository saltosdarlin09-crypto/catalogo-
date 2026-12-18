(() => {
  const urlInput = document.getElementById('formProdImageUrl');
  if (!urlInput) return;
  const host = urlInput.parentElement;
  host.className = 'space-y-3';
  host.innerHTML = `
    <fieldset id="productImageEditorFields" class="space-y-4 min-w-0">
      <div class="cris-image-upload-zone" data-drop-zone role="group" aria-label="Carga de fotografías">
        <div class="cris-image-upload-symbol" aria-hidden="true"><i class="fa-solid fa-cloud-arrow-up"></i></div>
        <strong class="block text-sm">Carga masiva de fotografías</strong>
        <span class="block text-xs text-slate-500">Selecciona varias fotos a la vez (Ctrl o Shift) o arrástralas juntas. La primera será la foto principal.</span>
        <label for="formProdImageFiles" class="cris-image-pick-button"><i class="fa-solid fa-images" aria-hidden="true"></i> Elegir fotografías (varias a la vez)</label>
        <input type="file" id="formProdImageFiles" accept="image/*" multiple class="cris-image-native-input" aria-label="Seleccionar fotografías del producto">
      </div>
      <div class="cris-image-link-panel">
        <label for="formProdImageUrl" class="block text-xs font-bold text-slate-700">También puedes pegar enlaces de imágenes</label>
        <textarea id="formProdImageUrl" rows="2" placeholder="https://... (una dirección HTTPS por línea)" class="w-full border border-slate-200 rounded-xl p-3 text-xs"></textarea>
        <button type="button" data-add class="cris-image-link-button"><i class="fa-solid fa-link" aria-hidden="true"></i> Agregar enlaces al producto</button>
      </div>
      <div class="cris-image-gallery-header"><strong>Galería del producto</strong><span data-count aria-live="polite">0 fotografías</span></div>
      <div data-thumbnails class="cris-image-thumbnails" role="list" aria-label="Fotografías cargadas"></div>
      <p data-error role="alert" class="text-red-600 text-xs font-semibold"></p>
      <p data-upload-status role="status" aria-live="polite" class="text-xs text-slate-600"></p>
      <p class="text-xs text-rose-700">Se admite un lote de hasta 30 fotografías por producto. Las imágenes se comprimen y suben a Cloudinary al guardar.</p>
      <p class="text-gray-500">La primera imagen será la principal. Pulsa cualquier miniatura para revisarla o utiliza los botones para cambiar el orden. Se admiten enlaces HTTPS de otras fuentes además de Cloudinary; las imágenes deben ser públicas y accesibles directamente.</p>
      <div data-preview class="hidden space-y-2" role="region" aria-label="Previsualización de imágenes" aria-roledescription="carrusel">
        <div class="cris-image-main-preview"><img data-image alt="" class="w-full h-full object-contain"></div>
        <p data-load-error class="hidden text-amber-700">Esta foto no carga. Pulsa «Quitar esta fotografía» y después «Guardar cambios del producto», o selecciona un archivo nuevo para reemplazarla.</p>
        <div class="flex items-center justify-between gap-2">
          <button type="button" data-prev class="border rounded-lg px-3 py-2" aria-label="Imagen anterior">Anterior</button>
          <span data-position aria-live="polite"></span>
          <button type="button" data-next class="border rounded-lg px-3 py-2" aria-label="Imagen siguiente">Siguiente</button>
        </div>
        <p data-name class="text-xs break-all text-gray-500"></p>
        <div class="flex flex-wrap gap-2">
          <button type="button" data-left class="border rounded-lg px-3 py-2 disabled:opacity-40">Mover antes</button>
          <button type="button" data-right class="border rounded-lg px-3 py-2 disabled:opacity-40">Mover después</button>
          <button type="button" data-remove class="border rounded-lg px-3 py-2 text-red-600">Quitar esta fotografía</button>
        </div>
      </div>
      <p data-empty class="text-gray-500">Sin imágenes. El catálogo mostrará una imagen de respaldo; no se guardará en el producto.</p>
    </fieldset>`;
  const fieldset = host.querySelector('fieldset');
  const find = selector => host.querySelector(selector);
  const input = find('textarea');
  const files = find('input');
  function isSafeRemoteImageUrl(value) {
    if (typeof value !== 'string' || value.length > 2000) return false;
    try {
      const url = new URL(value.trim());
      return url.protocol === 'https:' && !url.username && !url.password;
    } catch {
      return false;
    }
  }
  let entries = [];
  let active = 0;
  let locked = false;
  let removedUrls = new Set();
  const thumbs = find('[data-thumbnails]');
  function renderThumbnails() {
    thumbs.replaceChildren();
    find('[data-count]').textContent = `${entries.length} fotografía${entries.length === 1 ? '' : 's'}`;
    entries.forEach((entry, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'cris-image-thumb' + (index === active ? ' is-active' : '');
      button.setAttribute('role', 'listitem');
      button.setAttribute('aria-label', `Revisar fotografía ${index + 1}${index === 0 ? ', principal' : ''}`);
      const image = document.createElement('img');
      image.alt = '';
      image.loading = 'lazy';
      const imageSource = entry.preview || (isSafeRemoteImageUrl(entry.url) ? entry.url : '');
      if (imageSource) image.src = imageSource;
      else button.classList.add('is-broken');
      image.onerror = () => button.classList.add('is-broken');
      button.append(image);
      if (index === 0) {
        const label = document.createElement('span');
        label.className = 'cris-image-main-label';
        label.textContent = 'Principal';
        button.append(label);
      }
      button.addEventListener('click', () => { active = index; render(); });
      thumbs.append(button);
    });
  }

  function render() {
    renderThumbnails();
    const entry = entries[active];
    find('[data-preview]').classList.toggle('hidden', !entry);
    find('[data-empty]').classList.toggle('hidden', !!entry);
    find('[data-load-error]').classList.add('hidden');
    const image = find('[data-image]');
    if (entry) {
      const imageSource = entry.preview || (isSafeRemoteImageUrl(entry.url) ? entry.url : '');
      if (imageSource) image.src = imageSource;
      else image.removeAttribute('src');
      image.alt = `Imagen ${active + 1} del producto`;
      find('[data-position]').textContent = `${active + 1} de ${entries.length}${active === 0 ? ' · Principal' : ''}`;
      find('[data-name]').textContent = entry.file ? entry.file.name : entry.url;
    } else image.removeAttribute('src');
    find('[data-prev]').disabled = entries.length < 2;
    find('[data-next]').disabled = entries.length < 2;
    find('[data-left]').disabled = active === 0;
    find('[data-right]').disabled = active >= entries.length - 1;
  }

  function addLinks() {
    find('[data-error]').textContent = '';
    const value = input.value.trim();
    if (!value) return true;
    try {
      const urls = value.startsWith('[') ? JSON.parse(value) : value.split(/\r?\n/).map(url => url.trim()).filter(Boolean);
      if (!Array.isArray(urls) || urls.some(url => !isSafeRemoteImageUrl(url))) {
        throw new Error('invalid');
      }
      const start = entries.length;
      urls.forEach(url => {
        url = url.trim();
        removedUrls.delete(url);
        if (!entries.some(entry => entry.url === url)) entries.push({ url });
      });
      if (entries.length > start) active = start;
      input.value = '';
      render();
      return true;
    } catch {
      find('[data-error]').textContent = 'Ingresa enlaces HTTPS públicos, uno por línea, o un array JSON de enlaces válido.';
      input.focus();
      return false;
    }
  }

  find('[data-add]').addEventListener('click', addLinks);
  function receiveFiles(incoming) {
    find('[data-error]').textContent = '';
    const selected = Array.from(incoming || []);
    if (selected.some(file => !file.type.startsWith('image/'))) {
      find('[data-error]').textContent = 'Selecciona únicamente archivos de imagen.';
      return;
    }
    if (!selected.length) return;
    // Evitar cargas accidentales de cientos de archivos y duplicados en un mismo lote.
    if (selected.length + entries.length > 30) {
      find('[data-error]').textContent = 'Máximo 30 fotografías por producto. Elimina algunas imágenes antes de continuar.';
      return;
    }
    const existingFiles = new Set(entries.filter(entry => entry.file)
      .map(entry => `${entry.file.name}:${entry.file.size}:${entry.file.lastModified}`));
    const uniqueFiles = selected.filter(file => {
      const key = `${file.name}:${file.size}:${file.lastModified}`;
      if (existingFiles.has(key)) return false;
      existingFiles.add(key);
      return true;
    });
    if (!uniqueFiles.length) {
      find('[data-upload-status]').textContent = 'Esas fotografías ya están cargadas.';
      return;
    }
    selected.splice(0, selected.length, ...uniqueFiles);
    const current = entries[active];
    const replaceBroken = current?.failed === true && window.confirm(
      'La fotografía actual no carga. ¿Quieres reemplazarla por el primer archivo seleccionado? No se modificará Firebase hasta que guardes el producto.'
    );
    if (replaceBroken) {
      if (current.preview) URL.revokeObjectURL(current.preview);
      const file = selected.shift();
      entries[active] = { file, preview: URL.createObjectURL(file) };
    }
    const start = entries.length;
    selected.forEach(file => entries.push({ file, preview: URL.createObjectURL(file) }));
    if (!replaceBroken && entries.length > start) active = start;
    find('[data-upload-status]').textContent = `${entries.length} fotografías listas. Se subirán al guardar el producto.`;
    render();
  }
  files.addEventListener('change', () => {
    receiveFiles(files.files);
    files.value = '';
  });
  const dropZone = find('[data-drop-zone]');
  ['dragenter', 'dragover'].forEach(name => dropZone.addEventListener(name, event => {
    event.preventDefault();
    if (!locked) dropZone.classList.add('is-dragging');
  }));
  ['dragleave', 'drop'].forEach(name => dropZone.addEventListener(name, event => {
    event.preventDefault();
    dropZone.classList.remove('is-dragging');
  }));
  dropZone.addEventListener('drop', event => { if (!locked) receiveFiles(event.dataTransfer?.files); });
  find('[data-image]').addEventListener('error', () => {
    // Marcar únicamente la imagen que realmente falló, no toda la galería.
    const current = entries[active];
    if (current && (current.preview || current.url) === (find('[data-image]').getAttribute('src'))) {
      current.failed = true;
    }
    find('[data-load-error]').classList.remove('hidden');
  });
  find('[data-image]').addEventListener('load', () => {
    const current = entries[active];
    if (current && (current.preview || current.url) === find('[data-image]').getAttribute('src')) {
      current.failed = false;
    }
    find('[data-load-error]').classList.add('hidden');
  });
  function navigate(delta) {
    if (!entries.length) return;
    active = (active + delta + entries.length) % entries.length;
    render();
  }
  function move(delta) {
    const target = active + delta;
    if (target < 0 || target >= entries.length) return;
    [entries[active], entries[target]] = [entries[target], entries[active]];
    active = target;
    render();
  }
  find('[data-prev]').addEventListener('click', () => navigate(-1));
  find('[data-next]').addEventListener('click', () => navigate(1));
  find('[data-left]').addEventListener('click', () => move(-1));
  find('[data-right]').addEventListener('click', () => move(1));
  find('[data-remove]').addEventListener('click', () => {
    const removeImage = async () => {
      const entry = entries[active];
      const removeButton = find('[data-remove]');
      find('[data-error]').textContent = '';
      if (entry?.url && /^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\//i.test(entry.url)) {
        if (!window.confirm('Se quitará esta foto del producto. Solo se solicitará el borrado permanente si no se encuentran otras referencias y la comprobación termina correctamente. ¿Deseas continuar?')) return;
        if (typeof window.deleteProductImagePermanently !== 'function') {
          find('[data-error]').textContent = 'No está disponible el servicio seguro de borrado de Cloudinary.';
          return;
        }
        removeButton.disabled = true;
        try {
          const result = await window.deleteProductImagePermanently(entry.url);
          if (result.sharedByAnotherProduct) {
            find('[data-upload-status]').textContent = 'La foto se quitó de este producto, pero se conserva en Cloudinary porque otro producto todavía la usa.';
          } else if (result.retainedReason === 'history' || result.retainedReason === 'configuration') {
            find('[data-upload-status]').textContent = 'La foto se quitó de este producto y se conserva en Cloudinary porque tiene referencias históricas o de configuración.';
          } else if (result.cloudinaryDeleted === true) {
            find('[data-upload-status]').textContent = 'Foto eliminada permanentemente de Cloudinary y Firestore.';
          } else if (result.retainedReason === 'cloudinary-error') {
            find('[data-upload-status]').textContent = 'Se quitó la referencia del producto, pero no se pudo confirmar el borrado físico en Cloudinary. Revisa el almacenamiento antes de reintentar.';
          } else if (result.alreadyRemoved) {
            find('[data-upload-status]').textContent = 'La referencia ya no estaba en el producto. No se solicitó otro borrado físico.';
          } else {
            find('[data-upload-status]').textContent = 'Se quitó la referencia del producto. Por seguridad, la imagen no se borró físicamente al no poder completar la comprobación.';
          }
        } catch (error) {
          find('[data-error]').textContent = `No se pudo eliminar la foto: ${error.message || 'error desconocido'}. La foto permanece en la galería para reintentar.`;
          return;
        } finally {
          removeButton.disabled = false;
        }
      }
      const removed = entries.splice(active, 1)[0];
      if (removed?.url) removedUrls.add(removed.url);
      if (removed?.preview) URL.revokeObjectURL(removed.preview);
      active = Math.max(0, Math.min(active, entries.length - 1));
      render();
    };
    void removeImage();
  });
  window.productImageEditor = {
    get busy() { return locked; },
    getRemovedUrls() { return [...removedUrls]; },
    set(urls = []) {
      entries.forEach(entry => { if (entry.preview) URL.revokeObjectURL(entry.preview); });
      entries = [...new Set(urls.filter(url => typeof url === 'string' && url.trim()).map(url => url.trim()))].map(url => ({ url }));
      removedUrls = new Set();
      active = 0;
      input.value = '';
      files.value = '';
      find('[data-error]').textContent = '';
      find('[data-upload-status]').textContent = '';
      render();
    },
    prepare: addLinks,
    lock(value) { locked = value; fieldset.disabled = value; },
    async upload(uploadFile) {
      const urls = [];
      find('[data-error]').textContent = '';
      find('[data-upload-status]').textContent = 'Guardando y subiendo fotografías…';
      for (const [index, entry] of entries.entries()) {
        if (!entry.url) {
          try {
            // Utiliza createImageUploader: compresión local automática también al reparar.
            entry.url = await uploadFile(entry.file);
          } catch (error) {
            active = index;
            render();
            find('[data-error]').textContent = `No se pudo subir ${entry.file?.name || 'la imagen'}: ${error.message || 'error de conexión'}. La fotografía original se conserva hasta guardar.`;
            throw error;
          }
        }
        urls.push(entry.url);
        find('[data-upload-status]').textContent = `Fotografías procesadas: ${index + 1} de ${entries.length}`;
      }
      return [...new Set(urls)];
    }
  };
  render();
})();
