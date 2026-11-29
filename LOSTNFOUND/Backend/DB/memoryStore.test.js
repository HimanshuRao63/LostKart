const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryStore, resolveUploadedFileUrl } = require('./memoryStore');

test('memoryStore registers, fetches, and updates users while rejecting duplicates', () => {
    const store = createMemoryStore({ seed: false });

    const created = store.createUser({
        name: 'Priya Verma',
        rollNo: 'DU2026CS09',
        phone: '9876500001',
        email: 'priya@example.com',
        password: 'hashed-password',
        course: 'B.Sc. CS'
    });

    assert.ok(created._id);
    assert.equal(store.findUserByEmail('PRIYA@example.com').name, 'Priya Verma');

    assert.throws(
        () =>
            store.createUser({
                name: 'Duplicate',
                rollNo: 'DU2026CS10',
                phone: '9876500002',
                email: 'priya@example.com',
                password: 'hashed-password'
            }),
        (err) => err.code === 11000
    );

    const updated = store.updateUser(created._id, {
        name: 'Priya V.',
        mobile: '9999988888'
    });
    assert.equal(updated.name, 'Priya V.');
    assert.equal(updated.phone, '9999988888');
    assert.equal(updated.password, undefined);
});

test('memoryStore handles item reporting, moderation, image hiding, and user reports', () => {
    const store = createMemoryStore({ seed: false });
    const user = store.createUser({
        name: 'Rohan',
        rollNo: 'DU2026EC04',
        phone: '9811122233',
        email: 'rohan@example.com',
        password: 'hash'
    });

    const item = store.createItem({
        status: 'found',
        itemName: 'USB-C Hub',
        location: 'CS Lab 2',
        category: 'electronics',
        imagePath: 'https://example.com/hub.png',
        secretIdentifier: 'Red tape on cable',
        reportedBy: user._id
    });

    // Pending items are not in public inventory yet
    assert.equal(store.getPublicItems('PLACEHOLDER').length, 0);
    assert.equal(store.getPendingItems().length, 1);
    assert.equal(store.getUserItems(user._id).length, 1);

    // Approve with showImage = false -> public list replaces imagePath with placeholder & hides secretIdentifier
    store.moderateItem(item._id, { status: 'approved', showImage: false });
    const publicItems = store.getPublicItems('PLACEHOLDER');
    assert.equal(publicItems.length, 1);
    assert.equal(publicItems[0].imagePath, 'PLACEHOLDER');
    assert.equal(publicItems[0].secretIdentifier, undefined);
});

test('memoryStore claim verification marks item as claimed and hides it from public inventory', () => {
    const store = createMemoryStore({ seed: true });
    const initialPublic = store.getPublicItems('PLACEHOLDER');
    assert.ok(initialPublic.length >= 4);

    const targetItem = initialPublic[0];
    const student = store.findUserByEmail('student@lostkart.in');

    const claim = store.createClaim({
        itemId: targetItem._id,
        claimantId: student._id,
        brand: 'Sony',
        uniqueMarks: 'Scratch on left hinge',
        distinctiveFeature: 'Custom ear cushions'
    });

    assert.equal(store.getClaims().length, 1);
    store.decideClaim(claim._id, { status: 'verified', adminNotes: 'Matched identifier' });

    const afterPublic = store.getPublicItems('PLACEHOLDER');
    assert.equal(
        afterPublic.some((i) => i._id === targetItem._id),
        false
    );
});

test('resolveUploadedFileUrl supports both Cloudinary path and multer memory buffer', () => {
    assert.equal(resolveUploadedFileUrl(null), null);
    assert.equal(
        resolveUploadedFileUrl({ path: 'https://res.cloudinary.com/demo/image.jpg' }),
        'https://res.cloudinary.com/demo/image.jpg'
    );
    const dataUri = resolveUploadedFileUrl({
        mimetype: 'image/png',
        buffer: Buffer.from('hello')
    });
    assert.equal(dataUri, 'data:image/png;base64,aGVsbG8=');
});

test('seeded item SVG data URIs escape XML special characters', () => {
    const store = createMemoryStore({ seed: true });
    const items = store.getPublicItems('PLACEHOLDER');
    for (const item of items) {
        const decoded = decodeURIComponent(item.imagePath.replace(/^data:image\/svg\+xml;charset=UTF-8,/, ''));
        assert.equal(/&(?!amp;|lt;|gt;|quot;|apos;)/.test(decoded), false);
    }
});

test('memoryStore supports password reset code storage, attempt tracking, and password updates', () => {
    const store = createMemoryStore({ seed: false });
    const user = store.createUser({
        name: 'Aanya',
        rollNo: 'DU2026MA07',
        phone: '9876543210',
        email: 'aanya@example.com',
        password: 'old-password-hash'
    });

    const expiry = new Date(Date.now() + 60_000);
    store.setUserResetCode(user._id, { hash: 'sha256-reset-hash', expiresAt: expiry });

    const withCode = store.findUserByEmail('aanya@example.com');
    assert.equal(withCode.resetCodeHash, 'sha256-reset-hash');
    assert.equal(withCode.resetCodeAttempts, 0);

    const attempts = store.incrementResetAttempts(user._id);
    assert.equal(attempts, 1);

    const sanitized = store.updateUserPassword(user._id, 'new-password-hash');
    assert.equal(sanitized.password, undefined);
    const updated = store.findUserByEmail('aanya@example.com');
    assert.equal(updated.password, 'new-password-hash');
    assert.equal(updated.resetCodeHash, null);
    assert.equal(updated.resetCodeExpires, null);
    assert.equal(updated.resetCodeAttempts, 0);
});

