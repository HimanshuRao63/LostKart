document.addEventListener('DOMContentLoaded', () => {
    const net = window.LostKartNet;
    const formContainer = document.querySelector('.form-container');
    const uploadForm = document.getElementById('uploadForm');
    const submitBtn = document.querySelector('.submit-btn');

    const cameraInput = document.getElementById('cameraInput');
    const galleryInput = document.getElementById('galleryInput');
    const takePhotoBtn = document.getElementById('takePhotoBtn');
    const chooseGalleryBtn = document.getElementById('chooseGalleryBtn');
    const dropZone = document.getElementById('uploadDropZone');

    const previewWrap = document.getElementById('previewWrap');
    const previewImg = document.getElementById('preview');
    const photoMeta = document.getElementById('photoMeta');
    const removePhotoBtn = document.getElementById('removePhotoBtn');

    let selectedPhoto = null; // { file, dataUrl, originalBytes, compressedBytes, savedPercent }

    // Mount pending offline outbox banner (only visible when offline items are waiting)
    if (net && formContainer) {
        net.mountOutboxBanner(formContainer);
    }

    // Auto-save & restore draft fields for weak networks
    const draft = net
        ? net.attachFormDraft(uploadForm, 'found_item', ['itemName', 'category', 'location', 'description'])
        : { restored: false, clear: () => {} };

    if (draft.restored && typeof showToast === 'function') {
        showToast('Restored your saved draft.', 'info');
    }

    // ==========================================
    // 1. DUAL CAMERA & GALLERY PICKER + COMPRESSION
    // ==========================================
    const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

    async function handleFileSelection(rawFile) {
        if (!rawFile) return;
        const mime = String(rawFile.type || '').toLowerCase();
        if (!ALLOWED_IMAGE_TYPES.has(mime)) {
            if (typeof showToast === 'function') {
                showToast('Please select a valid photo (JPG, PNG, or WebP).', 'error');
            }
            return;
        }

        if (photoMeta) photoMeta.textContent = 'Optimizing photo...';
        if (previewWrap) previewWrap.style.display = 'block';

        try {
            const processed = net
                ? await net.compressImageFile(rawFile, { maxSide: 1280, quality: 0.78 })
                : {
                      file: rawFile,
                      originalBytes: rawFile.size,
                      compressedBytes: rawFile.size,
                      savedPercent: 0,
                      dataUrl: await new Promise((resolve) => {
                          const r = new FileReader();
                          r.onload = (ev) => resolve(ev.target.result);
                          r.readAsDataURL(rawFile);
                      })
                  };

            selectedPhoto = processed;
            if (previewImg && processed.dataUrl) {
                previewImg.src = processed.dataUrl;
            }
            if (photoMeta) {
                const sizeText = net
                    ? net.formatBytes(processed.compressedBytes)
                    : `${Math.round(processed.compressedBytes / 1024)} KB`;
                photoMeta.textContent =
                    processed.savedPercent > 5
                        ? `${processed.file.name} (${sizeText} • saved ${processed.savedPercent}%)`
                        : `${processed.file.name} (${sizeText})`;
            }
        } catch (err) {
            console.error('Image preview error:', err);
            if (typeof showToast === 'function') {
                showToast('Could not read the selected image. Please try again.', 'error');
            }
        }
    }

    function clearSelectedPhoto() {
        selectedPhoto = null;
        if (cameraInput) cameraInput.value = '';
        if (galleryInput) galleryInput.value = '';
        if (previewImg) previewImg.src = '';
        if (previewWrap) previewWrap.style.display = 'none';
        if (photoMeta) photoMeta.textContent = '';
    }

    if (takePhotoBtn && cameraInput) {
        takePhotoBtn.addEventListener('click', () => cameraInput.click());
        cameraInput.addEventListener('change', function () {
            if (this.files && this.files[0]) handleFileSelection(this.files[0]);
        });
    }

    if (chooseGalleryBtn && galleryInput) {
        chooseGalleryBtn.addEventListener('click', () => galleryInput.click());
        galleryInput.addEventListener('change', function () {
            if (this.files && this.files[0]) handleFileSelection(this.files[0]);
        });
    }

    if (removePhotoBtn) {
        removePhotoBtn.addEventListener('click', clearSelectedPhoto);
    }

    if (dropZone) {
        ['dragenter', 'dragover'].forEach((evt) => {
            dropZone.addEventListener(evt, (e) => {
                e.preventDefault();
                dropZone.classList.add('drag-over');
            });
        });
        ['dragleave', 'drop'].forEach((evt) => {
            dropZone.addEventListener(evt, (e) => {
                e.preventDefault();
                dropZone.classList.remove('drag-over');
            });
        });
        dropZone.addEventListener('drop', (e) => {
            const droppedFile = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
            if (droppedFile) handleFileSelection(droppedFile);
        });
    }

    // ==========================================
    // 2. WEAK-NETWORK RESILIENT SUBMISSION
    // ==========================================
    if (submitBtn && uploadForm) {
        uploadForm.addEventListener('submit', async (e) => {
            e.preventDefault();

            const itemNameInput = document.getElementById('itemName');
            const locationInput = document.getElementById('location');
            const categoryInput = document.getElementById('category');
            const descInput = document.getElementById('description');

            const itemNameVal = itemNameInput ? (itemNameInput.value || '').trim() : '';
            const locationVal = (locationInput.value || '').trim();
            const categoryVal = (categoryInput.value || '').trim();
            const descVal = (descInput.value || '').trim();

            if (!locationVal || !categoryVal || !descVal) {
                showToast('Please fill in all required fields.', 'error');
                return;
            }

            if (!selectedPhoto || !selectedPhoto.file) {
                showToast('Please take a photo or choose a picture from your gallery.', 'error');
                return;
            }

            const fields = {
                location: locationVal,
                category: categoryVal,
                description: descVal
            };
            if (itemNameVal) {
                fields.itemName = itemNameVal;
            }

            const formData = new FormData();
            formData.append('image', selectedPhoto.file, selectedPhoto.file.name || 'found-item.jpg');
            if (itemNameVal) {
                formData.append('itemName', itemNameVal);
            }
            formData.append('location', locationVal);
            formData.append('category', categoryVal);
            formData.append('description', descVal);

            const token = localStorage.getItem('token') || '';
            const originalText = submitBtn.textContent;
            submitBtn.textContent = 'Submitting...';
            submitBtn.disabled = true;

            const queueForLater = () => {
                if (!net) return false;
                const saved = net.enqueueSubmission({
                    endpoint: '/api/items/found',
                    method: 'POST',
                    bodyType: 'formdata',
                    typeLabel: 'Found Item Report',
                    fields,
                    fileDataUrl: selectedPhoto.dataUrl,
                    fileName: selectedPhoto.file.name || 'found-item.jpg',
                    fileFieldName: 'image'
                });
                if (saved) {
                    draft.clear();
                    uploadForm.reset();
                    clearSelectedPhoto();
                    showToast(
                        'Weak or offline connection — your report was saved safely and will upload automatically once connected!',
                        'warning'
                    );
                    return true;
                }
                return false;
            };

            try {
                const fetcher = net
                    ? net.resilientFetch(
                          '/api/items/found',
                          {
                              method: 'POST',
                              headers: { Authorization: `Bearer ${token}` },
                              body: formData
                          },
                          {
                              retries: 2,
                              timeoutMs: 14000,
                              onRetry: (attempt, total) => {
                                  submitBtn.textContent = `Weak network, retrying (${attempt + 1}/${total})...`;
                              }
                          }
                      )
                    : fetch('/api/items/found', {
                          method: 'POST',
                          headers: { Authorization: `Bearer ${token}` },
                          body: formData
                      });

                const response = await fetcher;
                let data = {};
                try {
                    data = await response.json();
                } catch (_) {
                    data = {};
                }

                if (response.ok) {
                    showToast('Found item reported successfully!', 'success');
                    draft.clear();
                    uploadForm.reset();
                    clearSelectedPhoto();
                } else if (net && net.isRetryableStatus(response.status)) {
                    if (!queueForLater()) {
                        showToast(`Error: ${data.message || 'Server busy. Please try again.'}`, 'error');
                    }
                } else {
                    showToast(`Error: ${data.message || 'Failed to submit item'}`, 'error');
                }
            } catch (error) {
                console.warn('Found submit network error:', error);
                if (!queueForLater()) {
                    showToast('Could not reach the server. Please check your connection and try again.', 'error');
                }
            } finally {
                submitBtn.textContent = originalText;
                submitBtn.disabled = false;
            }
        });
    }

    const backHomeBtn = document.getElementById('backHomeBtn');
    if (backHomeBtn) {
        backHomeBtn.addEventListener('click', function () {
            window.location.href = '../homepage/index.html';
        });
    }
});
