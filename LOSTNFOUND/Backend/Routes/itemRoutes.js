const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const multer = require('multer');
const { CloudinaryStorage } = require('multer-storage-cloudinary');
const cloudinary = require('../DB/cloudinary');
const verifyToken = require('../middleware/token');
const itemController = require('../controllers/itemcontroller');
const Claim = require('../models/claim');
const Handover = require('../models/handover');
const { syncMissingHandoversForUser } = require('../controllers/handovercontroller');
const { memoryStore, isDbConnected } = require('../DB/memoryStore');

// ==========================================
// 1. STORAGE FOR REPORTED ITEMS (Lost & Found)
// ==========================================
const allowedCategories = ['stationary', 'electronics', 'documents', 'accessories', 'other'];

const hasCloudinaryConfig = Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
    process.env.CLOUDINARY_API_KEY &&
    process.env.CLOUDINARY_API_SECRET
);

let dynamicStorage;
let claimProofStorage;

if (hasCloudinaryConfig) {
    dynamicStorage = new CloudinaryStorage({
        cloudinary: cloudinary,
        params: async (req, file) => {
            const type = req.path.includes('/lost') ? 'lost' : 'found';
            const requestedCategory = req.body.category;
            const categoryFolder = allowedCategories.includes(requestedCategory) ? requestedCategory : 'other';

            let folderPath = `LO$TKART/${type}/${categoryFolder}`;
            if (type === 'lost' && categoryFolder === 'other') {
                folderPath = 'LO$TKART/lost';
            }

            return {
                folder: folderPath,
                allowed_formats: ['jpeg', 'png', 'jpg', 'webp'],
                transformation: [{
                    width: 1200,
                    height: 1200,
                    crop: 'limit',
                    quality: 'auto'
                }]
            };
        }
    });

    claimProofStorage = new CloudinaryStorage({
        cloudinary: cloudinary,
        params: async (req, file) => {
            return {
                folder: 'LO$TKART/claims_proof',
                allowed_formats: ['jpeg', 'png', 'jpg', 'webp', 'pdf'],
                transformation: [{
                    width: 1600,
                    height: 1600,
                    crop: 'limit',
                    quality: 'auto'
                }]
            };
        }
    });
} else {
    console.log('[LostKart] Cloudinary credentials not set — using in-memory upload storage.');
    dynamicStorage = multer.memoryStorage();
    claimProofStorage = multer.memoryStorage();
}

const ALLOWED_ITEM_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const ALLOWED_PROOF_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'application/pdf']);

function createFileFilter(allowedMimes, errorMessage) {
    return (req, file, cb) => {
        const mime = String((file && file.mimetype) || '').toLowerCase().trim();
        if (allowedMimes.has(mime)) {
            return cb(null, true);
        }
        const err = new Error(errorMessage);
        err.status = 400;
        err.statusCode = 400;
        return cb(err);
    };
}

const uploadItem = multer({
    storage: dynamicStorage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: createFileFilter(
        ALLOWED_ITEM_MIMES,
        'Only JPG, PNG, and WebP photos are allowed.'
    )
});

const uploadClaimProof = multer({
    storage: claimProofStorage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: createFileFilter(
        ALLOWED_PROOF_MIMES,
        'Only JPG, PNG, WebP images or PDF files are allowed as ownership proof.'
    )
});

// ==========================================
// 3. ROUTES
// ==========================================

