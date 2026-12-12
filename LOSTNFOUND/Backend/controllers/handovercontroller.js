const mongoose = require('mongoose');
const Handover = require('../models/handover');
const Claim = require('../models/claim');
const Item = require('../models/item');
const User = require('../models/user');
const { memoryStore, isDbConnected } = require('../DB/memoryStore');
const {
    MAX_PIN_ATTEMPTS,
    generateHandoverPin,
    hashHandoverPin,
    verifyHandoverPinAttempt,
    getParticipantRole,
    buildContactView,
    validateChatMessage,
    computeUnreadCount
} = require('../utils/handoverLogic');
const { sendHandoverVerifiedEmails } = require('../utils/handoverEmail');
const { emitToUser, registerSseClient, removeSseClient } = require('../utils/handoverHub');
const { invalidatePublicItemsCache } = require('./itemcontroller');

function getAuthUserId(reqUser) {
    if (!reqUser) return '';
    return String(reqUser.id || reqUser._id || reqUser.userId || '').trim();
}

function resolveItemReporterId(item) {
    if (!item || typeof item !== 'object') return null;
    const raw =
        item.reportedBy ||
        item.user ||
        item.userId ||
        item.postedBy ||
        item.createdBy ||
        null;
    return raw ? (raw._id || raw) : null;
}

async function resolveEntities(handover) {
    if (!handover) return { item: null, reporter: null, claimant: null };

    if (!isDbConnected()) {
        return {
            item: memoryStore.findItemById(handover.itemId),
            reporter: memoryStore.getSafeUserById(handover.reporterId),
            claimant: memoryStore.getSafeUserById(handover.claimantId)
        };
    }

    const itemId = handover.itemId && (handover.itemId._id || handover.itemId);
    const reporterId = handover.reporterId && (handover.reporterId._id || handover.reporterId);
    const claimantId = handover.claimantId && (handover.claimantId._id || handover.claimantId);

    const [item, reporter, claimant] = await Promise.all([
        itemId ? Item.findById(itemId).select('itemName category location imagePath status verificationStatus createdAt').lean() : null,
        reporterId ? User.findById(reporterId).select('name email phone mobile rollNo rollno course').lean() : null,
        claimantId ? User.findById(claimantId).select('name email phone mobile rollNo rollno course').lean() : null
    ]);

    return { item, reporter, claimant };
}

function serializeMessage(msg) {
    return {
        _id: String(msg._id),
        senderId: msg.senderId ? String(msg.senderId._id || msg.senderId) : null,
        senderRole: msg.senderRole,
        senderName: msg.senderName || 'System',
        body: msg.body,
        createdAt: msg.createdAt
    };
}

function buildHandoverSummaryForViewer({ handover, viewerId, viewerRole, item, reporter, claimant }) {
    const isReporter = viewerRole === 'reporter';
    const counterparty = isReporter ? claimant : reporter;
    const lastReadAt = isReporter ? handover.reporterLastReadAt : handover.claimantLastReadAt;
    const messages = Array.isArray(handover.messages) ? handover.messages : [];
    const lastMsg = messages.length > 0 ? messages[messages.length - 1] : null;
    const unreadCount = computeUnreadCount(messages, viewerId, lastReadAt);

    return {
        _id: String(handover._id),
        claimId: String(handover.claimId),
        itemId: String(handover.itemId && (handover.itemId._id || handover.itemId)),
        status: handover.status,
        viewerRole,
        counterparty: {
            name: (counterparty && counterparty.name) || 'Campus Member',
            roleLabel: isReporter ? 'Verified Owner' : 'Item Reporter'
        },
        item: item
            ? {
                  _id: String(item._id),
                  itemName: item.itemName || 'Reported Item',
                  category: item.category || 'other',
                  location: item.location || 'Campus',
                  imagePath: item.imagePath || '',
                  status: item.status || 'found',
                  verificationStatus: item.verificationStatus || 'claimed'
              }
            : {
                  _id: String(handover.itemId),
                  itemName: 'Verified Item',
                  category: 'other',
                  location: 'Campus',
                  imagePath: '',
                  status: 'found',
                  verificationStatus: handover.status === 'completed' ? 'returned' : 'claimed'
              },
        unreadCount,
        lastMessage: lastMsg ? serializeMessage(lastMsg) : null,
        completedAt: handover.completedAt || null,
        updatedAt: handover.updatedAt || handover.createdAt
    };
}

