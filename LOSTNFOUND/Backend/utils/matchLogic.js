const STOP_WORDS = new Set([
    'a', 'an', 'the', 'and', 'or', 'of', 'in', 'on', 'at', 'to', 'for', 'with',
    'by', 'from', 'near', 'around', 'inside', 'outside', 'behind', 'front', 'left',
    'my', 'your', 'our', 'its', 'this', 'that', 'these', 'those', 'was', 'were',
    'is', 'are', 'be', 'been', 'it', 'item', 'lost', 'found', 'reported', 'campus',
    'college', 'block', 'floor', 'room', 'hall', 'area', 'place', 'someone',
    'please', 'help', 'return', 'small', 'big', 'new', 'old', 'very', 'some'
]);

const COLOR_WORDS = new Set([
    'black', 'white', 'blue', 'navy', 'red', 'green', 'yellow', 'gold', 'golden',
    'silver', 'grey', 'gray', 'brown', 'pink', 'purple', 'violet', 'orange',
    'maroon', 'beige', 'transparent', 'clear', 'cyan', 'teal', 'cream'
]);

const HIDDEN_IMAGE_PLACEHOLDER =
    "data:image/svg+xml;charset=UTF-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%22400%22%20height%3D%22300%22%20viewBox%3D%220%200%20400%20300%22%3E%3Crect%20width%3D%22100%25%22%20height%3D%22100%25%22%20fill%3D%22%23001f3f%22%2F%3E%3Ccircle%20cx%3D%22200%22%20cy%3D%22115%22%20r%3D%2235%22%20fill%3D%22%23003366%22%2F%3E%3Cpath%20d%3D%22M185%20115%20Q200%2095%20215%20115%20Q200%20135%20185%20115%20Z%22%20fill%3D%22none%22%20stroke%3D%22%23ffcc00%22%20stroke-width%3D%223%22%2F%3E%3Cline%20x1%3D%22180%22%20y1%3D%22135%22%20x2%3D%22220%22%20y2%3D%2295%22%20stroke%3D%22%23ef4444%22%20stroke-width%3D%223%22%2F%3E%3Ctext%20x%3D%2250%25%22%20y%3D%22185%22%20dominant-baseline%3D%22middle%22%20text-anchor%3D%22middle%22%20fill%3D%22%23ffffff%22%20font-family%3D%22Arial%2C%20sans-serif%22%20font-size%3D%2218%22%20font-weight%3D%22bold%22%3EIMAGE%20HIDDEN%3C%2Ftext%3E%3Ctext%20x%3D%2250%25%22%20y%3D%22212%22%20dominant-baseline%3D%22middle%22%20text-anchor%3D%22middle%22%20fill%3D%22%2394a3b8%22%20font-family%3D%22Arial%2C%20sans-serif%22%20font-size%3D%2212%22%3EVerification%20Required%3C%2Ftext%3E%3C%2Fsvg%3E";

const MATCH_SCORE_THRESHOLD = 36;
const MAX_MATCHES_PER_ITEM = 3;

function normalizeCategory(raw) {
    const c = String(raw || 'other').trim().toLowerCase();
    if (c === 'stationery' || c === 'stationary') return 'stationary';
    if (c === 'electronic' || c === 'electronics') return 'electronics';
    if (c === 'document' || c === 'documents' || c === 'id' || c === 'cards') return 'documents';
    if (c === 'accessory' || c === 'accessories') return 'accessories';
    return c || 'other';
}

function formatCategoryLabel(raw) {
    const norm = normalizeCategory(raw);
    if (norm === 'stationary') return 'Stationery';
    return norm.charAt(0).toUpperCase() + norm.slice(1);
}

