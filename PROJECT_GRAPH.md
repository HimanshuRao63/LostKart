# LostKart — Project Architecture Graph

High-density architectural map of the LostKart Lost & Found platform (`Express 5` + `Mongoose`/in-memory fallback backend serving a vanilla HTML/CSS/JS frontend).

---

## 1. Directory Tree

```text
/
├── package.json                                  # Root scripts (dev/start/build/lint) & Node dependencies
├── .env.example                                  # Environment variable template (keys only)
├── README.md                                     # Project overview
└── LOSTNFOUND/
    ├── Backend/
    │   ├── server.js                             # Express + HTTP/WebSocket entry point, Brotli/gzip compression, smart static caching, CORS, inline user routes
    │   ├── package.json                          # Legacy backend manifest mirroring root dependencies
    │   ├── DB/
    │   │   ├── db.js                             # Mongoose connector with graceful fallback to memoryStore
    │   │   ├── cloudinary.js                     # Cloudinary v2 SDK config from environment variables
    │   │   ├── memoryStore.js                    # Seeded in-memory fallback DB (users/items/claims/handovers) & upload URL resolver
    │   │   └── memoryStore.test.js               # node:test suite for memoryStore operations
    │   ├── models/
    │   │   ├── user.js                           # Mongoose User schema (identity, password policy, role, block, reset OTP)
    │   │   ├── item.js                           # Mongoose Item schema (lost/found report, moderation, returned status, visibility & compound indexes)
    │   │   ├── claim.js                          # Mongoose Claim schema (5 ownership proof fields, admin decision & lookup indexes)
    │   │   ├── handover.js                       # Mongoose Handover schema (verified claim chat, contact opt-in & 6-digit PIN)
    │   │   └── matchAlert.js                     # Mongoose MatchAlert schema (deduplicated automatic Lost <-> Found match alerts)
    │   ├── middleware/
    │   │   ├── token.js                          # Async Bearer JWT + live user existence/block/role verification middleware
    │   │   ├── verifyAdmin.js                    # Admin role & active (non-blocked) account guard middleware
    │   │   ├── rateLimit.js                      # Dependency-free sliding-window rate limiter for auth & reset routes
    │   │   └── upload.js                         # Standalone Multer/Cloudinary upload middleware (unused; duplicated in itemRoutes)
    │   ├── Routes/
    │   │   ├── authRoutes.js                     # /api/auth router (rate-limited register, login, password reset, me)
    │   │   ├── itemRoutes.js                     # /api/items router + Multer/Cloudinary/memory storage with strict MIME fileFilter
    │   │   ├── adminRoutes.js                    # /api/admin router (all routes guarded by verifyToken + verifyAdmin)
    │   │   ├── handoverRoutes.js                 # /api/handovers router (JWT-protected private chat, contact unlock & PIN)
    │   │   ├── matchRoutes.js                    # /api/matches router (JWT-protected automatic Lost <-> Found match alerts & dismiss)
    │   │   └── upload.js                         # Legacy commented-out upload router (inactive)
    │   ├── controllers/
    │   │   ├── authcontroller.js                 # Register, login, getMe, and 2-step forgot/reset password logic
    │   │   ├── itemcontroller.js                 # Report found/lost items, 15s cached public feed + Cloudinary f_auto/q_auto transforms, OG share page & claims
    │   │   ├── admincontroller.js                # Lean pending/all queries, moderation + cache invalidation + match trigger, visibility, delete, user block, claims + handover init
    │   │   ├── handovercontroller.js             # Participant-scoped handover list/detail, messaging, contact opt-in & 6-digit PIN
    │   │   └── matchcontroller.js                # Automatic Lost <-> Found match generation on approval, live WS/SSE push, optional Resend email, list & dismiss
    │   └── utils/
    │       ├── passwordReset.js                  # Password regex, JWT secret getter, SHA-256 OTP generation & timing-safe check
    │       ├── passwordReset.test.js             # node:test suite for passwordReset utilities
    │       ├── authRedirect.js                   # Pure JWT payload decoder & role-based post-login redirect resolver
    │       ├── authRedirect.test.js              # node:test suite for authRedirect helpers
    │       ├── networkQueueLogic.js              # Pure retry/backoff, image resize math, and offline queue helpers
    │       ├── networkQueueLogic.test.js         # node:test suite for networkQueueLogic
    │       ├── typewriterLogic.js                # Pure looping typewriter state machine for login .flash heading
    │       ├── typewriterLogic.test.js           # node:test suite for typewriterLogic
    │       ├── handoverLogic.js                  # Pure 6-digit PIN hash/verify, participant auth, contact projection & chat helpers
    │       ├── handoverLogic.test.js             # node:test suite for handoverLogic
    │       ├── matchLogic.js                     # Pure deterministic Lost <-> Found scoring engine, hidden-photo masking & match email builder
    │       ├── matchLogic.test.js                # node:test suite for matchLogic
    │       ├── featureLogic.js                   # Pure pull-to-refresh math, inventory search/sort & rejection reason helpers
    │       ├── featureLogic.test.js              # node:test suite for featureLogic
    │       ├── handoverEmail.js                  # Resend REST email dispatcher for verified handovers & match alerts with graceful fallback
    │       └── handoverHub.js                    # Authenticated dual WebSocket (/ws/handovers, maxPayload 16KB, block check, disconnectUser) + SSE hub
    └── Frontend/
        ├── vercel.json                           # Vercel root redirect & /api/* proxy rewrite to Render backend
        ├── favicon.ico                           # Multi-size (16/32/48px) root favicon for browsers & Google Search
        ├── manifest.webmanifest                  # Compliant PWA Web App Manifest (192/512/maskable icons, standalone mode, campus shortcuts)
        ├── sw.js                                 # Lean root-scope Service Worker (SWR static cache, offline HTML fallback, API/WS/SSE bypass, notification clicks)
        ├── icons/                                # Compliant PNG icons (favicon-32x32.png, favicon-48x48.png, pwa-192x192.png, pwa-512x512.png, pwa-maskable-512x512.png, apple-touch-icon.png)
        ├── robots.txt                            # Search crawler rules (allows public pages, disallows /Admin/, /api/, dashboard & profile)
        ├── sitemap.xml                           # XML sitemap of public campus Lost & Found pages
        ├── 404.html                              # Custom 404 error page for unmatched non-API routes (root-absolute assets)
        ├── homepage/
        │   ├── index.html                        # Main landing portal (hero, live stats, categories, about, 6-section FAQ, WebApplication + FAQPage JSON-LD, PWA install, footer)
        │   ├── script.js                         # Greeting, rotating taglines, SWR live stats, scroll reveals & nav controls
        │   ├── authGuard.js                      # Instant local JWT exp check (0ms paint), background /api/auth/verify with 60s session cache, bfcache guard & logout
        │   ├── privacy-policy.html               # Static privacy policy page (covers handover chat, opt-in contact auto-revocation, hidden-photo & PIN verification)
        │   ├── js/
        │   │   ├── theme.js                      # Light/dark theme, async fonts, link prefetch, radar route overlay, admin navbar shortcut, pull-to-refresh & LostKartPWA (SW, install UI, iOS modal, opt-in browser alerts)
        │   │   ├── toast.js                      # Global toast notifications (window.showToast)
        │   │   └── networkForm.js                # Weak-network toolkit (window.LostKartNet: compression, drafts, retry, outbox, cache)
        │   ├── css/                              # style.css, home.css, howitworks.css, about.css, theme-utils.css
        │   ├── dashboard/
        │   │   ├── dashboard.html                # User dashboard: Possible Matches strip, My Reports, Verified Handovers & opt-in Alerts/Install controls
        │   │   ├── dashboard.js                  # SWR /api/items/my-reports + /api/matches loader, dismissal & live match prepend
        │   │   ├── handovers.js                  # Real-time WebSocket + SSE client for handover chat, match:created push & opt-in browser notifications
        │   │   └── dashboard.css                 # User dashboard & handover workspace stylesheet (light + dark)
        │   └── update profile/
        │       ├── update-profile.html           # User profile view/edit form (email & mobile editable)
        │       ├── update-profile.js             # Loads/updates /api/user/profile with validation & offline outbox queue
        │       └── update-profile.css            # Profile page stylesheet
        ├── login/
        │   ├── login.html                        # Sign-in page with inline password visibility toggle
        │   ├── login.js                          # Submits login, persists token/user, redirects by role, runs .flash typewriter loop
        │   ├── login.css                         # Shared auth styling (login & forgot-password)
        │   ├── register.html                     # Registration page with inline JS password strength meter & draft auto-save
        │   ├── register.css                      # Registration page stylesheet
        │   ├── forgot-password.html              # 2-step password reset page (identity check -> 6-digit OTP + new password)
        │   └── forgot-password.js                # Handles /api/auth/forgot-password & /api/auth/reset-password flow
        ├── Inventory/
        │   ├── inventory.html                    # Public approved-items catalog, item detail modal & ownership claim modal
        │   ├── inventory.js                      # SWR /api/items cache + priority LCP images, search/category/date filters, Share with image file + OG preview link + ?item= deep-link, claim submission + offline queue
        │   └── inventory.css                     # Inventory page stylesheet (4:3 card & uncropped modal ratios)
        ├── Report/
        │   ├── found.html                        # Found item submission form (required photo + optional item name + category/location/description)
        │   ├── founditem.js                      # Camera/gallery picker, Canvas JPEG compression, drafts & /api/items/found submit (with optional itemName)
        │   ├── found.css                         # Found report form stylesheet
        │   ├── Lost.html                         # Lost item submission form (optional photo + full item metadata)
        │   ├── lostitem.js                       # Camera/gallery picker, JPEG compression, drafts & /api/items/lost submit
        │   └── Lost.css                          # Lost report form stylesheet
        └── Admin/
            ├── dashboard.html                    # Admin console UI with inline JWT role guard, 4 tabs (Pending/Claims/All/Users), action modal & lightbox
            ├── admin.js                          # Moderation queue, claims verification, all listings, registered users list & block/unblock actions
            └── admin.css                         # Admin console stylesheet
```

