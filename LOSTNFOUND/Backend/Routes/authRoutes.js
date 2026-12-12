const express = require("express");
const router = express.Router();
const verifyToken = require('../middleware/token');
const { createRateLimiter } = require('../middleware/rateLimit');
const {
    registerUser,
    loginUser,
    getMe,
    forgotPassword,
    resetPassword
} = require("../controllers/authcontroller");

const loginLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 25,
    keyPrefix: 'auth-login',
    message: 'Too many login attempts. Please wait a few minutes before trying again.'
});

const registerLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 15,
    keyPrefix: 'auth-register',
    message: 'Too many registration attempts. Please try again shortly.'
});

const resetLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 15,
    keyPrefix: 'auth-reset',
    message: 'Too many password reset attempts. Please wait a few minutes and try again.'
});

// Public authentication routes (rate-limited)
router.post("/register", registerLimiter, registerUser);
router.post("/login", loginLimiter, loginUser);
router.post("/forgot-password", resetLimiter, forgotPassword);
router.post("/reset-password", resetLimiter, resetPassword);

// Protected session check (used by Admin Panel & Profile to verify admin role)
router.get("/me", verifyToken, getMe);

module.exports = router;