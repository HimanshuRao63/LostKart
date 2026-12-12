const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../models/user');
const { memoryStore, isDbConnected } = require('../DB/memoryStore');
const { getJwtSecret } = require('../utils/passwordReset');

const verifyToken = async (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Access denied.' });

    let decoded;
    try {
        decoded = jwt.verify(token, getJwtSecret());
    } catch (error) {
        return res.status(403).json({ message: 'Invalid token.' });
    }

    const userId = String((decoded && (decoded.id || decoded._id || decoded.userId)) || '').trim();
    if (!userId) {
        return res.status(401).json({ message: 'Invalid session.' });
    }

    try {
        let user = null;
        if (!isDbConnected()) {
            user = memoryStore.findUserById(userId);
        } else {
            if (!mongoose.Types.ObjectId.isValid(userId)) {
                return res.status(401).json({ message: 'Invalid session.' });
            }
            user = await User.findById(userId).select('_id role isBlocked blockReason').lean();
        }

        if (!user) {
            return res.status(401).json({ message: 'Session is no longer valid. Please log in again.' });
        }

        if (user.isBlocked) {
            return res.status(403).json({
                message: `Your account has been restricted by Campus Admin.${user.blockReason ? ` Reason: ${user.blockReason}` : ''}`
            });
        }

        req.user = {
            ...decoded,
            id: String(user._id),
            role: user.role || decoded.role
        };
        return next();
    } catch (error) {
        console.error('TOKEN VERIFICATION ERROR:', error);
        return res.status(500).json({ message: 'Authentication check failed. Please try again.' });
    }
};

module.exports = verifyToken;
