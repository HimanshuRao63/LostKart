let allItems = [];
let activeCategory = 'all';
let searchQuery = '';
let sortDescending = true;

function buildItemsSignature(items) {
    if (!Array.isArray(items)) return '';
    return items
        .map((i) => `${i && i._id}:${i && i.verificationStatus}:${i && i.imagePath}:${i && i.itemName}:${i && i.updatedAt}`)
        .join('|');
}

// 1. Fetch approved items from backend (Stale-While-Revalidate instant cache + background refresh)
async function fetchItems() {
    const container = document.getElementById('itemsContainer');
    if (!container) return;

    const net = window.LostKartNet;
    const lostPage = document.querySelector('.lost-page');
    if (net && lostPage) {
        net.mountOutboxBanner(lostPage);
    }

    const applyInitialCategory = () => {
        const urlParams = new URLSearchParams(window.location.search);
        const requestedCategory = (urlParams.get('category') || 'all').toLowerCase();
        const requestedQuery = (urlParams.get('q') || '').trim();
        const requestedItemId = (urlParams.get('item') || '').trim();

        const searchInput = document.getElementById('inventorySearchInput');
        if (requestedQuery && searchInput) {
            searchInput.value = requestedQuery;
            searchQuery = requestedQuery;
        }

        const matchingBtn = Array.from(document.querySelectorAll('.cat-btn')).find((btn) => {
            const onclickAttr = btn.getAttribute('onclick') || '';
            return onclickAttr.toLowerCase().includes(`'${requestedCategory}'`);
        });

        filterByCategory(requestedCategory, matchingBtn);

        if (requestedItemId && allItems.some((item) => String(item._id) === requestedItemId)) {
            openItemModal(requestedItemId);
        }
    };

    // Instant paint from local cache (zero skeleton flash on repeat visits)
    const cached = net ? net.loadApiCache('inventory_items') : null;
    let renderedFromCache = false;
    let cachedSignature = '';

    if (Array.isArray(cached) && cached.length > 0) {
        allItems = cached;
        cachedSignature = buildItemsSignature(cached);
        renderedFromCache = true;
        applyInitialCategory();
    } else {
        container.innerHTML = `
    <div class="skeleton skeleton-card"></div>
    <div class="skeleton skeleton-card"></div>
    <div class="skeleton skeleton-card"></div>
    <div class="skeleton skeleton-card"></div>
    <div class="skeleton skeleton-card"></div>
    <div class="skeleton skeleton-card"></div>
`;
    }

    try {
        const fetcher = net
            ? net.resilientFetch('/api/items', { method: 'GET' }, { retries: 2, timeoutMs: 9000 })
            : fetch('/api/items');
        const response = await fetcher;
        if (!response.ok) {
            throw new Error(`Server returned status: ${response.status}`);
        }

        const freshItems = await response.json();
        const safeItems = Array.isArray(freshItems) ? freshItems : [];
        if (net) {
            net.saveApiCache('inventory_items', safeItems);
        }

        const freshSignature = buildItemsSignature(safeItems);
        allItems = safeItems;

        if (!renderedFromCache) {
            applyInitialCategory();
        } else if (freshSignature !== cachedSignature) {
            // Re-render in place while preserving user's current category, search query, and open modal
            applyInventoryFilters();
            const requestedItemId = (new URLSearchParams(window.location.search).get('item') || '').trim();
            const modalEl = document.getElementById('itemModalOverlay');
            const modalOpen = modalEl && modalEl.classList.contains('active');
            if (requestedItemId && !modalOpen && allItems.some((item) => String(item._id) === requestedItemId)) {
                openItemModal(requestedItemId);
            }
        }
    } catch (error) {
        console.warn('Error fetching inventory:', error);
        if (renderedFromCache) {
            if (typeof showToast === 'function') {
                showToast('Showing saved inventory while your connection recovers.', 'info');
            }
            return;
        }
        container.innerHTML =
            '<p style="text-align:center; grid-column: 1/-1; color: #e11d48; padding: 40px 0;">Unable to load items right now. Please check your connection and refresh.</p>';
    }
}

