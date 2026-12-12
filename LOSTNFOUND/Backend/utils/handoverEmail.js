const { buildHandoverEmailPayload } = require('./handoverLogic');
const { buildMatchAlertEmailPayload } = require('./matchLogic');

async function sendSingleResendEmail({ to, subject, text, html }) {
    if (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM || !to) {
        return { sent: false, reason: 'unconfigured' };
    }
    try {
        const resp = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                from: process.env.EMAIL_FROM,
                to: [to],
                subject,
                text,
                html
            })
        });
        return { sent: resp.ok, status: resp.status };
    } catch (err) {
        console.warn('[LostKart] Email delivery skipped:', err.message);
        return { sent: false, reason: 'network_error' };
    }
}

async function sendHandoverVerifiedEmails({ reporter, claimant, item, portalUrl = '' }) {
    if (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM) {
        return { mode: 'in-app-only', sentCount: 0 };
    }

    const itemName = (item && item.itemName) || 'Reported Item';
    const itemLocation = (item && item.location) || 'Campus';

    const tasks = [];
    if (claimant && claimant.email) {
        const payload = buildHandoverEmailPayload({
            recipientRole: 'claimant',
            recipientUser: claimant,
            counterpartyName: reporter && reporter.name,
            itemName,
            itemLocation,
            portalUrl
        });
        tasks.push(sendSingleResendEmail({ to: claimant.email, ...payload }));
    }

    if (reporter && reporter.email && (!claimant || String(reporter._id) !== String(claimant._id))) {
        const payload = buildHandoverEmailPayload({
            recipientRole: 'reporter',
            recipientUser: reporter,
            counterpartyName: claimant && claimant.name,
            itemName,
            itemLocation,
            portalUrl
        });
        tasks.push(sendSingleResendEmail({ to: reporter.email, ...payload }));
    }

    const results = await Promise.all(tasks);
    const sentCount = results.filter((r) => r && r.sent).length;
    return {
        mode: sentCount > 0 ? 'email' : 'in-app-only',
        sentCount
    };
}

async function sendMatchAlertEmail({ recipient, sourceItem, matchedItem, reasons = [], portalUrl = '' }) {
    if (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM || !recipient || !recipient.email) {
        return { sent: false, mode: 'in-app-only' };
    }
    const payload = buildMatchAlertEmailPayload({
        recipientName: recipient.name,
        sourceItemName: sourceItem && sourceItem.itemName,
        matchedItem,
        reasons,
        portalUrl
    });
    const result = await sendSingleResendEmail({ to: recipient.email, ...payload });
    return { sent: Boolean(result && result.sent), mode: result && result.sent ? 'email' : 'in-app-only' };
}

module.exports = {
    sendHandoverVerifiedEmails,
    sendMatchAlertEmail
};