function buildHandoverDetailForViewer({ handover, viewerId, viewerRole, item, reporter, claimant }) {
    const summary = buildHandoverSummaryForViewer({
        handover,
        viewerId,
        viewerRole,
        item,
        reporter,
        claimant
    });

    const contact = buildContactView({
        handover,
        viewerRole,
        reporterUser: reporter,
        claimantUser: claimant
    });

    const pinAttempts = Number(handover.pinAttempts || 0);
    const pinLocked = handover.status === 'active' && pinAttempts >= MAX_PIN_ATTEMPTS;

    const pinState = {
        isLocked: pinLocked,
        attemptsUsed: pinAttempts,
        remainingAttempts: Math.max(0, MAX_PIN_ATTEMPTS - pinAttempts),
        generatedAt: handover.pinGeneratedAt || handover.createdAt,
        // Strictly scope raw 6-digit PIN to the verified claimant while active
        code: viewerRole === 'claimant' && handover.status === 'active' && !pinLocked ? handover.pinDisplay || '' : null
    };

    return {
        ...summary,
        contact,
        pin: pinState,
        messages: (handover.messages || []).map(serializeMessage)
    };
}

async function emitHandoverEventToParticipants(handover, eventType, extraBuilder, resolvedEntities = null) {
    const { item, reporter, claimant } = resolvedEntities || (await resolveEntities(handover));
    const reporterId = String(handover.reporterId._id || handover.reporterId);
    const claimantId = String(handover.claimantId._id || handover.claimantId);

    const repDetail = buildHandoverDetailForViewer({
        handover,
        viewerId: reporterId,
        viewerRole: 'reporter',
        item,
        reporter,
        claimant
    });
    emitToUser(reporterId, eventType, extraBuilder ? extraBuilder(repDetail, 'reporter') : { handover: repDetail });

    if (claimantId !== reporterId) {
        const claimDetail = buildHandoverDetailForViewer({
            handover,
            viewerId: claimantId,
            viewerRole: 'claimant',
            item,
            reporter,
            claimant
        });
        emitToUser(claimantId, eventType, extraBuilder ? extraBuilder(claimDetail, 'claimant') : { handover: claimDetail });
    }
}

exports.streamHandovers = (req, res) => {
    const userId = getAuthUserId(req.user);
    if (!userId) {
        return res.status(401).json({ message: 'Invalid session.' });
    }

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');

    if (req.socket) {
        if (typeof req.socket.setTimeout === 'function') req.socket.setTimeout(0);
        if (typeof req.socket.setNoDelay === 'function') req.socket.setNoDelay(true);
        if (typeof req.socket.setKeepAlive === 'function') req.socket.setKeepAlive(true);
    }
    if (typeof res.flushHeaders === 'function') {
        res.flushHeaders();
    }

    registerSseClient(userId, res);

    const cleanup = () => {
        removeSseClient(userId, res);
    };
    req.on('close', cleanup);
    req.on('aborted', cleanup);
    res.on('close', cleanup);
};