// 2. Render item cards into the container (with subtle staggered entrance & priority LCP images)
function displayItems(items) {
    const container = document.getElementById('itemsContainer');
    if (!container) return;

    if (!items || items.length === 0) {
        const hasSearch = Boolean(searchQuery.trim());
        const safeQuery = escapeHtml(searchQuery.trim());
        container.innerHTML = hasSearch
            ? `
        <div class="empty-state" style="grid-column: 1 / -1;">
            <i class="fa-solid fa-magnifying-glass"></i>
            <h4>No items match "${safeQuery}"</h4>
            <p>Try a different item name, campus location, or clear your search filter.</p>
            <button type="button" class="empty-clear-btn" onclick="clearInventorySearch()">Clear Search</button>
        </div>
    `
            : `
        <div class="empty-state" style="grid-column: 1 / -1;">
            <i class="fa-solid fa-box-open"></i>
            <h4>No items in this category</h4>
            <p>Check back later — new items appear after admin approval.</p>
        </div>
    `;
        return;
    }

    container.innerHTML = items
        .map((item, idx) => {
            const safeItemId = escapeHtml(String(item._id || ''));
            const itemName = escapeHtml(item.itemName || item.title || item.category || 'Reported Item');
            const imageSrc = escapeHtml(safeImageSrc(item.imagePath));
            const itemLocation = escapeHtml(item.location || 'Unknown location');
            const itemCategory = escapeHtml(item.category || 'other');
            const itemType = item.status === 'lost' ? 'Lost' : 'Found';
            const delayMs = Math.min(idx * 25, 160);
            const imgLoadingAttr = idx < 3 ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"';

            return `
            <div class="item-card" data-item-id="${safeItemId}" data-category="${itemCategory}" style="animation-delay: ${delayMs}ms;">
                <div class="item-image">
                    <img src="${imageSrc}"
                         alt="${itemName}"
                         ${imgLoadingAttr}
                         decoding="async"
                         onerror="this.src='https://placehold.co/400x300?text=Image+Unavailable'">
                </div>
                <div class="item-info">
                    <div class="item-card-header">
                        <h3 class="item-card-title">
                            ${itemName}
                        </h3>
                        <span class="item-status-badge ${item.status === 'lost' ? 'status-lost' : 'status-found'}">
                            ${itemType}
                        </span>
                    </div>
                    <p class="item-meta">
                        <i class="fa-solid fa-location-dot"></i>
                        ${itemLocation}
                    </p>
                    <p class="item-meta-date">
                        <i class="fa-regular fa-calendar"></i>
                        ${item.createdAt ? new Date(item.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'N/A'}
                    </p>
                </div>
            </div>
        `;
        })
        .join('');
}

// 3. Unified Category + Multi-Field Search + Date Sort filtering
function normalizeCategory(cat) {
    const normalized = String(cat || 'all').trim().toLowerCase();
    return normalized === 'stationery' ? 'stationary' : normalized || 'all';
}

function applyInventoryFilters() {
    const targetCategory = normalizeCategory(activeCategory);
    const trimmedQuery = searchQuery.trim();
    const tokens = trimmedQuery.toLowerCase().split(/\s+/).filter(Boolean);

    const filtered = allItems
        .filter((item) => {
            if (!item || typeof item !== 'object') return false;

            if (targetCategory !== 'all') {
                if (normalizeCategory(item.category) !== targetCategory) return false;
            }

            if (tokens.length === 0) return true;

            const rawCat = String(item.category || '').toLowerCase();
            const catAlias = rawCat === 'stationary' ? 'stationary stationery' : rawCat;
            const haystack = [
                item.itemName,
                item.title,
                item.location,
                item.colour,
                item.color,
                item.description,
                item.status,
                catAlias
            ]
                .filter(Boolean)
                .join(' ')
                .toLowerCase();

            return tokens.every((token) => haystack.includes(token));
        })
        .sort((a, b) => {
            const dateA = new Date(a.createdAt || a.date || 0).getTime() || 0;
            const dateB = new Date(b.createdAt || b.date || 0).getTime() || 0;
            return sortDescending ? dateB - dateA : dateA - dateB;
        });

    const clearBtn = document.getElementById('inventorySearchClearBtn');
    if (clearBtn) {
        clearBtn.hidden = trimmedQuery.length === 0;
    }

    const countEl = document.getElementById('inventoryResultCount');
    if (countEl) {
        const unit = filtered.length === 1 ? 'item' : 'items';
        countEl.textContent = trimmedQuery
            ? `${filtered.length} ${unit} found`
            : `${filtered.length} ${unit}`;
    }

    displayItems(filtered);
}

function clearInventorySearch() {
    const searchInput = document.getElementById('inventorySearchInput');
    searchQuery = '';
    if (searchInput) {
        searchInput.value = '';
        searchInput.focus();
    }
    applyInventoryFilters();
}

