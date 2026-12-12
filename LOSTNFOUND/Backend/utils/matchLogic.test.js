const test = require('node:test');
const assert = require('node:assert/strict');
const {
    scoreItemPair,
    findTopMatchesForItem,
    sanitizeMatchedItemPreview,
    buildMatchAlertEmailPayload,
    HIDDEN_IMAGE_PLACEHOLDER
} = require('./matchLogic');

const baseNow = new Date('2026-12-10T10:00:00Z');

test('scoreItemPair matches opposite-status items with same category, keywords, and location', () => {
    const lost = {
        _id: 'item_lost_1',
        status: 'lost',
        itemName: 'Casio Scientific Calculator',
        category: 'stationery',
        location: 'Block P08 Room 204',
        colour: 'Black',
        description: 'Lost my black Casio fx-991EX calculator after math exam',
        verificationStatus: 'approved',
        isVisible: true,
        reportedBy: 'user_a',
        createdAt: baseNow
    };
    const found = {
        _id: 'item_found_1',
        status: 'found',
        itemName: 'Casio fx-991EX Calculator',
        category: 'stationary',
        location: 'P08 Second Floor',
        colour: 'Black & Silver',
        description: 'Found on desk in P08',
        verificationStatus: 'approved',
        isVisible: true,
        reportedBy: 'user_b',
        createdAt: new Date(baseNow.getTime() + 1000 * 60 * 60 * 12)
    };

    const result = scoreItemPair(lost, found);
    assert.ok(result, 'Expected strong match result');
    assert.ok(result.score >= 60, `Expected high score, got ${result.score}`);
    assert.ok(result.reasons.includes('Stationery'));
});

test('scoreItemPair rejects same-status, self-reported, unapproved, and blocked-user items', () => {
    const itemA = {
        _id: 'a1',
        status: 'found',
        itemName: 'Sony Headphones',
        category: 'electronics',
        location: 'Library',
        verificationStatus: 'approved',
        isVisible: true,
        reportedBy: 'user_1',
        createdAt: baseNow
    };

    // Same status
    assert.equal(scoreItemPair(itemA, { ...itemA, _id: 'a2', reportedBy: 'user_2' }), null);

    // Same reporter (self-match)
    assert.equal(scoreItemPair(itemA, { ...itemA, _id: 'a3', status: 'lost', reportedBy: 'user_1' }), null);

    // Unapproved / pending
    assert.equal(
        scoreItemPair(itemA, { ...itemA, _id: 'a4', status: 'lost', reportedBy: 'user_2', verificationStatus: 'pending' }),
        null
    );

    // Blocked reporter
    assert.equal(
        scoreItemPair(itemA, {
            ...itemA,
            _id: 'a5',
            status: 'lost',
            reportedBy: { _id: 'user_2', isBlocked: true }
        }),
        null
    );
});

test('scoreItemPair avoids false positives across unrelated categories with only location overlap', () => {
    const lost = {
        _id: 'l1',
        status: 'lost',
        itemName: 'College ID Card',
        category: 'documents',
        location: 'Central Library',
        colour: 'Blue',
        verificationStatus: 'approved',
        isVisible: true,
        reportedBy: 'user_1',
        createdAt: baseNow
    };
    const found = {
        _id: 'f1',
        status: 'found',
        itemName: 'Wireless Earbuds Charger',
        category: 'electronics',
        location: 'Central Library',
        colour: 'Blue',
        verificationStatus: 'approved',
        isVisible: true,
        reportedBy: 'user_2',
        createdAt: baseNow
    };

    assert.equal(scoreItemPair(lost, found), null);
});

test('findTopMatchesForItem ranks best matches first and respects maxMatches cap', () => {
    const lost = {
        _id: 'l_airpods',
        status: 'lost',
        itemName: 'Apple AirPods Pro White',
        category: 'electronics',
        location: 'Canteen',
        colour: 'White',
        verificationStatus: 'approved',
        isVisible: true,
        reportedBy: 'u1',
        createdAt: baseNow
    };
    const candidates = [
        {
            _id: 'f_weak',
            status: 'found',
            itemName: 'White Earphones',
            category: 'electronics',
            location: 'Main Gate',
            colour: 'White',
            verificationStatus: 'approved',
            isVisible: true,
            reportedBy: 'u2',
            createdAt: baseNow
        },
        {
            _id: 'f_strong',
            status: 'found',
            itemName: 'Apple AirPods Pro Case',
            category: 'electronics',
            location: 'Campus Canteen',
            colour: 'White',
            verificationStatus: 'approved',
            isVisible: true,
            reportedBy: 'u3',
            createdAt: baseNow
        }
    ];

    const top = findTopMatchesForItem(lost, candidates, 1);
    assert.equal(top.length, 1);
    assert.equal(top[0].candidate._id, 'f_strong');
});

test('sanitizeMatchedItemPreview hides real image URL when showImage is false and omits secretIdentifier', () => {
    const raw = {
        _id: 'item_secret',
        status: 'found',
        itemName: 'Leather Wallet',
        category: 'accessories',
        location: 'Parking Stand',
        imagePath: 'https://res.cloudinary.com/demo/image/upload/secret-wallet.jpg',
        showImage: false,
        secretIdentifier: 'Has ₹500 note and gym card',
        verificationStatus: 'approved'
    };

    const preview = sanitizeMatchedItemPreview(raw);
    assert.equal(preview.showImage, false);
    assert.equal(preview.imagePath, HIDDEN_IMAGE_PLACEHOLDER);
    assert.equal(preview.secretIdentifier, undefined);
});

test('buildMatchAlertEmailPayload escapes HTML special characters safely', () => {
    const payload = buildMatchAlertEmailPayload({
        recipientName: '<script>alert(1)</script>',
        sourceItemName: 'Watch & Strap',
        matchedItem: {
            _id: 'id123',
            status: 'found',
            itemName: 'Casio <Gold> Watch',
            location: 'Lab "A"'
        },
        reasons: ['Accessories', 'Near Lab "A"'],
        portalUrl: 'https://www.lostkart.in'
    });

    assert.ok(!payload.html.includes('<script>'));
    assert.ok(payload.html.includes('&lt;script&gt;'));
    assert.ok(payload.html.includes('https://www.lostkart.in/Inventory/inventory.html?item=id123'));
});
