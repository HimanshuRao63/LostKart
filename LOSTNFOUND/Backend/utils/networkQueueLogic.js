'use strict';

/**
 * Pure utility functions for weak-network form submission, retries,
 * client image resizing math, and offline outbox queue management.
 */

const RETRYABLE_HTTP_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);

/**
 * Determines whether an HTTP status code should be retried or queued
 * under weak/unstable network conditions.
 * Client validation/auth errors (400, 401, 403, 404, 422) are NOT retryable.
 */
function isRetryableStatus(status) {
    if (status === 0 || status === null || status === undefined) return true;
    return RETRYABLE_HTTP_STATUSES.has(Number(status));
}

/**
 * Computes exponential backoff delay (in ms) for a retry attempt (0-indexed).
 */
function getRetryDelayMs(attempt, baseMs = 800, maxMs = 8000) {
    const safeAttempt = Math.max(0, Math.floor(Number(attempt) || 0));
    const safeBase = Math.max(100, Number(baseMs) || 800);
    const safeMax = Math.max(safeBase, Number(maxMs) || 8000);
    return Math.min(safeMax, safeBase * Math.pow(2, safeAttempt));
}

/**
 * Computes aspect-ratio-preserving target dimensions for compressing
 * camera/gallery photos before uploading over weak networks.
 */
function computeTargetDimensions(width, height, maxSide = 1280) {
    const w = Math.max(1, Math.round(Number(width) || 1));
    const h = Math.max(1, Math.round(Number(height) || 1));
    const limit = Math.max(64, Math.round(Number(maxSide) || 1280));

    if (w <= limit && h <= limit) {
        return { width: w, height: h, resized: false };
    }

    const scale = limit / Math.max(w, h);
    return {
        width: Math.max(1, Math.round(w * scale)),
        height: Math.max(1, Math.round(h * scale)),
        resized: true
    };
}

/**
 * Adds a submission payload to the offline outbox queue while enforcing
 * a maximum queue length (FIFO eviction if exceeded) and deduplicating by id.
 */
function enqueuePendingSubmission(queue, item, maxItems = 10) {
    const safeQueue = Array.isArray(queue) ? queue.slice() : [];
    if (!item || !item.endpoint) return safeQueue;

    const entry = {
        id: item.id || `lkq_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        endpoint: String(item.endpoint),
        method: String(item.method || 'POST').toUpperCase(),
        typeLabel: String(item.typeLabel || 'Form submission'),
        fields: item.fields && typeof item.fields === 'object' ? { ...item.fields } : {},
        fileDataUrl: item.fileDataUrl || null,
        fileName: item.fileName || null,
        fileFieldName: item.fileFieldName || 'image',
        createdAt: Number(item.createdAt) || Date.now(),
        attempts: Number(item.attempts) || 0
    };

    const filtered = safeQueue.filter((q) => q && q.id !== entry.id);
    filtered.push(entry);

    const cap = Math.max(1, Math.floor(Number(maxItems) || 10));
    if (filtered.length > cap) {
        return filtered.slice(filtered.length - cap);
    }
    return filtered;
}

/**
 * Removes a submission from the queue by ID after a successful sync.
 */
function dequeueSubmission(queue, id) {
    if (!Array.isArray(queue)) return [];
    return queue.filter((item) => item && item.id !== id);
}

/**
 * Prunes saved drafts or queued entries older than ttlMs.
 */
function pruneExpiredItems(items, nowMs = Date.now(), ttlMs = 7 * 24 * 60 * 60 * 1000) {
    if (!Array.isArray(items)) return [];
    return items.filter((item) => {
        if (!item) return false;
        const ts = Number(item.createdAt || item.savedAt || 0);
        if (!ts) return false;
        return nowMs - ts <= ttlMs;
    });
}

module.exports = {
    RETRYABLE_HTTP_STATUSES,
    isRetryableStatus,
    getRetryDelayMs,
    computeTargetDimensions,
    enqueuePendingSubmission,
    dequeueSubmission,
    pruneExpiredItems
};
