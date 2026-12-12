const mongoose = require('mongoose');
const Item = require('../models/item');
const User = require('../models/user');
const Claim = require('../models/claim');
const Handover = require('../models/handover');
const MatchAlert = require('../models/matchAlert');
const { memoryStore, isDbConnected } = require('../DB/memoryStore');
const { provisionHandoverForVerifiedClaim } = require('./handovercontroller');
const { invalidatePublicItemsCache } = require('./itemcontroller');
const { generateMatchesForApprovedItem } = require('./matchcontroller');
const { disconnectUser } = require('../utils/handoverHub');

const ALLOWED_ITEM_STATUSES = new Set(['pending', 'approved', 'rejected', 'claimed', 'returned']);
const ALLOWED_CLAIM_DECISIONS = new Set(['verified', 'rejected']);

function isValidDbId(id) {
    return !isDbConnected() || mongoose.Types.ObjectId.isValid(String(id || ''));
}

function getSafePortalUrl(req) {
    if (process.env.APP_URL) {
        try {
            const parsed = new URL(process.env.APP_URL);
            if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
                return parsed.origin;
            }
        } catch (_) {
            // fall through
        }
    }
    const rawHost = String((req && req.get && req.get('host')) || '').trim();
    if (/^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(rawHost)) {
        const proto = req.protocol === 'https' ? 'https' : 'http';
        return `${proto}://${rawHost}`;
    }
    return 'https://www.lostkart.in';
}

// 1. Get all pending items awaiting approval
exports.getPendingItems = async (req, res) => {
    try {
        if (!isDbConnected()) {
            return res.status(200).json(memoryStore.getPendingItems());
        }
        const items = await Item.find({
            $or: [
                { verificationStatus: 'pending' },
                { verificationStatus: { $exists: false } }
            ]
        })
            .populate('reportedBy', 'name email phone rollNo role isBlocked')
            .sort({ createdAt: -1 })
            .lean();

        res.status(200).json(items);
    } catch (err) {
        console.error("GET PENDING ERROR:", err);
        res.status(500).json({ message: 'Failed to load pending items.' });
    }
};

// 2. Get all items across all statuses (pending, approved, rejected, claimed)
exports.getAllAdminItems = async (req, res) => {
    try {
        if (!isDbConnected()) {
            return res.status(200).json(memoryStore.getAllItems());
        }
        const items = await Item.find()
            .populate('reportedBy', 'name email phone rollNo role isBlocked')
            .sort({ createdAt: -1 })
            .lean();
        res.status(200).json(items);
    } catch (err) {
        console.error("GET ALL ADMIN ITEMS ERROR:", err);
        res.status(500).json({ message: 'Failed to load items.' });
    }
};

// 3. Approve or Reject an item
// In Backend/controllers/admincontroller.js:
// In Backend/controllers/admincontroller.js
exports.moderateItem = async (req, res) => {
    try {
        const { status, showImage, rejectionReason } = req.body;
        if (!ALLOWED_ITEM_STATUSES.has(status)) {
            return res.status(400).json({ message: 'Invalid verification status.' });
        }
        if (!isValidDbId(req.params.id)) {
            return res.status(400).json({ message: 'Invalid item ID.' });
        }

        const isVisible = status === 'approved';

        // Accurately parse boolean false OR string "false"
        const shouldShowImage = !(showImage === false || showImage === 'false');

        const cleanReason = typeof rejectionReason === 'string' ? rejectionReason.trim().slice(0, 500) : '';

        const updatedItem = isDbConnected()
            ? await Item.findByIdAndUpdate(
                req.params.id,
                {
                    verificationStatus: status,
                    showImage: shouldShowImage,
                    isVisible: isVisible,
                    rejectionReason: cleanReason
                },
                { new: true }
            )
            : memoryStore.moderateItem(req.params.id, {
                status,
                showImage: shouldShowImage,
                rejectionReason: cleanReason
            });

        if (!updatedItem) {
            return res.status(404).json({ message: "Item not found" });
        }

        invalidatePublicItemsCache();
        console.log(`[ADMIN] Item "${updatedItem.itemName}" updated -> status: "${updatedItem.verificationStatus}" | showImage: ${updatedItem.showImage}`);

        if (status === 'approved') {
            const portalUrl = getSafePortalUrl(req);
            generateMatchesForApprovedItem({ approvedItem: updatedItem, portalUrl }).catch(() => {});
        }

        res.status(200).json({
            message: `Item marked as ${status}.`,
            item: updatedItem
        });
    } catch (err) {
        console.error("MODERATE ERROR:", err);
        res.status(500).json({ message: 'Failed to update item moderation status.' });
    }
};