function filterByCategory(category, clickedBtn) {
    document.querySelectorAll('.cat-btn').forEach((btn) => btn.classList.remove('active'));
    if (clickedBtn) {
        clickedBtn.classList.add('active');
    } else {
        const firstBtn = document.querySelector('.cat-btn');
        if (firstBtn) firstBtn.classList.add('active');
    }

    activeCategory = String(category || 'all').toLowerCase();
    applyInventoryFilters();
}

// 4. Item Detail Modal
function openItemModal(itemId) {
    const item = allItems.find((i) => i._id === itemId);
    if (!item) return;

    const modalImg = document.getElementById('modalItemImage');
    if (modalImg) modalImg.src = safeImageSrc(item.imagePath);

    const modalName = document.getElementById('modalItemName');
    if (modalName) modalName.textContent = item.itemName || item.category || 'Reported Item';

    const modalType = document.getElementById('modalItemType');
    if (modalType) modalType.textContent = (item.status || 'found').toUpperCase();

    const modalCat = document.getElementById('modalItemCategory');
    if (modalCat) {
        const rawCat = String(item.category || 'General');
        modalCat.textContent = rawCat.toLowerCase() === 'stationary' ? 'Stationery' : rawCat;
    }

    const modalLoc = document.getElementById('modalItemLocation');
    if (modalLoc) modalLoc.textContent = item.location || 'Unknown';

    const modalCol = document.getElementById('modalItemColour');
    if (modalCol) modalCol.textContent = item.colour || 'N/A';

    const modalDate = document.getElementById('modalItemDate');
    if (modalDate) modalDate.textContent = item.createdAt ? new Date(item.createdAt).toLocaleDateString() : 'N/A';

    const actionContainer = document.getElementById('modalActionContainer');
    if (actionContainer) {
        const safeId = escapeHtml(String(item._id || ''));
        if (item.status === 'found') {
            actionContainer.innerHTML = `
    <div class="modal-action-row">
        <button type="button" class="claim-btn" data-claim-item="${safeId}">
            <i class="fa-solid fa-shield-halved me-1"></i> Claim This Item
        </button>
        <button type="button" class="share-item-btn" id="modalShareBtn" data-share-item="${safeId}" aria-label="Share this item">
            <i class="fa-solid fa-share-nodes"></i> <span>Share</span>
        </button>
    </div>
`;
        } else {
            actionContainer.innerHTML = `
    <div class="modal-action-row">
        <button type="button" class="share-item-btn share-full-width" id="modalShareBtn" data-share-item="${safeId}" aria-label="Share this item">
            <i class="fa-solid fa-share-nodes"></i> <span>Share This Item</span>
        </button>
    </div>
`;
        }
    }

    const overlay = document.getElementById('itemModalOverlay');
    if (overlay) overlay.classList.add('active');

    // Warm shareable image File while user views the modal so navigator.share fires immediately inside tap gesture
    startShareFilePrefetch(item);
}

async function copyShareTextFallback(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch (_) {
            // Fall through to legacy execCommand copy
        }
    }
    try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        const copied = document.execCommand('copy');
        document.body.removeChild(ta);
        return copied;
    } catch (_) {
        return false;
    }
}

function isShareableItemImage(item) {
    if (!item || !item.imagePath) return false;
    if (item.showImage === false || item.showImage === 'false') return false;
    const src = String(item.imagePath).trim();
    if (!src) return false;
    if (src.includes('IMAGE%20HIDDEN') || src.includes('placehold.co')) return false;
    return true;
}

function rasterizeSvgBlobToPng(svgBlob) {
    return new Promise((resolve, reject) => {
        const objectUrl = URL.createObjectURL(svgBlob);
        const img = new Image();
        img.onload = () => {
            try {
                const canvas = document.createElement('canvas');
                canvas.width = img.naturalWidth || 800;
                canvas.height = img.naturalHeight || 600;
                const ctx = canvas.getContext('2d');
                if (!ctx) {
                    URL.revokeObjectURL(objectUrl);
                    return reject(new Error('Canvas unavailable'));
                }
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                URL.revokeObjectURL(objectUrl);
                canvas.toBlob((pngBlob) => {
                    if (pngBlob) resolve(pngBlob);
                    else reject(new Error('PNG export failed'));
                }, 'image/png');
            } catch (err) {
                URL.revokeObjectURL(objectUrl);
                reject(err);
            }
        };
        img.onerror = () => {
            URL.revokeObjectURL(objectUrl);
            reject(new Error('SVG load failed'));
        };
        img.src = objectUrl;
    });
}