// GET Logged-in User's Reports & Claimed Items for Dashboard (/api/items/my-reports)
router.get('/my-reports', verifyToken, async (req, res) => {
    try {
        const userId = String(req.user.id || req.user._id || req.user.userId || '').trim();
        if (!userId) {
            return res.status(401).json({ message: "Invalid user session." });
        }

        // Self-heal any verified claims missing a Handover record before loading dashboard
        await syncMissingHandoversForUser(userId);

        if (!isDbConnected()) {
            return res.status(200).json(memoryStore.getUserDashboardRecords(userId));
        }

        const ItemModel = mongoose.models.Item || mongoose.models.item || Object.values(mongoose.models).find(
            m => m.modelName.toLowerCase().includes('item')
        );

        if (!ItemModel) {
            return res.status(500).json({ message: "Item model not found." });
        }

        const isValidObjId = mongoose.Types.ObjectId.isValid(userId);

        const [userItems, userClaims, userHandovers] = await Promise.all([
            isValidObjId
                ? ItemModel.find({ reportedBy: userId })
                      .select('itemName title name category status verificationStatus rejectionReason createdAt date')
                      .sort({ createdAt: -1 })
                      .lean()
                : [],
            isValidObjId
                ? Claim.find({ claimantId: userId })
                      .select('itemId status adminNotes createdAt')
                      .populate({
                          path: 'itemId',
                          select: 'itemName category location status verificationStatus createdAt'
                      })
                      .sort({ createdAt: -1 })
                      .lean()
                : [],
            isValidObjId
                ? Handover.find({
                      $or: [{ reporterId: userId }, { claimantId: userId }]
                  })
                      .select('_id claimId itemId reporterId claimantId status pinDisplay pinAttempts')
                      .lean()
                : []
        ]);

        const handoverByItemId = new Map();
        const handoverByClaimId = new Map();
        for (const h of userHandovers) {
            if (h.itemId) handoverByItemId.set(String(h.itemId), h);
            if (h.claimId) handoverByClaimId.set(String(h.claimId), h);
        }

        const reportedRecords = userItems.map(item => {
            const h = handoverByItemId.get(String(item._id));
            return {
                ...item,
                recordKind: 'item',
                handoverId: h ? String(h._id) : null,
                handoverStatus: h ? h.status : null
            };
        });

        const claimedRecords = userClaims.map(claim => {
            const linkedItem = claim.itemId && typeof claim.itemId === 'object' ? claim.itemId : null;
            const h = handoverByClaimId.get(String(claim._id));
            const claimStatus = String(claim.status || 'pending').toLowerCase();

            let verificationStatus = 'pending';
            if (
                (h && h.status === 'completed') ||
                (linkedItem && String(linkedItem.verificationStatus || '').toLowerCase() === 'returned')
            ) {
                verificationStatus = 'returned';
            } else if (claimStatus === 'verified') {
                verificationStatus = 'claimed';
            } else if (claimStatus === 'rejected') {
                verificationStatus = 'rejected';
            }

            const pinLocked = h && Number(h.pinAttempts || 0) >= 5;
            return {
                _id: claim._id,
                recordKind: 'claim',
                claimId: String(claim._id),
                itemId: linkedItem ? String(linkedItem._id) : String(claim.itemId || ''),
                itemName: (linkedItem && linkedItem.itemName) || 'Claimed Item',
                category: (linkedItem && linkedItem.category) || 'other',
                status: 'claimed',
                verificationStatus,
                rejectionReason: claimStatus === 'rejected' ? claim.adminNotes || '' : '',
                handoverId: h ? String(h._id) : null,
                handoverStatus: h ? h.status : null,
                pinCode:
                    h && h.status === 'active' && !pinLocked && String(h.claimantId) === userId
                        ? h.pinDisplay || ''
                        : null,
                createdAt: claim.createdAt
            };
        });

        const combined = [...reportedRecords, ...claimedRecords].sort(
            (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
        );

        res.status(200).json(combined);
    } catch (error) {
        console.error("Error fetching user dashboard reports:", error);
        res.status(500).json({ message: "Failed to load user reports." });
    }
});

// GET Shareable Open Graph preview page for an approved item (/api/items/share/:id)
if (itemController.renderItemSharePage) {
    router.get('/share/:id', itemController.renderItemSharePage);
}

// GET Public Items
if (itemController.getItems) {
    router.get('/', itemController.getItems);
}

// POST Found Item
if (itemController.reportFoundItem) {
    router.post('/found', verifyToken, uploadItem.single('image'), itemController.reportFoundItem);
}

// POST Lost Item
if (itemController.reportLostItem) {
    router.post('/lost', verifyToken, uploadItem.single('image'), itemController.reportLostItem);
}

// POST Claim Item -> Uses uploadClaimProof to route images into LO$TKART/claims_proof
router.post('/:id/claim', verifyToken, uploadClaimProof.single('proofImage'), (req, res, next) => {
    if (typeof itemController.claimItem === 'function') {
        return itemController.claimItem(req, res, next);
    }
    res.status(501).json({ message: "Claim handler not configured yet." });
});

module.exports = router;