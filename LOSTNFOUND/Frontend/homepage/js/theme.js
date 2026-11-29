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

    document.addEventListener("DOMContentLoaded", () => {
        mountLoader();
        updateIcon(localStorage.getItem(STORAGE_KEY) || "light");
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
