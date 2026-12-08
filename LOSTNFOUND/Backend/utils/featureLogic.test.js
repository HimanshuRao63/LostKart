const test = require('node:test');
const assert = require('node:assert/strict');
const {
    computePullToRefreshState,
    computeWheelRefreshState,
    filterAndSortInventoryItems,
    formatRejectionReason,
    normalizeDashboardRecord,
    buildItemShareUrl,
    isShareableItemImage,
    resolveFoundItemName,
    filterAdminUsers
} = require('./featureLogic');

test('computePullToRefreshState ignores scrolled state, small accidental nudges, and diagonal swipes', () => {
    const scrolled = computePullToRefreshState({ scrollY: 40, deltaY: 300 });
    assert.equal(scrolled.active, false);
    assert.equal(scrolled.shouldRefresh, false);
    assert.equal(scrolled.pullDistance, 0);

    const upward = computePullToRefreshState({ scrollY: 0, deltaY: -30 });
    assert.equal(upward.active, false);
    assert.equal(upward.shouldRefresh, false);

    // Small accidental drag within deadzone does not activate
    const nudge = computePullToRefreshState({ scrollY: 0, deltaY: 24 });
    assert.equal(nudge.active, false);
    assert.equal(nudge.shouldRefresh, false);

    // Horizontal/diagonal swipe does not activate pull-to-refresh
    const diagonal = computePullToRefreshState({ scrollY: 0, deltaY: 120, deltaX: 100 });
    assert.equal(diagonal.active, false);
    assert.equal(diagonal.shouldRefresh, false);
});

test('computePullToRefreshState requires deliberate pull past deadzone and higher threshold', () => {
    const partial = computePullToRefreshState({ scrollY: 0, deltaY: 120, deltaX: 8 });
    assert.equal(partial.active, true);
    assert.equal(partial.shouldRefresh, false);
    assert.equal(partial.label, 'Pull down to refresh');
    assert.ok(partial.progress > 0 && partial.progress < 1);

    // Previously 160px triggered refresh; now it must NOT trigger accidentally
    const medium = computePullToRefreshState({ scrollY: 0, deltaY: 160, deltaX: 0 });
    assert.equal(medium.active, true);
    assert.equal(medium.shouldRefresh, false);

    const ready = computePullToRefreshState({ scrollY: 0, deltaY: 270, deltaX: 0 });
    assert.equal(ready.active, true);
    assert.equal(ready.shouldRefresh, true);
    assert.equal(ready.progress, 1);
    assert.equal(ready.label, 'Release to refresh');
});

test('computeWheelRefreshState blocks upward scroll momentum and small flicks while allowing deliberate overscroll', () => {
    // Scroll-up momentum just reaching top (< 450ms rest) must never trigger
    const momentum = computeWheelRefreshState({ scrollY: 0, accumulatedDelta: 600, msSinceScrolledFromBody: 120 });
    assert.equal(momentum.active, false);
    assert.equal(momentum.shouldRefresh, false);

    // Small single wheel flick stays inside deadzone
    const smallFlick = computeWheelRefreshState({ scrollY: 0, accumulatedDelta: 95, msSinceScrolledFromBody: 800 });
    assert.equal(smallFlick.active, false);
    assert.equal(smallFlick.shouldRefresh, false);

    // Deliberate sustained overscroll at top triggers refresh
    const deliberate = computeWheelRefreshState({ scrollY: 0, accumulatedDelta: 540, msSinceScrolledFromBody: 900 });
    assert.equal(deliberate.active, true);
    assert.equal(deliberate.shouldRefresh, true);
});

test('filterAndSortInventoryItems searches across name, location, color, category alias, and status', () => {
    const sample = [
        {
            _id: '1',
            itemName: 'Sony WH-1000XM4 Headphones',
            category: 'electronics',
            location: 'Central Library 2nd Floor',
            colour: 'Matte Black',
            status: 'found',
            createdAt: '2026-11-28T10:00:00Z'
        },
        {
            _id: '2',
            itemName: 'Casio Scientific Calculator',
            category: 'stationary',
            location: 'Science Block Room 204',
            colour: 'Grey',
            status: 'found',
            createdAt: '2026-11-30T10:00:00Z'
        },
        {
            _id: '3',
            itemName: 'College ID Card & Lanyard',
            category: 'documents',
            location: 'North Campus Cafeteria',
            colour: 'Navy Blue',
            status: 'lost',
            createdAt: '2026-11-29T10:00:00Z'
        }
    ];

    // Multi-word search across fields
    const byMulti = filterAndSortInventoryItems(sample, { query: 'library black' });
    assert.equal(byMulti.length, 1);
    assert.equal(byMulti[0]._id, '1');

    // Stationery spelling alias works in both category filter and search query
    const byStationery = filterAndSortInventoryItems(sample, { category: 'stationery', query: 'casio' });
    assert.equal(byStationery.length, 1);
    assert.equal(byStationery[0]._id, '2');

    // Status search ('lost')
    const byStatus = filterAndSortInventoryItems(sample, { query: 'lost' });
    assert.equal(byStatus.length, 1);
    assert.equal(byStatus[0]._id, '3');

    // Ascending vs descending date sort
    const desc = filterAndSortInventoryItems(sample, { sortDescending: true });
    assert.deepEqual(desc.map((i) => i._id), ['2', '3', '1']);
    const asc = filterAndSortInventoryItems(sample, { sortDescending: false });
    assert.deepEqual(asc.map((i) => i._id), ['1', '3', '2']);
});

