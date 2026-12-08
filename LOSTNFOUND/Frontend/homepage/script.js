/**
 * LO$TKART Homepage Interactive Controller
 * - Safe personalized user greeting (XSS-safe textContent)
 * - Smooth rotating hero tagline highlights
 * - Live campus activity stats count-up (with weak-network cache fallback)
 * - IntersectionObserver staggered section reveals
 * - Scroll progress bar, active section nav indicator & Back-to-Top button
 * - Subtle pointer spotlight sheen on category & workflow cards
 * - Account dropdown & mobile drawer anchor navigation
 */
document.addEventListener("DOMContentLoaded", function () {
    const prefersReducedMotion =
        window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // 1. Safe User Greeting (replaces Pro-only fa-hand-wave with free fa-hand)
    const userStr = localStorage.getItem("lostkartUser");
    if (userStr) {
        try {
            const user = JSON.parse(userStr);
            const userName = (user.name || user.fullName || "").trim();
            const greetingEl = document.getElementById("userGreeting");
            if (userName && greetingEl) {
                greetingEl.innerHTML = "";
                const icon = document.createElement("i");
                icon.className = "fa-solid fa-hand";
                icon.style.color = "#ffcc00";
                icon.style.marginRight = "8px";
                icon.setAttribute("aria-hidden", "true");
                greetingEl.appendChild(icon);
                greetingEl.appendChild(document.createTextNode(`Welcome back, ${userName}!`));
            }
        } catch (_) {
            // ignore malformed cached user
        }
    }

    // 2. Rotating Hero Taglines
    const taglineEl = document.getElementById("heroTagline");
    const taglines = [
        "Report what you found, track what you lost.",
        "Verified claims that reunite items safely.",
        "Built for fast, campus-wide item recovery."
    ];
    if (taglineEl && !prefersReducedMotion) {
        let idx = 0;
        setInterval(() => {
            idx = (idx + 1) % taglines.length;
            taglineEl.classList.add("tagline-fade");
            setTimeout(() => {
                taglineEl.textContent = taglines[idx];
                taglineEl.classList.remove("tagline-fade");
            }, 340);
        }, 4200);
    }

    // 3. Animated Live Campus Stats Strip
    function animateCount(el, target) {
        if (!el) return;
        const safeTarget = Math.max(0, Number(target) || 0);
        if (prefersReducedMotion || safeTarget === 0) {
            el.textContent = String(safeTarget);
            return;
        }
        const duration = 680;
        const start = performance.now();
        function step(now) {
            const progress = Math.min(1, (now - start) / duration);
            const eased = 1 - Math.pow(1 - progress, 3);
            el.textContent = String(Math.round(safeTarget * eased));
            if (progress < 1) requestAnimationFrame(step);
        }
        requestAnimationFrame(step);
    }

    async function loadCampusStats() {
        const totalEl = document.getElementById("statTotalItems");
        const foundEl = document.getElementById("statFoundItems");
        const lostEl = document.getElementById("statLostItems");
        if (!totalEl || !foundEl || !lostEl) return;

        const net = window.LostKartNet;
        let lastStatsKey = "";

        const applyStats = (items, instant = false) => {
            if (!Array.isArray(items)) return;
            const total = items.length;
            const found = items.filter((i) => i && String(i.status || i.type || "").toLowerCase() === "found").length;
            const lost = items.filter((i) => i && String(i.status || i.type || "").toLowerCase() === "lost").length;
            const statsKey = `${total}:${found}:${lost}`;
            if (statsKey === lastStatsKey) return;
            lastStatsKey = statsKey;

            if (instant) {
                totalEl.textContent = String(total);
                foundEl.textContent = String(found);
                lostEl.textContent = String(lost);
            } else {
                animateCount(totalEl, total);
                animateCount(foundEl, found);
                animateCount(lostEl, lost);
            }
        };

        // Paint immediately from cached inventory (0ms perceived load)
        const cached = net ? net.loadApiCache("inventory_items") : null;
        if (Array.isArray(cached)) {
            applyStats(cached, true);
        }

        try {
            const fetcher = net
                ? net.resilientFetch("/api/items", { method: "GET" }, { retries: 1, timeoutMs: 5000 })
                : fetch("/api/items");
            const res = await fetcher;
            if (!res.ok) throw new Error("Stats request failed");
            const items = await res.json();
            if (Array.isArray(items)) {
                if (net) net.saveApiCache("inventory_items", items);
                applyStats(items, Boolean(cached));
            }
        } catch (_) {
            if (!lastStatsKey) {
                totalEl.textContent = "—";
                foundEl.textContent = "—";
                lostEl.textContent = "—";
            }
        }
    }
    loadCampusStats();

    // 4. IntersectionObserver Scroll Reveals (zero scroll-jank layout thrashing)
    const reveals = document.querySelectorAll(".reveal");
    if ("IntersectionObserver" in window && !prefersReducedMotion) {
        const revealObserver = new IntersectionObserver(
            (entries, obs) => {
                entries.forEach((entry) => {
                    if (entry.isIntersecting) {
                        entry.target.classList.add("active");
                        obs.unobserve(entry.target);
                    }
                });
            },
            { threshold: 0.1, rootMargin: "0px 0px -60px 0px" }
        );
        reveals.forEach((el) => revealObserver.observe(el));
    } else {
        reveals.forEach((el) => el.classList.add("active"));
    }

    // 5. Scroll Progress Bar + Back to Top + Active Nav Highlighting
    const progressBar = document.getElementById("lkScrollProgress");
    const backToTopBtn = document.getElementById("backToTopBtn");
    const navLinks = Array.from(document.querySelectorAll(".top-nav-btn[href^='#']"));
    const watchedSections = navLinks
        .map((link) => {
            const target = document.querySelector(link.getAttribute("href"));
            return target ? { link, target } : null;
        })
        .filter(Boolean);

    let scrollTicking = false;
    function handleScrollFrame() {
        scrollTicking = false;
        const scrollTop = window.scrollY || document.documentElement.scrollTop || 0;
        const docHeight = document.documentElement.scrollHeight - window.innerHeight;
        const pct = docHeight > 0 ? Math.min(100, Math.max(0, (scrollTop / docHeight) * 100)) : 0;

        if (progressBar) {
            progressBar.style.width = `${pct.toFixed(1)}%`;
        }

        if (backToTopBtn) {
            if (scrollTop > 320) {
                backToTopBtn.classList.add("visible");
            } else {
                backToTopBtn.classList.remove("visible");
            }
        }

        if (watchedSections.length > 0) {
            let activeLink = null;
            for (const entry of watchedSections) {
                const rect = entry.target.getBoundingClientRect();
                if (rect.top <= 160) {
                    activeLink = entry.link;
                }
            }
            watchedSections.forEach(({ link }) => {
                link.classList.toggle("nav-active", link === activeLink);
            });
        }
    }

    window.addEventListener(
        "scroll",
        () => {
            if (!scrollTicking) {
                scrollTicking = true;
                requestAnimationFrame(handleScrollFrame);
            }
        },
        { passive: true }
    );
    handleScrollFrame();

    if (backToTopBtn) {
        backToTopBtn.addEventListener("click", () => {
            window.scrollTo({ top: 0, behavior: prefersReducedMotion ? "auto" : "smooth" });
        });
    }

    // 6. Subtle Interactive Spotlight Sheen on Desktop Cards
    if (!prefersReducedMotion && window.matchMedia("(hover: hover)").matches) {
        document.querySelectorAll(".category-box, .step-box").forEach((card) => {
            card.addEventListener("pointermove", (e) => {
                const rect = card.getBoundingClientRect();
                const x = ((e.clientX - rect.left) / rect.width) * 100;
                const y = ((e.clientY - rect.top) / rect.height) * 100;
                card.style.setProperty("--mx", `${x.toFixed(1)}%`);
                card.style.setProperty("--my", `${y.toFixed(1)}%`);
            });
        });
    }

    // 7. Account Dropdown Toggle
    document.querySelectorAll(".account-dropdown").forEach(function (dropdown) {
        const toggle = dropdown.querySelector(".account-dropdown-toggle");
        if (!toggle) return;
        toggle.addEventListener("click", function (event) {
            event.stopPropagation();
            document.querySelectorAll(".account-dropdown").forEach(function (other) {
                if (other !== dropdown) {
                    other.classList.remove("open");
                    const otherToggle = other.querySelector(".account-dropdown-toggle");
                    if (otherToggle) otherToggle.setAttribute("aria-expanded", "false");
                }
            });
            const isOpen = dropdown.classList.toggle("open");
            toggle.setAttribute("aria-expanded", String(isOpen));
        });
    });

    document.addEventListener("click", function () {
        document.querySelectorAll(".account-dropdown").forEach(function (dropdown) {
            dropdown.classList.remove("open");
            const toggle = dropdown.querySelector(".account-dropdown-toggle");
            if (toggle) toggle.setAttribute("aria-expanded", "false");
        });
    });

    // 8. Mobile Drawer Smooth Anchor Scroll
    document.querySelectorAll(".mobile-nav-btn").forEach(function (link) {
        link.addEventListener("click", function (e) {
            const targetId = this.getAttribute("href");
            if (targetId && targetId.startsWith("#")) {
                e.preventDefault();
                const drawerElement = document.getElementById("mobileNavbarDrawer");
                if (window.bootstrap && drawerElement) {
                    const drawer = window.bootstrap.Offcanvas.getInstance(drawerElement);
                    if (drawer) drawer.hide();
                }
                setTimeout(() => {
                    const targetElement = document.querySelector(targetId);
                    if (targetElement) {
                        const yOffset = -75;
                        const y = targetElement.getBoundingClientRect().top + window.pageYOffset + yOffset;
                        window.scrollTo({ top: y, behavior: prefersReducedMotion ? "auto" : "smooth" });
                    }
                }, 280);
            }
        });
    });

    // 9. Central Hero Logo 360° Theme-Color Border Animation
    //    - Desktop: hover-only via CSS (@media hover: hover)
    //    - Mobile tap / keyboard activation & page load/reload: timed animation (limited duration)
    const heroLogoBtn = document.getElementById("heroLogoBtn");
    const LOGO_ANIM_DURATION_MS = 2300;
    let logoAnimTimer = null;

    function triggerTimedLogoAnimation(durationMs = LOGO_ANIM_DURATION_MS) {
        if (!heroLogoBtn || prefersReducedMotion) return;
        if (logoAnimTimer) {
            clearTimeout(logoAnimTimer);
            logoAnimTimer = null;
        }
        heroLogoBtn.classList.remove("is-border-animating");
        // Force reflow so tapping again cleanly restarts the 360° sweep
        void heroLogoBtn.offsetWidth;
        heroLogoBtn.classList.add("is-border-animating");
        heroLogoBtn.setAttribute("data-logo-animating", "true");

        logoAnimTimer = setTimeout(() => {
            heroLogoBtn.classList.remove("is-border-animating");
            heroLogoBtn.setAttribute("data-logo-animating", "false");
            logoAnimTimer = null;
        }, durationMs);
    }

    if (heroLogoBtn) {
        // Trigger briefly on page load / reload for a limited time only
        triggerTimedLogoAnimation(LOGO_ANIM_DURATION_MS);

        // Mobile click/tap (or keyboard Enter/Space) triggers the timed border spin
        heroLogoBtn.addEventListener("click", () => {
            triggerTimedLogoAnimation(LOGO_ANIM_DURATION_MS);
        });

        heroLogoBtn.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                triggerTimedLogoAnimation(LOGO_ANIM_DURATION_MS);
            }
        });
    }
});

