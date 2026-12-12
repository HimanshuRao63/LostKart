const mongoose = require('mongoose');
const Item = require('../models/item');
const User = require('../models/user');
const MatchAlert = require('../models/matchAlert');
const { memoryStore, isDbConnected } = require('../DB/memoryStore');
const { findTopMatchesForItem, sanitizeMatchedItemPreview } = require('../utils/matchLogic');
const { sendMatchAlertEmail } = require('../utils/handoverEmail');
const { emitToUser } = require('../utils/handoverHub');

function extractId(val) {
    if (!val) return '';
    if (typeof val === 'object') return String(val._id || val.id || '');
    return String(val);
}

/**
 * Generates deduplicated MatchAlert records when an admin approves a Lost or Found item.
 * Alerts always target the Lost-item owner pointing at the matching Found item so every alert
 * has an actionable "View & Claim" link in Inventory.
 */
async function generateMatchesForApprovedItem({ approvedItem, portalUrl = '' }) {
    try {
        if (!approvedItem || approvedItem.verificationStatus !== 'approved' || approvedItem.isVisible === false) {
            return { createdCount: 0 };
        }
        const status = String(approvedItem.status || '').toLowerCase();
        if (status !== 'lost' && status !== 'found') {
            return { createdCount: 0 };
        }

        const oppositeStatus = status === 'found' ? 'lost' : 'found';
        let candidates = [];
        let approvedPopulated = approvedItem;

        if (!isDbConnected()) {
            const rep = approvedItem.reportedBy ? memoryStore.findUserById(extractId(approvedItem.reportedBy)) : null;
            if (rep && rep.isBlocked) return { createdCount: 0 };
            approvedPopulated = {
                ...approvedItem,
                reportedBy: rep ? { _id: rep._id, name: rep.name, email: rep.email, isBlocked: rep.isBlocked } : approvedItem.reportedBy
            };
            candidates = memoryStore.getOppositeApprovedItems(approvedPopulated);
        } else {
            const repId = extractId(approvedItem.reportedBy);
            if (!repId || !mongoose.Types.ObjectId.isValid(repId)) return { createdCount: 0 };
            const rep = await User.findById(repId).select('name email isBlocked').lean();
            if (!rep || rep.isBlocked) return { createdCount: 0 };

            approvedPopulated = {
                ...(typeof approvedItem.toObject === 'function' ? approvedItem.toObject() : approvedItem),
                reportedBy: rep
            };

            candidates = await Item.find({
                status: oppositeStatus,
                verificationStatus: 'approved',
                isVisible: true,
                _id: { $ne: approvedPopulated._id }
            })
                .select('status itemName category location colour description date createdAt verificationStatus isVisible showImage imagePath reportedBy')
                .populate({ path: 'reportedBy', select: 'name email isBlocked' })
                .sort({ createdAt: -1 })
                .limit(250)
                .lean();
        }

        const topMatches = findTopMatchesForItem(approvedPopulated, candidates);
        if (topMatches.length === 0) return { createdCount: 0 };

        let createdCount = 0;

        for (const match of topMatches) {
            // Direct alert to the Lost-item owner pointing to the Found item
            const lostItem = status === 'lost' ? approvedPopulated : match.candidate;
            const foundItem = status === 'found' ? approvedPopulated : match.candidate;
            const recipientUser =
                lostItem.reportedBy && typeof lostItem.reportedBy === 'object'
                    ? lostItem.reportedBy
                    : null;
            const recipientId = extractId(lostItem.reportedBy);
            if (!recipientId) continue;

            let savedAlert = null;
            let wasCreated = false;

            if (!isDbConnected()) {
                const res = memoryStore.upsertMatchAlert({
                    recipientId,
                    sourceItemId: lostItem._id,
                    matchedItemId: foundItem._id,
                    matchReasons: match.reasons,
                    score: match.score,
                    emailSent: false
                });
                savedAlert = res.alert;
                wasCreated = res.created;
            } else {
                const existing = await MatchAlert.findOne({
                    recipientId,
                    sourceItemId: lostItem._id,
                    matchedItemId: foundItem._id
                }).lean();
                if (!existing) {
                    try {
                        const createdDoc = await MatchAlert.create({
                            recipientId,
                            sourceItemId: lostItem._id,
                            matchedItemId: foundItem._id,
                            matchReasons: match.reasons,
                            score: match.score,
                            status: 'unread',
                            emailSent: false
                        });
                        savedAlert = createdDoc.toObject();
                        wasCreated = true;
                    } catch (err) {
                        if (err && err.code === 11000) {
                            wasCreated = false;
                        } else {
                            throw err;
                        }
                    }
                }
            }

            if (!wasCreated || !savedAlert) continue;
            createdCount += 1;

            const previewPayload = {
                _id: String(savedAlert._id),
                status: savedAlert.status,
                matchReasons: match.reasons,
                createdAt: savedAlert.createdAt,
                sourceItem: {
                    _id: String(lostItem._id),
                    status: lostItem.status,
                    itemName: lostItem.itemName || 'Your Lost Report',
                    category: lostItem.category || 'other',
                    location: lostItem.location || ''
                },
                matchedItem: sanitizeMatchedItemPreview(foundItem)
            };

            // Push live over existing WebSocket / SSE hub
            emitToUser(recipientId, 'match:created', {
                alert: previewPayload
            });

            // Optional Resend email (non-blocking graceful fallback)
            if (recipientUser && recipientUser.email) {
                sendMatchAlertEmail({
                    recipient: recipientUser,
                    sourceItem: lostItem,
                    matchedItem: foundItem,
                    reasons: match.reasons,
                    portalUrl
                })
                    .then(async (emailRes) => {
                        if (emailRes && emailRes.sent && isDbConnected()) {
                            await MatchAlert.updateOne(
                                { _id: savedAlert._id },
                                { $set: { emailSent: true } }
                            ).catch(() => {});
                        }
                    })
                    .catch(() => {});
            }
        }

        return { createdCount };
    } catch (error) {
        console.warn('[LostKart] Match generation skipped:', error.message);
        return { createdCount: 0 };
    }
}

