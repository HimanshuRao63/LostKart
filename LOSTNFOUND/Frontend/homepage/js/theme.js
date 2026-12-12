(function () {
    const STORAGE_KEY = "theme";

    function applyThemeAttributes(theme) {
        if (theme === "dark") {
            document.documentElement.setAttribute("data-theme", "dark");
            document.documentElement.setAttribute("data-bs-theme", "dark");
            document.documentElement.style.colorScheme = "dark";
        } else {
            document.documentElement.removeAttribute("data-theme");
            document.documentElement.setAttribute("data-bs-theme", "light");
            document.documentElement.style.colorScheme = "light";
        }
    }

    // Apply saved theme immediately before first paint to prevent flash
    const savedTheme = localStorage.getItem(STORAGE_KEY) || "light";
    applyThemeAttributes(savedTheme);

    // Load Google Fonts asynchronously (never blocks first paint on any page)
    (function loadFontsAsync() {
        const FONT_HREF =
            "https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700&family=Outfit:wght@500;600;700;800&display=swap";
        if (document.querySelector('link[data-lk-fonts="1"]')) return;
        const head = document.head || document.documentElement;
        if (!head) return;
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = FONT_HREF;
        link.media = "print";
        link.setAttribute("data-lk-fonts", "1");
        link.onload = function () {
            this.media = "all";
        };
        head.appendChild(link);
    })();

    function updateIcon(theme) {
        const toggles = document.querySelectorAll(".theme-toggle");
        toggles.forEach((btn) => {
            const icon = btn.querySelector("i");
            if (icon) {
                icon.className = theme === "dark" ? "fa-solid fa-sun" : "fa-solid fa-moon";
            }
            btn.setAttribute(
                "aria-label",
                theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"
            );
            btn.setAttribute(
                "title",
                theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"
            );
        });
    }

    window.toggleTheme = function () {
        const isDark = document.documentElement.getAttribute("data-theme") === "dark";
        const nextTheme = isDark ? "light" : "dark";
        applyThemeAttributes(nextTheme);
        localStorage.setItem(STORAGE_KEY, nextTheme);
        updateIcon(nextTheme);
    };

    // =========================================================
    // NON-BLOCKING ANIMATED TRANSITION OVERLAY + NAV PROGRESS
    // Shows a sleek frosted radar animation BETWEEN page loads
    // without ever adding artificial delay to initial First Paint.
    // =========================================================
    let loaderEl = null;
    let navProgressEl = null;
    let navProgressTimer = null;
    let navOverlayTimer = null;
    let navFailsafeTimer = null;

    function getTransitionMessage(urlString) {
        try {
            const p = new URL(urlString, window.location.href).pathname.toLowerCase();
            if (p.includes("/inventory/")) return "Scanning campus inventory...";
            if (p.includes("/admin/")) return "Opening Admin Console...";
            if (p.includes("/dashboard/")) return "Loading dashboard & handovers...";
            if (p.includes("/report/found")) return "Opening Found Item form...";
            if (p.includes("/report/lost")) return "Opening Lost Item form...";
            if (p.includes("/update")) return "Loading your profile...";
            if (p.includes("/login/register")) return "Preparing registration...";
            if (p.includes("/login/forgot")) return "Opening password recovery...";
            if (p.includes("/login/")) return "Opening sign-in...";
            if (p.includes("privacy-policy")) return "Opening privacy policy...";
            if (p.includes("/homepage/")) return "Returning to campus hub...";
        } catch (_) {
            // fallback below
        }
        return "Loading next view...";
    }

    function createLoaderElement() {
        const existing = document.getElementById("lk-page-loader");
        if (existing) return existing;

        const overlay = document.createElement("div");
        overlay.id = "lk-page-loader";
        overlay.className = "lk-loader-overlay lk-loader-hidden";
        overlay.setAttribute("role", "status");
        overlay.setAttribute("aria-live", "polite");
        overlay.setAttribute("aria-label", "Loading LO$TKART");
        overlay.setAttribute("aria-hidden", "true");

        overlay.innerHTML = `
            <div class="lk-loader-card">
                <div class="lk-loader-emblem">
                    <span class="lk-loader-pulse" aria-hidden="true"></span>
                    <span class="lk-loader-pulse lk-loader-pulse-2" aria-hidden="true"></span>
                    <div class="lk-loader-ring" aria-hidden="true"></div>
                    <div class="lk-loader-ring-inner" aria-hidden="true"></div>
                    <img src="/Images/logo.jpg" alt="" aria-hidden="true" class="lk-loader-logo" decoding="async" onerror="this.style.display='none'">
                </div>
                <div class="lk-loader-brand">LO<span>$</span>TKART</div>
                <p class="lk-loader-subtitle" id="lkLoaderText">Loading campus portal...</p>
                <div class="lk-loader-bar" aria-hidden="true">
                    <div class="lk-loader-bar-fill"></div>
                </div>
            </div>
        `;
        return overlay;
    }

    function clearNavTimers() {
        if (navProgressTimer) {
            clearTimeout(navProgressTimer);
            navProgressTimer = null;
        }
        if (navOverlayTimer) {
            clearTimeout(navOverlayTimer);
            navOverlayTimer = null;
        }
        if (navFailsafeTimer) {
            clearTimeout(navFailsafeTimer);
            navFailsafeTimer = null;
        }
    }

    function hideLoader() {
        clearNavTimers();
        if (!loaderEl) loaderEl = document.getElementById("lk-page-loader");
        if (loaderEl) {
            loaderEl.classList.add("lk-loader-hidden");
            loaderEl.setAttribute("aria-hidden", "true");
        }
        if (navProgressEl) {
            navProgressEl.classList.remove("active");
            navProgressEl.style.width = "0";
        }
    }

    function showLoader(message) {
        if (!document.body) return;
        if (!loaderEl) {
            loaderEl = createLoaderElement();
            if (!loaderEl.parentNode) document.body.prepend(loaderEl);
        }
        const textEl = loaderEl.querySelector("#lkLoaderText");
        if (textEl && message) {
            textEl.textContent = message;
        }
        loaderEl.classList.remove("lk-loader-hidden");
        loaderEl.removeAttribute("aria-hidden");

        // Safety auto-hide so the overlay can never get stuck if navigation is aborted
        if (navFailsafeTimer) clearTimeout(navFailsafeTimer);
        navFailsafeTimer = setTimeout(hideLoader, 8000);
    }

    function startNavTransition(targetUrl, customMessage) {
        if (!document.body) return;
        clearNavTimers();

        // Subtle hairline progress right away
        navProgressTimer = setTimeout(() => {
            if (!navProgressEl) {
                navProgressEl = document.createElement("div");
                navProgressEl.className = "lk-nav-progress";
                navProgressEl.setAttribute("aria-hidden", "true");
                document.body.prepend(navProgressEl);
            }
            navProgressEl.classList.add("active");
            navProgressEl.style.width = "76%";
        }, 40);

        // Show frosted radar animation overlay if navigation takes >60ms (zero flicker on instant cache hits)
        navOverlayTimer = setTimeout(() => {
            showLoader(customMessage || getTransitionMessage(targetUrl));
        }, 60);
    }

    window.LostKartLoader = {
        show: showLoader,
        hide: hideLoader,
        transition: startNavTransition
    };

    // Keep icon synced and clear any transition indicator on bfcache restore
    window.addEventListener("pageshow", () => {
        updateIcon(localStorage.getItem(STORAGE_KEY) || "light");
        hideLoader();
    });

    // =========================================================
    // GLOBAL PULL-TO-REFRESH (ALL PAGES, IN-PLACE RELOAD)
    // =========================================================
    function initGlobalPullToRefresh() {
        if (window.__lkPullToRefreshBound || !document.body) return;
        window.__lkPullToRefreshBound = true;

        let pullIndicator = document.getElementById("lkPullRefreshIndicator");
        if (!pullIndicator) {
            pullIndicator = document.createElement("div");
            pullIndicator.id = "lkPullRefreshIndicator";
            pullIndicator.className = "lk-pull-refresh";
            pullIndicator.setAttribute("role", "status");
            pullIndicator.setAttribute("aria-live", "polite");
            pullIndicator.setAttribute("aria-hidden", "true");
            pullIndicator.innerHTML =
                '<span class="lk-pull-refresh-pill">' +
                '<i id="lkPullRefreshIcon" class="fa-solid fa-rotate-right" aria-hidden="true"></i>' +
                '<span id="lkPullRefreshText">Pull down to refresh</span>' +
                "</span>";
            document.body.prepend(pullIndicator);
        }

        const pullIcon = pullIndicator.querySelector("#lkPullRefreshIcon");
        const pullText = pullIndicator.querySelector("#lkPullRefreshText");
        if (!pullIcon || !pullText) return;

        const PULL_DEADZONE = 28;
        const PULL_DAMPING = 0.45;
        const PULL_THRESHOLD = 105;
        const MAX_PULL = 148;
        const WHEEL_DEADZONE = 110;
        const WHEEL_THRESHOLD = 520;
        const MIN_TOP_REST_MS = 450;

        let touchStartY = null;
        let touchStartX = null;
        let currentPull = 0;
        let isRefreshing = false;
        let wheelOverscroll = 0;
        let wheelResetTimer = null;
        let lastScrolledDownAt = (window.scrollY || document.documentElement.scrollTop || 0) > 2 ? Date.now() : 0;

        const getScrollTop = () => window.scrollY || document.documentElement.scrollTop || 0;

        window.addEventListener(
            "scroll",
            () => {
                if (getScrollTop() > 2) {
                    lastScrolledDownAt = Date.now();
                    if (wheelOverscroll > 0) {
                        wheelOverscroll = 0;
                        if (!isRefreshing) updatePullUI(0, false);
                    }
                }
            },
            { passive: true }
        );

        const hasOpenOverlay = () =>
            Boolean(
                document.querySelector(
                    '.offcanvas.show, .modal.show, .modal-overlay.show, .modal-overlay.active, .action-modal-overlay.active, .lightbox-overlay.active, [role="dialog"][aria-modal="true"]:not([hidden])'
                )
            );

        const isInsideInteractiveOrScrollable = (target) => {
            if (!target || !(target instanceof Element)) return false;
            if (target.closest("input, textarea, select, [contenteditable='true']")) return true;

            let el = target;
            while (el && el !== document.body && el !== document.documentElement) {
                if (el.scrollTop > 0) return true;
                const style = window.getComputedStyle(el);
                const overflowY = style && style.overflowY;
                if (
                    (overflowY === "auto" || overflowY === "scroll") &&
                    el.scrollHeight > el.clientHeight + 4
                ) {
                    return true;
                }
                el = el.parentElement;
            }
            return false;
        };

        const updatePullUI = (progress, ready, customLabel) => {
            if (progress <= 0.04) {
                pullIndicator.classList.remove("visible", "ready");
                pullIndicator.setAttribute("aria-hidden", "true");
                pullIndicator.style.transform = "translateY(-18px)";
                pullIcon.style.transform = "rotate(0deg)";
                return;
            }
            const clamped = Math.min(1, progress);
            const translateY = Math.min(26, Math.round(clamped * 18));
            pullIndicator.classList.add("visible");
            pullIndicator.classList.toggle("ready", Boolean(ready));
            pullIndicator.setAttribute("aria-hidden", "false");
            pullIndicator.style.transform = `translateY(${translateY}px)`;
            pullIcon.style.transform = `rotate(${Math.round(clamped * 360)}deg)`;
            pullText.textContent = customLabel || (ready ? "Release to refresh" : "Pull down to refresh");
        };

        const executePageRefresh = () => {
            if (isRefreshing) return;
            isRefreshing = true;
            pullIndicator.classList.add("visible", "refreshing");
            pullIndicator.classList.remove("ready");
            pullIndicator.setAttribute("aria-hidden", "false");
            pullIndicator.style.transform = "translateY(10px)";
            pullIcon.style.transform = "";
            pullText.textContent = "Refreshing page...";
            showLoader("Refreshing campus data...");
            setTimeout(() => {
                // Reload the exact current page (preserving path, query string & hash)
                window.location.reload();
            }, 220);
        };

        // Touch pull-to-refresh (mobile & touchscreens)
        window.addEventListener(
            "touchstart",
            (e) => {
                if (isRefreshing || hasOpenOverlay() || e.touches.length !== 1) return;
                if (getScrollTop() <= 0 && !isInsideInteractiveOrScrollable(e.target)) {
                    touchStartY = e.touches[0].clientY;
                    touchStartX = e.touches[0].clientX;
                    currentPull = 0;
                } else {
                    touchStartY = null;
                    touchStartX = null;
                }
            },
            { passive: true }
        );

        window.addEventListener(
            "touchmove",
            (e) => {
                if (touchStartY === null || isRefreshing || hasOpenOverlay()) return;
                if (getScrollTop() > 0) {
                    touchStartY = null;
                    touchStartX = null;
                    currentPull = 0;
                    updatePullUI(0, false);
                    return;
                }

                const deltaY = e.touches[0].clientY - touchStartY;
                const deltaX = Math.abs(e.touches[0].clientX - (touchStartX || 0));

                // Cancel if user is swiping horizontally/diagonally or scrolling upward
                if (deltaY <= PULL_DEADZONE || (deltaX > 12 && deltaY < deltaX * 1.5)) {
                    currentPull = 0;
                    updatePullUI(0, false);
                    return;
                }

                const effectiveDelta = deltaY - PULL_DEADZONE;
                const damped = Math.min(MAX_PULL, Math.round(effectiveDelta * PULL_DAMPING));
                currentPull = damped;

                if (damped > 6 && e.cancelable) {
                    e.preventDefault();
                }

                const progress = Math.min(1, damped / PULL_THRESHOLD);
                updatePullUI(progress, damped >= PULL_THRESHOLD);
            },
            { passive: false }
        );

        const finishTouchPull = () => {
            if (touchStartY === null || isRefreshing) return;
            const shouldRefresh = currentPull >= PULL_THRESHOLD;
            touchStartY = null;
            touchStartX = null;
            currentPull = 0;
            if (shouldRefresh) {
                executePageRefresh();
            } else {
                updatePullUI(0, false);
            }
        };

        window.addEventListener("touchend", finishTouchPull, { passive: true });
        window.addEventListener("touchcancel", finishTouchPull, { passive: true });

        // Desktop top-overscroll wheel refresh (requires resting at top & deliberate sustained pull)
        window.addEventListener(
            "wheel",
            (e) => {
                if (isRefreshing || hasOpenOverlay()) return;
                if (isInsideInteractiveOrScrollable(e.target)) return;

                const scrollTop = getScrollTop();
                const msSinceScrolled = Date.now() - lastScrolledDownAt;

                if (scrollTop <= 0 && e.deltaY < 0 && Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
                    // Ignore upward scroll momentum that just arrived at the top of the page
                    if (msSinceScrolled < MIN_TOP_REST_MS) return;

                    // Clamp per-event burst so a single high-speed trackpad flick can't jump straight to threshold
                    const step = Math.min(90, Math.abs(e.deltaY));
                    wheelOverscroll = Math.min(WHEEL_THRESHOLD + 80, wheelOverscroll + step);

                    if (wheelOverscroll <= WHEEL_DEADZONE) {
                        if (wheelResetTimer) clearTimeout(wheelResetTimer);
                        wheelResetTimer = setTimeout(() => {
                            wheelOverscroll = 0;
                        }, 300);
                        return;
                    }

                    const effective = wheelOverscroll - WHEEL_DEADZONE;
                    const progress = Math.min(1, effective / (WHEEL_THRESHOLD - WHEEL_DEADZONE));
                    const ready = wheelOverscroll >= WHEEL_THRESHOLD;
                    updatePullUI(progress, ready, ready ? "Refreshing page..." : "Keep pulling to refresh");

                    if (wheelResetTimer) clearTimeout(wheelResetTimer);
                    if (ready) {
                        wheelOverscroll = 0;
                        executePageRefresh();
                    } else {
                        wheelResetTimer = setTimeout(() => {
                            wheelOverscroll = 0;
                            if (!isRefreshing) updatePullUI(0, false);
                        }, 320);
                    }
                } else if (wheelOverscroll > 0) {
                    wheelOverscroll = 0;
                    updatePullUI(0, false);
                }
            },
            { passive: true }
        );
    }

    // =========================================================
    // INSTANT LINK PREFETCHING ON HOVER / TOUCH / FOCUS
    // =========================================================
    const prefetchedUrls = new Set();

    function shouldPrefetchLink(link) {
        if (!link) return null;
        if (link.target === "_blank" || link.hasAttribute("download")) return null;
        const href = link.getAttribute("href") || "";
        if (
            !href ||
            href.startsWith("#") ||
            href.startsWith("mailto:") ||
            href.startsWith("tel:") ||
            href.startsWith("javascript:")
        ) {
            return null;
        }
        try {
            const resolved = new URL(link.href, window.location.href);
            if (resolved.origin !== window.location.origin) return null;
            if (resolved.pathname === window.location.pathname) return null;
            return resolved.href;
        } catch (_) {
            return null;
        }
    }

    function prefetchUrl(url) {
        if (!url || prefetchedUrls.has(url)) return;
        const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
        if (conn && (conn.saveData || conn.effectiveType === "slow-2g" || conn.effectiveType === "2g")) {
            return;
        }
        prefetchedUrls.add(url);
        const linkEl = document.createElement("link");
        linkEl.rel = "prefetch";
        linkEl.as = "document";
        linkEl.href = url;
        document.head.appendChild(linkEl);
    }

    // =========================================================
    // ADMIN-ONLY NAVBAR SHORTCUT (DIRECT JUMP TO ADMIN PANEL)
    // =========================================================
    function isSignedInAdmin() {
        try {
            const token =
                localStorage.getItem("token") ||
                localStorage.getItem("jwt_token") ||
                localStorage.getItem("authToken");
            if (!token || typeof token !== "string") return false;
            const parts = token.split(".");
            if (parts.length !== 3 || !parts[1]) return false;
            const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
            const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
            const payload = JSON.parse(atob(padded));
            if (!payload || typeof payload !== "object") return false;
            if (payload.exp && Number(payload.exp) * 1000 <= Date.now()) return false;
            return String(payload.role || "").trim().toLowerCase() === "admin";
        } catch (_) {
            return false;
        }
    }

    function syncAdminNavbarButton() {
        const path = window.location.pathname || "";
        // Do not inject on the Admin Console itself or auth pages
        if (/\/admin\//i.test(path) || /\/login\//i.test(path)) return;

        const existing = document.querySelectorAll('[data-lk-admin-nav="1"]');
        if (!isSignedInAdmin()) {
            existing.forEach((el) => el.remove());
            return;
        }

        const ADMIN_URL = "/Admin/dashboard.html";

        // 1. Desktop / Top Navbar (.top-nav-links on Homepage & Dashboard)
        document.querySelectorAll(".top-nav-links").forEach((navLinks) => {
            if (navLinks.querySelector('[data-lk-admin-nav="1"]')) return;
            const btn = document.createElement("a");
            btn.href = ADMIN_URL;
            btn.className = "top-nav-btn lk-admin-nav-btn";
            btn.setAttribute("data-lk-admin-nav", "1");
            btn.setAttribute("title", "Open Admin Console");
            btn.setAttribute("aria-label", "Open Admin Console");
            btn.innerHTML = '<i class="fa-solid fa-shield-halved" aria-hidden="true"></i> <span class="nav-btn-label">Admin Panel</span>';

            const themeBtn = navLinks.querySelector(".theme-toggle");
            if (themeBtn) {
                navLinks.insertBefore(btn, themeBtn);
            } else {
                navLinks.appendChild(btn);
            }
        });

        // 2. Mobile Offcanvas Drawer (.mobile-nav-links on Homepage)
        document.querySelectorAll(".mobile-nav-links").forEach((mobileNav) => {
            if (mobileNav.querySelector('[data-lk-admin-nav="1"]')) return;
            const btn = document.createElement("a");
            btn.href = ADMIN_URL;
            btn.className = "mobile-nav-btn lk-admin-mobile-btn";
            btn.setAttribute("data-lk-admin-nav", "1");
            btn.innerHTML = '<i class="fa-solid fa-shield-halved" aria-hidden="true"></i> Admin Panel';

            const accountDrop = mobileNav.querySelector(".mobile-account-dropdown");
            if (accountDrop && accountDrop.nextSibling) {
                mobileNav.insertBefore(btn, accountDrop.nextSibling);
            } else {
                mobileNav.prepend(btn);
            }
        });
    }

    // =========================================================
    // LIGHTWEIGHT PWA: SERVICE WORKER, INSTALL UI & ALERTS
    // =========================================================
    const NOTIF_PREF_KEY = "lk_browser_alerts_v1";
    let deferredInstallPrompt = null;

    function isStandaloneMode() {
        try {
            return (
                (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
                window.navigator.standalone === true
            );
        } catch (_) {
            return false;
        }
    }

    function isIOSDevice() {
        const ua = (window.navigator && window.navigator.userAgent ? window.navigator.userAgent : "").toLowerCase();
        return /iphone|ipad|ipod/.test(ua);
    }

    function isEmbeddedIframe() {
        try {
            return window.self !== window.top;
        } catch (_) {
            return true;
        }
    }

    function isMobileBrowser() {
        const ua = (window.navigator && window.navigator.userAgent ? window.navigator.userAgent : "").toLowerCase();
        return /android|iphone|ipad|ipod|mobile/.test(ua);
    }

    function ensurePwaHeadLinks() {
        if (!document.head) return;
        if (!document.head.querySelector('link[rel="manifest"]')) {
            const manifestLink = document.createElement("link");
            manifestLink.rel = "manifest";
            manifestLink.href = "/manifest.webmanifest";
            document.head.appendChild(manifestLink);
        }
        if (!document.head.querySelector('link[rel="apple-touch-icon"]')) {
            const appleIcon = document.createElement("link");
            appleIcon.rel = "apple-touch-icon";
            appleIcon.href = "/icons/apple-touch-icon.png";
            document.head.appendChild(appleIcon);
        }
    }

    function showInstallGuideModal() {
        let modal = document.getElementById("lkIosInstallModal");
        if (!modal) {
            modal = document.createElement("div");
            modal.id = "lkIosInstallModal";
            modal.className = "lk-ios-modal-backdrop";
            modal.setAttribute("role", "dialog");
            modal.setAttribute("aria-modal", "true");
            modal.setAttribute("aria-labelledby", "lkIosInstallTitle");
            modal.innerHTML =
                '<div class="lk-ios-modal-card">' +
                '<h3 id="lkIosInstallTitle">Install LO$TKART</h3>' +
                '<p class="lk-ios-modal-desc" id="lkInstallModalDesc"></p>' +
                '<ol class="lk-ios-modal-steps" id="lkInstallModalSteps"></ol>' +
                '<div class="lk-ios-modal-actions" id="lkInstallModalActions"></div>' +
                "</div>";
            document.body.appendChild(modal);

            const closeModal = () => {
                modal.classList.remove("open");
                modal.setAttribute("hidden", "");
            };
            modal.addEventListener("click", (ev) => {
                if (ev.target === modal || ev.target.closest("#lkIosInstallClose")) closeModal();
            });
            document.addEventListener("keydown", (ev) => {
                if (ev.key === "Escape" && modal.classList.contains("open")) closeModal();
            });
        }

        const titleEl = modal.querySelector("#lkIosInstallTitle");
        const descEl = modal.querySelector("#lkInstallModalDesc");
        const stepsEl = modal.querySelector("#lkInstallModalSteps");
        const actionsEl = modal.querySelector("#lkInstallModalActions");

        const ios = isIOSDevice();
        const inIframe = isEmbeddedIframe();
        const mobile = isMobileBrowser();
        const currentHref = window.location.href;

        if (ios) {
            titleEl.textContent = "Install LO$TKART on iPhone / iPad";
            descEl.textContent = "Add LO$TKART to your home screen for one-tap campus access:";
            stepsEl.innerHTML =
                '<li>Tap the <strong>Share</strong> button in Safari&rsquo;s toolbar.</li>' +
                '<li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>';
            actionsEl.innerHTML =
                '<button type="button" class="lk-ios-modal-close" id="lkIosInstallClose">Got it</button>';
        } else if (inIframe) {
            titleEl.textContent = "Open in Browser to Install";
            descEl.textContent = "Browsers only allow installing web apps from a full browser tab (not inside a preview frame):";
            stepsEl.innerHTML =
                '<li>Click <strong>Open Full App</strong> below to launch LO$TKART in its own tab.</li>' +
                '<li>Click <strong>Install App</strong> (or the install icon in your browser&rsquo;s address bar).</li>';
            actionsEl.innerHTML =
                '<a class="lk-ios-modal-link" href="' + currentHref.replace(/"/g, "&quot;") + '" target="_blank" rel="noopener noreferrer">' +
                '<i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i> Open Full App</a>' +
                '<button type="button" class="lk-ios-modal-close lk-ios-modal-secondary" id="lkIosInstallClose">Close</button>';
        } else if (mobile) {
            titleEl.textContent = "Install LO$TKART App";
            descEl.textContent = "Add LO$TKART to your home screen for fast campus access:";
            stepsEl.innerHTML =
                '<li>Open your browser&rsquo;s menu (<strong>&vellip;</strong>) in the top corner.</li>' +
                '<li>Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.</li>';
            actionsEl.innerHTML =
                '<button type="button" class="lk-ios-modal-close" id="lkIosInstallClose">Got it</button>';
        } else {
            titleEl.textContent = "Install LO$TKART App";
            descEl.textContent = "Install LO$TKART on your device for quick standalone access:";
            stepsEl.innerHTML =
                '<li>In Chrome or Edge, click the <strong>Install</strong> icon at the right edge of the address bar (or open Menu &rarr; <strong>Install LO$TKART</strong>).</li>' +
                '<li>In Safari on Mac, click <strong>File &rarr; Add to Dock</strong>.</li>';
            actionsEl.innerHTML =
                '<button type="button" class="lk-ios-modal-close" id="lkIosInstallClose">Got it</button>';
        }

        modal.removeAttribute("hidden");
        requestAnimationFrame(() => modal.classList.add("open"));
    }

    function syncInstallButtons() {
        const installed = isStandaloneMode();
        const ios = isIOSDevice();
        const canPrompt = Boolean(deferredInstallPrompt);
        const shouldShow = !installed;

        document.querySelectorAll("[data-lk-pwa-install]").forEach((btn) => {
            btn.hidden = !shouldShow;
            const labelSpan = btn.querySelector("[data-lk-pwa-install-label]");
            if (labelSpan) {
                labelSpan.textContent = ios && !canPrompt ? "Install on iOS" : "Install App";
            }
            btn.setAttribute("aria-label", ios && !canPrompt ? "Install LO$TKART on iOS" : "Install LO$TKART App");
        });
    }

    async function promptInstall() {
        if (isStandaloneMode()) {
            if (typeof window.showToast === "function") {
                window.showToast("LO$TKART is already installed on this device.", "info");
            }
            return false;
        }
        if (deferredInstallPrompt) {
            try {
                await deferredInstallPrompt.prompt();
                const choice = await deferredInstallPrompt.userChoice;
                if (choice && choice.outcome === "accepted") {
                    deferredInstallPrompt = null;
                    syncInstallButtons();
                    if (typeof window.showToast === "function") {
                        window.showToast("LO$TKART installed to your device!", "success");
                    }
                    return true;
                }
            } catch (_) {
                // Fall back to install guide modal if native prompt fails
            }
            return false;
        }
        showInstallGuideModal();
        return true;
    }

    function getNotificationState() {
        if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
        if (Notification.permission === "granted" && localStorage.getItem(NOTIF_PREF_KEY) !== "off") {
            return "enabled";
        }
        if (Notification.permission === "denied") {
            return isEmbeddedIframe() ? "iframe" : "denied";
        }
        return "disabled";
    }

    function syncNotificationButtons() {
        const state = getNotificationState();
        document.querySelectorAll("[data-lk-notif-toggle]").forEach((btn) => {
            if (state === "unsupported") {
                btn.hidden = true;
                return;
            }
            btn.hidden = false;
            const isOn = state === "enabled";
            btn.classList.toggle("is-active", isOn);
            btn.setAttribute("aria-pressed", String(isOn));
            const label = btn.querySelector("[data-lk-notif-label]");
            const icon = btn.querySelector("i");
            if (state === "denied") {
                if (label) label.textContent = "Alerts Blocked";
                btn.title = "Browser notifications are blocked in site settings";
            } else if (isOn) {
                if (label) label.textContent = "Alerts On";
                btn.title = "Browser alerts enabled — click to mute";
            } else {
                if (label) label.textContent = "Enable Alerts";
                btn.title = "Get browser alerts for new matches and handover messages";
            }
            if (icon) {
                icon.className = isOn ? "fa-solid fa-bell" : "fa-regular fa-bell";
            }
        });
    }

    async function toggleNotifications() {
        const state = getNotificationState();
        if (state === "unsupported") {
            if (typeof window.showToast === "function") {
                window.showToast("Browser notifications are not supported on this device.", "info");
            }
            return false;
        }
        if (state === "iframe") {
            if (typeof window.showToast === "function") {
                window.showToast("Open LO$TKART in a full browser tab to enable browser notifications. In-app alerts are active.", "info");
            }
            return false;
        }
        if (state === "denied") {
            if (typeof window.showToast === "function") {
                window.showToast("Notifications are blocked in browser settings. Enable them to receive alerts.", "warning");
            }
            syncNotificationButtons();
            return false;
        }
        if (state === "enabled") {
            localStorage.setItem(NOTIF_PREF_KEY, "off");
            syncNotificationButtons();
            if (typeof window.showToast === "function") {
                window.showToast("Browser alerts muted. In-app alerts remain active.", "info");
            }
            return false;
        }
        try {
            const perm =
                Notification.permission === "granted"
                    ? "granted"
                    : await Notification.requestPermission();
            if (perm === "granted") {
                localStorage.setItem(NOTIF_PREF_KEY, "on");
                syncNotificationButtons();
                if (typeof window.showToast === "function") {
                    window.showToast("Browser alerts enabled for matches & handover messages!", "success");
                }
                return true;
            }
            syncNotificationButtons();
            if (typeof window.showToast === "function") {
                window.showToast("Permission not granted. You'll still see alerts in your Dashboard.", "info");
            }
        } catch (_) {
            syncNotificationButtons();
        }
        return false;
    }

    async function dispatchBrowserNotification({ title, body, url = "/homepage/dashboard/dashboard.html", tag = "lostkart-alert" }) {
        if (getNotificationState() !== "enabled") return false;
        try {
            if ("serviceWorker" in navigator) {
                const reg = await navigator.serviceWorker.ready;
                if (reg && typeof reg.showNotification === "function") {
                    await reg.showNotification(title || "LO$TKART Update", {
                        body: body || "",
                        icon: "/icons/pwa-192x192.png",
                        badge: "/icons/pwa-192x192.png",
                        tag,
                        renotify: true,
                        data: { url }
                    });
                    return true;
                }
            }
            const n = new Notification(title || "LO$TKART Update", {
                body: body || "",
                icon: "/icons/pwa-192x192.png",
                tag
            });
            n.onclick = () => {
                window.focus();
                if (url && window.location.pathname !== url) {
                    window.location.href = url;
                }
            };
            return true;
        } catch (_) {
            return false;
        }
    }

    window.addEventListener("beforeinstallprompt", (e) => {
        e.preventDefault();
        deferredInstallPrompt = e;
        syncInstallButtons();
    });

    window.addEventListener("appinstalled", () => {
        deferredInstallPrompt = null;
        syncInstallButtons();
    });

    window.addEventListener("offline", () => {
        if (typeof window.showToast === "function") {
            window.showToast("You're offline — cached pages & saved drafts remain available.", "warning");
        }
    });

    window.addEventListener("online", () => {
        if (typeof window.showToast === "function") {
            window.showToast("Back online — syncing latest campus updates.", "success");
        }
    });

    if ("serviceWorker" in navigator) {
        window.addEventListener("load", () => {
            navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
        });
    }

    window.LostKartPWA = {
        isStandalone: isStandaloneMode,
        isIOS: isIOSDevice,
        canInstall: () => !isStandaloneMode(),
        promptInstall,
        showInstallGuide: showInstallGuideModal,
        showIOSGuide: showInstallGuideModal,
        syncInstallButtons,
        getNotificationState,
        toggleNotifications,
        syncNotificationButtons,
        notify: dispatchBrowserNotification
    };

    ensurePwaHeadLinks();

    document.addEventListener("DOMContentLoaded", () => {
        updateIcon(localStorage.getItem(STORAGE_KEY) || "light");
        initGlobalPullToRefresh();
        syncAdminNavbarButton();
        syncInstallButtons();
        syncNotificationButtons();

        const handlePrefetchIntent = (e) => {
            const link = e.target && e.target.closest ? e.target.closest("a[href]") : null;
            const targetUrl = shouldPrefetchLink(link);
            if (targetUrl) prefetchUrl(targetUrl);
        };

        document.addEventListener("pointerenter", handlePrefetchIntent, true);
        document.addEventListener("touchstart", handlePrefetchIntent, { passive: true });
        document.addEventListener("focusin", handlePrefetchIntent, true);

        // Wire in-app PWA install buttons & opt-in browser alert toggles via delegation
        document.addEventListener("click", (e) => {
            const installBtn = e.target && e.target.closest ? e.target.closest("[data-lk-pwa-install]") : null;
            if (installBtn) {
                e.preventDefault();
                promptInstall();
                return;
            }
            const notifBtn = e.target && e.target.closest ? e.target.closest("[data-lk-notif-toggle]") : null;
            if (notifBtn) {
                e.preventDefault();
                toggleNotifications();
                return;
            }
        });

        // Smooth non-blocking animation overlay between internal page navigations
        document.addEventListener("click", (e) => {
            if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            const link = e.target && e.target.closest ? e.target.closest("a[href]") : null;
            if (link) {
                const targetUrl = shouldPrefetchLink(link);
                if (targetUrl) {
                    startNavTransition(targetUrl);
                }
                return;
            }
            // Also catch back-home / navigation buttons using inline window.location.href
            const navBtn = e.target && e.target.closest ? e.target.closest("button[onclick*='location.href']") : null;
            if (navBtn) {
                const onclickAttr = navBtn.getAttribute("onclick") || "";
                const match = onclickAttr.match(/location\.href\s*=\s*['"]([^'"]+)['"]/);
                if (match && match[1]) {
                    startNavTransition(match[1]);
                }
            }
        });
    });

    window.addEventListener("pageshow", () => {
        syncAdminNavbarButton();
        syncInstallButtons();
        syncNotificationButtons();
    });
})();