// 4. Toggle Visibility of an approved item in public inventory
exports.toggleItemVisibility = async (req, res) => {
    try {
        if (!isValidDbId(req.params.id)) {
            return res.status(400).json({ message: 'Invalid item ID.' });
        }
        const isVisible = Boolean(req.body && req.body.isVisible);
        const item = isDbConnected()
            ? await Item.findByIdAndUpdate(
                req.params.id,
                { isVisible },
                { new: true }
            )
            : memoryStore.toggleItemVisibility(req.params.id, isVisible);
        if (!item) {
            return res.status(404).json({ message: 'Item not found.' });
        }
        invalidatePublicItemsCache();
        res.status(200).json(item);
    } catch (err) {
        console.error("TOGGLE VISIBILITY ERROR:", err);
        res.status(500).json({ message: 'Failed to update item visibility.' });
    }
};

// 5. Delete an item permanently
exports.deleteItem = async (req, res) => {
    try {
        if (!isValidDbId(req.params.id)) {
            return res.status(400).json({ message: 'Invalid item ID.' });
        }
        if (!isDbConnected()) {
            const deleted = memoryStore.deleteItem(req.params.id);
            if (!deleted) {
                return res.status(404).json({ message: 'Item not found.' });
            }
        } else {
            const deleted = await Item.findByIdAndDelete(req.params.id);
            if (!deleted) {
                return res.status(404).json({ message: 'Item not found.' });
            }
            await MatchAlert.deleteMany({
                $or: [{ sourceItemId: deleted._id }, { matchedItemId: deleted._id }]
            }).catch(() => {});
        }
        invalidatePublicItemsCache();
        res.status(200).json({ message: 'Item deleted permanently' });
    } catch (err) {
        console.error("DELETE ITEM ERROR:", err);
        res.status(500).json({ message: 'Failed to delete item.' });
    }
};

// 6. Get all registered users with total count
exports.getAllUsers = async (req, res) => {
    try {
        if (!isDbConnected()) {
            const users = memoryStore.getAllUsers();
            return res.status(200).json({
                totalUsers: users.length,
                users
            });
        }

        const users = await User.find()
            .select('-password -resetCodeHash -resetCodeExpires -resetCodeAttempts')
            .sort({ createdAt: -1 })
            .lean();

        res.status(200).json({
            totalUsers: users.length,
            users
        });
    } catch (err) {
        console.error("GET ALL USERS ERROR:", err);
        res.status(500).json({ message: 'Failed to load registered users.' });
    }
};