async function loadAuthorizedHandover(handoverId, userId) {
    if (!handoverId) return { errorStatus: 400, errorMessage: 'Invalid handover ID.' };

    let handover = null;
    if (!isDbConnected()) {
        handover = memoryStore.getHandoverById(handoverId);
    } else {
        if (!mongoose.Types.ObjectId.isValid(handoverId)) {
            return { errorStatus: 404, errorMessage: 'Handover not found.' };
        }
        handover = await Handover.findById(handoverId);
    }

    if (!handover) {
        return { errorStatus: 404, errorMessage: 'Handover session not found.' };
    }

    const viewerRole = getParticipantRole(handover, userId);
    if (!viewerRole) {
        return { errorStatus: 403, errorMessage: 'Access denied. Only the item reporter and verified claimant can access this handover.' };
    }

    return { handover, viewerRole };
}

async function ensureHandoverDocumentForVerifiedClaim(claim) {
    if (!claim || claim.status !== 'verified') return null;

    if (!isDbConnected()) {
        return memoryStore.createOrGetHandoverForClaim(claim._id);
    }

    let handover = await Handover.findOne({ claimId: claim._id });
    if (handover) return handover;

    const itemId = claim.itemId && (claim.itemId._id || claim.itemId);
    const claimantId = claim.claimantId && (claim.claimantId._id || claim.claimantId);
    if (!itemId || !claimantId) return null;

    const item = await Item.findById(itemId).lean();
    if (!item) return null;

    const reporterId = resolveItemReporterId(item);
    if (!reporterId) {
        console.warn(`[HANDOVER] Cannot provision handover for claim ${claim._id}: item ${item._id} has no reporter ID.`);
        return null;
    }

    const pin = generateHandoverPin();
    const now = new Date();
    const isAlreadyReturned = String(item.verificationStatus || '').toLowerCase() === 'returned';

    try {
        handover = await Handover.create({
            claimId: claim._id,
            itemId: item._id,
            reporterId,
            claimantId,
            status: isAlreadyReturned ? 'completed' : 'active',
            pinHash: isAlreadyReturned ? '' : hashHandoverPin(pin),
            pinDisplay: isAlreadyReturned ? '' : pin,
            pinAttempts: 0,
            pinGeneratedAt: now,
            completedAt: isAlreadyReturned ? now : null,
            messages: [
                {
                    senderId: null,
                    senderRole: 'system',
                    senderName: 'LO$TKART',
                    body: `Claim verified by admin for "${item.itemName || 'this item'}". Coordinate your campus pickup here, optionally unlock contact info, and confirm handover with the 6-digit pickup PIN.`,
                    createdAt: now
                }
            ]
        });
        return handover;
    } catch (err) {
        // Handle race condition where duplicate unique claimId was created concurrently
        if (err && err.code === 11000) {
            return Handover.findOne({ claimId: claim._id });
        }
        throw err;
    }
}

async function syncMissingHandoversForUser(userId) {
    if (!userId) return;

    if (!isDbConnected()) {
        const allClaims = memoryStore.getClaims();
        for (const c of allClaims) {
            if (c.status !== 'verified') continue;
            const cClaimantId = c.claimantId && String(c.claimantId._id || c.claimantId);
            const cReporterId = c.itemId && c.itemId.reportedBy && String(c.itemId.reportedBy._id || c.itemId.reportedBy);
            if (cClaimantId === userId || cReporterId === userId) {
                memoryStore.createOrGetHandoverForClaim(c._id);
            }
        }
        return;
    }

    if (!mongoose.Types.ObjectId.isValid(userId)) return;

    try {
        // Find all verified claims where user is claimant OR reported the item
        const userItems = await Item.find({
            $or: [
                { reportedBy: userId },
                { user: userId },
                { userId: userId },
                { postedBy: userId },
                { createdBy: userId }
            ]
        })
            .select('_id')
            .lean();
        const userItemIds = userItems.map((i) => i._id);

        const verifiedClaims = await Claim.find({
            status: 'verified',
            $or: [
                { claimantId: userId },
                ...(userItemIds.length > 0 ? [{ itemId: { $in: userItemIds } }] : [])
            ]
        }).lean();

        if (verifiedClaims.length === 0) return;

        const claimIds = verifiedClaims.map((c) => c._id);
        const existing = await Handover.find({ claimId: { $in: claimIds } })
            .select('claimId')
            .lean();
        const existingSet = new Set(existing.map((h) => String(h.claimId)));

        for (const claim of verifiedClaims) {
            if (!existingSet.has(String(claim._id))) {
                await ensureHandoverDocumentForVerifiedClaim(claim);
            }
        }
    } catch (err) {
        console.warn('[HANDOVER] Auto-sync warning:', err.message);
    }
}

