const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');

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

    if (seed) {
        const now = new Date();
        const studentId = '670000000000000000000001';
        const adminId = '670000000000000000000002';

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
                reportedBy: adminId,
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
        const { password, ...safe } = user;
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
                    throw err;
                }
                user.email = fields.email.trim();
            }
            if (fields.mobile || fields.phone) {
                const val = (fields.mobile || fields.phone).trim();
                user.mobile = val;
                user.phone = val;
            }
            if (fields.name) user.name = fields.name.trim();
            if (fields.rollno || fields.rollNo) {
                const val = (fields.rollno || fields.rollNo).trim();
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
                    reportedBy: populateReporter(item.reportedBy, ['name', 'email', 'phone', 'rollNo'])
                }));
        },

        getAllItems() {
            return items
                .slice()
                .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
                .map((item) => ({
                    ...item,
                    reportedBy: populateReporter(item.reportedBy, ['name', 'email', 'phone', 'rollNo'])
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
            const idx = items.findIndex((i) => String(i._id) === String(id));
            if (idx === -1) return false;
            items.splice(idx, 1);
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
                              isVisible: item.isVisible
                          }
                        : null;
                    return {
                        ...claim,
                        itemId: populatedItem,
                        claimantId: populateReporter(claim.claimantId, ['name', 'email', 'phone', 'rollNo'])
                    };
                });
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