// 7. Block or Unblock a user (optionally rejecting all their pending spam submissions)
exports.setUserBlockStatus = async (req, res) => {
    try {
        const shouldBlock = Boolean(req.body && req.body.isBlocked);
        const rejectPending = Boolean(req.body && req.body.rejectPending);
        const cleanReason = shouldBlock
            ? String((req.body && req.body.blockReason) || '').trim().slice(0, 300)
            : '';

        if (!isValidDbId(req.params.id)) {
            return res.status(400).json({ message: "Invalid user ID." });
        }

        if (req.user && String(req.user.id) === String(req.params.id)) {
            return res.status(400).json({ message: "You cannot change the block status of your own account." });
        }

        const existingUser = isDbConnected()
            ? await User.findById(req.params.id).select('role isBlocked')
            : memoryStore.findUserById(req.params.id);

        if (!existingUser) {
            return res.status(404).json({ message: "User not found." });
        }

        if (shouldBlock && existingUser.role === 'admin') {
            return res.status(400).json({ message: "Admin accounts cannot be blocked." });
        }

        const user = isDbConnected()
            ? await User.findByIdAndUpdate(
                req.params.id,
                { isBlocked: shouldBlock, blockReason: cleanReason },
                { new: true }
            ).select('-password -resetCodeHash -resetCodeExpires -resetCodeAttempts')
            : memoryStore.updateUser(req.params.id, { isBlocked: shouldBlock, blockReason: cleanReason });

        let rejectedPendingCount = 0;

        // Hide all items reported by this user if blocked, and optionally reject pending spam items
        if (shouldBlock) {
            if (isDbConnected()) {
                await Item.updateMany({ reportedBy: user._id }, { isVisible: false });
                if (rejectPending) {
                    const pendingResult = await Item.updateMany(
                        {
                            reportedBy: user._id,
                            $or: [
                                { verificationStatus: 'pending' },
                                { verificationStatus: { $exists: false } }
                            ]
                        },
                        {
                            verificationStatus: 'rejected',
                            isVisible: false,
                            rejectionReason: cleanReason || 'Account blocked for spam submissions.'
                        }
                    );
                    rejectedPendingCount = Number(pendingResult.modifiedCount || 0);
                }
            } else {
                memoryStore.hideItemsByUser(user._id);
                if (rejectPending) {
                    rejectedPendingCount = memoryStore.rejectPendingItemsByUser(
                        user._id,
                        cleanReason || 'Account blocked for spam submissions.'
                    );
                }
            }
        }

        // Immediately terminate active WebSocket/SSE streams for blocked users
        if (shouldBlock && user && user._id) {
            disconnectUser(user._id, 'Account restricted by Campus Admin');
        }

        invalidatePublicItemsCache();
        const message = shouldBlock
            ? rejectedPendingCount > 0
                ? `User blocked and ${rejectedPendingCount} pending submission${rejectedPendingCount === 1 ? '' : 's'} rejected.`
                : 'User blocked successfully.'
            : 'User unblocked successfully.';

        res.status(200).json({
            message,
            rejectedPendingCount,
            user
        });
    } catch (err) {
        console.error("SET USER BLOCK STATUS ERROR:", err);
        res.status(500).json({ message: 'Failed to update user restriction status.' });
    }
};

// 7. Get all ownership claims
exports.getClaims = async (req, res) => {
    try {
        if (!isDbConnected()) {
            return res.status(200).json(memoryStore.getClaims());
        }
        const claims = await Claim.find()
            .populate({
                path: 'itemId',
                select: 'itemName category location description imagePath secretIdentifier status verificationStatus isVisible reportedBy'
            })
            .populate({
                path: 'claimantId',
                select: 'name email phone rollNo'
            })
            .sort({ createdAt: -1 })
            .lean();

        const claimIds = claims.map((c) => c._id);
        let handovers = await Handover.find({ claimId: { $in: claimIds } })
            .select('_id claimId status completedAt')
            .lean();
        let byClaimId = new Map(handovers.map((h) => [String(h.claimId), h]));

        // Backfill any previously verified claims that do not yet have a Handover document
        const missingVerified = claims.filter(
            (c) => c.status === 'verified' && !byClaimId.has(String(c._id))
        );
        if (missingVerified.length > 0) {
            const { ensureHandoverDocumentForVerifiedClaim } = require('./handovercontroller');
            for (const c of missingVerified) {
                const created = await ensureHandoverDocumentForVerifiedClaim(c).catch(() => null);
                if (created) {
                    byClaimId.set(String(c._id), created);
                }
            }
        }

        const enriched = claims.map((claim) => {
            const h = byClaimId.get(String(claim._id));
            return {
                ...claim,
                handoverId: h ? String(h._id) : null,
                handoverStatus: h ? h.status : null,
                handoverCompletedAt: h ? h.completedAt : null
            };
        });

        res.status(200).json(enriched);
    } catch (err) {
        console.error("GET CLAIMS ERROR:", err);
        res.status(500).json({ message: 'Failed to load ownership claims.' });
    }
};

