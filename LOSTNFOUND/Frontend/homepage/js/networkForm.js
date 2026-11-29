/**
 * LO$TKART Weak-Network Form Resilience & Smart Image Helper
 * - Client-side Canvas JPEG compression for faster uploads on 2G/3G networks
 * - Automatic form draft saving & restoration via localStorage
 * - Resilient fetch with AbortController timeouts & exponential backoff retries
 * - Offline / weak-network submission outbox queue with automatic recovery sync
 */
(function () {
    const OUTBOX_KEY = "lk_offline_outbox_v1";
    const DRAFT_PREFIX = "lk_form_draft_v1_";
    const CACHE_PREFIX = "lk_api_cache_v1_";
    const MAX_QUEUE_ITEMS = 8;
    const RETRYABLE_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);
    

    function isRetryableStatus(status) {
        if (!status) return true;
        return RETRYABLE_STATUSES.has(Number(status));
    }

    function getRetryDelayMs(attempt, baseMs = 800, maxMs = 6000) {
        return Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attempt)));
    }

    function formatBytes(bytes) {
        if (!bytes || bytes < 1024) return `${bytes || 0} B`;
        if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
        return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    }

    function getAuthToken() {
        const direct =
            localStorage.getItem("token") ||
            localStorage.getItem("jwt_token") ||
            localStorage.getItem("authToken");
        if (direct && direct !== "null" && direct !== "undefined") return direct.trim();
        try {
            const raw = localStorage.getItem("lostkartUser") || localStorage.getItem("user");
            if (raw) {
                const parsed = JSON.parse(raw);
                return parsed.token || parsed.jwt || parsed.accessToken || "";
            }
        } catch (_) {
            // ignore
        }
        return "";
    }

    function notify(message, type = "info") {
        if (typeof window.showToast === "function") {
            window.showToast(message, type);
            return;
        }
        // Lightweight fallback toast if page doesn't have custom showToast
        const existing = document.getElementById("lk-net-toast");
        if (existing) existing.remove();
        const el = document.createElement("div");
        el.id = "lk-net-toast";
        el.className = `lk-net-toast lk-net-toast-${type}`;
        el.textContent = message;
        document.body.appendChild(el);
        requestAnimationFrame(() => el.classList.add("show"));
        setTimeout(() => {
            el.classList.remove("show");
            setTimeout(() => el.remove(), 300);
        }, 4200);
    }

    // =========================================================
    // 1. CLIENT-SIDE SMART IMAGE COMPRESSION
    // =========================================================
    function fileToDataUrl(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ""));
            reader.onerror = () => reject(new Error("Could not read image file"));
            reader.readAsDataURL(file);
        });
    }

    function dataUrlToBlob(dataUrl) {
        const parts = String(dataUrl).split(",");
        if (parts.length < 2) return null;
        const mimeMatch = parts[0].match(/:(.*?);/);
        const mime = mimeMatch ? mimeMatch[1] : "image/jpeg";
        const binary = atob(parts[1]);
        const len = binary.length;
        const arr = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
            arr[i] = binary.charCodeAt(i);
        }
        return new Blob([arr], { type: mime });
    }

    function compressImageFile(file, options = {}) {
        const maxSide = options.maxSide || 1280;
        const quality = options.quality || 0.78;

        if (!file || !file.type || !file.type.startsWith("image/")) {
            return Promise.resolve({
                file,
                originalBytes: file ? file.size : 0,
                compressedBytes: file ? file.size : 0,
                savedPercent: 0,
                dataUrl: null
            });
        }

        // Skip re-encoding animated GIFs or SVGs
        if (file.type === "image/gif" || file.type === "image/svg+xml") {
            return fileToDataUrl(file).then((dataUrl) => ({
                file,
                originalBytes: file.size,
                compressedBytes: file.size,
                savedPercent: 0,
                dataUrl
            }));
        }

        return fileToDataUrl(file).then((rawDataUrl) => {
            return new Promise((resolve) => {
                const img = new Image();
                img.onload = () => {
                    try {
                        let w = img.naturalWidth || img.width || 1;
                        let h = img.naturalHeight || img.height || 1;
                        const needsResize = w > maxSide || h > maxSide;
                        const needsCompress = file.size > 220 * 1024;

                        if (!needsResize && !needsCompress) {
                            resolve({
                                file,
                                originalBytes: file.size,
                                compressedBytes: file.size,
                                savedPercent: 0,
                                dataUrl: rawDataUrl
                            });
                            return;
                        }

                        if (needsResize) {
                            const scale = maxSide / Math.max(w, h);
                            w = Math.max(1, Math.round(w * scale));
                            h = Math.max(1, Math.round(h * scale));
                        }

                        const canvas = document.createElement("canvas");
                        canvas.width = w;
                        canvas.height = h;
                        const ctx = canvas.getContext("2d");
                        if (!ctx) {
                            resolve({
                                file,
                                originalBytes: file.size,
                                compressedBytes: file.size,
                                savedPercent: 0,
                                dataUrl: rawDataUrl
                            });
                            return;
                        }

                        ctx.fillStyle = "#ffffff";
                        ctx.fillRect(0, 0, w, h);
                        ctx.drawImage(img, 0, 0, w, h);

                        const compressedDataUrl = canvas.toDataURL("image/jpeg", quality);
                        const blob = dataUrlToBlob(compressedDataUrl);

                        if (!blob || blob.size >= file.size) {
                            resolve({
                                file,
                                originalBytes: file.size,
                                compressedBytes: file.size,
                                savedPercent: 0,
                                dataUrl: rawDataUrl
                            });
                            return;
                        }

                        const baseName = (file.name || "photo").replace(/\.[^.]+$/, "");
                        const compressedFile = new File([blob], `${baseName}.jpg`, {
                            type: "image/jpeg",
                            lastModified: Date.now()
                        });
                        const savedPercent = Math.max(
                            0,
                            Math.round(((file.size - compressedFile.size) / file.size) * 100)
                        );

                        resolve({
                            file: compressedFile,
                            originalBytes: file.size,
                            compressedBytes: compressedFile.size,
                            savedPercent,
                            dataUrl: compressedDataUrl
                        });
                    } catch (_) {
                        resolve({
                            file,
                            originalBytes: file.size,
                            compressedBytes: file.size,
                            savedPercent: 0,
                            dataUrl: rawDataUrl
                        });
                    }
                };
                img.onerror = () => {
                    resolve({
                        file,
                        originalBytes: file.size,
                        compressedBytes: file.size,
                        savedPercent: 0,
                        dataUrl: rawDataUrl
                    });
                };
                img.src = rawDataUrl;
            });
        });
    }

    // =========================================================
    // 2. FORM DRAFT AUTO-SAVE & RESTORATION
    // =========================================================
    function saveDraft(formKey, data) {
        try {
            localStorage.setItem(
                DRAFT_PREFIX + formKey,
                JSON.stringify({ savedAt: Date.now(), data })
            );
        } catch (_) {
            // Quota exceeded — fail quietly
        }
    }

    function loadDraft(formKey, maxAgeMs = 7 * 24 * 60 * 60 * 1000) {
        try {
            const raw = localStorage.getItem(DRAFT_PREFIX + formKey);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (!parsed || !parsed.data) return null;
            if (parsed.savedAt && Date.now() - parsed.savedAt > maxAgeMs) {
                localStorage.removeItem(DRAFT_PREFIX + formKey);
                return null;
            }
            return parsed.data;
        } catch (_) {
            return null;
        }
    }

    function clearDraft(formKey) {
        try {
            localStorage.removeItem(DRAFT_PREFIX + formKey);
        } catch (_) {
            // ignore
        }
    }

    function attachFormDraft(formEl, formKey, fieldIds) {
        if (!formEl || !Array.isArray(fieldIds)) return { clear: () => clearDraft(formKey) };

        const saved = loadDraft(formKey);
        let restoredAny = false;
        if (saved) {
            fieldIds.forEach((id) => {
                const el = document.getElementById(id);
                if (el && saved[id] !== undefined && saved[id] !== null && saved[id] !== "") {
                    el.value = saved[id];
                    restoredAny = true;
                }
            });
        }

        let timer = null;
        const persistNow = () => {
            clearTimeout(timer);
            const payload = {};
            let hasContent = false;
            fieldIds.forEach((id) => {
                const el = document.getElementById(id);
                if (el) {
                    const val = el.value;
                    payload[id] = val;
                    if (String(val || "").trim()) hasContent = true;
                }
            });
            if (hasContent) {
                saveDraft(formKey, payload);
            } else {
                clearDraft(formKey);
            }
        };

        const persistDebounced = () => {
            clearTimeout(timer);
            timer = setTimeout(persistNow, 220);
        };

        fieldIds.forEach((id) => {
            const el = document.getElementById(id);
            if (el) {
                el.addEventListener("input", persistDebounced);
                el.addEventListener("change", persistNow);
            }
        });

        window.addEventListener("pagehide", persistNow);
        window.addEventListener("beforeunload", persistNow);

        return {
            restored: restoredAny,
            flush: persistNow,
            clear: () => {
                clearTimeout(timer);
                clearDraft(formKey);
            }
        };
    }

    // =========================================================
    // 3. RESILIENT FETCH WITH TIMEOUT & BACKOFF RETRIES
    // =========================================================
    async function resilientFetch(url, fetchOptions = {}, config = {}) {
        const retries = config.retries !== undefined ? config.retries : 2;
        const timeoutMs = config.timeoutMs || 12000;
        const onRetry = typeof config.onRetry === "function" ? config.onRetry : null;

        let lastError = null;
        let lastResponse = null;

        for (let attempt = 0; attempt <= retries; attempt++) {
            if (typeof navigator !== "undefined" && navigator.onLine === false) {
                const offlineErr = new Error("Offline");
                offlineErr.isOffline = true;
                throw offlineErr;
            }

            const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
            const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

            try {
                const opts = { ...fetchOptions };
                if (controller) opts.signal = controller.signal;

                const response = await fetch(url, opts);
                if (timer) clearTimeout(timer);

                if (response.ok || !isRetryableStatus(response.status)) {
                    return response;
                }

                lastResponse = response;
                if (attempt < retries) {
                    const delay = getRetryDelayMs(attempt);
                    if (onRetry) onRetry(attempt + 1, retries + 1, delay);
                    await new Promise((r) => setTimeout(r, delay));
                    continue;
                }
                return response;
            } catch (err) {
                if (timer) clearTimeout(timer);
                lastError = err;
                if (attempt < retries) {
                    const delay = getRetryDelayMs(attempt);
                    if (onRetry) onRetry(attempt + 1, retries + 1, delay);
                    await new Promise((r) => setTimeout(r, delay));
                    continue;
                }
            }
        }

        if (lastResponse) return lastResponse;
        throw lastError || new Error("Network request failed");
    }

    // =========================================================
    // 4. OFFLINE / WEAK-NETWORK OUTBOX QUEUE & AUTO-SYNC
    // =========================================================
    function getOutbox() {
        try {
            const raw = localStorage.getItem(OUTBOX_KEY);
            if (!raw) return [];
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed : [];
        } catch (_) {
            return [];
        }
    }

    function setOutbox(items) {
        try {
            localStorage.setItem(OUTBOX_KEY, JSON.stringify(items.slice(-MAX_QUEUE_ITEMS)));
            window.dispatchEvent(new CustomEvent("lk:outbox-changed", { detail: { count: items.length } }));
            return true;
        } catch (_) {
            return false;
        }
    }

    function enqueueSubmission(entry) {
        const list = getOutbox();
        const item = {
            id: `lkq_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            endpoint: entry.endpoint,
            method: (entry.method || "POST").toUpperCase(),
            bodyType: entry.bodyType || "formdata", // "formdata" | "json"
            typeLabel: entry.typeLabel || "Submission",
            fields: entry.fields || {},
            fileDataUrl: entry.fileDataUrl || null,
            fileName: entry.fileName || "photo.jpg",
            fileFieldName: entry.fileFieldName || "image",
            createdAt: Date.now()
        };
        list.push(item);

        // If image dataUrl is too big for localStorage, retry saving without excess old entries
        if (!setOutbox(list)) {
            const trimmed = list.slice(-2);
            if (!setOutbox(trimmed)) {
                return false;
            }
        }
        return item;
    }

    let isFlushing = false;

    async function flushOutbox(options = {}) {
        const silent = Boolean(options.silent);
        if (isFlushing) return { synced: 0, remaining: getOutbox().length };
        if (typeof navigator !== "undefined" && navigator.onLine === false) {
            return { synced: 0, remaining: getOutbox().length };
        }

        const queue = getOutbox();
        if (queue.length === 0) return { synced: 0, remaining: 0 };

        isFlushing = true;
        let syncedCount = 0;
        const remaining = [];
        const token = getAuthToken();

        for (const item of queue) {
            try {
                const headers = {};
                if (token) headers["Authorization"] = `Bearer ${token}`;

                let body;
                if (item.bodyType === "json") {
                    headers["Content-Type"] = "application/json";
                    body = JSON.stringify(item.fields || {});
                } else {
                    const formData = new FormData();
                    Object.entries(item.fields || {}).forEach(([k, v]) => {
                        if (v !== undefined && v !== null) formData.append(k, String(v));
                    });
                    if (item.fileDataUrl) {
                        const blob = dataUrlToBlob(item.fileDataUrl);
                        if (blob) {
                            formData.append(item.fileFieldName || "image", blob, item.fileName || "photo.jpg");
                        }
                    }
                    body = formData;
                }

                const res = await resilientFetch(
                    item.endpoint,
                    { method: item.method || "POST", headers, body },
                    { retries: 1, timeoutMs: 14000 }
                );

                if (res.ok) {
                    syncedCount++;
                } else if (!isRetryableStatus(res.status)) {
                    // Permanent 4xx validation error — drop from queue to avoid infinite loop
                    console.warn("Dropping non-retryable queued item:", item.id, res.status);
                } else {
                    remaining.push(item);
                }
            } catch (_) {
                remaining.push(item);
            }
        }

        setOutbox(remaining);
        isFlushing = false;

        if (syncedCount > 0 && !silent) {
            notify(
                syncedCount === 1
                    ? "Your queued submission was synced automatically!"
                    : `${syncedCount} queued submissions were synced automatically!`,
                "success"
            );
        }

        return { synced: syncedCount, remaining: remaining.length };
    }

    /**
     * Renders a compact pending-queue banner ONLY when queued items exist.
     * Stays completely hidden (zero clutter) when the outbox is empty.
     */
    function mountOutboxBanner(containerEl) {
        if (!containerEl) return;

        const render = () => {
            const list = getOutbox();
            let banner = containerEl.querySelector(".lk-outbox-banner");

            if (list.length === 0) {
                if (banner) banner.remove();
                return;
            }

            if (!banner) {
                banner = document.createElement("div");
                banner.className = "lk-outbox-banner";
                banner.setAttribute("role", "status");
                banner.setAttribute("aria-live", "polite");
                containerEl.prepend(banner);
            }

            const countLabel =
                list.length === 1
                    ? `1 pending upload saved offline (${list[0].typeLabel})`
                    : `${list.length} pending uploads saved offline`;

            banner.innerHTML = "";

            const textWrap = document.createElement("div");
            textWrap.className = "lk-outbox-text";
            const icon = document.createElement("i");
            icon.className = "fa-solid fa-cloud-arrow-up";
            const span = document.createElement("span");
            span.textContent = countLabel;
            textWrap.appendChild(icon);
            textWrap.appendChild(span);

            const syncBtn = document.createElement("button");
            syncBtn.type = "button";
            syncBtn.className = "lk-outbox-sync-btn";
            syncBtn.textContent = "Sync Now";
            syncBtn.addEventListener("click", async () => {
                syncBtn.disabled = true;
                syncBtn.textContent = "Syncing...";
                const result = await flushOutbox({ silent: false });
                if (result.remaining > 0 && result.synced === 0) {
                    notify("Still unable to reach the server. Your submission stays safely saved.", "warning");
                }
                render();
            });

            banner.appendChild(textWrap);
            banner.appendChild(syncBtn);
        };

        render();
        window.addEventListener("lk:outbox-changed", render);
        window.addEventListener("online", () => {
            flushOutbox({ silent: false }).then(render);
        });
    }

    // =========================================================
    // 5. LIGHTWEIGHT API READ CACHE (FOR WEAK NETWORKS)
    // =========================================================
    function saveApiCache(key, data) {
        try {
            localStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ savedAt: Date.now(), data }));
        } catch (_) {
            // ignore
        }
    }

    function loadApiCache(key, maxAgeMs = 24 * 60 * 60 * 1000) {
        try {
            const raw = localStorage.getItem(CACHE_PREFIX + key);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (!parsed || Date.now() - (parsed.savedAt || 0) > maxAgeMs) return null;
            return parsed.data;
        } catch (_) {
            return null;
        }
    }

    // Auto-sync queued items when browser comes online or shortly after load
    window.addEventListener("online", () => {
        if (getOutbox().length > 0) {
            flushOutbox({ silent: false });
        }
    });

    window.addEventListener("load", () => {
        if (getOutbox().length > 0 && navigator.onLine !== false) {
            setTimeout(() => flushOutbox({ silent: false }), 1500);
        }
    });

    window.LostKartNet = {
        compressImageFile,
        fileToDataUrl,
        formatBytes,
        saveDraft,
        loadDraft,
        clearDraft,
        attachFormDraft,
        resilientFetch,
        getOutbox,
        enqueueSubmission,
        flushOutbox,
        mountOutboxBanner,
        saveApiCache,
        loadApiCache,
        isRetryableStatus
    };
})();