let shareFilePrefetchState = { itemId: null, promise: null, file: null };

function startShareFilePrefetch(item) {
    if (!item || !isShareableItemImage(item)) {
        shareFilePrefetchState = { itemId: null, promise: null, file: null };
        return;
    }
    const id = String(item._id);
    if (shareFilePrefetchState.itemId === id && (shareFilePrefetchState.file || shareFilePrefetchState.promise)) {
        return;
    }
    const promise = prepareShareImageFile(item).then((file) => {
        if (shareFilePrefetchState.itemId === id) {
            shareFilePrefetchState.file = file;
        }
        return file;
    });
    shareFilePrefetchState = { itemId: id, promise, file: null };
}

async function prepareShareImageFile(item) {
    if (!isShareableItemImage(item) || typeof File === 'undefined') return null;

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 4500) : null;

    try {
        const src = String(item.imagePath).trim();
        const fetchOpts = src.startsWith('data:')
            ? {}
            : { mode: 'cors', signal: controller ? controller.signal : undefined };
        const res = await fetch(src, fetchOpts);
        if (!res.ok) return null;

        let blob = await res.blob();
        if (!blob || !blob.size) return null;

        let mime = String(blob.type || '').toLowerCase();
        if (mime.includes('svg')) {
            blob = await rasterizeSvgBlobToPng(blob);
            mime = 'image/png';
        } else if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) {
            if (!mime.startsWith('image/')) return null;
            mime = 'image/jpeg';
        }

        const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
        const slug = String(item.itemName || item.category || 'lostkart-item')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 40) || 'lostkart-item';

        return new File([blob], `${slug}.${ext}`, { type: mime });
    } catch (_) {
        return null;
    } finally {
        if (timer) clearTimeout(timer);
    }
}

async function shareItem(itemId) {
    const item = allItems.find((i) => String(i._id) === String(itemId));
    if (!item) return;

    const itemName = item.itemName || item.title || item.category || 'Reported Item';
    const statusLabel = item.status === 'lost' ? 'Lost' : 'Found';
    const locationLabel = item.location ? ` near ${item.location}` : '';
    const shareUrl = `${window.location.origin}/api/items/share/${encodeURIComponent(String(item._id))}`;
    const shareText = `${statusLabel} on LO$TKART: ${itemName}${locationLabel}`;
    const hasPhoto = isShareableItemImage(item);

    const shareBtn = document.getElementById('modalShareBtn');
    const originalHtml = shareBtn ? shareBtn.innerHTML : '';

    const flashSharedState = (label) => {
        if (!shareBtn) return;
        shareBtn.disabled = false;
        shareBtn.innerHTML = `<i class="fa-solid fa-check"></i> <span>${label}</span>`;
        setTimeout(() => {
            if (shareBtn && document.body.contains(shareBtn)) {
                shareBtn.innerHTML = originalHtml;
            }
        }, 1800);
    };

    const restoreShareBtn = () => {
        if (shareBtn && document.body.contains(shareBtn)) {
            shareBtn.disabled = false;
            shareBtn.innerHTML = originalHtml;
        }
    };

    if (typeof navigator.share === 'function') {
        let imageFile = null;
        if (hasPhoto && typeof navigator.canShare === 'function') {
            if (shareFilePrefetchState.itemId === String(item._id) && shareFilePrefetchState.file) {
                imageFile = shareFilePrefetchState.file;
            } else {
                if (shareBtn) {
                    shareBtn.disabled = true;
                    shareBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> <span>Sharing...</span>';
                }
                imageFile =
                    shareFilePrefetchState.itemId === String(item._id) && shareFilePrefetchState.promise
                        ? await shareFilePrefetchState.promise
                        : await prepareShareImageFile(item);
            }
        }

        // 1) Prefer Web Share Level 2 with the actual item image attached
        if (imageFile && typeof navigator.canShare === 'function') {
            const payloadWithFile = {
                files: [imageFile],
                title: `LO$TKART — ${itemName}`,
                text: `${shareText}\n${shareUrl}`
            };
            if (navigator.canShare(payloadWithFile)) {
                try {
                    await navigator.share(payloadWithFile);
                    flashSharedState('Shared');
                    return;
                } catch (err) {
                    if (err && err.name === 'AbortError') {
                        restoreShareBtn();
                        return;
                    }
                    // Fall through to link-only native share
                }
            }
        }

        // 2) Fallback to native share sheet with OG preview link
        try {
            await navigator.share({
                title: `LO$TKART — ${itemName}`,
                text: shareText,
                url: shareUrl
            });
            flashSharedState('Shared');
            return;
        } catch (err) {
            if (err && err.name === 'AbortError') {
                restoreShareBtn();
                return;
            }
            // Fall through to clipboard copy
        }
    }

    restoreShareBtn();
    const copied = await copyShareTextFallback(shareUrl);
    if (copied) {
        flashSharedState('Link Copied');
        if (typeof showToast === 'function') {
            showToast(
                hasPhoto
                    ? 'Item link copied! Paste anywhere to share with photo preview.'
                    : 'Item link copied! Share it anywhere.',
                'success'
            );
        }
    } else if (typeof showToast === 'function') {
        showToast('Could not copy link automatically. Please copy the address bar URL.', 'warning');
    }
}

