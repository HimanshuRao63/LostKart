document.addEventListener('DOMContentLoaded', () => {
    const net = window.LostKartNet;
    const formContainer = document.querySelector('.form-container');
    const lostForm = document.getElementById('lostForm');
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

    let selectedPhoto = null;

    if (net && formContainer) {
        net.mountOutboxBanner(formContainer);
    }

    const draft = net
        ? net.attachFormDraft(lostForm, 'lost_item', [
              'item-name',
              'colour',
              'category',
              'location',
              'time',
              'date',
              'description'
          ])
        : { restored: false, clear: () => {} };

    if (draft.restored && typeof showToast === 'function') {
        showToast('Restored your saved draft.', 'info');
    }

    // ==========================================
    // 1. DUAL CAMERA & GALLERY PICKER (OPTIONAL)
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
    if (submitBtn && lostForm) {
        lostForm.addEventListener('submit', async (e) => {
            e.preventDefault();

            const nameInput = document.getElementById('item-name');
            const colourInput = document.getElementById('colour');
            const locationInput = document.getElementById('location');
            const timeInput = document.getElementById('time');
            const dateInput = document.getElementById('date');
            const descInput = document.getElementById('description');
            const categoryInput = document.getElementById('category');

            const itemName = (nameInput.value || '').trim();
            const colour = (colourInput.value || '').trim();
            const locationVal = (locationInput.value || '').trim();
            const timeVal = (timeInput.value || '').trim();
            const dateVal = (dateInput.value || '').trim();
            const descVal = (descInput.value || '').trim();
            const categoryVal = (categoryInput.value || '').trim();

            if (!itemName || !colour || !locationVal || !dateVal || !descVal || !categoryVal) {
                showToast('Please fill in all required fields.', 'error');
                return;
            }

            const fields = {
                itemName,
                colour,
                location: locationVal,
                date: dateVal,
                description: descVal,
                category: categoryVal
            };
            if (timeVal) fields.time = timeVal;

            const formData = new FormData();
            if (selectedPhoto && selectedPhoto.file) {
                formData.append('image', selectedPhoto.file, selectedPhoto.file.name || 'lost-item.jpg');
            }
            Object.entries(fields).forEach(([k, v]) => formData.append(k, v));

            const token = localStorage.getItem('token') || '';
            const originalText = submitBtn.textContent;
            submitBtn.textContent = 'Submitting...';
            submitBtn.disabled = true;

            const queueForLater = () => {
                if (!net) return false;
                const saved = net.enqueueSubmission({
                    endpoint: '/api/items/lost',
                    method: 'POST',
                    bodyType: 'formdata',
                    typeLabel: 'Lost Item Report',
                    fields,
                    fileDataUrl: selectedPhoto ? selectedPhoto.dataUrl : null,
                    fileName: selectedPhoto && selectedPhoto.file ? selectedPhoto.file.name : null,
                    fileFieldName: 'image'
                });
                if (saved) {
                    draft.clear();
                    lostForm.reset();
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
                          '/api/items/lost',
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
                    : fetch('/api/items/lost', {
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
                    showToast('Lost item reported successfully!', 'success');
                    draft.clear();
                    lostForm.reset();
                    clearSelectedPhoto();
                } else if (net && net.isRetryableStatus(response.status)) {
                    if (!queueForLater()) {
                        showToast(`Error: ${data.message || 'Server busy. Please try again.'}`, 'error');
                    }
                } else {
                    showToast(`Error: ${data.message || 'Failed to submit item'}`, 'error');
                }
            } catch (error) {
                console.warn('Lost submit network error:', error);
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