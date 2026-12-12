const User = require('../models/user');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { memoryStore, isDbConnected } = require('../DB/memoryStore');
const {
    PASSWORD_REGEX,
    RESET_CODE_TTL_MS,
    MAX_RESET_ATTEMPTS,
    getJwtSecret,
    isSafeString,
    normalizeText,
    escapeRegex,
    isStrongPassword,
    generateResetCode,
    hashResetCode,
    validateResetAttempt
} = require('../utils/passwordReset');

exports.registerUser = async (req, res) => {
    try {
        const { name, rollNo, phone, email, password, course } = req.body || {};

        // ---------- STRICT STRING & REQUIRED FIELD CHECK (NoSQL injection guard) ----------
        if (
            !isSafeString(name) ||
            !isSafeString(rollNo) ||
            !isSafeString(phone) ||
            !isSafeString(email) ||
            !isSafeString(password)
        ) {
            return res.status(400).json({
                message: "Name, roll number, phone, email and password are required."
            });
        }
        if (course !== undefined && course !== null && typeof course !== 'string') {
            return res.status(400).json({ message: "Invalid course format." });
        }

        const cleanName = name.trim().slice(0, 120);
        const cleanRollNo = rollNo.trim().slice(0, 40);
        const cleanPhone = phone.trim();
        const cleanEmail = email.trim().toLowerCase();
        const cleanCourse = typeof course === 'string' ? course.trim().slice(0, 100) : '';

        if (cleanEmail.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
            return res.status(400).json({ message: "Please provide a valid email address." });
        }

        if (!/^\d{10}$/.test(cleanPhone)) {
            return res.status(400).json({ message: "Phone number must be exactly 10 digits." });
        }

        // ---------- PASSWORD STRENGTH CHECK (before hashing!) ----------
        if (!PASSWORD_REGEX.test(password)) {
            return res.status(400).json({
                message:
                    "Password must be 8–64 characters and contain at least one uppercase letter, one lowercase letter, one number, and one special character (no spaces)."
            });
        }

        // ---------- DUPLICATE EMAIL / ROLL CHECK & SAVE ----------
        const hashedPassword = await bcrypt.hash(password, 10);

        if (!isDbConnected()) {
            const existingUser = memoryStore.findUserByEmail(cleanEmail);
            if (existingUser) {
                return res.status(400).json({ message: "User already exists" });
            }
            const existingRoll = memoryStore.findUserByRollNo(cleanRollNo);
            if (existingRoll) {
                return res.status(400).json({ message: "This email or roll number is already registered." });
            }
            memoryStore.createUser({
                name: cleanName,
                rollNo: cleanRollNo,
                phone: cleanPhone,
                email: cleanEmail,
                password: hashedPassword,
                course: cleanCourse
            });
            return res.status(201).json({ message: "User registered successfully" });
        }

        const existingUser = await User.findOne({
            $or: [
                { email: { $regex: new RegExp(`^${escapeRegex(cleanEmail)}$`, 'i') } },
                { rollNo: { $regex: new RegExp(`^${escapeRegex(cleanRollNo)}$`, 'i') } }
            ]
        }).select('_id email rollNo').lean();
        if (existingUser) {
            return res.status(400).json({
                message: "This email or roll number is already registered."
            });
        }

        const user = new User({
            name: cleanName,
            rollNo: cleanRollNo,
            phone: cleanPhone,
            email: cleanEmail,
            password: hashedPassword,
            course: cleanCourse
        });

        await user.save();

        res.status(201).json({ message: "User registered successfully" });

    } catch (error) {
        console.error("REGISTER ERROR:", error);

        // Mongo duplicate key (email or rollNo)
        if (error.code === 11000) {
            return res.status(400).json({
                message: "This email or roll number is already registered."
            });
        }

        // Mongoose schema validation error (e.g. password rule caught again)
        if (error.name === "ValidationError") {
            const first = Object.values(error.errors)[0];
            return res.status(400).json({
                message: first ? first.message : "Invalid data provided."
            });
        }

        res.status(500).json({ message: "Registration failed. Please try again." });
    }
};