exports.ensureHandoverDocumentForVerifiedClaim = ensureHandoverDocumentForVerifiedClaim;
exports.syncMissingHandoversForUser = syncMissingHandoversForUser;

exports.provisionHandoverForVerifiedClaim = async ({ claim, portalUrl = '' }) => {
    if (!claim) return { handover: null, emailResult: { mode: 'in-app-only', sentCount: 0 } };

    const handover = await ensureHandoverDocumentForVerifiedClaim(claim);
    if (!handover) {
        return { handover: null, emailResult: { mode: 'in-app-only', sentCount: 0 } };
    }

    let resolved = null;
    let emailResult = { mode: 'in-app-only', sentCount: 0 };
    try {
        resolved = await resolveEntities(handover);
        const { item, reporter, claimant } = resolved;
        emailResult = await sendHandoverVerifiedEmails({
            reporter,
            claimant,
            item,
            portalUrl
        });
    } catch (err) {
        console.warn('[HANDOVER] Email notification skipped due to error:', err.message);
    }

    try {
        await emitHandoverEventToParticipants(handover, 'handover:created', null, resolved);
    } catch (err) {
        console.warn('[HANDOVER] Realtime emit warning:', err.message);
    }

    return { handover, emailResult };
};

exports.listMyHandovers = async (req, res) => {
    try {
        const userId = getAuthUserId(req.user);
        if (!userId) {
            return res.status(401).json({ message: 'Invalid session.' });
        }

        // Self-heal: auto-provision any verified claims missing a Handover record
        await syncMissingHandoversForUser(userId);

        let rawList = [];

        if (!isDbConnected()) {
            rawList = memoryStore.getHandoversForUser(userId);
        } else {
            if (!mongoose.Types.ObjectId.isValid(userId)) {
                return res.status(200).json({ handovers: [], activeCount: 0, totalUnread: 0 });
            }
            rawList = await Handover.find({
                $or: [{ reporterId: userId }, { claimantId: userId }]
            })
                .sort({ updatedAt: -1 })
                .lean();
        }

        const summaries = await Promise.all(
            rawList.map(async (handover) => {
                const viewerRole = getParticipantRole(handover, userId);
                const { item, reporter, claimant } = await resolveEntities(handover);
                return buildHandoverSummaryForViewer({
                    handover,
                    viewerId: userId,
                    viewerRole,
                    item,
                    reporter,
                    claimant
                });
            })
        );

        const activeCount = summaries.filter((h) => h.status === 'active').length;
        const totalUnread = summaries.reduce((sum, h) => sum + (h.unreadCount || 0), 0);

        return res.status(200).json({
            handovers: summaries,
            activeCount,
            totalUnread
        });
    } catch (err) {
        console.error('LIST HANDOVERS ERROR:', err);
        return res.status(500).json({ message: 'Failed to load verified handovers.' });
    }
};

exports.getHandoverDetail = async (req, res) => {
    try {
        const userId = getAuthUserId(req.user);
        const auth = await loadAuthorizedHandover(req.params.id, userId);
        if (auth.errorStatus) {
            return res.status(auth.errorStatus).json({ message: auth.errorMessage });
        }

        const { handover, viewerRole } = auth;
        const { item, reporter, claimant } = await resolveEntities(handover);
        const detail = buildHandoverDetailForViewer({
            handover,
            viewerId: userId,
            viewerRole,
            item,
            reporter,
            claimant
        });

        return res.status(200).json({ handover: detail });
    } catch (err) {
        console.error('GET HANDOVER DETAIL ERROR:', err);
        return res.status(500).json({ message: 'Failed to load handover details.' });
    }
};

