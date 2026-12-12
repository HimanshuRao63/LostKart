const Item = require('../models/item');
const User = require('../models/user'); // Required for populate to resolve
const Claim = require('../models/claim');
const { memoryStore, isDbConnected, resolveUploadedFileUrl } = require('../DB/memoryStore');

// Fast 15-second in-memory cache for GET /api/items (invalidated immediately on any mutation)
const PUBLIC_ITEMS_CACHE_TTL_MS = 15000;
let publicItemsCache = { data: null, expiresAt: 0 };

function invalidatePublicItemsCache() {
    publicItemsCache = { data: null, expiresAt: 0 };
}

function optimizeCloudinaryImageUrl(url) {
    if (!url || typeof url !== 'string') return url;
    const trimmed = url.trim();
    if (!/^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\//i.test(trimmed)) {
        return trimmed;
    }
    // Avoid duplicating transformations if already present
    if (/\/image\/upload\/[^/]*f_auto/i.test(trimmed)) {
        return trimmed;
    }
    return trimmed.replace('/image/upload/', '/image/upload/f_auto,q_auto:good,w_720,c_limit/');
}

const ALLOWED_CATEGORIES = new Set(['stationary', 'electronics', 'documents', 'accessories', 'other']);

function normalizeOptionalString(val, maxLen) {
    if (val === undefined || val === null) return '';
    if (typeof val !== 'string') return null;
    return val.trim().slice(0, maxLen);
}

const reportFoundItem = async (req, res) => {
    try {
        const { itemName, location, category, description, secretIdentifier } = req.body || {};
        const cleanLocation = normalizeOptionalString(location, 160);
        const cleanItemName = normalizeOptionalString(itemName, 120);
        const cleanDesc = normalizeOptionalString(description, 1500);
        const cleanSecret = normalizeOptionalString(secretIdentifier, 300);
        const rawCategory = category === undefined || category === null || category === ''
            ? 'other'
            : (typeof category === 'string' ? category.trim().toLowerCase() : null);

        if (
            cleanLocation === null ||
            cleanItemName === null ||
            cleanDesc === null ||
            cleanSecret === null ||
            rawCategory === null
        ) {
            return res.status(400).json({ message: 'Invalid field format in found item report.' });
        }

        if (!cleanLocation) {
            return res.status(400).json({ message: 'Location where the item was found is required.' });
        }

        if (!ALLOWED_CATEGORIES.has(rawCategory)) {
            return res.status(400).json({ message: 'Invalid item category.' });
        }

        const imagePath = resolveUploadedFileUrl(req.file);
        const fallbackName = rawCategory === 'stationary'
            ? 'Stationery'
            : rawCategory.charAt(0).toUpperCase() + rawCategory.slice(1);

        const itemPayload = {
            status: 'found',
            itemName: cleanItemName || fallbackName,
            location: cleanLocation,
            category: rawCategory,
            description: cleanDesc,
            imagePath,
            secretIdentifier: cleanSecret,
            reportedBy: req.user ? req.user.id : null,
            verificationStatus: 'pending',
            isVisible: false
        };

        if (!isDbConnected()) {
            const newItem = memoryStore.createItem(itemPayload);
            return res.status(201).json({
                message: 'Found item reported successfully. Sent to admin for verification.',
                item: newItem
            });
        }

        const newItem = new Item(itemPayload);
        await newItem.save();
        console.log(`[REPORT FOUND] New item created with ID: ${newItem._id} (Status: pending)`);
        res.status(201).json({
            message: 'Found item reported successfully. Sent to admin for verification.',
            item: newItem
        });
    } catch (error) {
        console.error("SAVE ERROR (FOUND):", error);
        res.status(500).json({ message: 'Server Error while saving item' });
    }
};

