/**
 * Lightweight in-memory sliding-window rate limiter for Express routes.
 * No external dependencies; automatically prunes expired entries to bound memory.
 */
function createRateLimiter({
    windowMs = 15 * 60 * 1000,
    max = 20,
    keyPrefix = 'rl',
    message = 'Too many requests. Please wait a few minutes and try again.',
    keyGenerator = null
} = {}) {
    const hits = new Map();
    const MAX_KEYS = 5000;

    function pruneExpired(now) {
        for (const [k, entry] of hits.entries()) {
            if (!entry || entry.resetAt <= now) {
                hits.delete(k);
            }
        }
        // Hard cap against memory exhaustion from spoofed/diverse keys
        if (hits.size > MAX_KEYS) {
            const excess = hits.size - MAX_KEYS;
            let removed = 0;
            for (const k of hits.keys()) {
                hits.delete(k);
                removed += 1;
                if (removed >= excess) break;
            }
        }
    }

    const cleanupInterval = setInterval(() => pruneExpired(Date.now()), Math.min(windowMs, 5 * 60 * 1000));
    if (typeof cleanupInterval.unref === 'function') {
        cleanupInterval.unref();
    }

    function middleware(req, res, next) {
        const now = Date.now();
        const rawKey = typeof keyGenerator === 'function'
            ? keyGenerator(req)
            : (req.ip || (req.socket && req.socket.remoteAddress) || 'unknown');
        const bucketKey = `${keyPrefix}:${String(rawKey || 'unknown').slice(0, 128)}`;

        let entry = hits.get(bucketKey);
        if (!entry || entry.resetAt <= now) {
            if (hits.size >= MAX_KEYS) {
                pruneExpired(now);
            }
            entry = { count: 1, resetAt: now + windowMs };
            hits.set(bucketKey, entry);
            return next();
        }

        entry.count += 1;
        if (entry.count > max) {
            const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
            res.setHeader('Retry-After', String(retryAfterSec));
            return res.status(429).json({ message });
        }

        return next();
    }

    middleware._resetStore = () => hits.clear();
    return middleware;
}

module.exports = { createRateLimiter };
