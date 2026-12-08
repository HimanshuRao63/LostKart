const test = require('node:test');
const assert = require('node:assert/strict');
const {
    MAX_PIN_ATTEMPTS,
    generateHandoverPin,
    hashHandoverPin,
    verifyHandoverPinAttempt,
    getParticipantRole,
    buildSafeContactLinks,
    buildContactView,
    validateChatMessage,
    computeUnreadCount,
    mergeMessagesById,
    buildHandoverEmailPayload
} = require('./handoverLogic');

test('generateHandoverPin produces 6-digit numeric strings and verifies via constant-time hash', () => {
    const pin = generateHandoverPin();
    assert.match(pin, /^\d{6}$/);

    const hash = hashHandoverPin(pin);
    assert.equal(hash.length, 64);

    const okResult = verifyHandoverPinAttempt({
        storedHash: hash,
        attempts: 0,
        status: 'active',
        candidatePin: pin
    });
    assert.equal(okResult.ok, true);
    assert.equal(okResult.reason, 'verified');
});

test('verifyHandoverPinAttempt rejects bad formats, tracks mismatches, locks after 5 attempts, and blocks completed handovers', () => {
    const hash = hashHandoverPin('482913');

    const badFormat = verifyHandoverPinAttempt({
        storedHash: hash,
        attempts: 1,
        status: 'active',
        candidatePin: '12ab'
    });
    assert.equal(badFormat.ok, false);
    assert.equal(badFormat.reason, 'invalid_format');
    assert.equal(badFormat.remainingAttempts, MAX_PIN_ATTEMPTS - 1);

    const wrongOnce = verifyHandoverPinAttempt({
        storedHash: hash,
        attempts: 0,
        status: 'active',
        candidatePin: '000000'
    });
    assert.equal(wrongOnce.ok, false);
    assert.equal(wrongOnce.reason, 'mismatch');
    assert.equal(wrongOnce.remainingAttempts, 4);

    const fifthFailure = verifyHandoverPinAttempt({
        storedHash: hash,
        attempts: 4,
        status: 'active',
        candidatePin: '999999'
    });
    assert.equal(fifthFailure.ok, false);
    assert.equal(fifthFailure.reason, 'locked');
    assert.equal(fifthFailure.remainingAttempts, 0);

    const lockedAlready = verifyHandoverPinAttempt({
        storedHash: hash,
        attempts: 5,
        status: 'active',
        candidatePin: '482913'
    });
    assert.equal(lockedAlready.ok, false);
    assert.equal(lockedAlready.reason, 'locked');

    const alreadyCompleted = verifyHandoverPinAttempt({
        storedHash: hash,
        attempts: 0,
        status: 'completed',
        candidatePin: '482913'
    });
    assert.equal(alreadyCompleted.ok, false);
    assert.equal(alreadyCompleted.reason, 'already_completed');
});

test('getParticipantRole enforces strict participant-only access', () => {
    const handover = { reporterId: 'u_rep', claimantId: 'u_claim' };
    assert.equal(getParticipantRole(handover, 'u_rep'), 'reporter');
    assert.equal(getParticipantRole(handover, 'u_claim'), 'claimant');
    assert.equal(getParticipantRole(handover, 'u_stranger'), null);
    assert.equal(getParticipantRole(handover, ''), null);
});

test('buildContactView keeps phone and email hidden by default, reveals only on opt-in, and revokes on completion', () => {
    const reporterUser = { name: 'Priya Verma', rollNo: 'DU24EC08', phone: '9811223344', email: 'priya@lostkart.in' };
    const claimantUser = { name: 'Aarav Sharma', rollNo: 'DU24CS01', phone: '9876543210', email: 'student@lostkart.in' };

    const hiddenView = buildContactView({
        handover: { status: 'active', reporterSharedContact: false, claimantSharedContact: false },
        viewerRole: 'claimant',
        reporterUser,
        claimantUser
    });
    assert.equal(hiddenView.myShared, false);
    assert.equal(hiddenView.counterpartyShared, false);
    assert.equal(hiddenView.counterpartyContact, null);

    const sharedView = buildContactView({
        handover: { status: 'active', reporterSharedContact: true, claimantSharedContact: false },
        viewerRole: 'claimant',
        reporterUser,
        claimantUser
    });
    assert.equal(sharedView.myShared, false);
    assert.equal(sharedView.counterpartyShared, true);
    assert.equal(sharedView.counterpartyContact.phone, '9811223344');
    assert.equal(sharedView.counterpartyContact.email, 'priya@lostkart.in');
    assert.equal(sharedView.counterpartyContact.telHref, 'tel:9811223344');
    assert.equal(sharedView.counterpartyContact.whatsappHref, 'https://wa.me/919811223344');
    assert.equal(sharedView.counterpartyContact.mailtoHref, 'mailto:priya%40lostkart.in');

    // Once completed, contact details are automatically hidden even if flag was true
    const completedView = buildContactView({
        handover: { status: 'completed', reporterSharedContact: true, claimantSharedContact: true },
        viewerRole: 'claimant',
        reporterUser,
        claimantUser
    });
    assert.equal(completedView.counterpartyShared, false);
    assert.equal(completedView.counterpartyContact, null);
});