test('formatRejectionReason returns reason only for rejected items with clean fallback', () => {
    assert.equal(
        formatRejectionReason({ verificationStatus: 'approved', rejectionReason: 'ignored' }),
        ''
    );
    assert.equal(
        formatRejectionReason({ verificationStatus: 'rejected', rejectionReason: '  Blurry photo uploaded  ' }),
        'Blurry photo uploaded'
    );
    assert.equal(
        formatRejectionReason({ verificationStatus: 'rejected', rejectionReason: '' }),
        'No specific reason provided by admin.'
    );
});

test('normalizeDashboardRecord maps Claimed items alongside Found and Lost reports with handover metadata', () => {
    const claimed = normalizeDashboardRecord({
        recordKind: 'claim',
        itemName: 'Leather Keychain with Bike Key',
        category: 'accessories',
        status: 'claimed',
        verificationStatus: 'claimed',
        handoverId: 'h123',
        handoverStatus: 'active',
        pinCode: '482910'
    });
    assert.equal(claimed.type, 'Claimed');
    assert.equal(claimed.status, 'Claimed');
    assert.equal(claimed.handoverId, 'h123');
    assert.equal(claimed.pinCode, '482910');

    const rejectedClaim = normalizeDashboardRecord({
        recordKind: 'claim',
        itemName: 'Wallet',
        category: 'accessories',
        status: 'claimed',
        verificationStatus: 'rejected',
        rejectionReason: 'Unique marks did not match.'
    });
    assert.equal(rejectedClaim.type, 'Claimed');
    assert.equal(rejectedClaim.status, 'Rejected');
    assert.equal(rejectedClaim.rejectionReason, 'Unique marks did not match.');
});

test('buildItemShareUrl generates clean deep-link URLs for inventory items', () => {
    assert.equal(
        buildItemShareUrl('https://lostkart.in/', '/Inventory/inventory.html', '671000000000000000000001'),
        'https://lostkart.in/Inventory/inventory.html?item=671000000000000000000001'
    );
    assert.equal(
        buildItemShareUrl('https://lostkart.in', '/Inventory/inventory.html', ''),
        'https://lostkart.in/Inventory/inventory.html'
    );
});

test('filterAdminUsers filters by status and searches name, roll number, and email', () => {
    const sampleUsers = [
        { _id: '1', name: 'Aarav Sharma', rollNo: 'DU2024CS01', email: 'student@lostkart.in', isBlocked: false, role: 'user' },
        { _id: '2', name: 'Priya Verma', rollNo: 'DU2024EC08', email: 'priya@lostkart.in', isBlocked: true, role: 'user' },
        { _id: '3', name: 'Admin Desk', rollNo: 'ADMIN001', email: 'admin@lostkart.in', isBlocked: false, role: 'admin' }
    ];

    assert.equal(filterAdminUsers(sampleUsers, { status: 'all' }).length, 3);
    assert.deepEqual(filterAdminUsers(sampleUsers, { status: 'blocked' }).map((u) => u._id), ['2']);
    assert.deepEqual(filterAdminUsers(sampleUsers, { status: 'active' }).map((u) => u._id), ['1', '3']);
    assert.deepEqual(filterAdminUsers(sampleUsers, { query: 'DU2024CS01' }).map((u) => u._id), ['1']);
    assert.deepEqual(filterAdminUsers(sampleUsers, { query: 'priya ec08' }).map((u) => u._id), ['2']);
});

test('isShareableItemImage blocks hidden/placeholder images and allows visible photos', () => {
    assert.equal(isShareableItemImage({ imagePath: 'https://res.cloudinary.com/demo/item.jpg', showImage: true }), true);
    assert.equal(isShareableItemImage({ imagePath: 'https://res.cloudinary.com/demo/item.jpg', showImage: false }), false);
    assert.equal(isShareableItemImage({ imagePath: 'data:image/svg+xml;charset=UTF-8,...IMAGE%20HIDDEN...', showImage: true }), false);
    assert.equal(isShareableItemImage({ imagePath: 'https://placehold.co/400x300?text=No+Image', showImage: true }), false);
});

test('resolveFoundItemName uses optional itemName when provided and falls back cleanly to category', () => {
    assert.equal(resolveFoundItemName('  Black Casio Watch  ', 'accessories'), 'Black Casio Watch');
    assert.equal(resolveFoundItemName('   ', 'stationary'), 'Stationery');
    assert.equal(resolveFoundItemName('', 'electronics'), 'Electronics');
    assert.equal(resolveFoundItemName('', ''), 'Found Item');
});

test('optimizeCloudinaryImageUrl injects f_auto/q_auto transforms idempotently and ignores non-Cloudinary URLs', () => {
    const { optimizeCloudinaryImageUrl, invalidatePublicItemsCache } = require('../controllers/itemcontroller');
    assert.equal(typeof invalidatePublicItemsCache, 'function');

    const raw = 'https://res.cloudinary.com/demo/image/upload/v1730000/LO%24TKART/found/watch.jpg';
    const expected = 'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto:good,w_720,c_limit/v1730000/LO%24TKART/found/watch.jpg';
    assert.equal(optimizeCloudinaryImageUrl(raw), expected);

    // Idempotent when already optimized
    assert.equal(optimizeCloudinaryImageUrl(expected), expected);

    // Passthrough for non-Cloudinary URLs and data URIs
    assert.equal(optimizeCloudinaryImageUrl('https://example.com/pic.png'), 'https://example.com/pic.png');
    assert.equal(optimizeCloudinaryImageUrl('data:image/jpeg;base64,abc123'), 'data:image/jpeg;base64,abc123');
    assert.equal(optimizeCloudinaryImageUrl(''), '');
});


