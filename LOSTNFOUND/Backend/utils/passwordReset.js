const crypto = require('crypto');

// 8–64 chars, ≥1 lowercase, ≥1 uppercase, ≥1 digit, ≥1 special char, no spaces.
const PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9\s])\S{8,64}$/;
const RESET_CODE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const MAX_RESET_ATTEMPTS = 5;
const RUNTIME_JWT_SECRET = crypto.randomBytes(32).toString('hex');

function getJwtSecret() {
    return process.env.JWT_SECRET || RUNTIME_JWT_SECRET;
}

function isSafeString(value) {
    return typeof value === 'string' && value.trim().length > 0;
}

function normalizeText(value) {
    return typeof value === 'string' ? value.trim() : '';
}

function escapeRegex(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isStrongPassword(password) {
    return typeof password === 'string' && PASSWORD_REGEX.test(password);
}

function generateResetCode() {
    return String(crypto.randomInt(100000, 1000000));
}

function hashResetCode(code) {
    return crypto.createHash('sha256').update(String(code).trim()).digest('hex');
}

function verifyResetCodeMatch(candidateCode, storedHash) {
    if (typeof candidateCode !== 'string' || typeof storedHash !== 'string' || !storedHash) {
        return false;
    }
    const candidateHash = hashResetCode(candidateCode);
    const a = Buffer.from(candidateHash, 'hex');
    const b = Buffer.from(storedHash, 'hex');
    if (a.length !== b.length || a.length === 0) {
        return false;
    }
    return crypto.timingSafeEqual(a, b);
}

function validateResetAttempt({ storedHash, expiresAt, attempts = 0, candidateCode, now = Date.now() }) {
    if (!storedHash || !expiresAt) {
        return { ok: false, reason: 'missing', message: 'No active reset request found. Please request a new reset code.' };
    }
    if (attempts >= MAX_RESET_ATTEMPTS) {
        return { ok: false, reason: 'locked', message: 'Too many invalid attempts. Please request a new reset code.' };
    }
    const expiryMs = expiresAt instanceof Date ? expiresAt.getTime() : Number(expiresAt);
    if (!Number.isFinite(expiryMs) || now > expiryMs) {
        return { ok: false, reason: 'expired', message: 'Reset code has expired. Please request a new one.' };
    }
    if (!verifyResetCodeMatch(candidateCode, storedHash)) {
        return { ok: false, reason: 'invalid', message: 'Invalid verification code. Please check and try again.' };
    }
    return { ok: true };
}

module.exports = {
    PASSWORD_REGEX,
    RESET_CODE_TTL_MS,
    MAX_RESET_ATTEMPTS,
    getJwtSecret,
    isSafeString,
    normalizeText,
    escapeRegex,
    isStrongPassword,
    generateResetCode,
    hashResetCode,
    verifyResetCodeMatch,
    validateResetAttempt
};