test('buildSafeContactLinks rejects unsafe email or too-short phone inputs', () => {
    const links = buildSafeContactLinks({ phone: '123', email: 'javascript:alert(1)' });
    assert.equal(links.telHref, '');
    assert.equal(links.whatsappHref, '');
    assert.equal(links.mailtoHref, '');
    assert.equal(links.email, '');
});

test('validateChatMessage trims valid text and rejects empty or oversized messages', () => {
    assert.equal(validateChatMessage('   ').ok, false);
    assert.equal(validateChatMessage('a'.repeat(1001)).ok, false);
    const ok = validateChatMessage('  Meet at Central Library at 3pm?  ');
    assert.equal(ok.ok, true);
    assert.equal(ok.body, 'Meet at Central Library at 3pm?');
});

test('computeUnreadCount counts only messages from others or system after lastReadAt', () => {
    const t1 = new Date('2026-01-01T10:00:00Z');
    const t2 = new Date('2026-01-01T10:05:00Z');
    const t3 = new Date('2026-01-01T10:10:00Z');
    const msgs = [
        { _id: 'm1', senderId: null, senderRole: 'system', body: 'Claim verified', createdAt: t1 },
        { _id: 'm2', senderId: 'u_rep', senderRole: 'reporter', body: 'Hi!', createdAt: t2 },
        { _id: 'm3', senderId: 'u_claim', senderRole: 'claimant', body: 'Hello!', createdAt: t3 }
    ];

    assert.equal(computeUnreadCount(msgs, 'u_claim', null), 2);
    assert.equal(computeUnreadCount(msgs, 'u_claim', t2), 0);
    assert.equal(computeUnreadCount(msgs, 'u_rep', t2), 1);
});

test('mergeMessagesById deduplicates messages and preserves chronological order', () => {
    const m1 = { _id: '1', body: 'First', createdAt: '2026-01-01T10:00:00Z' };
    const m2 = { _id: '2', body: 'Second', createdAt: '2026-01-01T10:01:00Z' };
    const merged = mergeMessagesById([m2, m1], [m2]);
    assert.equal(merged.length, 2);
    assert.equal(merged[0]._id, '1');
    assert.equal(merged[1]._id, '2');
});

test('buildHandoverEmailPayload creates escaped HTML and never includes raw PIN', () => {
    const payload = buildHandoverEmailPayload({
        recipientRole: 'claimant',
        recipientUser: { name: 'Aarav <script>' },
        counterpartyName: 'Priya',
        itemName: 'Sony Headphones',
        itemLocation: 'Central Library',
        portalUrl: 'https://lostkart.in'
    });
    assert.match(payload.subject, /Sony Headphones/);
    assert.equal(payload.html.includes('<script>'), false);
    assert.equal(payload.html.includes('&lt;script&gt;'), true);
    assert.match(payload.text, /6-digit pickup PIN/);
});

test('handoverHub registers SSE clients, pushes live events immediately, and cleans up on disconnect', () => {
    const {
        registerSseClient,
        removeSseClient,
        getConnectedClientCount,
        emitToUser
    } = require('./handoverHub');

    const chunks = [];
    const mockRes = {
        writableEnded: false,
        destroyed: false,
        write(str) {
            chunks.push(str);
            return true;
        },
        flush() {}
    };

    registerSseClient('user_sse_test_1', mockRes);
    assert.equal(getConnectedClientCount('user_sse_test_1'), 1);
    assert.equal(chunks.length, 1);
    assert.match(chunks[0], /^event: connection:ready\ndata: /);

    emitToUser('user_sse_test_1', 'message:new', {
        handoverId: 'h1',
        message: { _id: 'm1', body: 'On my way!' }
    });
    assert.equal(chunks.length, 2);
    assert.match(chunks[1], /^event: message:new\ndata: /);
    assert.equal(chunks[1].includes('On my way!'), true);

    removeSseClient('user_sse_test_1', mockRes);
    assert.equal(getConnectedClientCount('user_sse_test_1'), 0);
});
