/**
 * Pure, testable client/domain logic for LostKart UI enhancements:
 * - Pull-to-refresh gesture math on the homepage
 * - Multi-field inventory search, category filter, and date sorting
 * - Dashboard rejection reason normalization
 */

const DEFAULT_PULL_DEADZONE = 28;
const DEFAULT_PULL_DAMPING = 0.45;
const DEFAULT_PULL_THRESHOLD = 105;
const DEFAULT_MAX_PULL = 148;
const DEFAULT_WHEEL_DEADZONE = 110;
const DEFAULT_WHEEL_THRESHOLD = 520;
const DEFAULT_TOP_REST_MS = 450;

function computePullToRefreshState({
    scrollY = 0,
    deltaY = 0,
    deltaX = 0,
    deadzone = DEFAULT_PULL_DEADZONE,
    damping = DEFAULT_PULL_DAMPING,
    threshold = DEFAULT_PULL_THRESHOLD,
    maxPull = DEFAULT_MAX_PULL
} = {}) {
    const safeScrollY = Number(scrollY) || 0;
    const safeDeltaY = Number(deltaY) || 0;
    const safeDeltaX = Math.abs(Number(deltaX) || 0);

    if (safeScrollY > 0 || safeDeltaY <= deadzone) {
        return {
            active: false,
            pullDistance: 0,
            progress: 0,
            shouldRefresh: false,
            label: ''
        };
    }

    // Require clearly vertical downward intent so diagonal/horizontal swipes never trigger refresh
    if (safeDeltaX > 0 && safeDeltaY < safeDeltaX * 1.5) {
        return {
            active: false,
            pullDistance: 0,
            progress: 0,
            shouldRefresh: false,
            label: ''
        };
    }

    const effectiveDelta = safeDeltaY - deadzone;
    const damped = Math.min(maxPull, Math.round(effectiveDelta * damping));
    const progress = Math.min(1, Number((damped / threshold).toFixed(3)));
    const shouldRefresh = damped >= threshold;

    return {
        active: damped > 6,
        pullDistance: damped,
        progress,
        shouldRefresh,
        label: shouldRefresh ? 'Release to refresh' : 'Pull down to refresh'
    };
}

function computeWheelRefreshState({
    scrollY = 0,
    accumulatedDelta = 0,
    msSinceScrolledFromBody = DEFAULT_TOP_REST_MS,
    deadzone = DEFAULT_WHEEL_DEADZONE,
    threshold = DEFAULT_WHEEL_THRESHOLD,
    minTopRestMs = DEFAULT_TOP_REST_MS
} = {}) {
    const safeScrollY = Number(scrollY) || 0;
    const safeDelta = Number(accumulatedDelta) || 0;
    const safeRestMs = Number(msSinceScrolledFromBody) || 0;

    if (safeScrollY > 0 || safeRestMs < minTopRestMs || safeDelta <= deadzone) {
        return {
            active: false,
            progress: 0,
            shouldRefresh: false,
            label: ''
        };
    }

    const effective = safeDelta - deadzone;
    const span = Math.max(1, threshold - deadzone);
    const progress = Math.min(1, Number((effective / span).toFixed(3)));
    const shouldRefresh = safeDelta >= threshold;

    return {
        active: progress > 0.04,
        progress,
        shouldRefresh,
        label: shouldRefresh ? 'Refreshing page...' : 'Keep pulling to refresh'
    };
}

function normalizeCategoryName(category) {
    const normalized = String(category || 'all').trim().toLowerCase();
    if (normalized === 'stationery') return 'stationary';
    return normalized || 'all';
}

function filterAndSortInventoryItems(
    items,
    { category = 'all', query = '', sortDescending = true } = {}
) {
    if (!Array.isArray(items)) return [];

    const targetCategory = normalizeCategoryName(category);
    const tokens = String(query || '')
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean);

    const filtered = items.filter((item) => {
        if (!item || typeof item !== 'object') return false;

        if (targetCategory !== 'all') {
            const itemCat = normalizeCategoryName(item.category);
            if (itemCat !== targetCategory) return false;
        }

        if (tokens.length === 0) return true;

        const rawCategory = String(item.category || '').toLowerCase();
        const categoryAlias = rawCategory === 'stationary' ? 'stationary stationery' : rawCategory;
        const haystack = [
            item.itemName,
            item.title,
            item.location,
            item.colour,
            item.color,
            item.description,
            item.status,
            categoryAlias
        ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();

        return tokens.every((token) => haystack.includes(token));
    });

    return filtered.slice().sort((a, b) => {
        const dateA = new Date(a.createdAt || a.date || 0).getTime() || 0;
        const dateB = new Date(b.createdAt || b.date || 0).getTime() || 0;
        return sortDescending ? dateB - dateA : dateA - dateB;
    });
}