const reportLostItem = async (req, res) => {
    try {
        const { itemName, colour, location, time, date, description, secretIdentifier, category } = req.body || {};
        const cleanLocation = normalizeOptionalString(location, 160);
        const cleanItemName = normalizeOptionalString(itemName, 120);
        const cleanColour = normalizeOptionalString(colour, 60);
        const cleanTime = normalizeOptionalString(time, 40);
        const cleanDate = normalizeOptionalString(date, 40);
        const cleanDesc = normalizeOptionalString(description, 1500);
        const cleanSecret = normalizeOptionalString(secretIdentifier, 300);
        const rawCategory = category === undefined || category === null || category === ''
            ? 'other'
            : (typeof category === 'string' ? category.trim().toLowerCase() : null);

        if (
            cleanLocation === null ||
            cleanItemName === null ||
            cleanColour === null ||
            cleanTime === null ||
            cleanDate === null ||
            cleanDesc === null ||
            cleanSecret === null ||
            rawCategory === null
        ) {
            return res.status(400).json({ message: 'Invalid field format in lost item report.' });
        }

        if (!cleanLocation) {
            return res.status(400).json({ message: 'Location where the item was lost is required.' });
        }

        if (!ALLOWED_CATEGORIES.has(rawCategory)) {
            return res.status(400).json({ message: 'Invalid item category.' });
        }

        const imagePath = resolveUploadedFileUrl(req.file);

        const itemPayload = {
            status: 'lost',
            itemName: cleanItemName || 'Lost Item',
            colour: cleanColour || undefined,
            location: cleanLocation,
            time: cleanTime || undefined,
            date: cleanDate || undefined,
            category: rawCategory,
            description: cleanDesc,
            secretIdentifier: cleanSecret,
            imagePath,
            reportedBy: req.user ? req.user.id : null,
            verificationStatus: 'pending',
            isVisible: false
        };

        if (!isDbConnected()) {
            const newItem = memoryStore.createItem(itemPayload);
            return res.status(201).json({
                message: 'Lost item reported. It will appear in inventory after admin verification.',
                item: newItem
            });
        }

        const newItem = new Item(itemPayload);

        await newItem.save();
        console.log(`[REPORT LOST] New item created with ID: ${newItem._id} (Status: pending)`);
        res.status(201).json({
            message: 'Lost item reported. It will appear in inventory after admin verification.',
            item: newItem
        });
    } catch (error) {
        console.error("SAVE ERROR (LOST):", error);
        res.status(500).json({ message: 'Server Error while saving item' });
    }
};

// Public Inventory: ONLY approved, visible items
// If serving frontend statically via Express or relative path:
// Built-in offline SVG placeholder (Navy & Gold LO$TKART theme, no external network needed)
// Built-in offline SVG placeholder
const DEFAULT_PLACEHOLDER = "data:image/svg+xml;charset=UTF-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%22400%22%20height%3D%22300%22%20viewBox%3D%220%200%20400%20300%22%3E%3Crect%20width%3D%22100%25%22%20height%3D%22100%25%22%20fill%3D%22%23001f3f%22%2F%3E%3Ccircle%20cx%3D%22200%22%20cy%3D%22115%22%20r%3D%2235%22%20fill%3D%22%23003366%22%2F%3E%3Cpath%20d%3D%22M185%20115%20Q200%2095%20215%20115%20Q200%20135%20185%20115%20Z%22%20fill%3D%22none%22%20stroke%3D%22%23ffcc00%22%20stroke-width%3D%223%22%2F%3E%3Cline%20x1%3D%22180%22%20y1%3D%22135%22%20x2%3D%22220%22%20y2%3D%2295%22%20stroke%3D%22%23ef4444%22%20stroke-width%3D%223%22%2F%3E%3Ctext%20x%3D%2250%25%22%20y%3D%22185%22%20dominant-baseline%3D%22middle%22%20text-anchor%3D%22middle%22%20fill%3D%22%23ffffff%22%20font-family%3D%22Arial%2C%20sans-serif%22%20font-size%3D%2218%22%20font-weight%3D%22bold%22%3EIMAGE%20HIDDEN%3C%2Ftext%3E%3Ctext%20x%3D%2250%25%22%20y%3D%22212%22%20dominant-baseline%3D%22middle%22%20text-anchor%3D%22middle%22%20fill%3D%22%2394a3b8%22%20font-family%3D%22Arial%2C%20sans-serif%22%20font-size%3D%2212%22%3EVerification%20Required%3C%2Ftext%3E%3C%2Fsvg%3E";

