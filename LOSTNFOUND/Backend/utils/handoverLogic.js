const crypto = require('crypto');

const MAX_PIN_ATTEMPTS = 5;
const MAX_MESSAGE_LENGTH = 1000;

function generateHandoverPin() {
    return String(crypto.randomInt(100000, 1000000));
}

function hashHandoverPin(pin) {
    return crypto.createHash('sha256').update(String(pin).trim()).digest('hex');
}

function verifyHandoverPinAttempt({ storedHash, attempts = 0, status = 'active', candidatePin }) {
    if (status !== 'active') {
        return {
            ok: false,
            reason: 'already_completed',
            remainingAttempts: 0,
            message: 'This handover has already been completed.'
        };
    }

    const currentAttempts = Math.max(0, Number(attempts) || 0);
    if (!storedHash || currentAttempts >= MAX_PIN_ATTEMPTS) {
        return {
            ok: false,
            reason: 'locked',
            remainingAttempts: 0,
            message: 'Too many incorrect PIN attempts. Ask the claimant to regenerate a new 6-digit PIN.'
        };
    }

    const cleanPin = typeof candidatePin === 'string' || typeof candidatePin === 'number'
        ? String(candidatePin).replace(/\s+/g, '')
        : '';

    if (!/^\d{6}$/.test(cleanPin)) {
        return {
            ok: false,
            reason: 'invalid_format',
            remainingAttempts: Math.max(0, MAX_PIN_ATTEMPTS - currentAttempts),
            message: 'Please enter a valid 6-digit numeric handover PIN.'
        };
    }

    const candidateHash = hashHandoverPin(cleanPin);
    const storedBuf = Buffer.from(String(storedHash), 'hex');
    const candidateBuf = Buffer.from(candidateHash, 'hex');

    if (storedBuf.length !== candidateBuf.length || !crypto.timingSafeEqual(storedBuf, candidateBuf)) {
        const nextAttempts = currentAttempts + 1;
        const remaining = Math.max(0, MAX_PIN_ATTEMPTS - nextAttempts);
        return {
            ok: false,
            reason: remaining === 0 ? 'locked' : 'mismatch',
            remainingAttempts: remaining,
            message:
                remaining === 0
                    ? 'Incorrect PIN. PIN locked after 5 failed attempts — ask the claimant to regenerate a new code.'
                    : `Incorrect PIN. ${remaining} ${remaining === 1 ? 'attempt' : 'attempts'} remaining.`
        };
    }

    return {
        ok: true,
        reason: 'verified',
        remainingAttempts: MAX_PIN_ATTEMPTS - currentAttempts,
        message: 'Handover PIN verified.'
    };
}

function getParticipantRole(handover, userId) {
    if (!handover || !userId) return null;
    const uid = String(userId);
    const reporterId = handover.reporterId && (handover.reporterId._id || handover.reporterId);
    const claimantId = handover.claimantId && (handover.claimantId._id || handover.claimantId);

    if (claimantId && String(claimantId) === uid) return 'claimant';
    if (reporterId && String(reporterId) === uid) return 'reporter';
    return null;
}

function sanitizePhoneDigits(phone) {
    if (!phone) return '';
    return String(phone).replace(/[^\d]/g, '');
}

function buildSafeContactLinks({ phone, email }) {
    const cleanPhone = typeof phone === 'string' || typeof phone === 'number'
        ? String(phone).trim()
        : '';
    const digits = sanitizePhoneDigits(cleanPhone);
    const cleanEmail = typeof email === 'string' ? email.trim() : '';
    const isValidEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail);

    const telHref = digits.length >= 7 ? `tel:${cleanPhone.startsWith('+') ? '+' : ''}${digits}` : '';
    const waDigits = digits.length === 10 ? `91${digits}` : digits;
    const whatsappHref = digits.length >= 7 ? `https://wa.me/${waDigits}` : '';
    const mailtoHref = isValidEmail ? `mailto:${encodeURIComponent(cleanEmail)}` : '';

    return {
        phone: cleanPhone,
        email: isValidEmail ? cleanEmail : '',
        telHref,
        whatsappHref,
        mailtoHref
    };
}

function buildContactView({ handover, viewerRole, reporterUser, claimantUser }) {
    const isActive = handover && handover.status === 'active';
    const isReporter = viewerRole === 'reporter';

    const myShared = Boolean(
        isActive && (isReporter ? handover.reporterSharedContact : handover.claimantSharedContact)
    );
    const counterpartyShared = Boolean(
        isActive && (isReporter ? handover.claimantSharedContact : handover.reporterSharedContact)
    );
    const counterpartyUser = isReporter ? claimantUser : reporterUser;

    let counterpartyContact = null;
    if (isActive && counterpartyShared && counterpartyUser) {
        const links = buildSafeContactLinks({
            phone: counterpartyUser.phone || counterpartyUser.mobile || '',
            email: counterpartyUser.email || ''
        });
        counterpartyContact = {
            name: counterpartyUser.name || 'Campus User',
            rollNo: counterpartyUser.rollNo || counterpartyUser.rollno || '',
            ...links
        };
    }

    return {
        myShared,
        counterpartyShared,
        counterpartyContact
    };
}

