let allItems = [];
let sortDescending = true;
const API_BASE_URL = 'https://lostkart.onrender.com';

// 1. Fetch approved items from backend (with weak-network retries & cache fallback)
async function fetchItems() {
    const container = document.getElementById('itemsContainer');
    if (!container) return;

    const net = window.LostKartNet;
    const lostPage = document.querySelector('.lost-page');
    if (net && lostPage) {
        net.mountOutboxBanner(lostPage);
    }

    container.innerHTML = `
    <div class="skeleton skeleton-card"></div>
    <div class="skeleton skeleton-card"></div>
    <div class="skeleton skeleton-card"></div>
    <div class="skeleton skeleton-card"></div>
    <div class="skeleton skeleton-card"></div>
    <div class="skeleton skeleton-card"></div>
`;

    const applyInitialCategory = () => {
        const urlParams = new URLSearchParams(window.location.search);
        const requestedCategory = (urlParams.get('category') || 'all').toLowerCase();

        const matchingBtn = Array.from(document.querySelectorAll('.cat-btn')).find((btn) => {
            const onclickAttr = btn.getAttribute('onclick') || '';
            return onclickAttr.toLowerCase().includes(`'${requestedCategory}'`);
        });

        filterByCategory(requestedCategory, matchingBtn);
    };

    try {
        const fetcher = net
            ? net.resilientFetch(`${API_BASE_URL}/api/items`, { method: 'GET' }, { retries: 2, timeoutMs: 9000 })
            : fetch('/api/items');
        const response = await fetcher;
        if (!response.ok) {
            throw new Error(`Server returned status: ${response.status}`);
        }

        allItems = await response.json();
        if (net && Array.isArray(allItems)) {
            net.saveApiCache('inventory_items', allItems);
        }
        applyInitialCategory();
    } catch (error) {
        console.warn('Error fetching inventory:', error);
        const cached = net ? net.loadApiCache('inventory_items') : null;
        if (Array.isArray(cached) && cached.length > 0) {
            allItems = cached;
            applyInitialCategory();
            if (typeof showToast === 'function') {
                showToast('Showing saved inventory while your connection recovers.', 'info');
            }
            return;
        }
        container.innerHTML =
            '<p style="text-align:center; grid-column: 1/-1; color: #e11d48; padding: 40px 0;">Unable to load items right now. Please check your connection and refresh.</p>';
    }
}

// 2. Render item cards into the container (with subtle staggered entrance)
function displayItems(items) {
    const container = document.getElementById('itemsContainer');
    if (!container) return;

    if (!items || items.length === 0) {
        container.innerHTML = `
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
            const itemName = escapeHtml(item.itemName || item.title || item.category || 'Reported Item');
            const imageSrc = item.imagePath || 'https://placehold.co/400x300?text=No+Image';
            const itemLocation = escapeHtml(item.location || 'Unknown location');
            const itemCategory = escapeHtml(item.category || 'other');
            const itemType = item.status === 'lost' ? 'Lost' : 'Found';
            const delayMs = Math.min(idx * 40, 320);

            return `
            <div class="item-card" data-category="${itemCategory}" style="animation-delay: ${delayMs}ms;" onclick="openItemModal('${item._id}')">
                <div class="item-image">
                    <img src="${imageSrc}"
                         alt="${itemName}"
                         loading="lazy"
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

// 3. Category filtering (supports both 'stationary' and 'stationery' cleanly)
function filterByCategory(category, clickedBtn) {
    document.querySelectorAll('.cat-btn').forEach((btn) => btn.classList.remove('active'));
    if (clickedBtn) {
        clickedBtn.classList.add('active');
    } else {
        const firstBtn = document.querySelector('.cat-btn');
        if (firstBtn) firstBtn.classList.add('active');
    }

    const normalized = String(category || 'all').toLowerCase();
    if (normalized === 'all') {
        displayItems(allItems);
    } else {
        const filtered = allItems.filter((item) => {
            const cat = (item.category || '').toLowerCase();
            if (normalized === 'stationary' || normalized === 'stationery') {
                return cat === 'stationary' || cat === 'stationery';
            }
            return cat === normalized;
        });
        displayItems(filtered);
    }
}

// 4. Item Detail Modal
function openItemModal(itemId) {
    const item = allItems.find((i) => i._id === itemId);
    if (!item) return;

    const modalImg = document.getElementById('modalItemImage');
    if (modalImg) modalImg.src = item.imagePath || 'https://placehold.co/400x300?text=No+Image';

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
        if (item.status === 'found') {
            actionContainer.innerHTML = `
    <button class="claim-btn" onclick="openClaimModal('${item._id}')">
        <i class="fa-solid fa-shield-halved me-1"></i> Claim This Item
    </button>
`;
        } else {
            actionContainer.innerHTML = '';
        }
    }

    const overlay = document.getElementById('itemModalOverlay');
    if (overlay) overlay.classList.add('active');
}

function closeItemModal() {
    const overlay = document.getElementById('itemModalOverlay');
    if (overlay) overlay.classList.remove('active');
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

// 7. Sort toggle handler
const sortBtn = document.getElementById('sortToggleBtn');
if (sortBtn) {
    sortBtn.addEventListener('click', () => {
        sortDescending = !sortDescending;
        allItems.sort((a, b) => {
            const dateA = new Date(a.createdAt || 0);
            const dateB = new Date(b.createdAt || 0);
            return sortDescending ? dateB - dateA : dateA - dateB;
        });

        const activeBtn = document.querySelector('.cat-btn.active');
        let category = 'all';
        if (activeBtn) {
            const match = (activeBtn.getAttribute('onclick') || '').match(/'([^']+)'/);
            if (match) category = match[1];
        }
        filterByCategory(category, activeBtn);
    });
}

// 8. Sanitizer Helper
function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str || '';
    return div.innerHTML;
}

document.addEventListener('DOMContentLoaded', fetchItems);

document.addEventListener('DOMContentLoaded', function () {
    const backHomeBtn = document.getElementById('backHomeBtn');
    if (backHomeBtn) {
        backHomeBtn.addEventListener('click', function () {
            window.location.href = '../homepage/index.html';
        });
    }
});