exports.sendMessage = async (req, res) => {
    try {
        const userId = getAuthUserId(req.user);
        const auth = await loadAuthorizedHandover(req.params.id, userId);
        if (auth.errorStatus) {
            return res.status(auth.errorStatus).json({ message: auth.errorMessage });
        }

        const { handover, viewerRole } = auth;
        if (handover.status !== 'active') {
            return res.status(400).json({ message: 'This handover is already completed. The chat is read-only.' });
        }

        const check = validateChatMessage(req.body && req.body.body);
        if (!check.ok) {
            return res.status(400).json({ message: check.message });
        }

        const { item, reporter, claimant } = await resolveEntities(handover);
        const senderUser = viewerRole === 'reporter' ? reporter : claimant;
        const senderName = (senderUser && senderUser.name) || 'Student';

        let savedMessage;
        let updatedHandover;

        if (!isDbConnected()) {
            const resObj = memoryStore.addHandoverMessage(handover._id, {
                senderId: userId,
                senderRole: viewerRole,
                senderName,
                body: check.body
            });
            updatedHandover = resObj.handover;
            savedMessage = serializeMessage(resObj.message);
        } else {
            const now = new Date();
            handover.messages.push({
                senderId: userId,
                senderRole: viewerRole,
                senderName,
                body: check.body,
                createdAt: now
            });
            if (viewerRole === 'reporter') handover.reporterLastReadAt = now;
            if (viewerRole === 'claimant') handover.claimantLastReadAt = now;
            handover.updatedAt = now;
            await handover.save();
            updatedHandover = handover;
            savedMessage = serializeMessage(handover.messages[handover.messages.length - 1]);
        }

        const clientTempId =
            req.body && typeof req.body.clientTempId === 'string'
                ? req.body.clientTempId.trim().slice(0, 64)
                : '';

        if (clientTempId) {
            savedMessage = { ...savedMessage, clientTempId };
        }

        const resolvedEntities = { item, reporter, claimant };

        await emitHandoverEventToParticipants(
            updatedHandover,
            'message:new',
            (detail) => ({
                handoverId: String(updatedHandover._id),
                message: savedMessage,
                handover: detail
            }),
            resolvedEntities
        );

        const viewerDetail = buildHandoverDetailForViewer({
            handover: updatedHandover,
            viewerId: userId,
            viewerRole,
            item,
            reporter,
            claimant
        });

        return res.status(201).json({
            message: savedMessage,
            handover: viewerDetail
        });
    } catch (err) {
        console.error('SEND HANDOVER MESSAGE ERROR:', err);
        return res.status(500).json({ message: 'Failed to send message.' });
    }
};

exports.markRead = async (req, res) => {
    try {
        const userId = getAuthUserId(req.user);
        const auth = await loadAuthorizedHandover(req.params.id, userId);
        if (auth.errorStatus) {
            return res.status(auth.errorStatus).json({ message: auth.errorMessage });
        }

        const { handover, viewerRole } = auth;
        if (!isDbConnected()) {
            memoryStore.markHandoverRead(handover._id, viewerRole);
        } else {
            const now = new Date();
            if (viewerRole === 'reporter') handover.reporterLastReadAt = now;
            if (viewerRole === 'claimant') handover.claimantLastReadAt = now;
            await handover.save();
        }

        return res.status(200).json({ ok: true });
    } catch (err) {
        console.error('MARK READ ERROR:', err);
        return res.status(500).json({ message: 'Failed to update read status.' });
    }
};