function tokenize(text, { keepShortCodes = false } = {}) {
    const cleaned = String(text || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .trim();
    if (!cleaned) return [];
    const tokens = [];
    for (const part of cleaned.split(/\s+/)) {
        if (!part) continue;
        if (STOP_WORDS.has(part)) continue;
        const isAlphanumericCode = keepShortCodes && /^[a-z]\d{1,3}$|^\d{1,3}[a-z]$/.test(part);
        if (part.length < 3 && !isAlphanumericCode) continue;
        tokens.push(part);
    }
    return [...new Set(tokens)];
}

function tokensLooselyMatch(a, b) {
    if (a === b) return true;
    if (a.length >= 4 && b.length >= 4) {
        if (a.startsWith(b) || b.startsWith(a)) return true;
        // Handle simple singular/plural or common stems (e.g., headphone/headphones, charger/chargers)
        const minPrefix = Math.min(a.length, b.length);
        if (minPrefix >= 5 && a.slice(0, minPrefix - 1) === b.slice(0, minPrefix - 1)) {
            return true;
        }
    }
    return false;
}

function extractColorTokens(item) {
    const explicit = tokenize(item && item.colour);
    const fromText = tokenize(`${(item && item.itemName) || ''} ${(item && item.description) || ''}`)
        .filter((t) => COLOR_WORDS.has(t));
    return [...new Set([...explicit, ...fromText])];
}

function getReporterId(item) {
    if (!item || !item.reportedBy) return '';
    if (typeof item.reportedBy === 'object') {
        return String(item.reportedBy._id || item.reportedBy.id || '');
    }
    return String(item.reportedBy);
}

function isReporterBlocked(item) {
    return Boolean(item && item.reportedBy && typeof item.reportedBy === 'object' && item.reportedBy.isBlocked);
}

function sanitizeMatchedItemPreview(item) {
    if (!item) return null;
    const hidePhoto = item.showImage === false || item.showImage === 'false';
    return {
        _id: String(item._id),
        status: item.status,
        itemName: item.itemName || 'Reported Item',
        category: item.category || 'other',
        location: item.location || 'Campus',
        colour: item.colour || '',
        date: item.date || item.createdAt || null,
        createdAt: item.createdAt || null,
        verificationStatus: item.verificationStatus || 'approved',
        showImage: !hidePhoto,
        imagePath: hidePhoto ? HIDDEN_IMAGE_PLACEHOLDER : (item.imagePath || HIDDEN_IMAGE_PLACEHOLDER)
    };
}

/**
 * Computes a deterministic match score between two opposite-status approved items.
 * Returns null if items are ineligible or below MATCH_SCORE_THRESHOLD.
 */
function scoreItemPair(itemA, itemB) {
    if (!itemA || !itemB) return null;
    if (String(itemA._id) === String(itemB._id)) return null;

    const statusA = String(itemA.status || '').toLowerCase();
    const statusB = String(itemB.status || '').toLowerCase();
    if (!((statusA === 'lost' && statusB === 'found') || (statusA === 'found' && statusB === 'lost'))) {
        return null;
    }

    if (
        itemA.verificationStatus !== 'approved' ||
        itemA.isVisible === false ||
        itemB.verificationStatus !== 'approved' ||
        itemB.isVisible === false
    ) {
        return null;
    }

    if (isReporterBlocked(itemA) || isReporterBlocked(itemB)) return null;

    const repA = getReporterId(itemA);
    const repB = getReporterId(itemB);
    if (!repA || !repB || repA === repB) return null;

    const catA = normalizeCategory(itemA.category);
    const catB = normalizeCategory(itemB.category);
    const sameCategory = catA === catB && catA !== 'other';
    const compatibleOther = catA === 'other' || catB === 'other';

    const kwA = tokenize(`${itemA.itemName || ''} ${itemA.description || ''}`);
    const kwB = tokenize(`${itemB.itemName || ''} ${itemB.description || ''}`);
    const sharedKeywords = [];
    for (const ta of kwA) {
        if (kwB.some((tb) => tokensLooselyMatch(ta, tb))) {
            sharedKeywords.push(ta);
        }
    }

    // Prevent unrelated categories (e.g., documents vs electronics) from matching on location/color alone
    if (!sameCategory && !compatibleOther && sharedKeywords.length < 2) {
        return null;
    }

    const locA = tokenize(itemA.location, { keepShortCodes: true });
    const locB = tokenize(itemB.location, { keepShortCodes: true });
    const sharedLocations = [];
    for (const la of locA) {
        if (locB.some((lb) => tokensLooselyMatch(la, lb))) {
            sharedLocations.push(la);
        }
    }

    const colA = extractColorTokens(itemA);
    const colB = extractColorTokens(itemB);
    const sharedColors = colA.filter((c) => colB.includes(c));

    let score = 0;
    const reasons = [];

    if (sameCategory) {
        score += 24;
        reasons.push(formatCategoryLabel(catA));
    }

    if (sharedKeywords.length > 0) {
        const kwPoints = Math.min(45, sharedKeywords.length * 18);
        score += kwPoints;
        reasons.push(sharedKeywords.length > 1 ? 'Matching keywords' : 'Similar item name');
    }

    if (sharedLocations.length > 0) {
        score += Math.min(20, 14 + (sharedLocations.length - 1) * 4);
        const locLabel = String(itemB.location || itemA.location || '').trim();
        reasons.push(locLabel ? `Near ${locLabel.slice(0, 32)}` : 'Same campus area');
    }

    if (sharedColors.length > 0) {
        score += 12;
        const colorName = sharedColors[0].charAt(0).toUpperCase() + sharedColors[0].slice(1);
        reasons.push(`${colorName} colour`);
    }

    // Require at least one concrete signal beyond category alone
    if (sharedKeywords.length === 0 && sharedLocations.length === 0 && sharedColors.length === 0) {
        return null;
    }

    // Mild recency boost (max +8) so timely matches rank first without creating false positives
    const dateA = new Date(itemA.date || itemA.createdAt || Date.now()).getTime();
    const dateB = new Date(itemB.date || itemB.createdAt || Date.now()).getTime();
    if (Number.isFinite(dateA) && Number.isFinite(dateB)) {
        const daysApart = Math.abs(dateA - dateB) / (1000 * 60 * 60 * 24);
        if (daysApart <= 14) {
            score += 8;
        } else if (daysApart <= 30) {
            score += 4;
        }
    }

    if (score < MATCH_SCORE_THRESHOLD) return null;

    return {
        score: Math.min(100, score),
        reasons: reasons.slice(0, 3)
    };
}

function findTopMatchesForItem(targetItem, candidateItems, maxMatches = MAX_MATCHES_PER_ITEM) {
    if (!targetItem || !Array.isArray(candidateItems) || candidateItems.length === 0) {
        return [];
    }
    const matches = [];
    for (const candidate of candidateItems) {
        const scored = scoreItemPair(targetItem, candidate);
        if (scored) {
            matches.push({
                candidate,
                score: scored.score,
                reasons: scored.reasons
            });
        }
    }
    matches.sort((a, b) => b.score - a.score);
    return matches.slice(0, maxMatches);
}

function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function buildMatchAlertEmailPayload({ recipientName, sourceItemName, matchedItem, reasons = [], portalUrl = '' }) {
    const safeName = escapeHtml(recipientName || 'Student');
    const safeSource = escapeHtml(sourceItemName || 'your reported item');
    const matchedTitle = (matchedItem && matchedItem.itemName) || 'Reported Item';
    const matchedStatus = matchedItem && matchedItem.status === 'lost' ? 'Lost' : 'Found';
    const matchedLocation = (matchedItem && matchedItem.location) || 'Campus';
    const safeMatchedTitle = escapeHtml(matchedTitle);
    const safeLocation = escapeHtml(matchedLocation);
    const reasonLine = reasons.length ? reasons.join(' · ') : 'Similar item details';
    const safeReasonLine = escapeHtml(reasonLine);

    const base = String(portalUrl || '').replace(/\/+$/, '');
    const dashboardLink = base ? `${base}/homepage/dashboard/dashboard.html` : '/homepage/dashboard/dashboard.html';
    const itemLink =
        matchedItem && matchedItem._id && base
            ? `${base}/Inventory/inventory.html?item=${encodeURIComponent(String(matchedItem._id))}`
            : dashboardLink;

    const subject = `Possible ${matchedStatus} Match on LO$TKART: ${matchedTitle}`;
    const text = [
        `Hi ${recipientName || 'Student'},`,
        '',
        `A newly approved ${matchedStatus.toLowerCase()} listing on LO$TKART may match your report "${sourceItemName || 'Reported Item'}":`,
        `• Item: ${matchedTitle}`,
        `• Location: ${matchedLocation}`,
        `• Why it matched: ${reasonLine}`,
        '',
        `Review and claim it here: ${itemLink}`,
        `Or open your Dashboard: ${dashboardLink}`,
        '',
        '— LO$TKART Campus Lost & Found'
    ].join('\n');

    const html = `
<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;">
  <h2 style="margin:0 0 12px;color:#001f3f;font-size:20px;">Possible Match Found on LO$TKART</h2>
  <p style="margin:0 0 14px;font-size:14px;line-height:1.6;">Hi ${safeName},</p>
  <p style="margin:0 0 16px;font-size:14px;line-height:1.6;">
    A newly approved <strong>${matchedStatus.toLowerCase()}</strong> report may match your listing <strong>${safeSource}</strong>.
  </p>
  <div style="padding:14px 16px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;margin-bottom:18px;">
    <div style="font-size:16px;font-weight:700;color:#001f3f;margin-bottom:6px;">${safeMatchedTitle}</div>
    <div style="font-size:13px;color:#475569;margin-bottom:4px;">Location: ${safeLocation}</div>
    <div style="font-size:13px;color:#475569;">Matched on: ${safeReasonLine}</div>
  </div>
  <a href="${escapeHtml(itemLink)}" style="display:inline-block;padding:11px 18px;background:#001f3f;color:#ffcc00;text-decoration:none;border-radius:8px;font-weight:700;font-size:14px;">View Item &amp; Claim</a>
  <p style="margin:16px 0 0;font-size:12px;color:#64748b;">
    If this isn't your item, you can dismiss the alert anytime from your <a href="${escapeHtml(dashboardLink)}" style="color:#155a9f;">LO$TKART Dashboard</a>.
  </p>
</div>`.trim();

    return { subject, text, html };
}

module.exports = {
    MATCH_SCORE_THRESHOLD,
    MAX_MATCHES_PER_ITEM,
    HIDDEN_IMAGE_PLACEHOLDER,
    normalizeCategory,
    formatCategoryLabel,
    tokenize,
    scoreItemPair,
    findTopMatchesForItem,
    sanitizeMatchedItemPreview,
    buildMatchAlertEmailPayload
};