exports.decideClaim = async (req, res) => {
    try {
        const { status, adminNotes } = req.body || {}; // 'verified' or 'rejected'
        if (!ALLOWED_CLAIM_DECISIONS.has(status)) {
            return res.status(400).json({ message: 'Invalid claim decision. Use verified or rejected.' });
        }
        if (!isValidDbId(req.params.claimId)) {
            return res.status(400).json({ message: 'Invalid claim ID.' });
        }
        const cleanNotes = typeof adminNotes === 'string' ? adminNotes.trim().slice(0, 500) : '';
        const portalUrl = getSafePortalUrl(req);

        if (!isDbConnected()) {
            const existingClaim = memoryStore.findClaimById(req.params.claimId);
            if (!existingClaim) {
                return res.status(404).json({ message: "Claim not found" });
            }
            if (existingClaim.status === 'verified') {
                return res.status(409).json({ message: 'This claim has already been verified.' });
            }
            if (status === 'verified') {
                const linkedItem = memoryStore.findItemById(existingClaim.itemId);
                if (
                    linkedItem &&
                    (linkedItem.verificationStatus === 'claimed' || linkedItem.verificationStatus === 'returned')
                ) {
                    return res.status(409).json({
                        message: 'Another claim has already been verified for this item.'
                    });
                }
                if (memoryStore.hasVerifiedClaimForItem(existingClaim.itemId, existingClaim._id)) {
                    return res.status(409).json({
                        message: 'Another claim has already been verified for this item.'
                    });
                }
            }

            const claim = memoryStore.decideClaim(req.params.claimId, { status, adminNotes: cleanNotes });
            invalidatePublicItemsCache();

            let handoverSummary = null;
            let emailResult = { mode: 'in-app-only', sentCount: 0 };
            if (status === 'verified') {
                const provisioned = await provisionHandoverForVerifiedClaim({ claim, portalUrl });
                if (provisioned.handover) {
                    handoverSummary = {
                        _id: provisioned.handover._id,
                        status: provisioned.handover.status
                    };
                }
                emailResult = provisioned.emailResult;
            }

            return res.status(200).json({
                message: status === 'verified'
                    ? 'Claim verified! Private handover chat & 6-digit pickup PIN unlocked for both users.'
                    : `Claim marked as ${status}. Verification data preserved.`,
                claim,
                handover: handoverSummary,
                emailNotification: emailResult
            });
        }

        const existingClaim = await Claim.findById(req.params.claimId).lean();
        if (!existingClaim) {
            return res.status(404).json({ message: "Claim not found" });
        }
        if (existingClaim.status === 'verified') {
            return res.status(409).json({ message: 'This claim has already been verified.' });
        }
        if (status === 'verified') {
            const [linkedItem, otherVerified] = await Promise.all([
                Item.findById(existingClaim.itemId).select('verificationStatus').lean(),
                Claim.findOne({
                    itemId: existingClaim.itemId,
                    status: 'verified',
                    _id: { $ne: existingClaim._id }
                }).select('_id').lean()
            ]);
            if (
                otherVerified ||
                (linkedItem &&
                    (linkedItem.verificationStatus === 'claimed' || linkedItem.verificationStatus === 'returned'))
            ) {
                return res.status(409).json({
                    message: 'Another claim has already been verified for this item.'
                });
            }
        }

        const claim = await Claim.findByIdAndUpdate(
            req.params.claimId,
            { status, adminNotes: cleanNotes },
            { new: true }
        );
        invalidatePublicItemsCache();

        let handoverSummary = null;
        let emailResult = { mode: 'in-app-only', sentCount: 0 };

        if (status === 'verified') {
            await Item.findByIdAndUpdate(claim.itemId, {
                verificationStatus: 'claimed',
                isVisible: false
            });
            const provisioned = await provisionHandoverForVerifiedClaim({ claim, portalUrl });
            if (provisioned.handover) {
                handoverSummary = {
                    _id: String(provisioned.handover._id),
                    status: provisioned.handover.status
                };
            }
            emailResult = provisioned.emailResult;
        }

        res.status(200).json({
            message: status === 'verified'
                ? 'Claim verified! Private handover chat & 6-digit pickup PIN unlocked for both users.'
                : `Claim marked as ${status}. Verification data preserved.`,
            claim,
            handover: handoverSummary,
            emailNotification: emailResult
        });
    } catch (err) {
        console.error("DECIDE CLAIM ERROR:", err);
        res.status(500).json({ message: 'Failed to process claim decision.' });
    }
};