const getItems = async (req, res) => {
    try {
        res.setHeader('Cache-Control', 'public, max-age=15, stale-while-revalidate=60');

        const now = Date.now();
        if (publicItemsCache.data && publicItemsCache.expiresAt > now) {
            return res.status(200).json(publicItemsCache.data);
        }

        if (!isDbConnected()) {
            const processedItems = memoryStore.getPublicItems(DEFAULT_PLACEHOLDER);
            publicItemsCache = { data: processedItems, expiresAt: now + PUBLIC_ITEMS_CACHE_TTL_MS };
            return res.status(200).json(processedItems);
        }
        // .lean() is essential: allows rewriting object properties before sending JSON
        const items = await Item.find({
            verificationStatus: 'approved',
            isVisible: true
        })
            .select('-secretIdentifier -rejectionReason -__v')   // ✅ HIDE FROM PUBLIC
            .populate({
                path: 'reportedBy',
                select: 'name isBlocked'                     // ✅ NO email
            })
            .sort({ createdAt: -1 })
            .lean();

        const processedItems = items
            .filter(item => !item.reportedBy || !item.reportedBy.isBlocked)
            .map(item => {
                // If showImage is false, replace real Cloudinary image with the SVG placeholder
                if (item.showImage === false || item.showImage === 'false') {
                    item.imagePath = DEFAULT_PLACEHOLDER;
                } else if (item.imagePath) {
                    item.imagePath = optimizeCloudinaryImageUrl(item.imagePath);
                }
                return item;
            });

        publicItemsCache = { data: processedItems, expiresAt: now + PUBLIC_ITEMS_CACHE_TTL_MS };
        res.status(200).json(processedItems);
    } catch (error) {
        console.error('Error in getItems:', error);
        res.status(500).json({ error: 'Failed to retrieve inventory items' });
    }
};

const claimItem = async (req, res) => {
    try {
        const { brand, uniqueMarks, distinctiveFeature, contentInside, additionalInfo } = req.body || {};
        const proofImageUrl = resolveUploadedFileUrl(req.file) || '';
        const itemId = String(req.params.id || '').trim();
        const claimantId = String(req.user.id || '').trim();

        const cleanBrand = normalizeOptionalString(brand, 120);
        const cleanMarks = normalizeOptionalString(uniqueMarks, 600);
        const cleanFeature = normalizeOptionalString(distinctiveFeature, 600);
        const cleanContents = normalizeOptionalString(contentInside, 600);
        const cleanAdditional = normalizeOptionalString(additionalInfo, 800);

        if (
            cleanBrand === null ||
            cleanMarks === null ||
            cleanFeature === null ||
            cleanContents === null ||
            cleanAdditional === null
        ) {
            return res.status(400).json({ message: 'Invalid field format in claim submission.' });
        }

        if (!cleanMarks || !cleanFeature) {
            return res.status(400).json({
                message: 'Please provide both unique marks and distinctive features.'
            });
        }

        const claimPayload = {
            itemId,
            claimantId,
            brand: cleanBrand,
            uniqueMarks: cleanMarks,
            distinctiveFeature: cleanFeature,
            contentInside: cleanContents,
            additionalInfo: cleanAdditional,
            proofImageUrl,
            status: 'pending'
        };

        const validateClaimTarget = (targetItem) => {
            if (!targetItem) {
                return { status: 404, message: 'Item not found.' };
            }
            if (targetItem.status !== 'found') {
                return { status: 400, message: 'Only approved Found items can be claimed.' };
            }
            if (targetItem.verificationStatus !== 'approved' || targetItem.isVisible === false) {
                return { status: 400, message: 'This item is no longer available for claiming.' };
            }
            if (targetItem.reportedBy && String(targetItem.reportedBy) === claimantId) {
                return { status: 400, message: 'You cannot submit a claim for an item you reported.' };
            }
            return null;
        };

        if (!isDbConnected()) {
            const targetItem = memoryStore.findItemById(itemId);
            const targetErr = validateClaimTarget(targetItem);
            if (targetErr) {
                return res.status(targetErr.status).json({ message: targetErr.message });
            }
            const existingPending = memoryStore.findPendingClaimByUserAndItem(itemId, claimantId);
            if (existingPending) {
                return res.status(409).json({
                    message: 'You already have a pending claim under review for this item.'
                });
            }
            const newClaim = memoryStore.createClaim(claimPayload);
            return res.status(201).json({
                message: 'Claim submitted successfully with proof. Awaiting admin verification.',
                claim: newClaim
            });
        }

        const mongoose = require('mongoose');
        if (!mongoose.Types.ObjectId.isValid(itemId)) {
            return res.status(400).json({ message: 'Invalid item ID.' });
        }

        const targetItem = await Item.findById(itemId)
            .select('_id status verificationStatus isVisible reportedBy')
            .lean();
        const targetErr = validateClaimTarget(targetItem);
        if (targetErr) {
            return res.status(targetErr.status).json({ message: targetErr.message });
        }

        const existingPending = await Claim.findOne({
            itemId,
            claimantId,
            status: 'pending'
        }).select('_id').lean();
        if (existingPending) {
            return res.status(409).json({
                message: 'You already have a pending claim under review for this item.'
            });
        }

        const newClaim = new Claim(claimPayload);

        await newClaim.save();
        res.status(201).json({
            message: 'Claim submitted successfully with proof. Awaiting admin verification.',
            claim: newClaim
        });
    } catch (error) {
        console.error('Claim submission error:', error);
        res.status(500).json({ message: 'Failed to submit claim verification request.' });
    }
};

