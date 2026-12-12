const express = require("express");
const http = require("http");
const path = require("path");
const zlib = require("zlib");
const dotenv = require("dotenv");
const cors = require("cors");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");

// Initialize dotenv (supports both repo root .env and Backend/.env)
dotenv.config({ path: path.join(__dirname, "../../.env") });
dotenv.config({ path: __dirname + "/.env" });

// Import your DB, Middleware, Models, and Routes
const connectDB = require("./DB/db");
const { memoryStore, isDbConnected } = require("./DB/memoryStore");
const verifyToken = require("./middleware/token");
const User = require("./models/user");
const authRoutes = require("./Routes/authRoutes");
const itemRoutes = require("./Routes/itemRoutes");
const adminRoutes = require("./Routes/adminRoutes");
const handoverRoutes = require("./Routes/handoverRoutes");
const matchRoutes = require("./Routes/matchRoutes");
const { attachHandoverWebSocket } = require("./utils/handoverHub");

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);

// Baseline HTTP security headers (iframe-compatible; omits X-Frame-Options)
app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "geolocation=(), microphone=()");
    next();
});

// ==========================================
// 0. LIGHTWEIGHT BROTLI / GZIP / DEFLATE COMPRESSION
// ==========================================
const COMPRESSIBLE_TYPES = /^(text\/|application\/(javascript|json|xml|xhtml\+xml)|image\/svg\+xml)/i;

app.use((req, res, next) => {
    if (
        req.method === "HEAD" ||
        req.headers["range"] ||
        req.path === "/api/handovers/stream" ||
        String(req.headers["accept"] || "").toLowerCase().includes("text/event-stream")
    ) {
        return next();
    }
    const acceptEncoding = String(req.headers["accept-encoding"] || "");
    const useBrotli = typeof zlib.brotliCompress === "function" && /\bbr\b/i.test(acceptEncoding);
    const useGzip = !useBrotli && /\bgzip\b/i.test(acceptEncoding);
    const useDeflate = !useBrotli && !useGzip && /\bdeflate\b/i.test(acceptEncoding);
    if (!useBrotli && !useGzip && !useDeflate) return next();

    const originalWrite = res.write.bind(res);
    const originalEnd = res.end.bind(res);
    let chunks = [];
    let totalBytes = 0;
    let passthrough = false;

    function shouldPassthrough() {
        if (passthrough) return true;
        const contentType = String(res.getHeader("Content-Type") || "");
        const alreadyEncoded = res.getHeader("Content-Encoding");
        if (
            res.headersSent ||
            res.statusCode < 200 ||
            res.statusCode >= 300 ||
            res.statusCode === 204 ||
            res.statusCode === 206 ||
            alreadyEncoded ||
            /^text\/event-stream/i.test(contentType) ||
            (contentType && !COMPRESSIBLE_TYPES.test(contentType))
        ) {
            passthrough = true;
            return true;
        }
        return false;
    }

    res.write = function (chunk, encoding, cb) {
        if (shouldPassthrough()) {
            return originalWrite(chunk, encoding, cb);
        }
        if (chunk) {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof encoding === "string" ? encoding : "utf8");
            chunks.push(buf);
            totalBytes += buf.length;
        }
        if (typeof encoding === "function") encoding();
        else if (typeof cb === "function") cb();
        return true;
    };

    res.end = function (chunk, encoding, cb) {
        const doneCb = typeof chunk === "function" ? chunk : typeof encoding === "function" ? encoding : cb;
        if (shouldPassthrough()) {
            return originalEnd(chunk, encoding, cb);
        }
        if (chunk && typeof chunk !== "function") {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof encoding === "string" ? encoding : "utf8");
            chunks.push(buf);
            totalBytes += buf.length;
        }

        const contentType = String(res.getHeader("Content-Type") || "");
        const body = chunks.length > 0 ? Buffer.concat(chunks) : Buffer.alloc(0);
        chunks = [];

        if (totalBytes < 512 || !COMPRESSIBLE_TYPES.test(contentType)) {
            return body.length > 0 ? originalEnd(body, doneCb) : originalEnd(doneCb);
        }

        const encodingName = useBrotli ? "br" : useGzip ? "gzip" : "deflate";
        const onCompressed = (err, compressed) => {
            if (res.headersSent) return;
            if (err || !compressed || compressed.length >= body.length) {
                return originalEnd(body, doneCb);
            }
            res.removeHeader("Accept-Ranges");
            res.setHeader("Content-Encoding", encodingName);
            res.vary("Accept-Encoding");
            res.setHeader("Content-Length", compressed.length);
            return originalEnd(compressed, doneCb);
        };

        if (useBrotli) {
            zlib.brotliCompress(
                body,
                { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } },
                onCompressed
            );
        } else if (useGzip) {
            zlib.gzip(body, { level: 5 }, onCompressed);
        } else {
            zlib.deflate(body, { level: 5 }, onCompressed);
        }
        return res;
    };

    next();
});