function validateChatMessage(rawBody) {
    if (typeof rawBody !== 'string') {
        return { ok: false, body: '', message: 'Message text is required.' };
    }
    const trimmed = rawBody.trim();
    if (!trimmed) {
        return { ok: false, body: '', message: 'Message cannot be empty.' };
    }
    if (trimmed.length > MAX_MESSAGE_LENGTH) {
        return {
            ok: false,
            body: '',
            message: `Message is too long (maximum ${MAX_MESSAGE_LENGTH} characters).`
        };
    }
    return { ok: true, body: trimmed, message: '' };
}

function computeUnreadCount(messages, viewerId, lastReadAt) {
    if (!Array.isArray(messages) || messages.length === 0) return 0;
    const uid = String(viewerId || '');
    const cutoff = lastReadAt ? new Date(lastReadAt).getTime() : 0;

    return messages.reduce((count, msg) => {
        const createdMs = msg && msg.createdAt ? new Date(msg.createdAt).getTime() : 0;
        if (createdMs <= cutoff) return count;
        const senderId = msg.senderId ? String(msg.senderId._id || msg.senderId) : '';
        if (senderId && senderId === uid) return count;
        return count + 1;
    }, 0);
}

function mergeMessagesById(existingList = [], incomingList = []) {
    const byId = new Map();
    const fallback = [];

    for (const msg of [...existingList, ...incomingList]) {
        if (!msg) continue;
        const id = msg._id || msg.id;
        if (id) {
            byId.set(String(id), msg);
        } else {
            fallback.push(msg);
        }
    }

    const merged = [...byId.values(), ...fallback];
    merged.sort((a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime());
    return merged;
}

function escapeEmailHtml(value) {
    return String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function buildHandoverEmailPayload({
    recipientRole,
    recipientUser,
    counterpartyName,
    itemName,
    itemLocation,
    portalUrl = ''
}) {
    const safeItem = itemName || 'Reported Item';
    const safeLocation = itemLocation || 'Campus';
    const recipientName = (recipientUser && recipientUser.name) || 'Student';
    const otherName = counterpartyName || (recipientRole === 'claimant' ? 'the item reporter' : 'the verified claimant');
    const dashboardUrl = portalUrl
        ? `${String(portalUrl).replace(/\/+$/, '')}/homepage/dashboard/dashboard.html#handovers`
        : '';

    const roleInstruction =
        recipientRole === 'claimant'
            ? 'Open your LostKart Dashboard to message the finder, optionally share your contact details, and view your private 6-digit pickup PIN. Share the PIN only when you have your item in hand.'
            : 'Open your LostKart Dashboard to message the verified owner, optionally share your contact details, and enter their 6-digit pickup PIN at handover to mark the item returned.';

    const subject =
        recipientRole === 'claimant'
            ? `LO$TKART: Your claim for "${safeItem}" was verified`
            : `LO$TKART: Verified owner ready for pickup of "${safeItem}"`;

    const textLines = [
        `Hi ${recipientName},`,
        '',
        `An admin has verified the ownership claim for "${safeItem}" (${safeLocation}).`,
        `You can now coordinate pickup privately with ${otherName} inside LostKart.`,
        '',
        roleInstruction,
        dashboardUrl ? `\nOpen Handovers: ${dashboardUrl}` : '',
        '',
        '— LO$TKART Campus Lost & Found'
    ].filter(Boolean);

    const html = `
        <div style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; color: #0b1f3a; max-width: 560px; margin: 0 auto; padding: 24px; border: 1px solid #dbe4ef; border-radius: 12px;">
            <h2 style="margin: 0 0 12px; color: #001f3f;">Claim Verified — Coordinate Handover</h2>
            <p style="margin: 0 0 12px; line-height: 1.55;">Hi ${escapeEmailHtml(recipientName)},</p>
            <p style="margin: 0 0 12px; line-height: 1.55;">
                An admin has verified the ownership claim for <strong>${escapeEmailHtml(safeItem)}</strong> (${escapeEmailHtml(safeLocation)}).
                A private handover chat with <strong>${escapeEmailHtml(otherName)}</strong> is now unlocked in your LostKart Dashboard.
            </p>
            <p style="margin: 0 0 18px; line-height: 1.55; color: #334155;">${escapeEmailHtml(roleInstruction)}</p>
            ${
                dashboardUrl
                    ? `<p style="margin: 0 0 18px;"><a href="${escapeEmailHtml(dashboardUrl)}" style="display: inline-block; background: #001f3f; color: #ffcc00; text-decoration: none; font-weight: 700; padding: 10px 18px; border-radius: 8px;">Open Handover Workspace</a></p>`
                    : ''
            }
            <p style="margin: 0; font-size: 12px; color: #64748b;">For your safety, phone numbers and emails stay private unless you opt in inside the handover chat.</p>
        </div>
    `.trim();

    return {
        subject,
        text: textLines.join('\n'),
        html
    };
}

module.exports = {
    MAX_PIN_ATTEMPTS,
    MAX_MESSAGE_LENGTH,
    generateHandoverPin,
    hashHandoverPin,
    verifyHandoverPinAttempt,
    getParticipantRole,
    buildSafeContactLinks,
    buildContactView,
    validateChatMessage,
    computeUnreadCount,
    mergeMessagesById,
    buildHandoverEmailPayload
};
