const test = require('node:test');
const assert = require('node:assert/strict');
const {
    generateResetCode,
    hashResetCode,
    verifyResetCodeMatch,
    validateResetAttempt,
    isStrongPassword,
    isSafeString,
    RESET_CODE_TTL_MS,
    MAX_RESET_ATTEMPTS
} = require('./passwordReset');

test('generateResetCode creates a 6-digit numeric string', () => {
    for (let i = 0; i < 25; i++) {
        const code = generateResetCode();
        assert.match(code, /^\d{6}$/);
    }
});

test('hashResetCode and verifyResetCodeMatch validate codes using timing-safe comparison', () => {
    const code = '482913';
    const hash = hashResetCode(code);
    assert.equal(hash.length, 64);
    assert.equal(verifyResetCodeMatch('482913', hash), true);
    assert.equal(verifyResetCodeMatch('482914', hash), false);
    assert.equal(verifyResetCodeMatch({ $ne: '' }, hash), false);
});

test('validateResetAttempt enforces missing, expired, lockout, and code validity rules', () => {
    const now = 1_700_000_000_000;
    const hash = hashResetCode('654321');
    const validExpiry = now + RESET_CODE_TTL_MS;

    assert.equal(
        validateResetAttempt({ storedHash: null, expiresAt: validExpiry, attempts: 0, candidateCode: '654321', now }).reason,
        'missing'
    );
    assert.equal(
        validateResetAttempt({ storedHash: hash, expiresAt: now - 1, attempts: 0, candidateCode: '654321', now }).reason,
        'expired'
    );
    assert.equal(
        validateResetAttempt({ storedHash: hash, expiresAt: validExpiry, attempts: MAX_RESET_ATTEMPTS, candidateCode: '654321', now }).reason,
        'locked'
    );
    assert.equal(
        validateResetAttempt({ storedHash: hash, expiresAt: validExpiry, attempts: 1, candidateCode: '000000', now }).reason,
        'invalid'
    );
    assert.equal(
        validateResetAttempt({ storedHash: hash, expiresAt: validExpiry, attempts: 1, candidateCode: '654321', now }).ok,
        true
    );
});

test('isSafeString blocks NoSQL objects and empty strings while isStrongPassword enforces rules', () => {
    assert.equal(isSafeString('user@example.com'), true);
    assert.equal(isSafeString('   '), false);
    assert.equal(isSafeString({ $gt: '' }), false);
    assert.equal(isSafeString(null), false);

    assert.equal(isStrongPassword('Strong@123'), true);
    assert.equal(isStrongPassword('weakpass'), false);
    assert.equal(isStrongPassword('No Special1'), false);
    assert.equal(isStrongPassword('Short@1'), false);
});