// ==========================================
// 1. MIDDLEWARE (CRITICAL FOR FILE UPLOADS)
// ==========================================
const envAllowedOrigins = String(process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

if (process.env.APP_URL) {
    try {
        envAllowedOrigins.push(new URL(process.env.APP_URL).origin);
    } catch (_) {
        // ignore invalid APP_URL
    }
}

const allowedOrigins = new Set([
    'http://localhost:5500', 'http://127.0.0.1:5500',
    'http://localhost:3000', 'http://127.0.0.1:3000',
    'http://localhost:3002', 'http://127.0.0.1:3002',
    'http://localhost:5173', 'http://127.0.0.1:5173',
    'http://localhost:5000', 'https://lostkart.onrender.com',
    'https://lostkart.in', 'https://www.lostkart.in',
    ...envAllowedOrigins
]);

const LOSTKART_VERCEL_ORIGIN_RE = /^https:\/\/lostkart[a-z0-9-]*\.vercel\.app$/i;

const corsOptionsDelegate = (req, callback) => {
    const origin = req.headers.origin;
    const host = req.headers.host;

    const baseOptions = {
        credentials: true,
        methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization']
    };

    // Allow requests with no origin (same-origin navigations, curl, native apps)
    if (!origin) return callback(null, { ...baseOptions, origin: true });

    // Always allow same-origin requests and localhost dev hosts
    try {
        const parsed = new URL(origin);
        if (host && parsed.host === host) {
            return callback(null, { ...baseOptions, origin: true });
        }
        if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
            return callback(null, { ...baseOptions, origin: true });
        }
    } catch (_) {
        return callback(null, { origin: false });
    }

    if (allowedOrigins.has(origin) || LOSTKART_VERCEL_ORIGIN_RE.test(origin)) {
        return callback(null, { ...baseOptions, origin: true });
    }

    console.warn('CORS blocked origin:', origin);
    return callback(null, { origin: false });
};

app.use(cors(corsOptionsDelegate));
// Handle preflight requests for all routes
app.options('/*splat', cors(corsOptionsDelegate));
app.use(express.json({ limit: '5mb' })); // Allows server to read JSON
app.use(express.urlencoded({ extended: true, limit: '5mb' })); // Allows server to read FormData (images)

// ==========================================
// 2. CONNECT TO MONGODB
// ==========================================
connectDB();

// Helper to resolve User ID from token or request body/query
// function resolveUserId(req) {
//     const authHeader = req.headers["authorization"];
//     const token = authHeader && authHeader.split(" ")[1];

//     if (token && token !== "null" && token !== "undefined") {
//         try {
//             const decoded = jwt.verify(token, process.env.JWT_SECRET);
//             return decoded.id || decoded._id || decoded.userId;
//         } catch (err) {
//             // Fall through to body/query lookup if token check fails
//         }
//     }

//     return (
//         (req.body && (req.body.userId || req.body._id || req.body.id)) ||
//         (req.query && (req.query.userId || req.query._id || req.query.id)) ||
//         null
//     );
// }

