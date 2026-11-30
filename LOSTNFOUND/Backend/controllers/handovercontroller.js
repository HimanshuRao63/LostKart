const mongoose = require('mongoose');
const Handover = require('../models/handover');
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
const { emitToUser } = require('../utils/handoverHub');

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

async function emitHandoverEventToParticipants(handover, eventType, extraBuilder) {
    const { item, reporter, claimant } = await resolveEntities(handover);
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

exports.provisionHandoverForVerifiedClaim = async ({ claim, portalUrl = '' }) => {
    if (!claim) return { handover: null, emailResult: { mode: 'in-app-only', sentCount: 0 } };

    let handover = null;
    if (!isDbConnected()) {
        handover = memoryStore.createOrGetHandoverForClaim(claim._id);
    } else {
        handover = await Handover.findOne({ claimId: claim._id });
        if (!handover) {
            const item = await Item.findById(claim.itemId).lean();
            if (item && item.reportedBy) {
                const pin = generateHandoverPin();
                const now = new Date();
                handover = await Handover.create({
                    claimId: claim._id,
                    itemId: item._id,
                    reporterId: item.reportedBy,
                    claimantId: claim.claimantId,
                    status: 'active',
                    pinHash: hashHandoverPin(pin),
                    pinDisplay: pin,
                    pinAttempts: 0,
                    pinGeneratedAt: now,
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
            }
        }
    }

    if (!handover) {
        return { handover: null, emailResult: { mode: 'in-app-only', sentCount: 0 } };
    }

    const { item, reporter, claimant } = await resolveEntities(handover);
    const emailResult = await sendHandoverVerifiedEmails({
        reporter,
        claimant,
        item,
        portalUrl
    });

    await emitHandoverEventToParticipants(handover, 'handover:created');

    return { handover, emailResult };
};

exports.listMyHandovers = async (req, res) => {
    try {
        const userId = String(req.user.id);
        let rawList = [];

        if (!isDbConnected()) {
            rawList = memoryStore.getHandoversForUser(userId);
        } else {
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
        const userId = String(req.user.id);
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
        const userId = String(req.user.id);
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

        await emitHandoverEventToParticipants(updatedHandover, 'message:new', (detail) => ({
            handoverId: String(updatedHandover._id),
            message: savedMessage,
            handover: detail
        }));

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
        const userId = String(req.user.id);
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
        const userId = String(req.user.id);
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

        await emitHandoverEventToParticipants(updatedHandover, 'contact:updated');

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
        const userId = String(req.user.id);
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

        await emitHandoverEventToParticipants(updatedHandover, 'handover:updated');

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
        const userId = String(req.user.id);
        const auth = await loadAuthorizedHandover(req.params.id, userId);
        if (auth.errorStatus) {
            return res.status(auth.errorStatus).json({ message: auth.errorMessage });
        }

        const { handover, viewerRole } = auth;
        if (viewerRole !== 'reporter') {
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

        await emitHandoverEventToParticipants(updatedHandover, 'handover:completed');

        const { item, reporter, claimant } = await resolveEntities(updatedHandover);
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
