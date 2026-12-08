(function () {
    // 1. Hide the page immediately so typing the URL shows a blank screen until verified
    document.documentElement.style.visibility = "hidden";

    // Automatically find login.html based on current folder depth
    function getLoginUrl() {
        const path = window.location.pathname.replace(/\\/g, "/").toLowerCase();
        if (
            path.includes("/dashboard/") ||
            path.includes("/update profile/") ||
            path.includes("/update%20profile/")
        ) {
            return "../../login/login.html";
        }
        return "../login/login.html";
    }

    // Read the JWT token from localStorage
    function getJwtToken() {
        const directToken =
            localStorage.getItem("token") ||
            localStorage.getItem("jwt_token") ||
            localStorage.getItem("authToken");

        if (directToken && directToken !== "null" && directToken !== "undefined") {
            return directToken.trim();
        }

        try {
            const rawUser =
                localStorage.getItem("lostkartUser") ||
                localStorage.getItem("user");
            if (rawUser) {
                const parsed = JSON.parse(rawUser);
                const nested = parsed.token || parsed.jwt || parsed.accessToken;
                if (nested && nested !== "null" && nested !== "undefined") {
                    return nested.trim();
                }
            }
        } catch (e) {
            return null;
        }
        return null;
    }

    // 2. Clear session data / reset JWT token and redirect to login page
    function redirectToLogin() {
        localStorage.removeItem("token");
        localStorage.removeItem("jwt_token");
        localStorage.removeItem("authToken");
        localStorage.removeItem("lostkartUser");
        localStorage.removeItem("user");
        localStorage.removeItem("currentUser");
        try {
            sessionStorage.removeItem("lk_auth_verified_v1");
        } catch (_) {
            // ignore storage errors
        }

        window.location.replace(getLoginUrl());
    }

    // Fast synchronous JWT structure & expiry check (0ms, no network stall)
    function parseJwtPayload(rawToken) {
        try {
            const parts = String(rawToken || "").split(".");
            if (parts.length !== 3) return null;
            const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
            const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
            return JSON.parse(atob(padded));
        } catch (_) {
            return null;
        }
    }

    function isTokenStructurallyValid(rawToken) {
        const payload = parseJwtPayload(rawToken);
        if (!payload || typeof payload !== "object") return false;
        if (payload.exp && Number(payload.exp) * 1000 <= Date.now()) {
            return false;
        }
        return true;
    }

    function wasRecentlyVerified(rawToken) {
        try {
            const raw = sessionStorage.getItem("lk_auth_verified_v1");
            if (!raw) return false;
            const parsed = JSON.parse(raw);
            return (
                parsed &&
                parsed.sig === rawToken.slice(-16) &&
                Date.now() - Number(parsed.at || 0) < 60000
            );
        } catch (_) {
            return false;
        }
    }

    function markVerified(rawToken) {
        try {
            sessionStorage.setItem(
                "lk_auth_verified_v1",
                JSON.stringify({ sig: rawToken.slice(-16), at: Date.now() })
            );
        } catch (_) {
            // ignore storage errors
        }
    }

    // 3. Check token immediately before first paint
    const token = getJwtToken();
    if (!token || !isTokenStructurallyValid(token)) {
        redirectToLogin();
        return;
    }

    // Reveal page IMMEDIATELY (0ms blank screen!) while verifying token asynchronously
    document.documentElement.style.visibility = "visible";

    function verifyTokenInBackground(activeToken, force) {
        if (!activeToken) {
            redirectToLogin();
            return;
        }
        if (!force && wasRecentlyVerified(activeToken)) {
            return;
        }
        const authController = typeof AbortController !== "undefined" ? new AbortController() : null;
        const authTimeout = authController
            ? setTimeout(function () {
                  authController.abort();
              }, 3500)
            : null;

        fetch("/api/auth/verify", {
            method: "GET",
            headers: {
                "Authorization": "Bearer " + activeToken,
                "Content-Type": "application/json"
            },
            signal: authController ? authController.signal : undefined
        })
            .then(function (response) {
                if (authTimeout) clearTimeout(authTimeout);
                if (response.status === 401 || response.status === 403) {
                    redirectToLogin();
                } else if (response.ok) {
                    markVerified(activeToken);
                }
            })
            .catch(function () {
                if (authTimeout) clearTimeout(authTimeout);
                // Keep cached session working smoothly offline / on weak networks
            });
    }

    verifyTokenInBackground(token, false);

    // 5. Prevent pressing the browser Back button after logging out
    window.addEventListener("pageshow", function (event) {
        const current = getJwtToken();
        if (!current || !isTokenStructurallyValid(current)) {
            redirectToLogin();
            return;
        }
        if (event.persisted) {
            verifyTokenInBackground(current, true);
        }
    });

    // 6. Global Logout Handler: Listen to clicks on any logout element across any page
    document.addEventListener("click", function (e) {
        const logoutTarget = e.target.closest("a.logout, #logoutBtn, [href*='login.html']");
        if (logoutTarget) {
            // Prevent default navigation link behavior so we can clear storage first
            e.preventDefault();
            redirectToLogin();
        }
    });
})();