// ==========================================
// 3. ATTACH YOUR ROUTES
// ==========================================
app.use("/api/auth", authRoutes);
app.use("/api/items", itemRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/handovers", handoverRoutes);
app.use("/api/matches", matchRoutes);


// Verify JWT token on every page load
app.get("/api/auth/verify", verifyToken, (req, res) => {
    res.status(200).json({ valid: true, user: req.user });
});


// ==========================================
// 4. USER PROFILE ROUTES (GET & UPDATE)
// ==========================================

// GET current logged-in user's profile
app.get("/api/user/profile", verifyToken, async (req, res) => {
    try {
        if (!isDbConnected()) {
            const user = memoryStore.getSafeUserById(req.user.id);
            if (!user) return res.status(404).json({ message: "User not found." });
            return res.status(200).json(user);
        }
        const user = await User.findById(req.user.id)
            .select("-password -resetCodeHash -resetCodeExpires -resetCodeAttempts")
            .lean();
        if (!user) return res.status(404).json({ message: "User not found." });
        res.status(200).json(user);
    } catch (error) {
        console.error("Error fetching profile:", error);
        res.status(500).json({ message: "Server error while fetching profile." });
    }
});

// PUT update current logged-in user's profile (requires login)
app.put("/api/user/profile", verifyToken, async (req, res) => {
    try {
        const userId = req.user.id;
        const body = req.body && typeof req.body === "object" ? req.body : {};

        for (const key of ["email", "mobile", "phone", "name", "rollno", "rollNo", "course"]) {
            if (body[key] !== undefined && body[key] !== null && typeof body[key] !== "string") {
                return res.status(400).json({ message: "Invalid profile input format." });
            }
        }

        const rawEmail = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
        const rawMobile =
            typeof body.mobile === "string" && body.mobile.trim()
                ? body.mobile.trim()
                : typeof body.phone === "string"
                    ? body.phone.trim()
                    : "";
        const rawName = typeof body.name === "string" ? body.name.trim() : "";
        const rawRollno =
            typeof body.rollno === "string" && body.rollno.trim()
                ? body.rollno.trim()
                : typeof body.rollNo === "string"
                    ? body.rollNo.trim()
                    : "";
        const rawCourse = typeof body.course === "string" ? body.course.trim() : "";

        if (rawEmail && (rawEmail.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail))) {
            return res.status(400).json({ message: "Please provide a valid email address." });
        }
        if (rawMobile && !/^\d{10}$/.test(rawMobile)) {
            return res.status(400).json({ message: "Mobile number must be exactly 10 digits." });
        }

        const updateFields = {};
        if (rawEmail) updateFields.email = rawEmail;
        if (rawMobile) {
            updateFields.mobile = rawMobile;
            updateFields.phone = rawMobile;
        }
        if (rawName) updateFields.name = rawName.slice(0, 120);
        if (rawRollno) {
            updateFields.rollno = rawRollno.slice(0, 40);
            updateFields.rollNo = rawRollno.slice(0, 40);
        }
        if (rawCourse) updateFields.course = rawCourse.slice(0, 100);

        if (Object.keys(updateFields).length === 0) {
            return res.status(400).json({ message: "No valid profile fields provided to update." });
        }

        if (!isDbConnected()) {
            const updatedUser = memoryStore.updateUser(userId, {
                email: updateFields.email,
                mobile: updateFields.mobile,
                name: updateFields.name,
                rollno: updateFields.rollno,
                course: updateFields.course
            });
            if (!updatedUser) {
                return res.status(404).json({ message: "User account not found." });
            }
            return res.status(200).json({
                message: "Profile updated successfully.",
                user: updatedUser
            });
        }

        if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
            return res.status(401).json({ message: "Invalid session. Please log in." });
        }

        const existingUser = await User.findById(userId).lean();
        if (!existingUser) {
            return res.status(404).json({ message: "User account not found." });
        }

        await User.collection.updateOne(
            { _id: existingUser._id },
            { $set: updateFields }
        );

        const updatedUser = await User.findById(existingUser._id)
            .select("-password -resetCodeHash -resetCodeExpires -resetCodeAttempts")
            .lean();

        res.status(200).json({
            message: "Profile updated successfully.",
            user: updatedUser
        });
    } catch (error) {
        console.error("Error updating profile:", error);
        if (error.code === 11000) {
            const isRollConflict =
                error.duplicateField === "rollNo" ||
                (error.keyPattern && (error.keyPattern.rollNo || error.keyPattern.rollno));
            return res.status(400).json({
                message: isRollConflict
                    ? "This roll number is already registered."
                    : "This email is already in use."
            });
        }
        res.status(500).json({ message: "Failed to update profile." });
    }
});