exports.toggleContactShare = async (req, res) => {
    try {
        const userId = getAuthUserId(req.user);
        const auth = await loadAuthorizedHandover(req.params.id, userId);
        if (auth.errorStatus) {
            return res.status(auth.errorStatus).json({ message: auth.errorMessage });
        }

        const { handover, viewerRole } = auth;
        if (handover.status !== 'active') {
            return res.status(400).json({ message: 'Contact sharing is closed for completed handovers.' });
        }

        const shared = Boolean(req.body && req.body.shared);
        const { item, reporter, claimant } = await resolveEntities(handover);
        const actor = viewerRole === 'reporter' ? reporter : claimant;
        const actorName = (actor && actor.name) || 'Participant';

        const noticeText = shared
            ? `${actorName} unlocked their phone & email for pickup coordination.`
            : `${actorName} hid their contact details again.`;

        let updatedHandover;
        if (!isDbConnected()) {
            memoryStore.setHandoverContactShare(handover._id, viewerRole, shared);
            const msgRes = memoryStore.addHandoverMessage(handover._id, {
                senderId: null,
                senderRole: 'system',
                senderName: 'LO$TKART',
                body: noticeText
            });
            updatedHandover = msgRes.handover;
        } else {
            const now = new Date();
            if (viewerRole === 'reporter') {
                handover.reporterSharedContact = shared;
                handover.reporterSharedAt = shared ? now : null;
            } else {
                handover.claimantSharedContact = shared;
                handover.claimantSharedAt = shared ? now : null;
            }
            handover.messages.push({
                senderId: null,
                senderRole: 'system',
                senderName: 'LO$TKART',
                body: noticeText,
                createdAt: now
            });
            handover.updatedAt = now;
            await handover.save();
            updatedHandover = handover;
        }

        await emitHandoverEventToParticipants(updatedHandover, 'contact:updated', null, { item, reporter, claimant });

        const detail = buildHandoverDetailForViewer({
            handover: updatedHandover,
            viewerId: userId,
            viewerRole,
            item,
            reporter,
            claimant
        });

        return res.status(200).json({
            message: shared ? 'Your contact details are now visible to the other party.' : 'Your contact details are now private again.',
            handover: detail
        });
    } catch (err) {
        console.error('TOGGLE CONTACT SHARE ERROR:', err);
        return res.status(500).json({ message: 'Failed to update contact sharing preference.' });
    }
};

exports.regeneratePin = async (req, res) => {
    try {
        const userId = getAuthUserId(req.user);
        const auth = await loadAuthorizedHandover(req.params.id, userId);
        if (auth.errorStatus) {
            return res.status(auth.errorStatus).json({ message: auth.errorMessage });
        }

        const { handover, viewerRole } = auth;
        if (viewerRole !== 'claimant') {
            return res.status(403).json({ message: 'Only the verified claimant can regenerate the 6-digit pickup PIN.' });
        }
        if (handover.status !== 'active') {
            return res.status(400).json({ message: 'Handover is already completed.' });
        }

        const { item, reporter, claimant } = await resolveEntities(handover);
        let updatedHandover;

        if (!isDbConnected()) {
            const regen = memoryStore.regenerateHandoverPin(handover._id);
            const msgRes = memoryStore.addHandoverMessage(handover._id, {
                senderId: null,
                senderRole: 'system',
                senderName: 'LO$TKART',
                body: 'The verified owner generated a fresh 6-digit handover PIN.'
            });
            updatedHandover = (msgRes && msgRes.handover) || (regen && regen.handover);
        } else {
            const now = new Date();
            const pin = generateHandoverPin();
            handover.pinHash = hashHandoverPin(pin);
            handover.pinDisplay = pin;
            handover.pinAttempts = 0;
            handover.pinGeneratedAt = now;
            handover.messages.push({
                senderId: null,
                senderRole: 'system',
                senderName: 'LO$TKART',
                body: 'The verified owner generated a fresh 6-digit handover PIN.',
                createdAt: now
            });
            handover.updatedAt = now;
            await handover.save();
            updatedHandover = handover;
        }

        await emitHandoverEventToParticipants(updatedHandover, 'handover:updated', null, { item, reporter, claimant });

        const detail = buildHandoverDetailForViewer({
            handover: updatedHandover,
            viewerId: userId,
            viewerRole,
            item,
            reporter,
            claimant
        });

        return res.status(200).json({
            message: 'New 6-digit handover PIN generated.',
            handover: detail
        });
    } catch (err) {
        console.error('REGENERATE PIN ERROR:', err);
        return res.status(500).json({ message: 'Failed to regenerate handover PIN.' });
    }
};