// ---------- LOGIN (unchanged) ----------
exports.loginUser = async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!isSafeString(email) || !isSafeString(password)) {
            return res.status(400).json({ message: "Please provide valid email and password." });
        }

        const cleanEmail = normalizeText(email);
        const user = isDbConnected()
            ? await User.findOne({ email: { $regex: new RegExp(`^${escapeRegex(cleanEmail)}$`, 'i') } })
            : memoryStore.findUserByEmail(cleanEmail);
        if (!user) {
            return res.status(400).json({ message: "Invalid credentials" });
        }

        // --- Check if the account is banned ---
        if (user.isBlocked) {
            return res.status(403).json({
                message: `Account is blocked. Reason: ${user.blockReason || 'Terms violation'}`
            });
        }

        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) {
            return res.status(400).json({ message: "Invalid credentials" });
        }

        // --- INCLUDE ROLE IN TOKEN PAYLOAD ---
        const token = jwt.sign(
            { id: user._id, role: user.role },
            getJwtSecret(),
            { expiresIn: "1d" }
        );

        res.status(200).json({
            message: "Login successful",
            token,
            user: {
                id: user._id,
                name: user.name,
                email: user.email,
                phone: user.phone,
                rollNo: user.rollNo,
                course: user.course,
                role: user.role
            }
        });

    } catch (error) {
        console.error("LOGIN ERROR:", error);
        res.status(500).json({ message: "Login failed. Please try again." });
    }
};

// ---------- GET ME ----------
exports.getMe = async (req, res) => {
    try {
        const user = isDbConnected()
            ? await User.findById(req.user.id)
                  .select('-password -resetCodeHash -resetCodeExpires -resetCodeAttempts')
                  .lean()
            : memoryStore.getSafeUserById(req.user.id);

        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }

        res.status(200).json(user);
    } catch (error) {
        console.error("GET ME ERROR:", error);
        res.status(500).json({ message: "Unable to load account details." });
    }
};

// ---------- FORGOT PASSWORD (Step 1: Verify identity & issue 6-digit code) ----------
exports.forgotPassword = async (req, res) => {
    try {
        const { email, rollNo } = req.body;

        if (!isSafeString(email) || !isSafeString(rollNo)) {
            return res.status(400).json({
                message: "Please enter both your registered email and roll number."
            });
        }

        const cleanEmail = normalizeText(email);
        const cleanRollNo = normalizeText(rollNo);

        const user = isDbConnected()
            ? await User.findOne({ email: { $regex: new RegExp(`^${escapeRegex(cleanEmail)}$`, 'i') } }).lean()
            : memoryStore.findUserByEmail(cleanEmail);

        if (!user) {
            return res.status(400).json({
                message: "No account matched that email and roll number."
            });
        }

        if (user.isBlocked) {
            return res.status(403).json({
                message: `Account is blocked. Reason: ${user.blockReason || 'Terms violation'}`
            });
        }

        const storedRoll = normalizeText(user.rollNo || user.rollno || '');
        if (storedRoll.toLowerCase() !== cleanRollNo.toLowerCase()) {
            return res.status(400).json({
                message: "No account matched that email and roll number."
            });
        }

        const resetCode = generateResetCode();
        const resetCodeHash = hashResetCode(resetCode);
        const resetCodeExpires = new Date(Date.now() + RESET_CODE_TTL_MS);

        if (isDbConnected()) {
            await User.updateOne(
                { _id: user._id },
                {
                    $set: {
                        resetCodeHash,
                        resetCodeExpires,
                        resetCodeAttempts: 0
                    }
                }
            );
        } else {
            memoryStore.setUserResetCode(user._id, {
                hash: resetCodeHash,
                expiresAt: resetCodeExpires
            });
        }

        // Optional email dispatch via Resend if configured in server environment
        if (process.env.RESEND_API_KEY && process.env.EMAIL_FROM) {
            try {
                const emailResp = await fetch('https://api.resend.com/emails', {
                    method: 'POST',
                    headers: {
                        'Authorization': `Bearer ${process.env.RESEND_API_KEY}`,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        from: process.env.EMAIL_FROM,
                        to: [user.email],
                        subject: 'LO$TKART Password Reset Code',
                        text: `Your LO$TKART password reset verification code is: ${resetCode}. It expires in 15 minutes.`
                    })
                });
                if (emailResp.ok) {
                    return res.status(200).json({
                        message: "Verification code sent to your registered email. It expires in 15 minutes.",
                        deliveryMode: "email",
                        expiresInMinutes: 15
                    });
                }
            } catch (mailErr) {
                console.log("[LostKart] Email service unavailable, falling back to verified in-app code.");
            }
        }

        return res.status(200).json({
            message: "Identity verified! Use the one-time reset code below to set your new password.",
            deliveryMode: "in-app",
            resetCode,
            expiresInMinutes: 15
        });
    } catch (error) {
        console.error("FORGOT PASSWORD ERROR:", error);
        res.status(500).json({ message: "Unable to process password reset request. Please try again." });
    }
};