exports.generateMatchesForApprovedItem = generateMatchesForApprovedItem;

exports.getMyMatchAlerts = async (req, res) => {
    try {
        const userId = String(req.user.id || req.user._id || req.user.userId || '');
        if (!userId) {
            return res.status(401).json({ message: 'Invalid session.' });
        }

        if (!isDbConnected()) {
            const alerts = memoryStore.getActiveMatchAlertsForUser(userId);
            return res.status(200).json({ matches: alerts });
        }

        if (!mongoose.Types.ObjectId.isValid(userId)) {
            return res.status(200).json({ matches: [] });
        }

        const rawAlerts = await MatchAlert.find({
            recipientId: userId,
            status: { $ne: 'dismissed' }
        })
            .populate({
                path: 'sourceItemId',
                select: 'status itemName category location verificationStatus isVisible'
            })
            .populate({
                path: 'matchedItemId',
                select: 'status itemName category location colour date createdAt verificationStatus isVisible showImage imagePath reportedBy',
                populate: { path: 'reportedBy', select: 'isBlocked' }
            })
            .sort({ createdAt: -1 })
            .limit(20)
            .lean();

        const matches = [];
        for (const alert of rawAlerts) {
            const source = alert.sourceItemId;
            const matched = alert.matchedItemId;
            if (!source || !matched) continue;
            if (
                source.verificationStatus !== 'approved' ||
                source.isVisible === false ||
                matched.verificationStatus !== 'approved' ||
                matched.isVisible === false
            ) {
                continue;
            }
            if (matched.reportedBy && matched.reportedBy.isBlocked) continue;

            matches.push({
                _id: String(alert._id),
                status: alert.status,
                matchReasons: alert.matchReasons || [],
                createdAt: alert.createdAt,
                sourceItem: {
                    _id: String(source._id),
                    status: source.status,
                    itemName: source.itemName || 'Your Report',
                    category: source.category || 'other',
                    location: source.location || ''
                },
                matchedItem: sanitizeMatchedItemPreview(matched)
            });
        }

        return res.status(200).json({ matches });
    } catch (error) {
        console.error('[LostKart] Get matches error:', error);
        return res.status(500).json({ message: 'Failed to load possible matches.' });
    }
};

exports.dismissMyMatchAlert = async (req, res) => {
    try {
        const userId = String(req.user.id || req.user._id || req.user.userId || '');
        const alertId = String(req.params.id || '').trim();

        if (!isDbConnected()) {
            const updated = memoryStore.dismissMatchAlert(alertId, userId);
            if (!updated) {
                return res.status(404).json({ message: 'Match alert not found.' });
            }
            return res.status(200).json({ message: 'Match dismissed.', dismissedId: alertId });
        }

        if (!mongoose.Types.ObjectId.isValid(alertId)) {
            return res.status(400).json({ message: 'Invalid match alert ID.' });
        }

        const updated = await MatchAlert.findOneAndUpdate(
            { _id: alertId, recipientId: userId },
            { $set: { status: 'dismissed' } },
            { new: true }
        ).lean();

        if (!updated) {
            return res.status(404).json({ message: 'Match alert not found.' });
        }

        return res.status(200).json({ message: 'Match dismissed.', dismissedId: alertId });
    } catch (error) {
        console.error('[LostKart] Dismiss match error:', error);
        return res.status(500).json({ message: 'Failed to dismiss match.' });
    }
};