function escapeHtmlAttr(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

const renderItemSharePage = async (req, res) => {
    try {
        const rawId = String(req.params.id || '').trim();
        if (!/^[a-zA-Z0-9_-]{1,64}$/.test(rawId)) {
            return res.redirect('/Inventory/inventory.html');
        }

        let item = null;
        if (!isDbConnected()) {
            const candidate = memoryStore.findItemById(rawId);
            if (candidate && candidate.verificationStatus === 'approved' && candidate.isVisible !== false) {
                const reporter = candidate.reportedBy ? memoryStore.findUserById(candidate.reportedBy) : null;
                if (!reporter || !reporter.isBlocked) {
                    item = candidate;
                }
            }
        } else {
            const mongoose = require('mongoose');
            if (mongoose.Types.ObjectId.isValid(rawId)) {
                const candidate = await Item.findOne({
                    _id: rawId,
                    verificationStatus: 'approved',
                    isVisible: true
                })
                    .select('itemName category location status colour showImage imagePath reportedBy')
                    .populate({ path: 'reportedBy', select: 'isBlocked' })
                    .lean();
                if (candidate && (!candidate.reportedBy || !candidate.reportedBy.isBlocked)) {
                    item = candidate;
                }
            }
        }

        const targetUrl = `/Inventory/inventory.html?item=${encodeURIComponent(rawId)}`;
        if (!item) {
            return res.redirect('/Inventory/inventory.html');
        }

        const itemName = String(item.itemName || item.category || 'Reported Item').trim();
        const statusLabel = item.status === 'lost' ? 'Lost' : 'Found';
        const locationLabel = item.location ? ` near ${item.location}` : '';
        const title = `${statusLabel} on LO$TKART: ${itemName}`;
        const description = `${statusLabel} item${locationLabel}. Tap to view details or claim on LO$TKART.`;

        const canShowPhoto =
            item.showImage !== false &&
            item.showImage !== 'false' &&
            typeof item.imagePath === 'string' &&
            /^https?:\/\//i.test(item.imagePath.trim());

        const ogImageTags = canShowPhoto
            ? `    <meta property="og:image" content="${escapeHtmlAttr(item.imagePath.trim())}">\n    <meta name="twitter:image" content="${escapeHtmlAttr(item.imagePath.trim())}">\n    <meta name="twitter:card" content="summary_large_image">`
            : '    <meta name="twitter:card" content="summary">';

        const safeTitle = escapeHtmlAttr(title);
        const safeDesc = escapeHtmlAttr(description);
        const safeTarget = escapeHtmlAttr(targetUrl);

        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=300');
        return res.status(200).send(`<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${safeTitle}</title>
    <meta property="og:type" content="website">
    <meta property="og:site_name" content="LO$TKART">
    <meta property="og:title" content="${safeTitle}">
    <meta property="og:description" content="${safeDesc}">
${ogImageTags}
    <meta http-equiv="refresh" content="0; url=${safeTarget}">
</head>
<body>
    <p>Opening item on LO$TKART... <a href="${safeTarget}">Continue</a></p>
    <script>window.location.replace(${JSON.stringify(targetUrl)});</script>
</body>
</html>`);
    } catch (error) {
        console.error('Error rendering item share page:', error);
        return res.redirect('/Inventory/inventory.html');
    }
};

module.exports = {
    reportFoundItem,
    reportLostItem,
    getItems,
    claimItem,
    renderItemSharePage,
    invalidatePublicItemsCache,
    optimizeCloudinaryImageUrl
};