exports.verifyPin = async (req, res) => {
    try {
        const userId = getAuthUserId(req.user);
        const auth = await loadAuthorizedHandover(req.params.id, userId);
        if (auth.errorStatus) {
            return res.status(auth.errorStatus).json({ message: auth.errorMessage });
        }

        const { handover, viewerRole } = auth;
        const isSelfTestHandover =
            String(handover.reporterId && (handover.reporterId._id || handover.reporterId)) ===
            String(handover.claimantId && (handover.claimantId._id || handover.claimantId));
        if (viewerRole !== 'reporter' && !isSelfTestHandover) {
            return res.status(403).json({ message: 'Only the item reporter can submit the pickup PIN to confirm handover.' });
        }

        const candidatePin = req.body && req.body.pin;
        const result = verifyHandoverPinAttempt({
            storedHash: handover.pinHash,
            attempts: handover.pinAttempts || 0,
            status: handover.status,
            candidatePin
        });

        if (!result.ok) {
            if (result.reason === 'mismatch' || (result.reason === 'locked' && (handover.pinAttempts || 0) < MAX_PIN_ATTEMPTS)) {
                if (!isDbConnected()) {
                    memoryStore.recordHandoverPinFailure(handover._id);
                } else {
                    handover.pinAttempts = (handover.pinAttempts || 0) + 1;
                    handover.updatedAt = new Date();
                    await handover.save();
                }
            }
            return res.status(400).json({
                message: result.message,
                reason: result.reason,
                remainingAttempts: result.remainingAttempts
            });
        }

        let updatedHandover;
        if (!isDbConnected()) {
            memoryStore.completeHandover(handover._id, userId);
            const msgRes = memoryStore.addHandoverMessage(handover._id, {
                senderId: null,
                senderRole: 'system',
                senderName: 'LO$TKART',
                body: 'Pickup PIN verified! Handover confirmed and item marked as Returned. Contact sharing has been closed automatically.'
            });
            updatedHandover = msgRes.handover;
        } else {
            const now = new Date();
            handover.status = 'completed';
            handover.completedAt = now;
            handover.completedBy = userId;
            handover.pinDisplay = '';
            handover.pinHash = '';
            handover.reporterSharedContact = false;
            handover.claimantSharedContact = false;
            handover.messages.push({
                senderId: null,
                senderRole: 'system',
                senderName: 'LO$TKART',
                body: 'Pickup PIN verified! Handover confirmed and item marked as Returned. Contact sharing has been closed automatically.',
                createdAt: now
            });
            handover.updatedAt = now;
            await handover.save();

            await Item.findByIdAndUpdate(handover.itemId, {
                verificationStatus: 'returned',
                isVisible: false
            });
            updatedHandover = handover;
        }

        invalidatePublicItemsCache();

        const resolvedEntities = await resolveEntities(updatedHandover);
        await emitHandoverEventToParticipants(updatedHandover, 'handover:completed', null, resolvedEntities);

        const { item, reporter, claimant } = resolvedEntities;
        const detail = buildHandoverDetailForViewer({
            handover: updatedHandover,
            viewerId: userId,
            viewerRole,
            item,
            reporter,
            claimant
        });

        return res.status(200).json({
            message: 'Handover confirmed! Item is now marked as Returned.',
            handover: detail
        });
    } catch (err) {
        console.error('VERIFY HANDOVER PIN ERROR:', err);
        return res.status(500).json({ message: 'Failed to verify handover PIN.' });
    }
};