// ==========================================
// 5. USER DASHBOARD REPORTS ROUTE
// ==========================================
app.get("/api/user/reports", verifyToken, async (req, res) => {
    try {
        const userId = String(req.user.id || req.user._id || req.user.userId);

        if (!isDbConnected()) {
            return res.status(200).json(memoryStore.getUserItems(userId));
        }

        const ItemModel =
            mongoose.models.Item ||
            mongoose.models.item ||
            Object.values(mongoose.models).find(m => m.modelName.toLowerCase().includes("item"));

        if (!ItemModel) {
            return res.status(500).json({ message: "Item model not found." });
        }

        const isValidObjId = mongoose.Types.ObjectId.isValid(userId);
        const userReports = isValidObjId
            ? await ItemModel.find({ reportedBy: userId })
                  .select("-secretIdentifier")
                  .sort({ createdAt: -1 })
                  .lean()
            : [];

        res.status(200).json(userReports);
    } catch (error) {
        console.error("Dashboard fetch error:", error);
        res.status(500).json({ error: "Failed to retrieve your reports." });
    }
});

// ==========================================
// 6. SERVE FRONTEND STATIC ASSETS
// ==========================================
const frontendDir = path.join(__dirname, "../Frontend");

// Redirect root "/" to "/homepage/index.html" (matching Frontend/vercel.json)
app.get("/", function (req, res) {
    res.redirect("/homepage/index.html");
});

app.use(
    express.static(frontendDir, {
        etag: true,
        lastModified: true,
        setHeaders: (res, filePath) => {
            if (/sw\.js$/i.test(filePath)) {
                res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
                res.setHeader("Service-Worker-Allowed", "/");
            } else if (/manifest\.(?:webmanifest|json)$/i.test(filePath)) {
                res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
                res.setHeader("Cache-Control", "public, max-age=3600");
            } else if (/\.(?:jpg|jpeg|png|gif|webp|svg|ico|woff2?)$/i.test(filePath)) {
                res.setHeader("Cache-Control", "public, max-age=2592000, stale-while-revalidate=86400");
            } else if (/\.(?:css|js)$/i.test(filePath)) {
                res.setHeader("Cache-Control", "public, no-cache");
            } else if (/\.html$/i.test(filePath)) {
                res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
            }
        }
    })
);

// ==========================================
// 7. ERROR HANDLING MIDDLEWARE
// ==========================================

// 404 handler for unmatched /api routes
app.use('/api', (req, res) => {
    res.status(404).json({
        success: false,
        message: `API route not found: ${req.method} ${req.originalUrl}`
    });
});

// 404 handler for non-API pages
app.use((req, res) => {
    res.status(404).sendFile(path.join(frontendDir, "404.html"));
});

// Global Error Handler (including graceful MongoDB offline fallback)
app.use((err, req, res, next) => {
    if (
        err &&
        (err.name === 'MongooseError' ||
            err.name === 'MongoNetworkError' ||
            (err.message && err.message.includes('buffering timed out')))
    ) {
        console.warn('[AI Studio] Database offline — returning mock empty response');
        if (req.method === 'GET') {
            return res.json(req.path.endsWith('s') || req.path.endsWith('s/') ? [] : {});
        }
        return res.status(503).json({
            message: 'Service temporarily unavailable (database offline)'
        });
    }

    if (err && err.name === 'MulterError') {
        const msg =
            err.code === 'LIMIT_FILE_SIZE'
                ? 'Uploaded file is too large. Maximum allowed size is 5MB.'
                : 'Invalid file upload request.';
        return res.status(400).json({ success: false, message: msg });
    }

    const statusCode = Number(err && (err.statusCode || err.status)) || 500;
    if (statusCode >= 400 && statusCode < 500) {
        if (res.headersSent) return next(err);
        return res.status(statusCode).json({
            success: false,
            message: (err && err.message) || 'Invalid request.'
        });
    }

    console.error('[SERVER ERROR]', err && (err.stack || err.message));
    if (res.headersSent) return next(err);
    res.status(500).json({
        success: false,
        message: 'Internal Server Error. Something went wrong on our end.'
    });
});

// ==========================================
// 8. START HTTP + WEBSOCKET SERVER ON PORT 3000 (0.0.0.0)
// ==========================================
const PORT = process.env.PORT || 3000;
const server = http.createServer(app);
attachHandoverWebSocket(server);

server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server is running on http://0.0.0.0:${PORT}`);
});
