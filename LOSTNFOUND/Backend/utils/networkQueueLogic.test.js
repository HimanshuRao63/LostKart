'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    isRetryableStatus,
    getRetryDelayMs,
    computeTargetDimensions,
    enqueuePendingSubmission,
    dequeueSubmission,
    pruneExpiredItems
} = require('./networkQueueLogic');

test('isRetryableStatus retries network/5xx/429 and rejects 4xx client errors', () => {
    assert.equal(isRetryableStatus(0), true);
    assert.equal(isRetryableStatus(408), true);
    assert.equal(isRetryableStatus(429), true);
    assert.equal(isRetryableStatus(500), true);
    assert.equal(isRetryableStatus(503), true);

    assert.equal(isRetryableStatus(400), false);
    assert.equal(isRetryableStatus(401), false);
    assert.equal(isRetryableStatus(403), false);
    assert.equal(isRetryableStatus(404), false);
    assert.equal(isRetryableStatus(422), false);
});

test('getRetryDelayMs grows exponentially and respects max cap', () => {
    assert.equal(getRetryDelayMs(0, 800, 5000), 800);
    assert.equal(getRetryDelayMs(1, 800, 5000), 1600);
    assert.equal(getRetryDelayMs(2, 800, 5000), 3200);
    assert.equal(getRetryDelayMs(3, 800, 5000), 5000);
    assert.equal(getRetryDelayMs(10, 800, 5000), 5000);
});

test('computeTargetDimensions preserves aspect ratio and skips small images', () => {
    assert.deepEqual(computeTargetDimensions(800, 600, 1280), {
        width: 800,
        height: 600,
        resized: false
    });

    assert.deepEqual(computeTargetDimensions(4000, 3000, 1280), {
        width: 1280,
        height: 960,
        resized: true
    });

    assert.deepEqual(computeTargetDimensions(2000, 4000, 1280), {
        width: 640,
        height: 1280,
        resized: true
    });
});

test('enqueuePendingSubmission deduplicates and enforces max queue size', () => {
    let q = [];
    q = enqueuePendingSubmission(q, { id: 'a', endpoint: '/api/items/found', fields: { itemName: 'Watch' } }, 2);
    q = enqueuePendingSubmission(q, { id: 'b', endpoint: '/api/items/lost', fields: { itemName: 'Keys' } }, 2);
    assert.equal(q.length, 2);

    // Duplicate ID updates rather than duplicating
    q = enqueuePendingSubmission(q, { id: 'a', endpoint: '/api/items/found', fields: { itemName: 'Gold Watch' } }, 2);
    assert.equal(q.length, 2);
    assert.equal(q[1].fields.itemName, 'Gold Watch');

    // Adding a 3rd item evicts the oldest (FIFO)
    q = enqueuePendingSubmission(q, { id: 'c', endpoint: '/api/user/profile', method: 'PUT', fields: { name: 'Sam' } }, 2);
    assert.equal(q.length, 2);
    assert.deepEqual(q.map((x) => x.id), ['a', 'c']);
    assert.equal(q[1].method, 'PUT');

    q = dequeueSubmission(q, 'a');
    assert.deepEqual(q.map((x) => x.id), ['c']);
});

test('pruneExpiredItems removes entries older than TTL', () => {
    const now = 1_000_000;
    const ttl = 10_000;
    const list = [
        { id: 'fresh', createdAt: now - 5_000 },
        { id: 'stale', createdAt: now - 25_000 },
        { id: 'invalid' }
    ];
    const kept = pruneExpiredItems(list, now, ttl);
    assert.deepEqual(kept.map((x) => x.id), ['fresh']);
});