function closeItemModal() {
    const overlay = document.getElementById('itemModalOverlay');
    if (overlay) overlay.classList.remove('active');

    const url = new URL(window.location.href);
    if (url.searchParams.has('item')) {
        url.searchParams.delete('item');
        window.history.replaceState({}, '', url.pathname + (url.search ? url.search : '') + url.hash);
    }
}

const modalOverlay = document.getElementById('itemModalOverlay');
if (modalOverlay) {
    modalOverlay.addEventListener('click', function (e) {
        if (e.target === this) closeItemModal();
    });
}

// 5. Open Verification UI Modal
function openClaimModal(itemId) {
    const token = localStorage.getItem('token');
    if (!token) {
        showToast('Please log in first to submit an ownership claim.', 'error');
        window.location.href = '../login/login.html';
        return;
    }

    const item = allItems.find((i) => i._id === itemId);
    const itemName = item ? item.itemName || item.category || 'this item' : 'this item';

    closeItemModal();
    document.getElementById('claimItemId').value = itemId;
    document.getElementById('modalItemNameText').textContent = itemName;
    document.getElementById('claimForm').reset();

    const claimModal = new bootstrap.Modal(document.getElementById('claimModal'));
    claimModal.show();
}

async function submitClaimForm(e) {
    e.preventDefault();
    const net = window.LostKartNet;
    const token = localStorage.getItem('token');
    const itemId = document.getElementById('claimItemId').value;
    const submitBtn = document.getElementById('claimSubmitBtn');
    const originalBtnText = submitBtn ? submitBtn.textContent : 'Submit Claim';

    const fields = {
        brand: document.getElementById('claimBrand').value.trim(),
        uniqueMarks: document.getElementById('claimUniqueMarks').value.trim(),
        distinctiveFeature: document.getElementById('claimDistinctiveFeature').value.trim(),
        contentInside: document.getElementById('claimContentInside').value.trim(),
        additionalInfo: document.getElementById('claimAdditionalInfo').value.trim()
    };

    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Submitting...';
    }

    const formData = new FormData();
    Object.entries(fields).forEach(([k, v]) => formData.append(k, v));

    let proofDataUrl = null;
    let proofFileName = null;
    const fileInput = document.getElementById('claimProofImage');
    if (fileInput && fileInput.files && fileInput.files[0]) {
        const rawProof = fileInput.files[0];
        if (net) {
            const compressed = await net.compressImageFile(rawProof, { maxSide: 1280, quality: 0.78 });
            formData.append('proofImage', compressed.file, compressed.file.name || 'proof.jpg');
            proofDataUrl = compressed.dataUrl;
            proofFileName = compressed.file.name || 'proof.jpg';
        } else {
            formData.append('proofImage', rawProof);
        }
    }

    const hideModal = () => {
        const modalEl = document.getElementById('claimModal');
        const modalInstance = window.bootstrap ? bootstrap.Modal.getInstance(modalEl) : null;
        if (modalInstance) modalInstance.hide();
    };

    const queueClaimOffline = () => {
        if (!net) return false;
        const queued = net.enqueueSubmission({
            endpoint: `/api/items/${itemId}/claim`,
            method: 'POST',
            bodyType: 'formdata',
            typeLabel: 'Ownership Claim',
            fields,
            fileDataUrl: proofDataUrl,
            fileName: proofFileName,
            fileFieldName: 'proofImage'
        });
        if (queued) {
            hideModal();
            showToast(
                'Weak or offline connection — your claim was saved safely and will submit automatically once connected!',
                'warning'
            );
            return true;
        }
        return false;
    };

    try {
        const fetcher = net
            ? net.resilientFetch(
                  `/api/items/${itemId}/claim`,
                  {
                      method: 'POST',
                      headers: { Authorization: `Bearer ${token}` },
                      body: formData
                  },
                  {
                      retries: 2,
                      timeoutMs: 14000,
                      onRetry: (attempt, total) => {
                          if (submitBtn) submitBtn.textContent = `Retrying (${attempt + 1}/${total})...`;
                      }
                  }
              )
            : fetch(`/api/items/${itemId}/claim`, {
                  method: 'POST',
                  headers: { Authorization: `Bearer ${token}` },
                  body: formData
              });

        const res = await fetcher;
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
            showToast('Your claim has been submitted! The administrator will review your details.', 'success');
            hideModal();
        } else if (net && net.isRetryableStatus(res.status)) {
            if (!queueClaimOffline()) {
                showToast(data.message || data.error || 'Server busy. Please try again.', 'error');
            }
        } else {
            showToast(data.message || data.error || 'Failed to submit claim.', 'error');
        }
    } catch (err) {
        console.warn('Claim network error:', err);
        if (!queueClaimOffline()) {
            showToast('Could not reach the server while submitting your claim.', 'error');
        }
    } finally {
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = originalBtnText;
        }
    }
}

