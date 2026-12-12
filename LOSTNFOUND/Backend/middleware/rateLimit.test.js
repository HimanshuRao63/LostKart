const test = require('node:test');
const assert = require('node:assert/strict');
const { createRateLimiter } = require('./rateLimit');
const { createMemoryStore } = require('../DB/memoryStore');

function makeMockRes() {
    const headers = {};
    return {
        statusCode: 200,
        body: null,
        headers,
        setHeader(k, v) {
            headers[k.toLowerCase()] = v;
        },
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.body = payload;
            return this;
        }
    };
}

test('createRateLimiter allows requests up to max and rejects subsequent ones with 429 + Retry-After', () => {
    const limiter = createRateLimiter({ windowMs: 60000, max: 3, keyPrefix: 'test' });
    const req = { ip: '203.0.113.10' };

    for (let i = 0; i < 3; i += 1) {
        let calledNext = false;
        const res = makeMockRes();
        limiter(req, res, () => {
            calledNext = true;
        });
        assert.equal(calledNext, true);
        assert.equal(res.statusCode, 200);
    }

    let calledNext = false;
    const blockedRes = makeMockRes();
    limiter(req, blockedRes, () => {
        calledNext = true;
    });
    assert.equal(calledNext, false);
    assert.equal(blockedRes.statusCode, 429);
    assert.ok(Number(blockedRes.headers['retry-after']) >= 1);

    // Different IP stays unaffected
    let otherNext = false;
    limiter({ ip: '203.0.113.11' }, makeMockRes(), () => {
        otherNext = true;
    });
    assert.equal(otherNext, true);
});

test('memoryStore enforces unique rollNo on updateUser and cleans match alerts on deleteItem', () => {
    const store = createMemoryStore({ seed: true });
    const aarav = store.findUserByEmail('student@lostkart.in');
    const priya = store.findUserByEmail('priya@lostkart.in');
    assert.ok(aarav && priya);

    assert.throws(
        () => store.updateUser(aarav._id, { rollNo: priya.rollNo }),
        (err) => err && err.code === 11000 && err.duplicateField === 'rollNo'
    );

    const item = store.createItem({
        status: 'found',
        itemName: 'Test Watch',
        location: 'Block A',
        category: 'accessories',
        verificationStatus: 'approved',
        isVisible: true,
        reportedBy: priya._id
    });
    const lost = store.createItem({
        status: 'lost',
        itemName: 'Test Watch',
        location: 'Block A',
        category: 'accessories',
        verificationStatus: 'approved',
        isVisible: true,
        reportedBy: aarav._id
    });
    store.upsertMatchAlert({
        recipientId: aarav._id,
        sourceItemId: lost._id,
        matchedItemId: item._id,
        matchReasons: ['Accessories'],
        score: 70
    });
    assert.equal(store.getActiveMatchAlertsForUser(aarav._id).length, 1);

    assert.equal(store.deleteItem(item._id), true);
    assert.equal(store.getActiveMatchAlertsForUser(aarav._id).length, 0);
});
