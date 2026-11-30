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
    // GLOBAL BRANDED LOADING SCREEN
    // =========================================================
    const loaderStartTime = Date.now();
    let loaderHidden = false;
    let loaderEl = null;

    function createLoaderElement() {
        const existing = document.getElementById("lk-page-loader");
        if (existing) return existing;

        const overlay = document.createElement("div");
        overlay.id = "lk-page-loader";
        overlay.className = "lk-loader-overlay";
        overlay.setAttribute("role", "status");
        overlay.setAttribute("aria-live", "polite");
        overlay.setAttribute("aria-label", "Loading LO$TKART");

        overlay.innerHTML = `
            <div class="lk-loader-card">
                <div class="lk-loader-emblem">
                    <div class="lk-loader-ring" aria-hidden="true"></div>
                    <img src="/Images/logo.jpg" alt="LO$TKART Logo" class="lk-loader-logo" onerror="this.style.display='none'">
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

    function mountLoader() {
        if (loaderEl || !document.body) return;
        loaderEl = createLoaderElement();
        if (!loaderEl.parentNode) {
            document.body.prepend(loaderEl);
        }
        if (loaderHidden) {
            loaderEl.classList.add("lk-loader-hidden");
        }
    }

    function hideLoader(immediate) {
        loaderHidden = true;
        const doHide = () => {
            if (!loaderEl) loaderEl = document.getElementById("lk-page-loader");
            if (loaderEl) {
                loaderEl.classList.add("lk-loader-hidden");
                loaderEl.setAttribute("aria-hidden", "true");
            }
        };

        if (immediate) {
            doHide();
            return;
        }

        const elapsed = Date.now() - loaderStartTime;
        const minDisplayMs = 140;
        const remaining = Math.max(0, minDisplayMs - elapsed);
        setTimeout(doHide, remaining);
    }

    function showLoader(message) {
        loaderHidden = false;
        mountLoader();
        if (!loaderEl) loaderEl = document.getElementById("lk-page-loader");
        if (!loaderEl) return;
        const textEl = loaderEl.querySelector("#lkLoaderText");
        if (textEl && message) {
            textEl.textContent = message;
        }
        loaderEl.classList.remove("lk-loader-hidden");
        loaderEl.removeAttribute("aria-hidden");
    }

    window.LostKartLoader = {
        show: showLoader,
        hide: () => hideLoader(true)
    };

    // Mount as early as possible when <body> enters the DOM
    if (document.body) {
        mountLoader();
    } else {
        const observer = new MutationObserver(() => {
            if (document.body) {
                mountLoader();
                observer.disconnect();
            }
        });
        observer.observe(document.documentElement, { childList: true });
    }

    // Dismiss smoothly once DOM is ready (don't block on slow external analytics/CDN loads)
    window.addEventListener("load", () => hideLoader(false));

    // Fast safety fallback so the loading screen never delays weak networks
    setTimeout(() => hideLoader(true), 900);

    // Ensure loader is hidden when returning via browser Back/Forward cache
    window.addEventListener("pageshow", () => {
        updateIcon(localStorage.getItem(STORAGE_KEY) || "light");
        hideLoader(true);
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
            setTimeout(() => {
                // Reload the exact current page (preserving path, query string & hash)
                window.location.reload();
            }, 240);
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

    document.addEventListener("DOMContentLoaded", () => {
        mountLoader();
        updateIcon(localStorage.getItem(STORAGE_KEY) || "light");
        initGlobalPullToRefresh();
        requestAnimationFrame(() => hideLoader(false));

        // Show subtle transition loader when navigating to another internal page
        document.addEventListener("click", (e) => {
            const link = e.target.closest("a[href]");
            if (!link) return;
            if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            if (link.target === "_blank" || link.hasAttribute("download")) return;

            const href = link.getAttribute("href") || "";
            if (
                !href ||
                href.startsWith("#") ||
                href.startsWith("mailto:") ||
                href.startsWith("tel:") ||
                href.startsWith("javascript:")
            ) {
                return;
            }

            try {
                const resolved = new URL(link.href, window.location.href);
                if (resolved.origin === window.location.origin && resolved.pathname !== window.location.pathname) {
                    showLoader("Opening page...");
                }
            } catch (_) {
                // Ignore malformed URLs
            }
        });
    });
})();