---

## 2. Entry Points & Routing

### Server Entry Point
- `npm start` / `npm run dev` -> `LOSTNFOUND/Backend/server.js` (listens on `0.0.0.0:${PORT || 3000}`, mounts `/api/*`, serves `LOSTNFOUND/Frontend/` statically).

### Frontend Routes / Pages
| Path | Auth Guard | Notes |
| --- | --- | --- |
| `/` | Redirect | Redirects to `/homepage/index.html` (`server.js` & `vercel.json`) |
| `/homepage/index.html` | `authGuard.js` | Main campus portal & live inventory counters |
| `/homepage/dashboard/dashboard.html` | `authGuard.js` | User's submitted reports & status summary |
| `/homepage/update%20profile/update-profile.html` | `authGuard.js` | View/edit email & mobile |
| `/homepage/privacy-policy.html` | Public | Privacy policy document |
| `/login/login.html` | Public | Redirects `admin` -> `../Admin/dashboard.html`, `user` -> `../homepage/index.html` |
| `/login/register.html` | Public | Student signup (inline script) |
| `/login/forgot-password.html` | Public | 2-step email+rollNo reset code flow |
| `/Inventory/inventory.html` | Public browse | Supports `?category=<cat>`, `?q=<query>`, and `?item=<id>` share deep-link; claiming requires `localStorage.token` |
| `/Report/found.html` | `authGuard.js` | Report a found item (photo required) |
| `/Report/Lost.html` | `authGuard.js` | Report a lost item (photo optional) |
| `/Admin/dashboard.html` | `authGuard.js` + inline admin check | Admin moderation, ownership claims, and user block/unblock console |
| `/*` (non-API unmatched) | Public | Serves `/404.html` |