function formatRejectionReason(item) {
    if (!item || typeof item !== 'object') return '';
    const status = String(item.verificationStatus || item.status || '').trim().toLowerCase();
    if (status !== 'rejected') return '';

    const raw = String(
        item.rejectionReason || item.rejection_reason || item.adminNotes || ''
    ).trim();

    return raw || 'No specific reason provided by admin.';
}

function normalizeDashboardRecord(item) {
    if (!item || typeof item !== 'object') return null;
    const isClaim =
        item.recordKind === 'claim' || String(item.status || item.type || '').toLowerCase() === 'claimed';
    const rawStatus = String(item.verificationStatus || item.status || 'pending').toLowerCase();

    let displayStatus = 'Pending';
    if (rawStatus === 'approved') displayStatus = 'Approved';
    else if (rawStatus === 'rejected') displayStatus = 'Rejected';
    else if (rawStatus === 'returned') displayStatus = 'Returned';
    else if (rawStatus === 'verified' || rawStatus === 'claimed' || rawStatus === 'resolved') {
        displayStatus = 'Claimed';
    }

    const rawType = isClaim ? 'claimed' : String(item.status || item.type || 'found').toLowerCase();
    const displayType =
        rawType === 'claimed' ? 'Claimed' : rawType === 'lost' ? 'Lost' : 'Found';

    return {
        name: String(item.itemName || item.title || item.name || 'Unnamed Item'),
        category: String(item.category || 'Other').toLowerCase() === 'stationary' ? 'Stationery' : String(item.category || 'Other'),
        type: displayType,
        recordKind: isClaim ? 'claim' : 'item',
        status: displayStatus,
        rejectionReason: formatRejectionReason(item),
        handoverId: item.handoverId ? String(item.handoverId) : null,
        handoverStatus: item.handoverStatus || null,
        pinCode: item.pinCode || null
    };
}

function buildItemShareUrl(origin, pathname, itemId) {
    const cleanOrigin = String(origin || '').replace(/\/+$/, '');
    const cleanPath = String(pathname || '/Inventory/inventory.html');
    const cleanId = String(itemId || '').trim();
    if (!cleanId) return `${cleanOrigin}${cleanPath}`;
    return `${cleanOrigin}${cleanPath}?item=${encodeURIComponent(cleanId)}`;
}

function isShareableItemImage(item) {
    if (!item || typeof item !== 'object' || !item.imagePath) return false;
    if (item.showImage === false || item.showImage === 'false') return false;
    const src = String(item.imagePath).trim();
    if (!src) return false;
    if (src.includes('IMAGE%20HIDDEN') || src.includes('placehold.co')) return false;
    return true;
}

function resolveFoundItemName(itemName, category) {
    const clean = String(itemName || '').trim().slice(0, 120);
    if (clean) return clean;
    if (!category) return 'Found Item';
    const cat = String(category).trim();
    if (cat.toLowerCase() === 'stationary') return 'Stationery';
    return cat.charAt(0).toUpperCase() + cat.slice(1);
}

function filterAdminUsers(users, { status = 'all', query = '' } = {}) {
    if (!Array.isArray(users)) return [];
    const normalizedStatus = String(status || 'all').trim().toLowerCase();
    const tokens = String(query || '')
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean);

    return users.filter((u) => {
        if (!u || typeof u !== 'object') return false;
        const isBlocked = Boolean(u.isBlocked);
        if (normalizedStatus === 'blocked' && !isBlocked) return false;
        if (normalizedStatus === 'active' && isBlocked) return false;

        if (tokens.length === 0) return true;
        const haystack = [
            u.name,
            u.rollNo || u.rollno,
            u.email,
            u.course,
            u.phone || u.mobile,
            u.role,
            isBlocked ? 'blocked' : 'active'
        ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();

        return tokens.every((token) => haystack.includes(token));
    });
}

module.exports = {
    DEFAULT_PULL_DEADZONE,
    DEFAULT_PULL_DAMPING,
    DEFAULT_PULL_THRESHOLD,
    DEFAULT_MAX_PULL,
    DEFAULT_WHEEL_DEADZONE,
    DEFAULT_WHEEL_THRESHOLD,
    DEFAULT_TOP_REST_MS,
    computePullToRefreshState,
    computeWheelRefreshState,
    normalizeCategoryName,
    filterAndSortInventoryItems,
    formatRejectionReason,
    normalizeDashboardRecord,
    buildItemShareUrl,
    isShareableItemImage,
    resolveFoundItemName,
    filterAdminUsers
};
