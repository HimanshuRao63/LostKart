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

// ==========================================
// 0. LIGHTWEIGHT BROTLI / GZIP / DEFLATE COMPRESSION
// ==========================================
const COMPRESSIBLE_TYPES = /^(text\/|application\/(javascript|json|xml|xhtml\+xml)|image\/svg\+xml)/i;

app.use((req, res, next) => {
    if (
        req.method === "HEAD" ||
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
            res.statusCode === 204 ||
            res.statusCode === 206 ||
            res.statusCode === 304 ||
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
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding || "utf8");
            chunks.push(buf);
            totalBytes += buf.length;
        }
        if (typeof encoding === "function") encoding();
        else if (typeof cb === "function") cb();
        return true;
    };

    res.end = function (chunk, encoding, cb) {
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
            return body.length > 0 ? originalEnd(body) : originalEnd();
        }

        const encodingName = useBrotli ? "br" : useGzip ? "gzip" : "deflate";
        const onCompressed = (err, compressed) => {
            if (err || !compressed || compressed.length >= body.length) {
                return originalEnd(body);
            }
            res.setHeader("Content-Encoding", encodingName);
            res.setHeader("Vary", "Accept-Encoding");
            res.setHeader("Content-Length", compressed.length);
            return originalEnd(compressed);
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
const allowedOrigins = [
    'http://localhost:5500', 'http://127.0.0.1:5500',
    'http://localhost:3000', 'http://127.0.0.1:3000',
    'http://localhost:3002', 'http://127.0.0.1:3002',
    'http://localhost:5173', 'http://127.0.0.1:5173',
    'http://localhost:5000', 'https://lostkart.onrender.com',
    'https://lostkart.in', 'https://www.lostkart.in'
];

const corsOptionsDelegate = (req, callback) => {
    const origin = req.headers.origin;
    const host = req.headers.host;

    const baseOptions = {
        credentials: true,
        methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization']
    };

    // Allow requests with no origin (file://, curl, mobile apps)
    if (!origin) return callback(null, { ...baseOptions, origin: true });

    // Always allow same-origin requests regardless of host/port/domain
    try {
        const parsed = new URL(origin);
        if (host && parsed.host === host) {
            return callback(null, { ...baseOptions, origin: true });
        }
        if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
            return callback(null, { ...baseOptions, origin: true });
        }
    } catch (_) {
        // Fall through to allowlist checks
    }

    if (
        allowedOrigins.indexOf(origin) !== -1 ||
        origin.endsWith('.vercel.app') ||
        origin.endsWith('.run.app') ||
        origin.endsWith('.googleusercontent.com')
    ) {
        return callback(null, { ...baseOptions, origin: true });
    }

    console.warn('CORS blocked origin:', origin);
    callback(new Error('Not allowed by CORS'));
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
        const user = await User.findById(req.user.id).select("-password").lean();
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
        const rawEmail = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
        const rawMobile = typeof req.body.mobile === "string" ? req.body.mobile.trim() : "";
        const rawName = typeof req.body.name === "string" ? req.body.name.trim() : "";
        const rawRollno = typeof req.body.rollno === "string" ? req.body.rollno.trim() : "";
        const rawCourse = typeof req.body.course === "string" ? req.body.course.trim() : "";

        if (rawEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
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

        if (Object.keys(updateFields).length === 0) {
            return res.status(400).json({ message: "No valid profile fields provided to update." });
        }

        if (!isDbConnected()) {
            const updatedUser = memoryStore.updateUser(userId, {
                email: rawEmail || undefined,
                mobile: rawMobile || undefined,
                name: rawName || undefined,
                rollno: rawRollno || undefined,
                course: rawCourse || undefined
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

        const updatedUser = await User.findById(existingUser._id).select("-password").lean();

        res.status(200).json({
            message: "Profile updated successfully.",
            user: updatedUser
        });
    } catch (error) {
        console.error("Error updating profile:", error);
        if (error.code === 11000) {
            return res.status(400).json({ message: "This email is already in use." });
        }
        res.status(500).json({ message: error.message || "Failed to update profile." });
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

    console.error('[SERVER ERROR]', err.stack || err.message);
    if (res.headersSent) return next(err);
    res.status(err.status || 500).json({
        success: false,
        message: process.env.NODE_ENV === 'production'
            ? 'Internal Server Error. Something went wrong on our end.'
            : (err.message || 'Internal Server Error.')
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