// 7. Search & Sort toggle handlers
const searchInputEl = document.getElementById('inventorySearchInput');
const searchClearBtnEl = document.getElementById('inventorySearchClearBtn');

if (searchInputEl) {
    searchInputEl.addEventListener('input', (e) => {
        searchQuery = e.target.value || '';
        applyInventoryFilters();
    });

    searchInputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && searchQuery) {
            e.preventDefault();
            clearInventorySearch();
        }
    });
}

if (searchClearBtnEl) {
    searchClearBtnEl.addEventListener('click', clearInventorySearch);
}

const sortBtn = document.getElementById('sortToggleBtn');
if (sortBtn) {
    sortBtn.addEventListener('click', () => {
        sortDescending = !sortDescending;
        const icon = sortBtn.querySelector('i');
        if (icon) {
            icon.className = sortDescending
                ? 'fa-solid fa-arrow-down-short-wide'
                : 'fa-solid fa-arrow-up-short-wide';
        }
        sortBtn.title = sortDescending ? 'Newest first' : 'Oldest first';
        applyInventoryFilters();
    });
}

// 8. Sanitizer & Safe URL Helpers
function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : String(str);
    return div.innerHTML.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function safeImageSrc(rawSrc) {
    const fallback = 'https://placehold.co/400x300?text=No+Image';
    if (!rawSrc || typeof rawSrc !== 'string') return fallback;
    const trimmed = rawSrc.trim();
    if (
        /^https?:\/\//i.test(trimmed) ||
        (trimmed.startsWith('/') && !trimmed.startsWith('//')) ||
        /^data:image\/(png|jpe?g|webp);base64,/i.test(trimmed)
    ) {
        return trimmed;
    }
    if (
        trimmed.startsWith('data:image/svg+xml;charset=UTF-8,') &&
        (trimmed.includes('IMAGE%20HIDDEN') || trimmed.includes('LO%24TKART%20Campus%20Listing')) &&
        !/script|onload|onerror/i.test(trimmed)
    ) {
        return trimmed;
    }
    return fallback;
}

document.addEventListener('DOMContentLoaded', () => {
    const itemsContainer = document.getElementById('itemsContainer');
    if (itemsContainer) {
        itemsContainer.addEventListener('click', (event) => {
            const card = event.target.closest('.item-card[data-item-id]');
            if (!card) return;
            const id = card.getAttribute('data-item-id');
            if (id) openItemModal(id);
        });
    }

    const actionContainer = document.getElementById('modalActionContainer');
    if (actionContainer) {
        actionContainer.addEventListener('click', (event) => {
            const claimBtn = event.target.closest('[data-claim-item]');
            if (claimBtn) {
                const id = claimBtn.getAttribute('data-claim-item');
                if (id) openClaimModal(id);
                return;
            }
            const shareBtn = event.target.closest('[data-share-item]');
            if (shareBtn) {
                const id = shareBtn.getAttribute('data-share-item');
                if (id) shareItem(id);
            }
        });
    }

    fetchItems();
});

document.addEventListener('DOMContentLoaded', function () {
    const backHomeBtn = document.getElementById('backHomeBtn');
    if (backHomeBtn) {
        backHomeBtn.addEventListener('click', function () {
            window.location.href = '../homepage/index.html';
        });
    }
});
