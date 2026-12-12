const API_BASE = '/api/admin';

const NO_PHOTO_SVG =
    'data:image/svg+xml;charset=UTF-8,' +
    encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160">' +
            '<rect width="160" height="160" fill="#e2e8f0"/>' +
            '<path d="M52 104l20-24 16 18 12-14 20 20H52z" fill="#94a3b8"/>' +
            '<circle cx="66" cy="64" r="9" fill="#94a3b8"/>' +
            '</svg>'
    );

const adminState = {
    activeTab: 'pending-section',
    pendingItems: [],
    claims: [],
    allItems: [],
    users: [],
    filters: {
        pending: 'all',
        pendingQuery: '',
        claims: 'all',
        claimsQuery: '',
        all: 'all',
        allQuery: '',
        users: 'all',
        usersQuery: ''
    }
};

let modalState = null;

function getAuthToken() {
    return localStorage.getItem('token') || '';
}

function escapeHtml(text) {
    if (text === null || text === undefined) return '';
    const div = document.createElement('div');
    div.textContent = String(text);
    return div.innerHTML.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function formatCategory(cat) {
    const raw = String(cat || 'Other').trim();
    if (raw.toLowerCase() === 'stationary') return 'Stationery';
    return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function formatDate(dateVal) {
    if (!dateVal) return 'N/A';
    const d = new Date(dateVal);
    if (Number.isNaN(d.getTime())) return 'N/A';
    return d.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatDateTime(dateVal) {
    if (!dateVal) return 'N/A';
    const d = new Date(dateVal);
    if (Number.isNaN(d.getTime())) return 'N/A';
    return d.toLocaleString(undefined, {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
    });
}

function safeImageSrc(url) {
    if (!url || typeof url !== 'string') return NO_PHOTO_SVG;
    const trimmed = url.trim();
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
    return NO_PHOTO_SVG;
}

function notify(message, type = 'info') {
    if (typeof window.showToast === 'function') {
        window.showToast(message, type);
    }
}

async function adminFetch(path, options = {}) {
    const headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${getAuthToken()}`,
        ...(options.headers || {})
    };

    const reqOpts = { ...options, headers };
    const net = window.LostKartNet;
    const res = net
        ? await net.resilientFetch(`${API_BASE}${path}`, reqOpts, { retries: 1, timeoutMs: 12000 })
        : await fetch(`${API_BASE}${path}`, reqOpts);

    if (res.status === 401 || res.status === 403) {
        notify('Admin session expired. Redirecting to login...', 'error');
        setTimeout(() => {
            localStorage.removeItem('token');
            localStorage.removeItem('lostkartUser');
            window.location.replace('../login/login.html');
        }, 1200);
        throw new Error('AUTH_EXPIRED');
    }

    return res;
}

/* =========================================================
   PROFILE, NAVIGATION & SUMMARY COUNTERS
   ========================================================= */
function hydrateAdminProfile() {
    try {
        const raw = localStorage.getItem('lostkartUser');
        if (!raw) return;
        const user = JSON.parse(raw);
        const nameEl = document.getElementById('adminProfileName');
        const emailEl = document.getElementById('adminProfileEmail');
        if (nameEl && user.name) nameEl.textContent = user.name;
        if (emailEl && user.email) emailEl.textContent = user.email;
    } catch (_) {
        // Keep default labels
    }
}

const TAB_COPY = {
    'pending-section': {
        title: 'Pending Verification',
        subtitle: 'Review new student submissions before publishing them to campus inventory.'
    },
    'claims-section': {
        title: 'Ownership Claims',
        subtitle: 'Verify claimant answers and proof photos before handing over found items.'
    },
    'all-section': {
        title: 'All Campus Listings',
        subtitle: 'Manage visibility and cleanup across all reported lost and found items.'
    },
    'users-section': {
        title: 'Registered Users',
        subtitle: 'View total registered accounts with name and roll number, and block or unblock users.'
    }
};

function switchTab(tabId) {
    if (!TAB_COPY[tabId]) return;
    adminState.activeTab = tabId;

    ['pending-section', 'claims-section', 'all-section', 'users-section'].forEach((id) => {
        const section = document.getElementById(id);
        if (section) section.classList.toggle('section-hidden', id !== tabId);
    });

    document.querySelectorAll('[data-tab]').forEach((btn) => {
        btn.classList.toggle('active', btn.getAttribute('data-tab') === tabId);
    });

    const titleEl = document.getElementById('workspaceTitle');
    const subEl = document.getElementById('workspaceSubtitle');
    if (titleEl) titleEl.textContent = TAB_COPY[tabId].title;
    if (subEl) subEl.textContent = TAB_COPY[tabId].subtitle;
}

function updateSummaryCounters() {
    const pendingCount = adminState.pendingItems.length;
    const openClaimsCount = adminState.claims.filter((c) => c.status === 'pending').length;
    const totalClaimsCount = adminState.claims.length;
    const visibleCount = adminState.allItems.filter(
        (i) => i.verificationStatus === 'approved' && i.isVisible !== false
    ).length;
    const totalCount = adminState.allItems.length;
    const totalUsersCount = adminState.users.length;
    const blockedUsersCount = adminState.users.filter((u) => Boolean(u.isBlocked)).length;
    const activeUsersCount = totalUsersCount - blockedUsersCount;

    const setText = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = String(val);
    };

    setText('kpiPending', pendingCount);
    setText('kpiOpenClaims', openClaimsCount);
    setText('kpiVisible', visibleCount);
    setText('kpiTotal', totalCount);
    setText('kpiUsers', totalUsersCount);
    setText('kpiUsersMeta', blockedUsersCount === 1 ? '1 blocked' : `${blockedUsersCount} blocked`);

    setText('sidePendingCount', pendingCount);
    setText('sideClaimsCount', totalClaimsCount);
    setText('sideAllCount', totalCount);
    setText('sideUsersCount', totalUsersCount);

    setText('mobPendingCount', pendingCount);
    setText('mobClaimsCount', totalClaimsCount);
    setText('mobAllCount', totalCount);
    setText('mobUsersCount', totalUsersCount);

    setText(
        'usersCountSummary',
        `Total: ${totalUsersCount} · Active: ${activeUsersCount} · Blocked: ${blockedUsersCount}`
    );
}

/* =========================================================
   LOADING SKELETONS & DATA FETCHING
   ========================================================= */
function renderSkeleton(containerId) {
    const el = document.getElementById(containerId);
    if (!el) return;
    el.innerHTML = `
        <div class="skeleton-list" aria-busy="true" aria-label="Loading records">
            <div class="skeleton-row"></div>
            <div class="skeleton-row"></div>
            <div class="skeleton-row"></div>
        </div>
    `;
}

async function loadAllAdminData(showSpinner = false) {
    const refreshBtn = document.getElementById('refreshAllBtn');
    if (showSpinner && refreshBtn) refreshBtn.classList.add('spinning');

    if (adminState.pendingItems.length === 0) renderSkeleton('pendingContainer');
    if (adminState.claims.length === 0) renderSkeleton('claimsContainer');
    if (adminState.allItems.length === 0) renderSkeleton('allItemsContainer');
    if (adminState.users.length === 0) renderSkeleton('usersContainer');

    try {
        const [pendingRes, claimsRes, allRes, usersRes] = await Promise.all([
            adminFetch('/items/pending'),
            adminFetch('/claims'),
            adminFetch('/items'),
            adminFetch('/users')
        ]);

        if (!pendingRes.ok || !claimsRes.ok || !allRes.ok || !usersRes.ok) {
            throw new Error('Failed to load one or more admin lists.');
        }

        const [pendingData, claimsData, allData, usersData] = await Promise.all([
            pendingRes.json(),
            claimsRes.json(),
            allRes.json(),
            usersRes.json()
        ]);

        adminState.pendingItems = Array.isArray(pendingData) ? pendingData : [];
        adminState.claims = Array.isArray(claimsData) ? claimsData : [];
        adminState.allItems = Array.isArray(allData) ? allData : [];
        adminState.users = Array.isArray(usersData)
            ? usersData
            : Array.isArray(usersData && usersData.users)
              ? usersData.users
              : [];

        updateSummaryCounters();
        renderPendingItems();
        renderClaims();
        renderAllItems();
        renderUsers();
    } catch (err) {
        if (err && err.message === 'AUTH_EXPIRED') return;
        console.error('Admin load error:', err);
        const errMarkup = `
            <div class="admin-empty">
                <i class="fa-solid fa-triangle-exclamation"></i>
                <h3>Could not load records</h3>
                <p>Check your connection and click Refresh to try again.</p>
            </div>
        `;
        ['pendingContainer', 'claimsContainer', 'allItemsContainer', 'usersContainer'].forEach((id) => {
            const el = document.getElementById(id);
            if (el) el.innerHTML = errMarkup;
        });
    } finally {
        if (refreshBtn) refreshBtn.classList.remove('spinning');
    }
}

/* =========================================================
   RENDER: 1. PENDING VERIFICATION QUEUE
   ========================================================= */
function renderPendingItems() {
    const container = document.getElementById('pendingContainer');
    if (!container) return;

    const filter = adminState.filters.pending;
    const q = adminState.filters.pendingQuery.trim().toLowerCase();

    const filtered = adminState.pendingItems.filter((item) => {
        const statusType = String(item.status || 'found').toLowerCase();
        if (filter !== 'all' && statusType !== filter) return false;
        if (!q) return true;
        const haystack = [
            item.itemName,
            item.category,
            item.description,
            item.location,
            item.reportedBy && item.reportedBy.name,
            item.reportedBy && item.reportedBy.email
        ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
        return haystack.includes(q);
    });

    if (filtered.length === 0) {
        container.innerHTML = `
            <div class="admin-empty">
                <i class="fa-solid fa-circle-check"></i>
                <h3>${adminState.pendingItems.length === 0 ? 'All caught up' : 'No matching submissions'}</h3>
                <p>${
                    adminState.pendingItems.length === 0
                        ? 'No items are waiting for approval right now.'
                        : 'Try clearing your search or switching the filter.'
                }</p>
            </div>
        `;
        return;
    }

    const rows = filtered
        .map((item) => {
            const img = safeImageSrc(item.imagePath);
            const title = escapeHtml(item.itemName || formatCategory(item.category) || 'Reported Item');
            const statusType = String(item.status || 'found').toLowerCase();
            const typeIcon = statusType === 'lost' ? 'fa-circle-exclamation' : 'fa-hand-holding-heart';
            const typeLabel = statusType === 'lost' ? 'Lost Report' : 'Found Item';
            const rawReporter = item.reportedBy;
            const reporterObj = rawReporter && typeof rawReporter === 'object' ? rawReporter : null;
            const rawReporterId = reporterObj && (reporterObj._id || reporterObj.id)
                ? String(reporterObj._id || reporterObj.id)
                : typeof rawReporter === 'string'
                  ? rawReporter
                  : '';
            const directoryUser = rawReporterId
                ? adminState.users.find((u) => String(u._id || u.id || '') === rawReporterId)
                : null;
            const reporter = directoryUser
                ? { ...(reporterObj || {}), ...directoryUser }
                : reporterObj;

            const reporterId = reporter && (reporter._id || reporter.id)
                ? String(reporter._id || reporter.id)
                : rawReporterId;
            const reporterName = reporter
                ? escapeHtml(reporter.name || 'Unknown')
                : 'Not recorded';
            const reporterRoll = reporter && (reporter.rollNo || reporter.rollno)
                ? String(reporter.rollNo || reporter.rollno)
                : '';
            const reporterSub = reporter
                ? escapeHtml(reporterRoll || reporter.email || '')
                : '';
            const reporterIsAdmin = Boolean(reporter && String(reporter.role || '').toLowerCase() === 'admin');
            const reporterIsBlocked = Boolean(reporter && reporter.isBlocked);
            const canBlockReporter = Boolean(reporterId && !reporterIsAdmin && !reporterIsBlocked);
            const canUnblockReporter = Boolean(reporterId && !reporterIsAdmin && reporterIsBlocked);

            return `
                <tr>
                    <td data-label="Item">
                        <div class="item-cell-primary">
                            <button type="button" class="item-thumb-btn" data-lightbox-src="${escapeHtml(img)}" data-lightbox-title="${title}" aria-label="Preview photo of ${title}">
                                <img src="${escapeHtml(img)}" alt="${title}" loading="lazy" decoding="async" onerror="this.src='${NO_PHOTO_SVG}'">
                            </button>
                            <div>
                                <h3 class="item-title">${title}</h3>
                                <div class="item-meta-line">
                                    <span class="status-text status-${statusType}"><i class="fa-solid ${typeIcon}"></i> ${typeLabel}</span>
                                    <span aria-hidden="true">&middot;</span>
                                    <span>${escapeHtml(formatCategory(item.category))}</span>
                                </div>
                                <p class="item-desc">${escapeHtml(item.description || 'No description provided.')}</p>
                                ${
                                    item.secretIdentifier
                                        ? `<div class="secret-note"><i class="fa-solid fa-key"></i> Secret detail: ${escapeHtml(item.secretIdentifier)}</div>`
                                        : ''
                                }
                            </div>
                        </div>
                    </td>
                    <td data-label="Location &amp; Date">
                        <div><strong>${escapeHtml(item.location || 'Unknown')}</strong></div>
                        <div class="reporter-sub tabular-num">${escapeHtml(formatDate(item.createdAt))}</div>
                    </td>
                    <td data-label="Reported By">
                        <span class="reporter-name">${reporterName}</span>
                        ${reporterSub ? `<span class="reporter-sub">${reporterSub}</span>` : ''}
                        ${reporterIsAdmin ? `<span class="user-role-tag" style="margin-top:4px;display:inline-block;">Admin</span>` : ''}
                        ${reporterIsBlocked ? `<span class="reporter-blocked-tag"><i class="fa-solid fa-ban"></i> Blocked</span>` : ''}
                    </td>
                    <td data-label="Actions">
                        <div class="action-stack">
                            <button type="button" class="action-btn action-btn-approve" data-moderate-id="${escapeHtml(item._id)}" data-moderate-status="approved" data-show-image="true" data-item-title="${title}">
                                <i class="fa-solid fa-image"></i> Approve (Show Photo)
                            </button>
                            <button type="button" class="action-btn action-btn-hide" data-moderate-id="${escapeHtml(item._id)}" data-moderate-status="approved" data-show-image="false" data-item-title="${title}">
                                <i class="fa-solid fa-eye-slash"></i> Approve (Hide Photo)
                            </button>
                            <button type="button" class="action-btn action-btn-danger" data-moderate-id="${escapeHtml(item._id)}" data-moderate-status="rejected" data-item-title="${title}">
                                <i class="fa-solid fa-xmark"></i> Reject
                            </button>
                            ${
                                canBlockReporter
                                    ? `<button type="button" class="action-btn action-btn-block-spammer" data-block-spammer-id="${escapeHtml(reporterId)}" data-user-name="${reporterName}" data-user-roll="${escapeHtml(reporterRoll)}" data-item-title="${title}">
                                           <i class="fa-solid fa-user-slash"></i> Block Spammer
                                       </button>`
                                    : canUnblockReporter
                                      ? `<button type="button" class="action-btn action-btn-secondary" data-user-block-id="${escapeHtml(reporterId)}" data-next-blocked="false" data-user-name="${reporterName}" data-user-roll="${escapeHtml(reporterRoll)}">
                                             <i class="fa-solid fa-unlock"></i> Unblock User
                                         </button>`
                                      : ''
                            }
                        </div>
                    </td>
                </tr>
            `;
        })
        .join('');

    container.innerHTML = `
        <div class="admin-table-wrap">
            <table class="admin-table">
                <thead>
                    <tr>
                        <th>Item Details</th>
                        <th>Location &amp; Date</th>
                        <th>Reported By</th>
                        <th>Actions</th>
                    </tr>
                </thead>
                <tbody>${rows}</tbody>
            </table>
        </div>
    `;
}

/* =========================================================
   RENDER: 2. OWNERSHIP CLAIMS
   ========================================================= */
function renderClaims() {
    const container = document.getElementById('claimsContainer');
    if (!container) return;

    const filter = adminState.filters.claims;
    const q = adminState.filters.claimsQuery.trim().toLowerCase();

    const filtered = adminState.claims.filter((claim) => {
        const st = String(claim.status || 'pending').toLowerCase();
        if (filter !== 'all' && st !== filter) return false;
        if (!q) return true;
        const item = claim.itemId || {};
        const claimant = claim.claimantId || {};
        const haystack = [
            item.itemName,
            item.category,
            item.location,
            claimant.name,
            claimant.rollNo,
            claimant.email,
            claim.brand,
            claim.uniqueMarks,
            claim.distinctiveFeature
        ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
        return haystack.includes(q);
    });

    if (filtered.length === 0) {
        container.innerHTML = `
            <div class="admin-empty">
                <i class="fa-solid fa-clipboard-check"></i>
                <h3>${adminState.claims.length === 0 ? 'No claims to review' : 'No matching claims'}</h3>
                <p>${
                    adminState.claims.length === 0
                        ? 'Submitted ownership claims will appear here for verification.'
                        : 'Try adjusting your search or status filter.'
                }</p>
            </div>
        `;
        return;
    }

    const cards = filtered
        .map((claim) => {
            const item = claim.itemId || {};
            const claimant = claim.claimantId || {};
            const itemImg = safeImageSrc(item.imagePath);
            const title = escapeHtml(item.itemName || formatCategory(item.category) || 'Found Item Claim');
            const st = String(claim.status || 'pending').toLowerCase();

            let statusHtml = '<span class="status-text status-pending"><i class="fa-solid fa-clock"></i> Under Review</span>';
            if (st === 'verified') {
                if (claim.handoverStatus === 'completed' || item.verificationStatus === 'returned') {
                    statusHtml = '<span class="status-text status-verified"><i class="fa-solid fa-handshake"></i> Returned to Owner</span>';
                } else {
                    statusHtml = '<span class="status-text status-verified"><i class="fa-solid fa-circle-check"></i> Verified &middot; Awaiting Pickup</span>';
                }
            } else if (st === 'rejected') {
                statusHtml = '<span class="status-text status-rejected"><i class="fa-solid fa-circle-xmark"></i> Rejected</span>';
            }

            const proofSrc = claim.proofImageUrl ? safeImageSrc(claim.proofImageUrl) : '';
            const proofBlock = proofSrc
                ? `
                    <div class="proof-attachment">
                        <button type="button" class="proof-thumb-btn" data-lightbox-src="${escapeHtml(proofSrc)}" data-lightbox-title="Proof document for ${title}" aria-label="View attached proof image">
                            <img src="${escapeHtml(proofSrc)}" alt="Proof attachment" loading="lazy" decoding="async" onerror="this.src='${NO_PHOTO_SVG}'">
                        </button>
                        <div>
                            <div style="font-size: 0.82rem; font-weight: 700;">Attached Proof Photo</div>
                            <div style="font-size: 0.76rem; color: var(--admin-text-muted);">Tap thumbnail to inspect full resolution</div>
                        </div>
                    </div>
                `
                : '';

            return `
                <article class="claim-item-card">
                    <div class="claim-card-header">
                        <div>
                            <h3 class="claim-card-title">${title}</h3>
                            <div class="claim-card-date tabular-num">Submitted ${escapeHtml(formatDateTime(claim.createdAt))}</div>
                        </div>
                        <div>${statusHtml}</div>
                    </div>

                    <div class="claim-card-grid">
                        <div class="claim-col claim-col-left">
                            <h4 class="claim-section-title"><i class="fa-solid fa-box"></i> Found Item Reference</h4>
                            <div class="item-cell-primary">
                                <button type="button" class="item-thumb-btn" data-lightbox-src="${escapeHtml(itemImg)}" data-lightbox-title="${title}" aria-label="Preview found item photo">
                                    <img src="${escapeHtml(itemImg)}" alt="${title}" loading="lazy" decoding="async" onerror="this.src='${NO_PHOTO_SVG}'">
                                </button>
                                <div>
                                    <div class="item-meta-line">
                                        <span>${escapeHtml(formatCategory(item.category))}</span>
                                        <span aria-hidden="true">&middot;</span>
                                        <span>${escapeHtml(item.location || 'Unknown')}</span>
                                    </div>
                                    <p class="item-desc">${escapeHtml(item.description || 'No description provided.')}</p>
                                </div>
                            </div>
                            ${
                                item.secretIdentifier
                                    ? `<div class="secret-note"><i class="fa-solid fa-key"></i> Finder secret: ${escapeHtml(item.secretIdentifier)}</div>`
                                    : ''
                            }
                        </div>

                        <div class="claim-col">
                            <h4 class="claim-section-title"><i class="fa-solid fa-user-check"></i> Claimant Identity &amp; Verification</h4>
                            <div class="claimant-strip">
                                <span><strong>Name:</strong> ${escapeHtml(claimant.name || 'N/A')}</span>
                                <span><strong>Roll No:</strong> ${escapeHtml(claimant.rollNo || 'N/A')}</span>
                                <span><strong>Phone:</strong> ${escapeHtml(claimant.phone || 'N/A')}</span>
                                <span><strong>Email:</strong> ${escapeHtml(claimant.email || 'N/A')}</span>
                            </div>

                            <div class="proof-answers">
                                <div class="proof-row"><span class="proof-row-label">1. Brand:</span> <span>${escapeHtml(claim.brand || 'Not specified')}</span></div>
                                <div class="proof-row"><span class="proof-row-label">2. Unique Marks:</span> <span class="proof-highlight">${escapeHtml(claim.uniqueMarks || 'N/A')}</span></div>
                                <div class="proof-row"><span class="proof-row-label">3. Distinctive Feature:</span> <span class="proof-highlight">${escapeHtml(claim.distinctiveFeature || 'N/A')}</span></div>
                                <div class="proof-row"><span class="proof-row-label">4. Contents Inside:</span> <span>${escapeHtml(claim.contentInside || 'None specified')}</span></div>
                                <div class="proof-row"><span class="proof-row-label">5. Additional Info:</span> <span>${escapeHtml(claim.additionalInfo || 'None')}</span></div>
                            </div>

                            ${proofBlock}

                            <div class="claim-card-actions">
                                ${
                                    st === 'pending'
                                        ? `
                                            <button type="button" class="action-btn action-btn-approve" data-claim-id="${escapeHtml(claim._id)}" data-claim-status="verified" data-item-title="${title}">
                                                <i class="fa-solid fa-check"></i> Verify &amp; Hand Over
                                            </button>
                                            <button type="button" class="action-btn action-btn-danger" data-claim-id="${escapeHtml(claim._id)}" data-claim-status="rejected" data-item-title="${title}">
                                                <i class="fa-solid fa-xmark"></i> Reject Claim
                                            </button>
                                        `
                                        : `
                                            <span class="claim-resolved-note">
                                                <i class="fa-solid ${claim.handoverStatus === 'completed' ? 'fa-circle-check' : 'fa-lock'}"></i>
                                                ${
                                                    claim.handoverStatus === 'completed'
                                                        ? `Handover confirmed via 6-digit PIN${claim.handoverCompletedAt ? ` on ${escapeHtml(formatDateTime(claim.handoverCompletedAt))}` : ''}.`
                                                        : st === 'verified'
                                                          ? 'Private handover chat & 6-digit pickup PIN active for reporter and claimant.'
                                                          : claim.adminNotes
                                                            ? `Resolved — Note: ${escapeHtml(claim.adminNotes)}`
                                                            : 'Resolved and retained in audit log.'
                                                }
                                            </span>
                                        `
                                }
                            </div>
                        </div>
                    </div>
                </article>
            `;
        })
        .join('');

    container.innerHTML = `<div class="claims-list">${cards}</div>`;
}

/* =========================================================
   RENDER: 3. ALL LISTINGS MANAGEMENT
   ========================================================= */
function renderAllItems() {
    const container = document.getElementById('allItemsContainer');
    if (!container) return;

    const filter = adminState.filters.all;
    const q = adminState.filters.allQuery.trim().toLowerCase();

    const filtered = adminState.allItems.filter((item) => {
        const vStatus = String(item.verificationStatus || 'pending').toLowerCase();
        if (filter !== 'all' && vStatus !== filter) return false;
        if (!q) return true;
        const haystack = [
            item.itemName,
            item.category,
            item.description,
            item.location,
            item.reportedBy && item.reportedBy.name
        ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
        return haystack.includes(q);
    });

    if (filtered.length === 0) {
        container.innerHTML = `
            <div class="admin-empty">
                <i class="fa-solid fa-layer-group"></i>
                <h3>No listings found</h3>
                <p>Adjust your search query or status filter to view other listings.</p>
            </div>
        `;
        return;
    }

    const rows = filtered
        .map((item) => {
            const img = safeImageSrc(item.imagePath);
            const title = escapeHtml(item.itemName || formatCategory(item.category) || 'Reported Item');
            const vStatus = String(item.verificationStatus || 'pending').toLowerCase();
            const isVisible = item.isVisible !== false && vStatus === 'approved';
            const statusLabel = vStatus.charAt(0).toUpperCase() + vStatus.slice(1);

            return `
                <tr>
                    <td data-label="Item">
                        <div class="item-cell-primary">
                            <button type="button" class="item-thumb-btn" data-lightbox-src="${escapeHtml(img)}" data-lightbox-title="${title}" aria-label="Preview photo of ${title}">
                                <img src="${escapeHtml(img)}" alt="${title}" loading="lazy" decoding="async" onerror="this.src='${NO_PHOTO_SVG}'">
                            </button>
                            <div>
                                <h3 class="item-title">${title}</h3>
                                <div class="item-meta-line">
                                    <span>${escapeHtml(formatCategory(item.category))}</span>
                                    <span aria-hidden="true">&middot;</span>
                                    <span>${escapeHtml(String(item.status || 'found').toUpperCase())}</span>
                                    <span aria-hidden="true">&middot;</span>
                                    <span>${escapeHtml(item.location || 'Unknown')}</span>
                                </div>
                                <p class="item-desc">${escapeHtml(item.description || 'No description provided.')}</p>
                            </div>
                        </div>
                    </td>
                    <td data-label="Status">
                        <div class="status-text status-${vStatus === 'returned' ? 'verified' : vStatus}">
                            <i class="fa-solid ${vStatus === 'approved' || vStatus === 'returned' ? 'fa-circle-check' : vStatus === 'rejected' ? 'fa-circle-xmark' : 'fa-clock'}"></i>
                            ${escapeHtml(statusLabel)}
                        </div>
                        <div class="reporter-sub">${vStatus === 'returned' ? 'Physically handed over via PIN' : isVisible ? 'Visible in inventory' : 'Hidden from inventory'}</div>
                    </td>
                    <td data-label="Date">
                        <span class="tabular-num">${escapeHtml(formatDate(item.createdAt))}</span>
                    </td>
                    <td data-label="Actions">
                        <div class="action-stack">
                            ${
                                vStatus === 'approved'
                                    ? `
                                        <button type="button" class="action-btn action-btn-secondary" data-toggle-vis-id="${escapeHtml(item._id)}" data-next-vis="${isVisible ? 'false' : 'true'}">
                                            <i class="fa-solid ${isVisible ? 'fa-eye-slash' : 'fa-eye'}"></i>
                                            ${isVisible ? 'Hide from Site' : 'Show on Site'}
                                        </button>
                                    `
                                    : ''
                            }
                            <button type="button" class="action-btn action-btn-danger" data-delete-id="${escapeHtml(item._id)}" data-item-title="${title}">
                                <i class="fa-solid fa-trash-can"></i> Delete Permanently
                            </button>
                        </div>
                    </td>
                </tr>
            `;
        })
        .join('');

    container.innerHTML = `
        <div class="admin-table-wrap">
            <table class="admin-table">
                <thead>
                    <tr>
                        <th>Listing</th>
                        <th>Status</th>
                        <th>Date</th>
                        <th>Actions</th>
                    </tr>
                </thead>
                <tbody>${rows}</tbody>
            </table>
        </div>
    `;
}

/* =========================================================
   RENDER: 4. REGISTERED USERS MANAGEMENT
   ========================================================= */
function renderUsers() {
    const container = document.getElementById('usersContainer');
    if (!container) return;

    const statusFilter = adminState.filters.users;
    const tokens = adminState.filters.usersQuery
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean);

    const filtered = adminState.users.filter((user) => {
        const isBlocked = Boolean(user.isBlocked);
        if (statusFilter === 'blocked' && !isBlocked) return false;
        if (statusFilter === 'active' && isBlocked) return false;

        if (tokens.length === 0) return true;
        const haystack = [
            user.name,
            user.rollNo || user.rollno,
            user.email,
            user.course,
            user.phone || user.mobile,
            user.role,
            isBlocked ? 'blocked' : 'active'
        ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();

        return tokens.every((t) => haystack.includes(t));
    });

    if (filtered.length === 0) {
        container.innerHTML = `
            <div class="admin-empty">
                <i class="fa-solid fa-users-slash"></i>
                <h3>${adminState.users.length === 0 ? 'No registered users yet' : 'No matching users'}</h3>
                <p>${
                    adminState.users.length === 0
                        ? 'Registered campus users will appear here automatically.'
                        : 'Try clearing your search or status filter.'
                }</p>
            </div>
        `;
        return;
    }

    const rows = filtered
        .map((user) => {
            const name = escapeHtml(user.name || 'Unnamed User');
            const rollNo = escapeHtml(user.rollNo || user.rollno || 'N/A');
            const email = escapeHtml(user.email || '');
            const course = escapeHtml(user.course || '');
            const isBlocked = Boolean(user.isBlocked);
            const isAdmin = String(user.role || '').toLowerCase() === 'admin';
            const blockReason = escapeHtml(user.blockReason || '');

            const statusBadge = isBlocked
                ? '<span class="status-badge status-rejected"><i class="fa-solid fa-ban"></i> Blocked</span>'
                : '<span class="status-badge status-approved"><i class="fa-solid fa-circle-check"></i> Active</span>';

            const roleTag = isAdmin
                ? '<span class="user-role-tag">Admin</span>'
                : '';

            const actionControl = isAdmin
                ? '<span class="user-protected-label"><i class="fa-solid fa-shield-halved"></i> Protected Admin</span>'
                : isBlocked
                  ? `<button type="button" class="action-btn action-btn-approve" data-user-block-id="${escapeHtml(user._id)}" data-next-blocked="false" data-user-name="${name}" data-user-roll="${rollNo}">
                        <i class="fa-solid fa-unlock"></i> Unblock User
                     </button>`
                  : `<button type="button" class="action-btn action-btn-danger" data-user-block-id="${escapeHtml(user._id)}" data-next-blocked="true" data-user-name="${name}" data-user-roll="${rollNo}">
                        <i class="fa-solid fa-user-slash"></i> Block User
                     </button>`;

            return `
                <tr class="${isBlocked ? 'user-row-blocked' : ''}">
                    <td data-label="User">
                        <div class="user-identity">
                            <div class="user-name-line">
                                <span class="user-name-text">${name}</span>
                                ${roleTag}
                            </div>
                            ${email ? `<div class="user-sub-meta">${email}${course ? ` &middot; ${course}` : ''}</div>` : ''}
                        </div>
                    </td>
                    <td data-label="Roll Number">
                        <span class="user-roll-badge tabular-num">${rollNo}</span>
                    </td>
                    <td data-label="Status">
                        <div class="user-status-cell">
                            ${statusBadge}
                            ${isBlocked && blockReason ? `<div class="user-blocked-reason">Reason: ${blockReason}</div>` : ''}
                        </div>
                    </td>
                    <td data-label="Joined">
                        <span class="meta-line tabular-num">${formatDate(user.createdAt)}</span>
                    </td>
                    <td data-label="Actions">
                        <div class="action-stack">
                            ${actionControl}
                        </div>
                    </td>
                </tr>
            `;
        })
        .join('');

    container.innerHTML = `
        <div class="admin-table-wrap">
            <table class="admin-table">
                <thead>
                    <tr>
                        <th>Name</th>
                        <th>Roll Number</th>
                        <th>Status</th>
                        <th>Joined</th>
                        <th>Action</th>
                    </tr>
                </thead>
                <tbody>${rows}</tbody>
            </table>
        </div>
    `;
}

/* =========================================================
   ACCESSIBLE IN-APP MODAL & LIGHTBOX
   ========================================================= */
function openActionModal(config) {
    modalState = config;
    const backdrop = document.getElementById('adminActionModal');
    const titleEl = document.getElementById('actionModalTitle');
    const msgEl = document.getElementById('actionModalMessage');
    const reasonWrap = document.getElementById('actionReasonWrap');
    const reasonLabel = document.getElementById('actionReasonLabel');
    const reasonInput = document.getElementById('actionReasonInput');
    const presetsWrap = document.getElementById('actionReasonPresets');
    const confirmBtn = document.getElementById('actionModalConfirm');

    if (!backdrop) return;

    titleEl.textContent = config.title || 'Confirm Action';
    msgEl.textContent = config.message || '';
    confirmBtn.textContent = config.confirmText || 'Confirm';
    confirmBtn.className = `action-btn ${config.danger ? 'action-btn-danger' : 'action-btn-approve'}`;
    confirmBtn.disabled = false;

    const shouldShowReason = Boolean(config.requireReason || config.showReason);
    if (shouldShowReason) {
        reasonWrap.classList.remove('section-hidden');
        reasonLabel.textContent = config.reasonLabel || (config.requireReason ? 'Reason (required)' : 'Reason (optional)');
        reasonInput.value = '';
        reasonInput.placeholder = config.reasonPlaceholder || 'Enter a clear reason...';
        presetsWrap.innerHTML = (config.presets || [])
            .map((p) => `<button type="button" class="preset-btn" data-preset-text="${escapeHtml(p)}">${escapeHtml(p)}</button>`)
            .join('');
    } else {
        reasonWrap.classList.add('section-hidden');
        reasonInput.value = '';
        presetsWrap.innerHTML = '';
    }

    backdrop.classList.add('open');
    if (shouldShowReason) {
        setTimeout(() => reasonInput.focus(), 50);
    } else {
        setTimeout(() => confirmBtn.focus(), 50);
    }
}

function closeActionModal() {
    const backdrop = document.getElementById('adminActionModal');
    if (backdrop) backdrop.classList.remove('open');
    modalState = null;
}

function openLightbox(src, title) {
    const backdrop = document.getElementById('adminLightbox');
    const imgEl = document.getElementById('lightboxImg');
    const titleEl = document.getElementById('lightboxTitle');
    if (!backdrop || !imgEl) return;

    imgEl.src = src;
    if (titleEl) titleEl.textContent = title || 'Item Photo';
    backdrop.classList.add('open');
}

function closeLightbox() {
    const backdrop = document.getElementById('adminLightbox');
    if (backdrop) backdrop.classList.remove('open');
}

/* =========================================================
   BACKEND MUTATION HANDLERS
   ========================================================= */
async function executeModerateItem(id, status, showImage, rejectionReason = '') {
    try {
        const res = await adminFetch(`/items/${id}/moderate`, {
            method: 'PATCH',
            body: JSON.stringify({ status, showImage, rejectionReason })
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
            notify(
                status === 'approved'
                    ? `Item approved (${showImage ? 'photo visible' : 'photo hidden'}).`
                    : 'Item rejected.',
                'success'
            );
            await loadAllAdminData();
        } else {
            notify(data.message || 'Could not update item.', 'error');
        }
    } catch (err) {
        if (err && err.message === 'AUTH_EXPIRED') return;
        console.error('Moderate error:', err);
        notify('Failed to reach the server. Please try again.', 'error');
    }
}

async function executeClaimDecision(claimId, status, adminNotes = '') {
    try {
        const res = await adminFetch(`/claims/${claimId}/decide`, {
            method: 'PATCH',
            body: JSON.stringify({ status, adminNotes })
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
            notify(
                data.message ||
                    (status === 'verified'
                        ? 'Claim verified! Private handover chat & 6-digit pickup PIN unlocked.'
                        : 'Claim rejected.'),
                'success'
            );
            await loadAllAdminData();
        } else {
            notify(data.message || 'Could not update claim.', 'error');
        }
    } catch (err) {
        if (err && err.message === 'AUTH_EXPIRED') return;
        console.error('Claim decision error:', err);
        notify('Failed to reach the server. Please try again.', 'error');
    }
}

async function executeToggleVisibility(id, nextVisible) {
    try {
        const res = await adminFetch(`/items/${id}/visibility`, {
            method: 'PATCH',
            body: JSON.stringify({ isVisible: nextVisible })
        });
        if (res.ok) {
            notify(nextVisible ? 'Item is now visible in public inventory.' : 'Item hidden from public inventory.', 'success');
            await loadAllAdminData();
        } else {
            notify('Failed to update item visibility.', 'error');
        }
    } catch (err) {
        if (err && err.message === 'AUTH_EXPIRED') return;
        notify('Network error while updating visibility.', 'error');
    }
}

async function executeDeleteItem(id) {
    try {
        const res = await adminFetch(`/items/${id}`, { method: 'DELETE' });
        if (res.ok) {
            notify('Listing deleted permanently.', 'success');
            await loadAllAdminData();
        } else {
            notify('Could not delete listing.', 'error');
        }
    } catch (err) {
        if (err && err.message === 'AUTH_EXPIRED') return;
        notify('Network error while deleting listing.', 'error');
    }
}

async function executeToggleUserBlock(userId, isBlocked, blockReason = '', rejectPending = false) {
    try {
        const res = await adminFetch(`/users/${userId}/block`, {
            method: 'PATCH',
            body: JSON.stringify({ isBlocked, blockReason, rejectPending })
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
            notify(
                data.message || (isBlocked ? 'User blocked successfully.' : 'User unblocked successfully.'),
                'success'
            );
            await loadAllAdminData();
        } else {
            notify(data.message || data.error || 'Could not update user status.', 'error');
        }
    } catch (err) {
        if (err && err.message === 'AUTH_EXPIRED') return;
        console.error('Block user error:', err);
        notify('Network error while updating user status.', 'error');
    }
}

/* =========================================================
   EVENT DELEGATION & INITIALIZATION
   ========================================================= */
document.addEventListener('DOMContentLoaded', () => {
    hydrateAdminProfile();

    // Tab navigation (Desktop Sidebar + Mobile Tab Bar + KPI jump tiles)
    document.querySelectorAll('[data-tab]').forEach((btn) => {
        btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab')));
    });
    document.querySelectorAll('[data-jump-tab]').forEach((tile) => {
        tile.addEventListener('click', () => switchTab(tile.getAttribute('data-jump-tab')));
    });

    // Refresh button
    const refreshBtn = document.getElementById('refreshAllBtn');
    if (refreshBtn) {
        refreshBtn.addEventListener('click', () => loadAllAdminData(true));
    }

    // Search inputs
    const pendingSearch = document.getElementById('pendingSearch');
    if (pendingSearch) {
        pendingSearch.addEventListener('input', (e) => {
            adminState.filters.pendingQuery = e.target.value;
            renderPendingItems();
        });
    }
    const claimsSearch = document.getElementById('claimsSearch');
    if (claimsSearch) {
        claimsSearch.addEventListener('input', (e) => {
            adminState.filters.claimsQuery = e.target.value;
            renderClaims();
        });
    }
    const allSearch = document.getElementById('allSearch');
    if (allSearch) {
        allSearch.addEventListener('input', (e) => {
            adminState.filters.allQuery = e.target.value;
            renderAllItems();
        });
    }
    const usersSearch = document.getElementById('usersSearch');
    if (usersSearch) {
        usersSearch.addEventListener('input', (e) => {
            adminState.filters.usersQuery = e.target.value;
            renderUsers();
        });
    }

    // Filter buttons
    document.querySelectorAll('[data-pending-filter]').forEach((btn) => {
        btn.addEventListener('click', () => {
            adminState.filters.pending = btn.getAttribute('data-pending-filter');
            document.querySelectorAll('[data-pending-filter]').forEach((b) => b.classList.toggle('active', b === btn));
            renderPendingItems();
        });
    });
    document.querySelectorAll('[data-claims-filter]').forEach((btn) => {
        btn.addEventListener('click', () => {
            adminState.filters.claims = btn.getAttribute('data-claims-filter');
            document.querySelectorAll('[data-claims-filter]').forEach((b) => b.classList.toggle('active', b === btn));
            renderClaims();
        });
    });
    document.querySelectorAll('[data-all-filter]').forEach((btn) => {
        btn.addEventListener('click', () => {
            adminState.filters.all = btn.getAttribute('data-all-filter');
            document.querySelectorAll('[data-all-filter]').forEach((b) => b.classList.toggle('active', b === btn));
            renderAllItems();
        });
    });
    document.querySelectorAll('[data-users-filter]').forEach((btn) => {
        btn.addEventListener('click', () => {
            adminState.filters.users = btn.getAttribute('data-users-filter');
            document.querySelectorAll('[data-users-filter]').forEach((b) => b.classList.toggle('active', b === btn));
            renderUsers();
        });
    });

    // Global click delegation for table/card actions & photo lightbox
    document.addEventListener('click', (e) => {
        const lbBtn = e.target.closest('[data-lightbox-src]');
        if (lbBtn) {
            openLightbox(lbBtn.getAttribute('data-lightbox-src'), lbBtn.getAttribute('data-lightbox-title'));
            return;
        }

        const modBtn = e.target.closest('[data-moderate-id]');
        if (modBtn) {
            const id = modBtn.getAttribute('data-moderate-id');
            const status = modBtn.getAttribute('data-moderate-status');
            const showImage = modBtn.getAttribute('data-show-image') !== 'false';
            const itemTitle = modBtn.getAttribute('data-item-title') || 'this item';

            if (status === 'rejected') {
                openActionModal({
                    title: 'Reject Submission',
                    message: `Provide a short reason for rejecting "${itemTitle}".`,
                    confirmText: 'Reject Item',
                    danger: true,
                    requireReason: true,
                    reasonLabel: 'Rejection Reason',
                    reasonPlaceholder: 'e.g., Duplicate listing, unclear details, or spam...',
                    presets: ['Duplicate listing', 'Unclear photo', 'Insufficient details', 'Spam submission'],
                    onConfirm: (reason) => executeModerateItem(id, 'rejected', true, reason)
                });
            } else {
                openActionModal({
                    title: showImage ? 'Approve & Show Photo' : 'Approve & Hide Photo',
                    message: showImage
                        ? `Publish "${itemTitle}" to public inventory with its uploaded photo visible?`
                        : `Publish "${itemTitle}" to public inventory while keeping its uploaded photo hidden?`,
                    confirmText: 'Approve & Publish',
                    danger: false,
                    requireReason: false,
                    onConfirm: () => executeModerateItem(id, 'approved', showImage)
                });
            }
            return;
        }

        const claimBtn = e.target.closest('[data-claim-id]');
        if (claimBtn) {
            const claimId = claimBtn.getAttribute('data-claim-id');
            const status = claimBtn.getAttribute('data-claim-status');
            const itemTitle = claimBtn.getAttribute('data-item-title') || 'this item';

            if (status === 'rejected') {
                openActionModal({
                    title: 'Reject Ownership Claim',
                    message: `Enter the reason for rejecting this claim on "${itemTitle}".`,
                    confirmText: 'Reject Claim',
                    danger: true,
                    requireReason: true,
                    reasonLabel: 'Admin Notes',
                    reasonPlaceholder: 'e.g., Verification details did not match...',
                    presets: ['Details did not match', 'Missing proof', 'Item already returned'],
                    onConfirm: (notes) => executeClaimDecision(claimId, 'rejected', notes)
                });
            } else {
                openActionModal({
                    title: 'Verify & Unlock Handover',
                    message: `Confirm ownership for "${itemTitle}"? This opens private handover chat, alerts both users, and generates a 6-digit pickup PIN.`,
                    confirmText: 'Verify Claim',
                    danger: false,
                    requireReason: false,
                    onConfirm: () => executeClaimDecision(claimId, 'verified')
                });
            }
            return;
        }

        const visBtn = e.target.closest('[data-toggle-vis-id]');
        if (visBtn) {
            const id = visBtn.getAttribute('data-toggle-vis-id');
            const nextVis = visBtn.getAttribute('data-next-vis') === 'true';
            executeToggleVisibility(id, nextVis);
            return;
        }

        const delBtn = e.target.closest('[data-delete-id]');
        if (delBtn) {
            const id = delBtn.getAttribute('data-delete-id');
            const itemTitle = delBtn.getAttribute('data-item-title') || 'this listing';
            openActionModal({
                title: 'Delete Listing Permanently',
                message: `Permanently delete "${itemTitle}" from the database? This cannot be undone.`,
                confirmText: 'Delete Permanently',
                danger: true,
                requireReason: false,
                onConfirm: () => executeDeleteItem(id)
            });
            return;
        }

        const blockSpammerBtn = e.target.closest('[data-block-spammer-id]');
        if (blockSpammerBtn) {
            const userId = blockSpammerBtn.getAttribute('data-block-spammer-id');
            const userName = blockSpammerBtn.getAttribute('data-user-name') || 'this user';
            const userRoll = blockSpammerBtn.getAttribute('data-user-roll') || '';
            const itemTitle = blockSpammerBtn.getAttribute('data-item-title') || 'this submission';
            const label = userRoll && userRoll !== 'N/A' ? `${userName} (${userRoll})` : userName;

            openActionModal({
                title: 'Block Spammer & Reject Pending',
                message: `Block ${label} and reject their pending submission(s) including "${itemTitle}"? They will no longer be able to log in and all their listings will be hidden.`,
                confirmText: 'Block Spammer',
                danger: true,
                showReason: true,
                requireReason: false,
                reasonLabel: 'Block / Rejection Reason (optional)',
                reasonPlaceholder: 'e.g., Spam submission, fake report, or abusive content...',
                presets: ['Spam submission', 'Fake or duplicate reports', 'Inappropriate content', 'Policy violation'],
                onConfirm: (reason) => executeToggleUserBlock(userId, true, reason || 'Spam submission', true)
            });
            return;
        }

        const userBlockBtn = e.target.closest('[data-user-block-id]');
        if (userBlockBtn) {
            const userId = userBlockBtn.getAttribute('data-user-block-id');
            const nextBlocked = userBlockBtn.getAttribute('data-next-blocked') === 'true';
            const userName = userBlockBtn.getAttribute('data-user-name') || 'this user';
            const userRoll = userBlockBtn.getAttribute('data-user-roll') || '';
            const label = userRoll && userRoll !== 'N/A' ? `${userName} (${userRoll})` : userName;

            if (nextBlocked) {
                openActionModal({
                    title: 'Block User Account',
                    message: `Block ${label}? They will no longer be able to log in and their active listings will be hidden from public inventory.`,
                    confirmText: 'Block User',
                    danger: true,
                    showReason: true,
                    requireReason: false,
                    reasonLabel: 'Block Reason (optional)',
                    reasonPlaceholder: 'e.g., Spam reports, false claim, or policy violation...',
                    presets: ['Spam reports', 'False ownership claim', 'Policy violation', 'Abusive behavior'],
                    onConfirm: (reason) => executeToggleUserBlock(userId, true, reason)
                });
            } else {
                openActionModal({
                    title: 'Unblock User Account',
                    message: `Restore access for ${label}? They will be able to sign in and use LO$TKART again.`,
                    confirmText: 'Unblock User',
                    danger: false,
                    requireReason: false,
                    onConfirm: () => executeToggleUserBlock(userId, false, '')
                });
            }
            return;
        }

        const presetBtn = e.target.closest('[data-preset-text]');
        if (presetBtn) {
            const input = document.getElementById('actionReasonInput');
            if (input) {
                input.value = presetBtn.getAttribute('data-preset-text') || '';
                input.focus();
            }
        }
    });

    // Modal controls
    const actionModalBackdrop = document.getElementById('adminActionModal');
    const actionModalConfirm = document.getElementById('actionModalConfirm');
    const actionModalCancel = document.getElementById('actionModalCancel');
    const actionModalClose = document.getElementById('actionModalClose');
    const lightboxBackdrop = document.getElementById('adminLightbox');
    const lightboxClose = document.getElementById('lightboxClose');

    if (actionModalCancel) actionModalCancel.addEventListener('click', closeActionModal);
    if (actionModalClose) actionModalClose.addEventListener('click', closeActionModal);
    if (actionModalBackdrop) {
        actionModalBackdrop.addEventListener('click', (e) => {
            if (e.target === actionModalBackdrop) closeActionModal();
        });
    }

    if (actionModalConfirm) {
        actionModalConfirm.addEventListener('click', async () => {
            if (!modalState || typeof modalState.onConfirm !== 'function') return;
            const reasonInput = document.getElementById('actionReasonInput');
            const reason = reasonInput ? reasonInput.value.trim() : '';

            if (modalState.requireReason && !reason) {
                notify('Please enter a short reason before continuing.', 'warning');
                if (reasonInput) reasonInput.focus();
                return;
            }

            const fn = modalState.onConfirm;
            actionModalConfirm.disabled = true;
            actionModalConfirm.textContent = 'Processing...';
            try {
                await fn(reason);
                closeActionModal();
            } finally {
                actionModalConfirm.disabled = false;
            }
        });
    }

    if (lightboxClose) lightboxClose.addEventListener('click', closeLightbox);
    if (lightboxBackdrop) {
        lightboxBackdrop.addEventListener('click', (e) => {
            if (e.target === lightboxBackdrop) closeLightbox();
        });
    }

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            closeActionModal();
            closeLightbox();
        }
    });

    // Initial load
    loadAllAdminData();
});