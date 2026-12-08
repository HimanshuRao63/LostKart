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

test('memoryStore manages handover sessions, chat messages, contact opt-in, PIN regeneration, and return completion', () => {
    const store = createMemoryStore({ seed: true });
    const priya = store.findUserByEmail('priya@lostkart.in');
    const aarav = store.findUserByEmail('student@lostkart.in');
    assert.ok(priya && aarav);

    // Item 4 is reported by Priya Verma
    const targetItem = store.findItemById('671000000000000000000004');
    assert.equal(String(targetItem.reportedBy), String(priya._id));

    const claim = store.createClaim({
        itemId: targetItem._id,
        claimantId: aarav._id,
        brand: 'Local',
        uniqueMarks: 'Tag 14',
        distinctiveFeature: 'Brass ring'
    });
    store.decideClaim(claim._id, { status: 'verified', adminNotes: 'Verified' });

    const handover = store.createOrGetHandoverForClaim(claim._id);
    assert.ok(handover);
    assert.equal(handover.status, 'active');
    assert.match(handover.pinDisplay, /^\d{6}$/);
    assert.equal(handover.messages.length, 1);

    // Both participants see the handover
    assert.equal(store.getHandoversForUser(priya._id).length, 1);
    assert.equal(store.getHandoversForUser(aarav._id).length, 1);

    // Send chat message & toggle contact sharing
    store.addHandoverMessage(handover._id, {
        senderId: aarav._id,
        senderRole: 'claimant',
        senderName: aarav.name,
        body: 'Can we meet near the Main Gate?'
    });
    assert.equal(store.getHandoverById(handover._id).messages.length, 2);

    store.setHandoverContactShare(handover._id, 'reporter', true);
    assert.equal(store.getHandoverById(handover._id).reporterSharedContact, true);

    // Regenerate PIN resets attempts
    store.recordHandoverPinFailure(handover._id);
    assert.equal(store.getHandoverById(handover._id).pinAttempts, 1);
    const regen = store.regenerateHandoverPin(handover._id);
    assert.equal(regen.handover.pinAttempts, 0);
    assert.match(regen.pin, /^\d{6}$/);

    // Complete handover marks item returned and closes contact sharing
    store.completeHandover(handover._id, priya._id);
    const done = store.getHandoverById(handover._id);
    assert.equal(done.status, 'completed');
    assert.equal(done.pinDisplay, '');
    assert.equal(done.reporterSharedContact, false);
    assert.equal(done.claimantSharedContact, false);
    assert.equal(store.findItemById(targetItem._id).verificationStatus, 'returned');

    // Admin claims feed reflects completed handover
    const adminClaims = store.getClaims();
    assert.equal(adminClaims[0].handoverStatus, 'completed');
});

test('memoryStore.getAllUsers returns sanitized users with roll numbers and tracks block/unblock state', () => {
    const store = createMemoryStore({ seed: true });
    const allUsers = store.getAllUsers();
    assert.ok(allUsers.length >= 3);
    for (const u of allUsers) {
        assert.equal(u.password, undefined);
        assert.equal(u.resetCodeHash, undefined);
        assert.ok(u.name);
        assert.ok(u.rollNo);
    }

    const student = allUsers.find((u) => u.email === 'student@lostkart.in');
    assert.ok(student);
    const blocked = store.updateUser(student._id, { isBlocked: true, blockReason: 'Spam' });
    assert.equal(blocked.isBlocked, true);
    assert.equal(blocked.blockReason, 'Spam');

    const unblocked = store.updateUser(student._id, { isBlocked: false, blockReason: '' });
    assert.equal(unblocked.isBlocked, false);
    assert.equal(unblocked.blockReason, '');
});

test('memoryStore.getPendingItems includes reporter role/isBlocked and rejectPendingItemsByUser clears spam queue', () => {
    const store = createMemoryStore({ seed: true });
    const student = store.findUserByEmail('student@lostkart.in');
    assert.ok(student);

    // Seed already includes 1 pending item by student; add a second spam item
    store.createItem({
        status: 'lost',
        itemName: 'Fake Spam Post',
        location: 'Campus Gate',
        category: 'other',
        reportedBy: student._id
    });

    const pendingBefore = store.getPendingItems();
    assert.equal(pendingBefore.length, 2);
    assert.equal(pendingBefore[0].reportedBy.role, 'user');
    assert.equal(pendingBefore[0].reportedBy.isBlocked, false);

    const rejectedCount = store.rejectPendingItemsByUser(student._id, 'Spam submission');
    assert.equal(rejectedCount, 2);
    assert.equal(store.getPendingItems().length, 0);

    const userItems = store.getUserItems(student._id);
    const rejectedItems = userItems.filter((i) => i.verificationStatus === 'rejected');
    assert.equal(rejectedItems.length, 2);
    assert.equal(rejectedItems[0].rejectionReason, 'Spam submission');
});