### Backend API Endpoints
| Method + Path | Middleware | Controller / Handler |
| --- | --- | --- |
| `POST /api/auth/register` | — | `controllers/authcontroller.js#registerUser` |
| `POST /api/auth/login` | — | `controllers/authcontroller.js#loginUser` |
| `POST /api/auth/forgot-password` | — | `controllers/authcontroller.js#forgotPassword` |
| `POST /api/auth/reset-password` | — | `controllers/authcontroller.js#resetPassword` |
| `GET /api/auth/me` | `verifyToken` | `controllers/authcontroller.js#getMe` |
| `GET /api/auth/verify` | `verifyToken` | `server.js` (inline JWT validity response) |
| `GET /api/user/profile` | `verifyToken` | `server.js` (inline current user profile fetch) |
| `PUT /api/user/profile` | `verifyToken` | `server.js` (inline profile update: email, mobile/phone, name, rollno/rollNo) |
| `GET /api/user/reports` | `verifyToken` | `server.js` (indexed `reportedBy` query for current user's reported items) |
| `GET /api/items` | — | `controllers/itemcontroller.js#getItems` (15s cached approved & visible items with Cloudinary `f_auto,q_auto:good,w_720,c_limit`; hides `secretIdentifier`) |
| `GET /api/items/share/:id` | — | `controllers/itemcontroller.js#renderItemSharePage` (Open Graph photo preview metadata + redirect to `/Inventory/inventory.html?item=:id`) |
| `GET /api/items/my-reports` | `verifyToken` | `Routes/itemRoutes.js` (indexed `reportedBy` + `claimantId` queries returning user's Lost/Found/Claimed items + handover/PIN metadata) |
| `POST /api/items/found` | `verifyToken`, `uploadItem.single('image')` | `controllers/itemcontroller.js#reportFoundItem` |
| `POST /api/items/lost` | `verifyToken`, `uploadItem.single('image')` | `controllers/itemcontroller.js#reportLostItem` |
| `POST /api/items/:id/claim` | `verifyToken`, `uploadClaimProof.single('proofImage')` | `controllers/itemcontroller.js#claimItem` |
| `GET /api/admin/items/pending` | `verifyToken`, `verifyAdmin` | `controllers/admincontroller.js#getPendingItems` |
| `GET /api/admin/items` | `verifyToken`, `verifyAdmin` | `controllers/admincontroller.js#getAllAdminItems` |
| `PATCH /api/admin/items/:id/moderate` | `verifyToken`, `verifyAdmin` | `controllers/admincontroller.js#moderateItem` |
| `PATCH /api/admin/items/:id/visibility` | `verifyToken`, `verifyAdmin` | `controllers/admincontroller.js#toggleItemVisibility` |
| `DELETE /api/admin/items/:id` | `verifyToken`, `verifyAdmin` | `controllers/admincontroller.js#deleteItem` |
| `GET /api/admin/users` | `verifyToken`, `verifyAdmin` | `controllers/admincontroller.js#getAllUsers` (returns total user count + sanitized user directory with name, rollNo, block status) |
| `PATCH /api/admin/users/:id/block` | `verifyToken`, `verifyAdmin` | `controllers/admincontroller.js#setUserBlockStatus` (blocks/unblocks non-admin user; hides reported items and optionally rejects pending spam via `rejectPending: true`) |
| `GET /api/admin/claims` | `verifyToken`, `verifyAdmin` | `controllers/admincontroller.js#getClaims` |
| `PATCH /api/admin/claims/:claimId/decide` | `verifyToken`, `verifyAdmin` | `controllers/admincontroller.js#decideClaim` (provisions Handover + Resend emails on `'verified'`) |
| `GET /api/handovers` | `verifyToken` | `controllers/handovercontroller.js#listMyHandovers` |
| `GET /api/handovers/stream` | `verifyToken` | `controllers/handovercontroller.js#streamHandovers` (Server-Sent Events real-time push stream for HTTP proxies like Vercel) |
| `GET /api/handovers/:id` | `verifyToken` | `controllers/handovercontroller.js#getHandoverDetail` |
| `POST /api/handovers/:id/messages` | `verifyToken` | `controllers/handovercontroller.js#sendMessage` |
| `PATCH /api/handovers/:id/read` | `verifyToken` | `controllers/handovercontroller.js#markRead` |
| `PATCH /api/handovers/:id/contact` | `verifyToken` | `controllers/handovercontroller.js#toggleContactShare` |
| `POST /api/handovers/:id/regenerate-pin` | `verifyToken` | `controllers/handovercontroller.js#regeneratePin` (claimant-only) |
| `POST /api/handovers/:id/verify-pin` | `verifyToken` | `controllers/handovercontroller.js#verifyPin` (reporter-only; marks item `returned`) |
| `GET /api/matches` | `verifyToken` | `controllers/matchcontroller.js#getMyMatchAlerts` (active Lost <-> Found possible matches with hidden-photo masking) |
| `PATCH /api/matches/:id/dismiss` | `verifyToken` | `controllers/matchcontroller.js#dismissMyMatchAlert` (dismisses a match alert for current user) |
| `WS /ws/handovers?token=<jwt>` | JWT Handshake | `utils/handoverHub.js` (real-time handover, chat & `match:created` events) |

> **API Base URL Note:** All frontend pages (including `login/login.js` and `Inventory/inventory.js`) use relative `/api/...` paths so requests always target the active backend or Vercel proxy.

---

## 3. Database & State

### Persistence & Fallback Architecture
- **Primary DB:** MongoDB via Mongoose (`DB/db.js`, `bufferCommands: false`).
- **Offline/Dev Fallback:** `DB/memoryStore.js` activates whenever `mongoose.connection.readyState !== 1` (`!isDbConnected()`). Pre-seeded with demo students (`student@lostkart.in` / `Student@123`, `priya@lostkart.in` / `Priya@123`), demo admin (`admin@lostkart.in` / `Admin@123`), and 5 campus items (4 approved, 1 pending).
- **Media Storage:** Cloudinary (`LO$TKART/{lost|found}/{category}` and `LO$TKART/claims_proof`, 5MB limit) when Cloudinary env vars exist; otherwise `multer.memoryStorage()` serialized to base64 `data:` URIs via `resolveUploadedFileUrl`.

### Data Models / Schemas
- **`User` (`models/user.js`):** `name*`, `rollNo*` (unique), `phone*`, `email*` (unique), `course`, `password*` (bcrypt hash; plaintext validated against 8–64 char strong regex), `role` (`user`|`admin`), `isBlocked`, `blockReason`, `resetCodeHash`, `resetCodeExpires`, `resetCodeAttempts`, `createdAt`/`updatedAt`. *(Inline profile updates also write `mobile`/`rollno` aliases.)*
- **`Item` (`models/item.js`):** `status*` (`lost`|`found`), `itemName`, `date`, `location*`, `category` (`stationary`|`electronics`|`documents`|`accessories`|`other`), `colour`, `time`, `description`, `imagePath`, `verificationStatus` (`pending`|`approved`|`rejected`|`claimed`|`returned`), `showImage` (bool; `false` swaps to inline SVG hidden-image placeholder), `isVisible`, `rejectionReason`, `secretIdentifier` (omitted from public API), `reportedBy` (`ObjectId -> User`), `createdAt`/`updatedAt`.
- **`Claim` (`models/claim.js`):** `itemId*` (`ObjectId -> Item`), `claimantId*` (`ObjectId -> User`), `brand`, `uniqueMarks*`, `distinctiveFeature*`, `contentInside`, `additionalInfo`, `proofImageUrl`, `status` (`pending`|`verified`|`rejected`), `adminNotes`, `createdAt`/`updatedAt`. *(Verifying a claim marks the linked item `verificationStatus: 'claimed'`, `isVisible: false`, and provisions a Handover session.)*
- **`Handover` (`models/handover.js`):** `claimId*` (unique `ObjectId -> Claim`), `itemId*`, `reporterId*`, `claimantId*`, `status` (`active`|`completed`), `pinHash`, `pinDisplay` (claimant-only while active, cleared on completion), `pinAttempts`, `pinGeneratedAt`, `reporterSharedContact`, `claimantSharedContact`, `reporterLastReadAt`, `claimantLastReadAt`, `completedAt`, `completedBy`, `messages[]` (`senderId`, `senderRole`, `senderName`, `body`, `createdAt`).

### Client Global State & Auth Stores
- **Auth (`localStorage` & `sessionStorage`):** `token` (JWT `{ id, role }`, 1d expiry; fallback reads `jwt_token`, `authToken`), `lostkartUser` (serialized user object; fallback reads `user`, `currentUser`), and `sessionStorage.lk_auth_verified_v1` (60s token verification cache for instant 0ms guarded-page paint). Cleared globally on logout by `authGuard.js`.
- **UI Globals (`window` & `localStorage`):** `localStorage.theme` (`light`|`dark`), `window.toggleTheme`, `window.LostKartLoader` (`theme.js`), `window.showToast` (`toast.js`).
- **Weak-Network & SWR Store (`window.LostKartNet` in `networkForm.js`):**
  - `localStorage.lk_offline_outbox_v1` — FIFO queue (max 8 items) of failed/offline `FormData` or JSON submissions, auto-flushed on `window.online` / `load`.
  - `localStorage.lk_form_draft_v1_<key>` — Auto-saved form drafts (`found_item`, `lost_item`, `register_form`, 7d TTL).
  - `localStorage.lk_api_cache_v1_<key>` — SWR & offline read cache (`inventory_items`, per-user `my_reports_<uid>`, 24h TTL).
- **Page-Local Runtime State:** `adminState` (`Admin/admin.js`), `allItems` / `sortDescending` (`Inventory/inventory.js`), `reports` (`homepage/dashboard/dashboard.js`).

---

## 4. Dependency Graph

### Backend Module Graph
- `server.js` -> `DB/db.js` (MongoDB connect on startup)
- `server.js` -> `DB/memoryStore.js` (DB status check & inline profile/reports fallback)
- `server.js` -> `middleware/token.js` (protect `/api/auth/verify`, `/api/user/*`)
- `server.js` -> `models/user.js` (profile queries/updates)
- `server.js` -> `Routes/authRoutes.js`, `Routes/itemRoutes.js`, `Routes/adminRoutes.js`, `Routes/handoverRoutes.js` (API router mounting)
- `server.js` -> `utils/handoverHub.js` (attach `/ws/handovers` WebSocket server to HTTP server)
- `Routes/authRoutes.js` -> `middleware/token.js` (guard `/me`), `middleware/rateLimit.js` (brute-force throttling)
- `Routes/authRoutes.js` -> `controllers/authcontroller.js` (auth handlers)
- `Routes/itemRoutes.js` -> `DB/cloudinary.js` (Cloudinary upload storage)
- `Routes/itemRoutes.js` -> `DB/memoryStore.js` (`my-reports` offline fallback)
- `Routes/itemRoutes.js` -> `middleware/token.js` (guard report/claim/my-reports routes)
- `Routes/itemRoutes.js` -> `controllers/itemcontroller.js` (item & claim handlers)
- `Routes/adminRoutes.js` -> `middleware/token.js`, `middleware/verifyAdmin.js` (router-wide admin guard)
- `Routes/adminRoutes.js` -> `controllers/admincontroller.js` (moderation & claim handlers)
- `Routes/handoverRoutes.js` -> `middleware/token.js`, `controllers/handovercontroller.js` (participant-only handover endpoints)
- `controllers/authcontroller.js` -> `models/user.js`, `DB/memoryStore.js` (user persistence)
- `controllers/authcontroller.js` -> `utils/passwordReset.js` (password validation, JWT secret, OTP hash/verify)
- `controllers/itemcontroller.js` -> `models/item.js`, `models/user.js`, `models/claim.js`, `DB/memoryStore.js` (item/claim persistence & upload URL resolution)
- `controllers/admincontroller.js` -> `models/item.js`, `models/user.js`, `models/claim.js`, `models/handover.js`, `models/matchAlert.js`, `controllers/handovercontroller.js`, `utils/handoverHub.js`, `DB/memoryStore.js` (admin CRUD, moderation, disconnectUser & handover provisioning)
- `controllers/handovercontroller.js` -> `models/handover.js`, `models/item.js`, `models/user.js`, `controllers/itemcontroller.js`, `DB/memoryStore.js`, `utils/handoverLogic.js`, `utils/handoverEmail.js`, `utils/handoverHub.js` (chat, contact unlock, PIN verify & cache invalidation)
- `middleware/token.js` -> `models/user.js`, `DB/memoryStore.js`, `utils/passwordReset.js` (JWT verify + live account/block check)
- `middleware/verifyAdmin.js` -> `models/user.js`, `DB/memoryStore.js` (verify admin role & block status)
- `middleware/upload.js` -> `DB/cloudinary.js` (standalone multer config; currently unused)

### Frontend Module & API Graph
- `homepage/index.html` -> `theme.js`, `authGuard.js`, `toast.js`, `networkForm.js`, `homepage/script.js`
- `homepage/script.js` -> `window.LostKartNet` -> `GET /api/items` (live hero stats + cache)
- `homepage/authGuard.js` -> `GET /api/auth/verify` (session check & redirect to `login.html`)
- `homepage/dashboard/dashboard.html` -> `theme.js`, `authGuard.js`, `toast.js`, `networkForm.js`, `dashboard.js`, `handovers.js`
- `homepage/dashboard/dashboard.js` -> `window.LostKartNet` -> `GET /api/items/my-reports`
- `homepage/dashboard/handovers.js` -> `window.showToast` -> `/api/handovers/*`, `WS /ws/handovers`, `GET /api/handovers/stream` (live handover chat, optimistic sends, contact unlock & 6-digit PIN)
- `homepage/update profile/update-profile.html` -> `theme.js`, `authGuard.js`, `toast.js`, `networkForm.js`, `update-profile.js`
- `homepage/update profile/update-profile.js` -> `window.LostKartNet`, `window.showToast` -> `GET/PUT /api/user/profile`
- `login/login.html` -> `theme.js`, `toast.js`, `networkForm.js`, `login.js`
- `login/login.js` -> `window.LostKartNet`, `window.showToast` -> `POST /api/auth/login` *(mirrors `utils/authRedirect.js` & `utils/typewriterLogic.js`)*
- `login/register.html` (inline JS) -> `window.LostKartNet`, `window.showToast` -> `POST /api/auth/register`
- `login/forgot-password.html` -> `theme.js`, `toast.js`, `networkForm.js`, `forgot-password.js`
- `login/forgot-password.js` -> `window.LostKartNet`, `window.showToast` -> `POST /api/auth/forgot-password`, `POST /api/auth/reset-password`
- `Inventory/inventory.html` -> `theme.js`, `toast.js`, `networkForm.js`, `inventory.js`
- `Inventory/inventory.js` -> `window.LostKartNet`, `window.showToast` -> `GET /api/items`, `POST /api/items/:id/claim`
- `Report/found.html` -> `theme.js`, `authGuard.js`, `toast.js`, `networkForm.js`, `founditem.js`
- `Report/founditem.js` -> `window.LostKartNet`, `window.showToast` -> `POST /api/items/found`
- `Report/Lost.html` -> `theme.js`, `authGuard.js`, `toast.js`, `networkForm.js`, `lostitem.js`
- `Report/lostitem.js` -> `window.LostKartNet`, `window.showToast` -> `POST /api/items/lost`
- `Admin/dashboard.html` -> `authGuard.js`, `theme.js`, `toast.js`, `networkForm.js`, `admin.js` *(inline JWT admin check mirrors `utils/authRedirect.js`)*
- `Admin/admin.js` -> `window.LostKartNet`, `window.showToast` -> `/api/admin/*` (items, moderation, visibility, delete, claims, users, block/unblock)
- `homepage/js/networkForm.js` -> *(browser mirror of `Backend/utils/networkQueueLogic.js`)*

---

## 5. Environment & Config

### Environment Variables (`.env` / `.env.example`, values omitted)
| Variable | Required? | Purpose |
| --- | --- | --- |
| `MONGO_URI` | Optional (prod: yes) | MongoDB Atlas/local URI; omitted falls back to `memoryStore` |
| `JWT_SECRET` | Optional (prod: yes) | Secret for signing/verifying JWTs; omitted uses ephemeral runtime random hex |
| `CLOUDINARY_CLOUD_NAME` | Optional | Cloudinary account cloud name for item/proof uploads |
| `CLOUDINARY_API_KEY` | Optional | Cloudinary API key (with cloud name + secret; omitted uses in-memory data URIs) |
| `CLOUDINARY_API_SECRET` | Optional | Cloudinary API secret |
| `RESEND_API_KEY` | Optional | Resend API bearer key for password-reset emails (omitted falls back to in-app OTP display) |
| `EMAIL_FROM` | Optional | Verified sender address for Resend password-reset emails |
| `PORT` | Optional | HTTP listen port (defaults to `3000` in `server.js`) |
| `NODE_ENV` | Optional | Set to `production` to mask internal stack/error details in global error handler |

### Deployment & Configuration Files
- `/.env.example` — Template listing backend environment keys.
- `/package.json` — Root Node manifest (`dev`/`start` run `node LOSTNFOUND/Backend/server.js`; `build`/`lint` run `node --check`).
- `/LOSTNFOUND/Backend/package.json` — Legacy backend-local package manifest.
- `/LOSTNFOUND/Frontend/vercel.json` — Vercel frontend deployment config (root redirect to `/homepage/index.html` and `/api/(.*)` rewrite to `https://lostkart.onrender.com/api/$1`).
