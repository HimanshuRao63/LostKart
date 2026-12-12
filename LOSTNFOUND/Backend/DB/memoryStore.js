const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const {
    generateHandoverPin,
    hashHandoverPin
} = require('../utils/handoverLogic');
const { sanitizeMatchedItemPreview } = require('../utils/matchLogic');

function generateObjectId() {
    return crypto.randomBytes(12).toString('hex');
}

function isDbConnected() {
    return mongoose.connection.readyState === 1;
}

function resolveUploadedFileUrl(file) {
    if (!file) return null;
    if (file.path) return file.path;
    if (file.buffer) {
        const mime = file.mimetype || 'image/jpeg';
        return `data:${mime};base64,${file.buffer.toString('base64')}`;
    }
    return null;
}

function escapeXml(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

function makeSeedSvg(label, accent = '#ffcc00') {
    const safeLabel = escapeXml(label);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300"><rect width="100%" height="100%" fill="#001f3f"/><rect x="24" y="24" width="352" height="252" rx="16" fill="#0b2d52" stroke="${accent}" stroke-width="2" stroke-opacity="0.45"/><text x="50%" y="48%" dominant-baseline="middle" text-anchor="middle" fill="#ffffff" font-family="Arial, sans-serif" font-size="22" font-weight="bold">${safeLabel}</text><text x="50%" y="62%" dominant-baseline="middle" text-anchor="middle" fill="${accent}" font-family="Arial, sans-serif" font-size="13">LO$TKART Campus Listing</text></svg>`;
    return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function createMemoryStore({ seed = true } = {}) {
    const users = [];
    const items = [];
    const claims = [];
    const handovers = [];
    const matchAlerts = [];

    if (seed) {
        const now = new Date();
        const studentId = '670000000000000000000001';
        const adminId = '670000000000000000000002';
        const secondStudentId = '670000000000000000000003';

        users.push(
            {
                _id: studentId,
                name: 'Aarav Sharma',
                rollNo: 'DU2024CS01',
                rollno: 'DU2024CS01',
                phone: '9876543210',
                mobile: '9876543210',
                email: 'student@lostkart.in',
                course: 'B.Sc. Computer Science',
                password: bcrypt.hashSync('Student@123', 10),
                role: 'user',
                isBlocked: false,
                blockReason: '',
                createdAt: now,
                updatedAt: now
            },
            {
                _id: adminId,
                name: 'Campus Admin',
                rollNo: 'ADMIN001',
                rollno: 'ADMIN001',
                phone: '9000000001',
                mobile: '9000000001',
                email: 'admin@lostkart.in',
                course: 'Administration',
                password: bcrypt.hashSync('Admin@123', 10),
                role: 'admin',
                isBlocked: false,
                blockReason: '',
                createdAt: now,
                updatedAt: now
            },
            {
                _id: secondStudentId,
                name: 'Priya Verma',
                rollNo: 'DU2024EC08',
                rollno: 'DU2024EC08',
                phone: '9811223344',
                mobile: '9811223344',
                email: 'priya@lostkart.in',
                course: 'B.Sc. Electronics',
                password: bcrypt.hashSync('Priya@123', 10),
                role: 'user',
                isBlocked: false,
                blockReason: '',
                createdAt: now,
                updatedAt: now
            }
        );

        items.push(
            {
                _id: '671000000000000000000001',
                status: 'found',
                itemName: 'Sony WH-1000XM4 Headphones',
                location: 'Central Library, 2nd Floor',
                category: 'electronics',
                colour: 'Black',
                description: 'Black over-ear wireless headphones left near the quiet study desks.',
                imagePath: makeSeedSvg('Wireless Headphones', '#38bdf8'),
                verificationStatus: 'approved',
                showImage: true,
                isVisible: true,
                rejectionReason: '',
                secretIdentifier: 'Small scratch on left hinge',
                reportedBy: studentId,
                createdAt: new Date(now.getTime() - 1000 * 60 * 60 * 5),
                updatedAt: now
            },
            {
                _id: '671000000000000000000002',
                status: 'lost',
                itemName: 'College ID Card & Lanyard',
                location: 'Science Block Cafeteria',
                category: 'documents',
                colour: 'Navy Blue',
                description: 'University student ID card in a transparent holder with a blue lanyard.',
                imagePath: makeSeedSvg('Student ID Card', '#ffcc00'),
                verificationStatus: 'approved',
                showImage: true,
                isVisible: true,
                rejectionReason: '',
                secretIdentifier: 'Sticker on back of sleeve',
                reportedBy: studentId,
                createdAt: new Date(now.getTime() - 1000 * 60 * 60 * 14),
                updatedAt: now
            },
            {
                _id: '671000000000000000000003',
                status: 'found',
                itemName: 'Casio fx-991EX Scientific Calculator',
                location: 'Lecture Hall 4B',
                category: 'stationary',
                colour: 'Black & Silver',
                description: 'Found on the third row bench after the morning mathematics lecture.',
                imagePath: makeSeedSvg('Scientific Calculator', '#34d399'),
                verificationStatus: 'approved',
                showImage: true,
                isVisible: true,
                rejectionReason: '',
                secretIdentifier: 'Initials written inside slide cover',
                reportedBy: adminId,
                createdAt: new Date(now.getTime() - 1000 * 60 * 60 * 24),
                updatedAt: now
            },
            {
                _id: '671000000000000000000004',
                status: 'found',
                itemName: 'Leather Keychain with Bike Key',
                location: 'Main Gate Parking Stand',
                category: 'accessories',
                colour: 'Brown',
                description: 'Brown leather strap keychain with two silver keys.',
                imagePath: makeSeedSvg('Keychain & Keys', '#f59e0b'),
                verificationStatus: 'approved',
                showImage: true,
                isVisible: true,
                rejectionReason: '',
                secretIdentifier: 'Key tag number 14',
                reportedBy: secondStudentId,
                createdAt: new Date(now.getTime() - 1000 * 60 * 60 * 36),
                updatedAt: now
            },
            {
                _id: '671000000000000000000005',
                status: 'found',
                itemName: 'Blue Insulated Water Bottle',
                location: 'Sports Complex Bleachers',
                category: 'other',
                colour: 'Royal Blue',
                description: 'Stainless steel bottle found after evening basketball practice.',
                imagePath: makeSeedSvg('Water Bottle', '#60a5fa'),
                verificationStatus: 'pending',
                showImage: true,
                isVisible: false,
                rejectionReason: '',
                secretIdentifier: 'Small dent on bottom rim',
                reportedBy: studentId,
                createdAt: new Date(now.getTime() - 1000 * 60 * 30),
                updatedAt: now
            }
        );
    }

    function sanitizeUser(user) {
        if (!user) return null;
        const {
            password,
            resetCodeHash,
            resetCodeExpires,
            resetCodeAttempts,
            ...safe
        } = user;
        return { ...safe };
    }

    function populateReporter(userId, fields) {
        const user = users.find((u) => String(u._id) === String(userId));
        if (!user) return null;
        const out = { _id: user._id };
        for (const field of fields) {
            out[field] = user[field];
        }
        return out;
    }

    return {
        findUserByEmail(email) {
            if (!email) return null;
            const normalized = String(email).trim().toLowerCase();
            return users.find((u) => String(u.email).trim().toLowerCase() === normalized) || null;
        },

        findUserByRollNo(rollNo) {
            if (!rollNo) return null;
            const normalized = String(rollNo).trim().toLowerCase();
            return users.find((u) => String(u.rollNo || '').trim().toLowerCase() === normalized) || null;
        },

        findUserById(id) {
            if (!id) return null;
            return users.find((u) => String(u._id) === String(id)) || null;
        },

        getSafeUserById(id) {
            return sanitizeUser(this.findUserById(id));
        },

        getAllUsers() {
            return users
                .slice()
                .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
                .map((u) => sanitizeUser(u));
        },

        createUser({ name, rollNo, phone, email, password, course = '', role = 'user' }) {
            const existingEmail = this.findUserByEmail(email);
            if (existingEmail) {
                const err = new Error('User already exists');
                err.code = 11000;
                err.duplicateField = 'email';
                throw err;
            }
            const existingRoll = this.findUserByRollNo(rollNo);
            if (existingRoll) {
                const err = new Error('This email or roll number is already registered.');
                err.code = 11000;
                err.duplicateField = 'rollNo';
                throw err;
            }
            const now = new Date();
            const user = {
                _id: generateObjectId(),
                name: String(name).trim(),
                rollNo: String(rollNo).trim(),
                rollno: String(rollNo).trim(),
                phone: String(phone).trim(),
                mobile: String(phone).trim(),
                email: String(email).trim(),
                course: String(course || '').trim(),
                password,
                role,
                isBlocked: false,
                blockReason: '',
                createdAt: now,
                updatedAt: now
            };
            users.push(user);
            return user;
        },

        updateUser(id, fields) {
            const user = this.findUserById(id);
            if (!user) return null;
            if (fields.email) {
                const conflict = this.findUserByEmail(fields.email);
                if (conflict && String(conflict._id) !== String(user._id)) {
                    const err = new Error('This email is already in use.');
                    err.code = 11000;
                    err.duplicateField = 'email';
                    throw err;
                }
                user.email = fields.email.trim().toLowerCase();
            }
            if (fields.mobile || fields.phone) {
                const val = (fields.mobile || fields.phone).trim();
                user.mobile = val;
                user.phone = val;
            }
            if (fields.name) user.name = fields.name.trim();
            if (fields.rollno || fields.rollNo) {
                const val = (fields.rollno || fields.rollNo).trim();
                const rollConflict = this.findUserByRollNo(val);
                if (rollConflict && String(rollConflict._id) !== String(user._id)) {
                    const err = new Error('This roll number is already registered.');
                    err.code = 11000;
                    err.duplicateField = 'rollNo';
                    throw err;
                }
                user.rollno = val;
                user.rollNo = val;
            }
            if (fields.course !== undefined) user.course = String(fields.course).trim();
            if (fields.isBlocked !== undefined) user.isBlocked = Boolean(fields.isBlocked);
            if (fields.blockReason !== undefined) user.blockReason = String(fields.blockReason || '');
            user.updatedAt = new Date();
            return sanitizeUser(user);
        },

        setUserResetCode(id, { hash, expiresAt }) {
            const user = this.findUserById(id);
            if (!user) return null;
            user.resetCodeHash = hash;
            user.resetCodeExpires = expiresAt;
            user.resetCodeAttempts = 0;
            user.updatedAt = new Date();
            return user;
        },

        incrementResetAttempts(id) {
            const user = this.findUserById(id);
            if (!user) return 0;
            user.resetCodeAttempts = (user.resetCodeAttempts || 0) + 1;
            if (user.resetCodeAttempts >= 5) {
                user.resetCodeHash = null;
                user.resetCodeExpires = null;
            }
            user.updatedAt = new Date();
            return user.resetCodeAttempts;
        },

        updateUserPassword(id, hashedPassword) {
            const user = this.findUserById(id);
            if (!user) return null;
            user.password = hashedPassword;
            user.resetCodeHash = null;
            user.resetCodeExpires = null;
            user.resetCodeAttempts = 0;
            user.updatedAt = new Date();
            return sanitizeUser(user);
        },

        createItem(data) {
            const now = new Date();
            const item = {
                _id: generateObjectId(),
                status: data.status,
                itemName: data.itemName || 'Reported Item',
                date: data.date || undefined,
                location: data.location,
                category: data.category || 'other',
                colour: data.colour || undefined,
                time: data.time || undefined,
                description: data.description || '',
                imagePath: data.imagePath || null,
                verificationStatus: data.verificationStatus || 'pending',
                showImage: data.showImage !== undefined ? data.showImage : true,
                isVisible: data.isVisible !== undefined ? data.isVisible : false,
                rejectionReason: data.rejectionReason || '',
                secretIdentifier: data.secretIdentifier || '',
                reportedBy: data.reportedBy || null,
                createdAt: now,
                updatedAt: now
            };
            items.push(item);
            return { ...item };
        },

        getPublicItems(defaultPlaceholder) {
            return items
                .filter((item) => item.verificationStatus === 'approved' && item.isVisible === true)
                .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
                .map((item) => {
                    const reporter = populateReporter(item.reportedBy, ['name', 'isBlocked']);
                    const { secretIdentifier, rejectionReason, ...publicFields } = item;
                    return {
                        ...publicFields,
                        reportedBy: reporter,
                        imagePath:
                            item.showImage === false || item.showImage === 'false'
                                ? defaultPlaceholder
                                : item.imagePath
                    };
                })
                .filter((item) => !item.reportedBy || !item.reportedBy.isBlocked);
        },

        getUserItems(userId) {
            const targetId = String(userId);
            return items
                .filter((item) => item.reportedBy && String(item.reportedBy) === targetId)
                .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
                .map((item) => ({ ...item }));
        },

        getPendingItems() {
            return items
                .filter((item) => !item.verificationStatus || item.verificationStatus === 'pending')
                .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
                .map((item) => ({
                    ...item,
                    reportedBy: populateReporter(item.reportedBy, ['name', 'email', 'phone', 'rollNo', 'role', 'isBlocked'])
                }));
        },

        getAllItems() {
            return items
                .slice()
                .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
                .map((item) => ({
                    ...item,
                    reportedBy: populateReporter(item.reportedBy, ['name', 'email', 'phone', 'rollNo', 'role', 'isBlocked'])
                }));
        },

        moderateItem(id, { status, showImage, rejectionReason }) {
            const item = items.find((i) => String(i._id) === String(id));
            if (!item) return null;
            item.verificationStatus = status;
            item.isVisible = status === 'approved';
            item.showImage = !(showImage === false || showImage === 'false');
            item.rejectionReason = rejectionReason || '';
            item.updatedAt = new Date();
            return { ...item };
        },

        toggleItemVisibility(id, isVisible) {
            const item = items.find((i) => String(i._id) === String(id));
            if (!item) return null;
            item.isVisible = Boolean(isVisible);
            item.updatedAt = new Date();
            return { ...item };
        },

        deleteItem(id) {
            const targetId = String(id);
            const idx = items.findIndex((i) => String(i._id) === targetId);
            if (idx === -1) return false;
            items.splice(idx, 1);
            for (let i = matchAlerts.length - 1; i >= 0; i -= 1) {
                if (String(matchAlerts[i].sourceItemId) === targetId || String(matchAlerts[i].matchedItemId) === targetId) {
                    matchAlerts.splice(i, 1);
                }
            }
            return true;
        },

        hideItemsByUser(userId) {
            const targetId = String(userId);
            for (const item of items) {
                if (item.reportedBy && String(item.reportedBy) === targetId) {
                    item.isVisible = false;
                }
            }
        },

        rejectPendingItemsByUser(userId, rejectionReason = 'Account blocked for spam submissions.') {
            const targetId = String(userId);
            let count = 0;
            const now = new Date();
            for (const item of items) {
                if (
                    item.reportedBy &&
                    String(item.reportedBy) === targetId &&
                    (!item.verificationStatus || item.verificationStatus === 'pending')
                ) {
                    item.verificationStatus = 'rejected';
                    item.isVisible = false;
                    item.rejectionReason = rejectionReason;
                    item.updatedAt = now;
                    count += 1;
                }
            }
            return count;
        },

        createClaim(data) {
            const now = new Date();
            const claim = {
                _id: generateObjectId(),
                itemId: data.itemId,
                claimantId: data.claimantId,
                brand: data.brand || '',
                uniqueMarks: data.uniqueMarks,
                distinctiveFeature: data.distinctiveFeature,
                contentInside: data.contentInside || '',
                additionalInfo: data.additionalInfo || '',
                proofImageUrl: data.proofImageUrl || '',
                status: 'pending',
                adminNotes: '',
                createdAt: now,
                updatedAt: now
            };
            claims.push(claim);
            return { ...claim };
        },

        getClaims() {
            return claims
                .slice()
                .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
                .map((claim) => {
                    const item = items.find((i) => String(i._id) === String(claim.itemId));
                    const handover = handovers.find((h) => String(h.claimId) === String(claim._id));
                    const populatedItem = item
                        ? {
                              _id: item._id,
                              itemName: item.itemName,
                              category: item.category,
                              location: item.location,
                              description: item.description,
                              imagePath: item.imagePath,
                              secretIdentifier: item.secretIdentifier,
                              status: item.status,
                              verificationStatus: item.verificationStatus,
                              isVisible: item.isVisible,
                              reportedBy: item.reportedBy
                          }
                        : null;
                    return {
                        ...claim,
                        itemId: populatedItem,
                        claimantId: populateReporter(claim.claimantId, ['name', 'email', 'phone', 'rollNo']),
                        handoverId: handover ? handover._id : null,
                        handoverStatus: handover ? handover.status : null,
                        handoverCompletedAt: handover ? handover.completedAt : null
                    };
                });
        },

        getUserDashboardRecords(userId) {
            const targetId = String(userId);
            const userHandovers = handovers.filter(
                (h) => String(h.reporterId) === targetId || String(h.claimantId) === targetId
            );
            const handoverByItemId = new Map(userHandovers.map((h) => [String(h.itemId), h]));
            const handoverByClaimId = new Map(userHandovers.map((h) => [String(h.claimId), h]));

            const reportedRecords = items
                .filter((i) => i.reportedBy && String(i.reportedBy) === targetId)
                .map((i) => {
                    const h = handoverByItemId.get(String(i._id));
                    return {
                        ...i,
                        recordKind: 'item',
                        handoverId: h ? String(h._id) : null,
                        handoverStatus: h ? h.status : null
                    };
                });

            const claimedRecords = claims
                .filter((c) => String(c.claimantId) === targetId)
                .map((c) => {
                    const linkedItem = items.find((i) => String(i._id) === String(c.itemId));
                    const h = handoverByClaimId.get(String(c._id));
                    const claimStatus = String(c.status || 'pending').toLowerCase();
                    let verificationStatus = 'pending';
                    if (
                        (h && h.status === 'completed') ||
                        (linkedItem && String(linkedItem.verificationStatus).toLowerCase() === 'returned')
                    ) {
                        verificationStatus = 'returned';
                    } else if (claimStatus === 'verified') {
                        verificationStatus = 'claimed';
                    } else if (claimStatus === 'rejected') {
                        verificationStatus = 'rejected';
                    }
                    const pinLocked = h && Number(h.pinAttempts || 0) >= 5;
                    return {
                        _id: c._id,
                        recordKind: 'claim',
                        claimId: String(c._id),
                        itemId: linkedItem ? String(linkedItem._id) : String(c.itemId),
                        itemName: (linkedItem && linkedItem.itemName) || 'Claimed Item',
                        category: (linkedItem && linkedItem.category) || 'other',
                        status: 'claimed',
                        verificationStatus,
                        rejectionReason: claimStatus === 'rejected' ? c.adminNotes || '' : '',
                        handoverId: h ? String(h._id) : null,
                        handoverStatus: h ? h.status : null,
                        pinCode:
                            h && h.status === 'active' && !pinLocked && String(h.claimantId) === targetId
                                ? h.pinDisplay || ''
                                : null,
                        createdAt: c.createdAt
                    };
                });

            return [...reportedRecords, ...claimedRecords].sort(
                (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
            );
        },

        findItemById(id) {
            if (!id) return null;
            const found = items.find((i) => String(i._id) === String(id));
            return found ? { ...found } : null;
        },

        findClaimById(id) {
            if (!id) return null;
            const found = claims.find((c) => String(c._id) === String(id));
            return found ? { ...found } : null;
        },

        findPendingClaimByUserAndItem(itemId, claimantId) {
            if (!itemId || !claimantId) return null;
            const found = claims.find(
                (c) =>
                    String(c.itemId) === String(itemId) &&
                    String(c.claimantId) === String(claimantId) &&
                    c.status === 'pending'
            );
            return found ? { ...found } : null;
        },

        hasVerifiedClaimForItem(itemId, excludeClaimId = null) {
            if (!itemId) return false;
            return claims.some(
                (c) =>
                    String(c.itemId) === String(itemId) &&
                    c.status === 'verified' &&
                    (!excludeClaimId || String(c._id) !== String(excludeClaimId))
            );
        },

        decideClaim(claimId, { status, adminNotes }) {
            const claim = claims.find((c) => String(c._id) === String(claimId));
            if (!claim) return null;
            claim.status = status;
            claim.adminNotes = adminNotes || '';
            claim.updatedAt = new Date();

            if (status === 'verified') {
                const item = items.find((i) => String(i._id) === String(claim.itemId));
                if (item) {
                    item.verificationStatus = 'claimed';
                    item.isVisible = false;
                    item.updatedAt = new Date();
                }
            }
            return { ...claim };
        },

        createOrGetHandoverForClaim(claimId) {
            const existing = handovers.find((h) => String(h.claimId) === String(claimId));
            if (existing) return existing;

            const claim = claims.find((c) => String(c._id) === String(claimId));
            if (!claim) return null;
            const item = items.find((i) => String(i._id) === String(claim.itemId));
            if (!item || !item.reportedBy) return null;

            const now = new Date();
            const pin = generateHandoverPin();
            const handover = {
                _id: generateObjectId(),
                claimId: claim._id,
                itemId: item._id,
                reporterId: item.reportedBy,
                claimantId: claim.claimantId,
                status: 'active',
                pinHash: hashHandoverPin(pin),
                pinDisplay: pin,
                pinAttempts: 0,
                pinGeneratedAt: now,
                reporterSharedContact: false,
                reporterSharedAt: null,
                claimantSharedContact: false,
                claimantSharedAt: null,
                reporterLastReadAt: null,
                claimantLastReadAt: null,
                completedAt: null,
                completedBy: null,
                messages: [
                    {
                        _id: generateObjectId(),
                        senderId: null,
                        senderRole: 'system',
                        senderName: 'LO$TKART',
                        body: `Claim verified by admin for "${item.itemName || 'this item'}". Coordinate your campus pickup here, optionally unlock contact info, and confirm handover with the 6-digit pickup PIN.`,
                        createdAt: now
                    }
                ],
                createdAt: now,
                updatedAt: now
            };
            handovers.push(handover);
            return handover;
        },

        getHandoverById(handoverId) {
            return handovers.find((h) => String(h._id) === String(handoverId)) || null;
        },

        getHandoverByClaimId(claimId) {
            return handovers.find((h) => String(h.claimId) === String(claimId)) || null;
        },

        getHandoversForUser(userId) {
            const uid = String(userId);
            return handovers
                .filter((h) => String(h.reporterId) === uid || String(h.claimantId) === uid)
                .slice()
                .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
        },

        addHandoverMessage(handoverId, { senderId = null, senderRole, senderName, body }) {
            const handover = handovers.find((h) => String(h._id) === String(handoverId));
            if (!handover) return null;
            const now = new Date();
            const msg = {
                _id: generateObjectId(),
                senderId: senderId || null,
                senderRole,
                senderName: senderName || 'System',
                body,
                createdAt: now
            };
            handover.messages.push(msg);
            if (senderRole === 'reporter') handover.reporterLastReadAt = now;
            if (senderRole === 'claimant') handover.claimantLastReadAt = now;
            handover.updatedAt = now;
            return { handover, message: { ...msg } };
        },

        markHandoverRead(handoverId, viewerRole) {
            const handover = handovers.find((h) => String(h._id) === String(handoverId));
            if (!handover) return null;
            const now = new Date();
            if (viewerRole === 'reporter') handover.reporterLastReadAt = now;
            if (viewerRole === 'claimant') handover.claimantLastReadAt = now;
            return handover;
        },

        setHandoverContactShare(handoverId, viewerRole, shared) {
            const handover = handovers.find((h) => String(h._id) === String(handoverId));
            if (!handover) return null;
            const now = new Date();
            const val = Boolean(shared);
            if (viewerRole === 'reporter') {
                handover.reporterSharedContact = val;
                handover.reporterSharedAt = val ? now : null;
            } else if (viewerRole === 'claimant') {
                handover.claimantSharedContact = val;
                handover.claimantSharedAt = val ? now : null;
            }
            handover.updatedAt = now;
            return handover;
        },

        regenerateHandoverPin(handoverId) {
            const handover = handovers.find((h) => String(h._id) === String(handoverId));
            if (!handover || handover.status !== 'active') return null;
            const now = new Date();
            const pin = generateHandoverPin();
            handover.pinHash = hashHandoverPin(pin);
            handover.pinDisplay = pin;
            handover.pinAttempts = 0;
            handover.pinGeneratedAt = now;
            handover.updatedAt = now;
            return { handover, pin };
        },

        recordHandoverPinFailure(handoverId) {
            const handover = handovers.find((h) => String(h._id) === String(handoverId));
            if (!handover) return null;
            handover.pinAttempts = (handover.pinAttempts || 0) + 1;
            handover.updatedAt = new Date();
            return handover;
        },

        completeHandover(handoverId, completedBy) {
            const handover = handovers.find((h) => String(h._id) === String(handoverId));
            if (!handover) return null;
            const now = new Date();
            handover.status = 'completed';
            handover.completedAt = now;
            handover.completedBy = completedBy || null;
            handover.pinDisplay = '';
            handover.pinHash = '';
            handover.reporterSharedContact = false;
            handover.claimantSharedContact = false;
            handover.updatedAt = now;

            const item = items.find((i) => String(i._id) === String(handover.itemId));
            if (item) {
                item.verificationStatus = 'returned';
                item.isVisible = false;
                item.updatedAt = now;
            }
            return handover;
        },

        // ==========================================
        // AUTOMATIC LOST <-> FOUND MATCH ALERTS
        // ==========================================
        getOppositeApprovedItems(targetItem) {
            if (!targetItem) return [];
            const oppositeStatus = targetItem.status === 'found' ? 'lost' : 'found';
            return items
                .filter((i) => i.status === oppositeStatus && i.verificationStatus === 'approved' && i.isVisible !== false)
                .map((i) => {
                    const rep = i.reportedBy ? users.find((u) => String(u._id) === String(i.reportedBy)) : null;
                    return {
                        ...i,
                        reportedBy: rep ? { _id: rep._id, name: rep.name, email: rep.email, isBlocked: rep.isBlocked } : i.reportedBy
                    };
                });
        },

        upsertMatchAlert({ recipientId, sourceItemId, matchedItemId, matchReasons = [], score = 0, emailSent = false }) {
            const recId = String(recipientId);
            const srcId = String(sourceItemId);
            const matId = String(matchedItemId);
            const existing = matchAlerts.find(
                (a) =>
                    String(a.recipientId) === recId &&
                    String(a.sourceItemId) === srcId &&
                    String(a.matchedItemId) === matId
            );
            if (existing) {
                return { alert: { ...existing }, created: false };
            }
            const now = new Date();
            const alert = {
                _id: generateObjectId(),
                recipientId: recId,
                sourceItemId: srcId,
                matchedItemId: matId,
                matchReasons: Array.isArray(matchReasons) ? matchReasons.slice(0, 3) : [],
                score: Number(score) || 0,
                status: 'unread',
                emailSent: Boolean(emailSent),
                createdAt: now,
                updatedAt: now
            };
            matchAlerts.push(alert);
            return { alert: { ...alert }, created: true };
        },

        getActiveMatchAlertsForUser(userId) {
            const recId = String(userId);
            const active = [];
            for (const alert of matchAlerts) {
                if (String(alert.recipientId) !== recId || alert.status === 'dismissed') continue;
                const sourceItem = items.find((i) => String(i._id) === String(alert.sourceItemId));
                const matchedItem = items.find((i) => String(i._id) === String(alert.matchedItemId));
                if (!sourceItem || !matchedItem) continue;
                if (
                    sourceItem.verificationStatus !== 'approved' ||
                    sourceItem.isVisible === false ||
                    matchedItem.verificationStatus !== 'approved' ||
                    matchedItem.isVisible === false
                ) {
                    continue;
                }
                const matchedReporter = matchedItem.reportedBy
                    ? users.find((u) => String(u._id) === String(matchedItem.reportedBy))
                    : null;
                if (matchedReporter && matchedReporter.isBlocked) continue;

                active.push({
                    _id: String(alert._id),
                    status: alert.status,
                    matchReasons: alert.matchReasons || [],
                    createdAt: alert.createdAt,
                    sourceItem: {
                        _id: String(sourceItem._id),
                        status: sourceItem.status,
                        itemName: sourceItem.itemName || 'Your Report',
                        category: sourceItem.category || 'other',
                        location: sourceItem.location || ''
                    },
                    matchedItem: sanitizeMatchedItemPreview(matchedItem)
                });
            }
            return active.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        },

        dismissMatchAlert(alertId, userId) {
            const alert = matchAlerts.find(
                (a) => String(a._id) === String(alertId) && String(a.recipientId) === String(userId)
            );
            if (!alert) return null;
            alert.status = 'dismissed';
            alert.updatedAt = new Date();
            return { ...alert };
        }
    };
}

const memoryStore = createMemoryStore({ seed: true });

module.exports = {
    createMemoryStore,
    memoryStore,
    isDbConnected,
    resolveUploadedFileUrl
};