// ---------- RESET PASSWORD (Step 2: Verify code & save new hashed password) ----------
exports.resetPassword = async (req, res) => {
    try {
        const { email, resetCode, code, newPassword } = req.body;
        const submittedCode = resetCode !== undefined ? resetCode : code;

        if (!isSafeString(email) || !isSafeString(submittedCode) || !isSafeString(newPassword)) {
            return res.status(400).json({
                message: "Email, verification code, and new password are required."
            });
        }

        if (!isStrongPassword(newPassword)) {
            return res.status(400).json({
                message:
                    "Password must be 8–64 characters and contain at least one uppercase letter, one lowercase letter, one number, and one special character (no spaces)."
            });
        }

        const cleanEmail = normalizeText(email);
        const cleanCode = normalizeText(submittedCode);

        const user = isDbConnected()
            ? await User.findOne({ email: { $regex: new RegExp(`^${escapeRegex(cleanEmail)}$`, 'i') } }).lean()
            : memoryStore.findUserByEmail(cleanEmail);

        if (!user) {
            return res.status(400).json({
                message: "Invalid reset request. Please request a new code."
            });
        }

        if (user.isBlocked) {
            return res.status(403).json({
                message: `Account is blocked. Reason: ${user.blockReason || 'Terms violation'}`
            });
        }

        const check = validateResetAttempt({
            storedHash: user.resetCodeHash,
            expiresAt: user.resetCodeExpires,
            attempts: user.resetCodeAttempts || 0,
            candidateCode: cleanCode
        });

        if (!check.ok) {
            if (check.reason === 'invalid') {
                const nextAttempts = (user.resetCodeAttempts || 0) + 1;
                if (isDbConnected()) {
                    const updateOp = nextAttempts >= MAX_RESET_ATTEMPTS
                        ? { $set: { resetCodeAttempts: nextAttempts, resetCodeHash: null, resetCodeExpires: null } }
                        : { $inc: { resetCodeAttempts: 1 } };
                    await User.updateOne({ _id: user._id }, updateOp);
                } else {
                    memoryStore.incrementResetAttempts(user._id);
                }
            }
            return res.status(400).json({ message: check.message });
        }

        const hashedPassword = await bcrypt.hash(newPassword, 10);

        if (isDbConnected()) {
            await User.updateOne(
                { _id: user._id },
                {
                    $set: {
                        password: hashedPassword,
                        resetCodeHash: null,
                        resetCodeExpires: null,
                        resetCodeAttempts: 0
                    }
                }
            );
        } else {
            memoryStore.updateUserPassword(user._id, hashedPassword);
        }

        return res.status(200).json({
            message: "Password reset successfully! You can now sign in with your new password."
        });
    } catch (error) {
        console.error("RESET PASSWORD ERROR:", error);
        res.status(500).json({ message: "Failed to reset password. Please try again." });
    }
};