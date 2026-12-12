// DOM Element Selectors
const searchInput = document.getElementById("searchInput");
const statusFilter = document.getElementById("statusFilter");
const reportTable = document.getElementById("reportTable");
const noResults = document.getElementById("noResults");

const totalCountEl = document.getElementById("totalCount");
const pendingCountEl = document.getElementById("pendingCount");
const approvedCountEl = document.getElementById("approvedCount");
const resolvedCountEl = document.getElementById("resolvedCount");

// Global state holding reports
let reports = [];

function getReportsCacheKey(token) {
    try {
        const rawUser = localStorage.getItem("lostkartUser");
        if (rawUser) {
            const parsed = JSON.parse(rawUser);
            const uid = parsed && (parsed._id || parsed.id || parsed.email);
            if (uid) return `my_reports_${String(uid).slice(0, 32)}`;
        }
    } catch (_) {
        // fallback to token suffix
    }
    return `my_reports_${String(token || "").slice(-12)}`;
}

/**
 * 1. Fetch reports from backend API (Stale-While-Revalidate instant cache + live refresh)
 */
async function loadReports() {
    // Check all common token key names used in login scripts
    const token =
        localStorage.getItem("token") ||
        localStorage.getItem("jwt_token") ||
        localStorage.getItem("authToken");

    if (!token) {
        reportTable.innerHTML = "";
        noResults.style.display = "block";
        noResults.textContent = "Please log in to view your submitted reports.";
        return;
    }

    const net = window.LostKartNet;
    const containerEl = document.querySelector(".container");
    if (net && containerEl) {
        net.mountOutboxBanner(containerEl);
    }

    const cacheKey = getReportsCacheKey(token);
    const cached = net ? net.loadApiCache(cacheKey) : null;
    let renderedFromCache = false;
    let cachedSnapshot = "";

    if (Array.isArray(cached)) {
        reports = cached;
        cachedSnapshot = JSON.stringify(cached);
        renderedFromCache = true;
        updateSummaryCards(reports, true);
        handleFilter();
    }

    try {
        const fetcher = net
            ? net.resilientFetch(
                  "/api/items/my-reports",
                  {
                      method: "GET",
                      headers: {
                          "Authorization": `Bearer ${token}`,
                          "Content-Type": "application/json"
                      }
                  },
                  { retries: 2, timeoutMs: 9000 }
              )
            : fetch("/api/items/my-reports", {
                  method: "GET",
                  headers: {
                      "Authorization": `Bearer ${token}`,
                      "Content-Type": "application/json"
                  }
              });

        const response = await fetcher;

        if (!response.ok) {
            throw new Error(`Server returned status ${response.status}`);
        }

        const rawData = await response.json();
        const itemsArray = Array.isArray(rawData) ? rawData : (rawData.items || rawData.data || []);

        // Safely map database fields (handling reported items & user-submitted claims)
        const freshReports = itemsArray.map(item => {
            const isClaimRecord =
                String(item.recordKind || "").toLowerCase() === "claim" ||
                String(item.status || "").toLowerCase() === "claimed";

            const rawStatus = String(
                item.verificationStatus || item.claimStatus || item.status || "pending"
            ).toLowerCase();

            let displayStatus = "Pending";
            if (rawStatus === "approved") displayStatus = "Approved";
            else if (rawStatus === "rejected") displayStatus = "Rejected";
            else if (rawStatus === "returned") displayStatus = "Returned";
            else if (rawStatus === "claimed" || rawStatus === "verified" || rawStatus === "resolved") {
                displayStatus = "Claimed";
            }

            const rawType = isClaimRecord
                ? "claimed"
                : String(item.status || item.type || "found").toLowerCase();
            const displayType =
                rawType === "claimed"
                    ? "Claimed"
                    : rawType === "lost"
                      ? "Lost"
                      : "Found";

            const rawDate = item.createdAt || item.date || item.dateLost || item.dateFound;
            const formattedDate = rawDate
                ? new Date(rawDate).toLocaleDateString("en-GB")
                : "N/A";

            const rawCat = String(item.category || "Other");
            const displayCategory = rawCat.toLowerCase() === "stationary" ? "Stationery" : rawCat;

            const rawReason = String(
                item.rejectionReason || item.rejection_reason || item.adminNotes || ""
            ).trim();
            const rejectionReason =
                displayStatus === "Rejected"
                    ? rawReason || "No specific reason provided by admin."
                    : "";

            return {
                recordKind: isClaimRecord ? "claim" : "report",
                name: String(item.itemName || item.title || item.name || "Unnamed Item"),
                category: displayCategory,
                type: displayType,
                date: formattedDate,
                status: displayStatus,
                rejectionReason,
                handoverId: item.handoverId ? String(item.handoverId) : "",
                handoverStatus: item.handoverStatus ? String(item.handoverStatus) : "",
                pinCode: /^\d{6}$/.test(String(item.pinCode || "")) ? String(item.pinCode) : ""
            };
        });

        reports = freshReports;
        if (net) net.saveApiCache(cacheKey, freshReports);

        const freshSnapshot = JSON.stringify(freshReports);
        if (!renderedFromCache || freshSnapshot !== cachedSnapshot) {
            updateSummaryCards(reports, renderedFromCache);
            handleFilter();
        }

    } catch (err) {
        console.warn("Error loading dashboard data:", err);
        if (renderedFromCache) {
            if (typeof showToast === "function") {
                showToast("Showing your saved reports while connection recovers.", "info");
            }
            return;
        }
        reportTable.innerHTML = "";
        noResults.style.display = "block";
        noResults.textContent = "Could not load your reports right now. Please check your internet connection and try again.";
    }
}

window.refreshDashboardReports = loadReports;

/**
 * 2. Update summary card counts (with smooth count-up animation)
 */
function animateKpi(el, target, instant = false) {
    if (!el) return;
    const safeTarget = Math.max(0, Number(target) || 0);
    const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (instant || reduced || safeTarget === 0) {
        el.textContent = String(safeTarget);
        return;
    }
    const duration = 560;
    const start = performance.now();
    function tick(now) {
        const progress = Math.min(1, (now - start) / duration);
        const eased = 1 - Math.pow(1 - progress, 3);
        el.textContent = String(Math.round(safeTarget * eased));
        if (progress < 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
}

function updateSummaryCards(data, instant = false) {
    animateKpi(totalCountEl, data.length, instant);
    animateKpi(pendingCountEl, data.filter(r => r.status.toLowerCase() === "pending").length, instant);
    animateKpi(approvedCountEl, data.filter(r => r.status.toLowerCase() === "approved").length, instant);
    animateKpi(
        resolvedCountEl,
        data.filter(r => {
            const st = r.status.toLowerCase();
            return st === "claimed" || st === "resolved" || st === "returned";
        }).length,
        instant
    );
}

function formatPinSpacing(code) {
    if (!/^\d{6}$/.test(String(code || ""))) return "";
    const s = String(code);
    return `${s.slice(0, 3)} ${s.slice(3)}`;
}

/**
 * 3. Render reports to HTML table
 */
function renderTable(dataToDisplay) {
    reportTable.innerHTML = "";

    if (dataToDisplay.length === 0) {
        noResults.style.display = "block";
        noResults.innerHTML = `
    <div class="empty-state">
        <i class="fa-solid fa-inbox"></i>
        <h4>No reports found</h4>
        <p>Try changing the filter, or report or claim an item.</p>
    </div>
`;
        return;
    }

    noResults.style.display = "none";

    dataToDisplay.forEach(item => {
        const tr = document.createElement("tr");

        const lowerType = item.type.toLowerCase();
        const typeClass = lowerType === "lost" ? "lost" : lowerType === "claimed" ? "claimed" : "found";
        const statusClass = item.status.toLowerCase();

        const rejectionHtml =
            statusClass === "rejected"
                ? `<div class="rejection-reason-note" role="note">
                       <i class="fa-solid fa-circle-info" aria-hidden="true"></i>
                       <span><strong>Reason:</strong> ${escapeHtml(item.rejectionReason || "No specific reason provided by admin.")}</span>
                   </div>`
                : "";

        let handoverActionHtml = "";
        if (item.handoverId && item.handoverStatus === "active") {
            const pinBadgeHtml = item.pinCode
                ? `<span class="row-pin-chip tabular-num" title="Share this 6-digit PIN with the reporter at pickup">
                       <i class="fa-solid fa-key" aria-hidden="true"></i>
                       PIN: <strong>${escapeHtml(formatPinSpacing(item.pinCode))}</strong>
                   </span>`
                : "";
            const btnLabel = item.pinCode ? "Open Chat & PIN" : "Open Handover Chat";
            handoverActionHtml = `
                <div class="row-handover-actions">
                    ${pinBadgeHtml}
                    <button type="button" class="row-handover-btn" data-open-handover="${escapeHtml(item.handoverId)}">
                        <i class="fa-solid fa-comments" aria-hidden="true"></i>
                        <span>${btnLabel}</span>
                    </button>
                </div>`;
        } else if (item.handoverId && item.handoverStatus === "completed") {
            handoverActionHtml = `
                <div class="row-handover-actions">
                    <button type="button" class="row-handover-btn is-completed" data-open-handover="${escapeHtml(item.handoverId)}">
                        <i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i>
                        <span>View Handover</span>
                    </button>
                </div>`;
        }

        tr.innerHTML = `
            <td>${escapeHtml(item.name)}</td>
            <td>${escapeHtml(item.category)}</td>
            <td><span class="type ${typeClass}">${escapeHtml(item.type)}</span></td>
            <td>${escapeHtml(item.date)}</td>
            <td class="status-cell">
                <span class="status ${statusClass}">${escapeHtml(item.status)}</span>
                ${handoverActionHtml}
                ${rejectionHtml}
            </td>
        `;

        reportTable.appendChild(tr);
    });
}

/**
 * 4. Filter and search handler
 */
function handleFilter() {
    const searchTerm = searchInput.value.trim().toLowerCase();
    const selectedStatus = statusFilter.value.toLowerCase();

    const filtered = reports.filter(item => {
        const matchesSearch =
            item.name.toLowerCase().includes(searchTerm) ||
            item.category.toLowerCase().includes(searchTerm) ||
            item.type.toLowerCase().includes(searchTerm) ||
            item.status.toLowerCase().includes(searchTerm) ||
            String(item.rejectionReason || "").toLowerCase().includes(searchTerm);

        const st = item.status.toLowerCase();
        const matchesStatus =
            selectedStatus === "all" ||
            st === selectedStatus ||
            ((selectedStatus === "claimed" || selectedStatus === "resolved") &&
                (st === "claimed" || st === "resolved"));

        return matchesSearch && matchesStatus;
    });

    renderTable(filtered);
}

/**
 * Helper: Prevent XSS injection in dynamic content
 */
function escapeHtml(text) {
    const div = document.createElement("div");
    div.textContent = text == null ? "" : String(text);
    return div.innerHTML.replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function safeImageSrc(rawSrc) {
    const fallback = "../../Images/logo.jpg";
    if (!rawSrc || typeof rawSrc !== "string") return fallback;
    const trimmed = rawSrc.trim();
    if (
        /^https?:\/\//i.test(trimmed) ||
        (trimmed.startsWith("/") && !trimmed.startsWith("//")) ||
        /^data:image\/(png|jpe?g|webp);base64,/i.test(trimmed)
    ) {
        return trimmed;
    }
    if (
        trimmed.startsWith("data:image/svg+xml;charset=UTF-8,") &&
        (trimmed.includes("IMAGE%20HIDDEN") || trimmed.includes("LO%24TKART%20Campus%20Listing")) &&
        !/script|onload|onerror/i.test(trimmed)
    ) {
        return trimmed;
    }
    return fallback;
}

// Event Listeners
searchInput.addEventListener("input", handleFilter);
statusFilter.addEventListener("change", handleFilter);

if (reportTable) {
    reportTable.addEventListener("click", (event) => {
        const btn = event.target.closest("[data-open-handover]");
        if (!btn) return;
        const handoverId = btn.getAttribute("data-open-handover");
        if (handoverId && typeof window.openHandoverById === "function") {
            window.openHandoverById(handoverId);
        }
    });
}

/* =========================================================
   AUTOMATIC LOST <-> FOUND POSSIBLE MATCHES
   ========================================================= */
let possibleMatches = [];

function getMatchesToken() {
    return (
        localStorage.getItem("token") ||
        localStorage.getItem("jwt_token") ||
        localStorage.getItem("authToken") ||
        ""
    );
}

function formatMatchDate(dateVal) {
    if (!dateVal) return "";
    const d = new Date(dateVal);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function formatMatchCategory(cat) {
    const raw = String(cat || "Other").trim();
    if (raw.toLowerCase() === "stationary") return "Stationery";
    return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function renderPossibleMatches() {
    const section = document.getElementById("possibleMatchesSection");
    const listEl = document.getElementById("possibleMatchesList");
    const countEl = document.getElementById("possibleMatchesCount");
    if (!section || !listEl) return;

    if (!Array.isArray(possibleMatches) || possibleMatches.length === 0) {
        section.hidden = true;
        listEl.innerHTML = "";
        if (countEl) countEl.textContent = "0";
        return;
    }

    section.hidden = false;
    if (countEl) countEl.textContent = String(possibleMatches.length);
    listEl.innerHTML = "";

    possibleMatches.forEach((alert) => {
        const matched = alert.matchedItem || {};
        const source = alert.sourceItem || {};
        const row = document.createElement("div");
        row.className = "match-row";
        row.setAttribute("data-match-id", String(alert._id));

        const thumb = document.createElement("img");
        thumb.className = "match-thumb";
        thumb.src = safeImageSrc(matched.imagePath);
        thumb.alt = matched.itemName || "Matched item";
        thumb.loading = "lazy";
        thumb.decoding = "async";
        thumb.onerror = function () {
            this.src = "../../Images/logo.jpg";
        };

        const body = document.createElement("div");
        body.className = "match-body";

        const title = document.createElement("h3");
        title.className = "match-item-title";
        title.textContent = matched.itemName || "Found Item";

        const metaParts = [formatMatchCategory(matched.category)];
        if (matched.location) metaParts.push(matched.location);
        const dateStr = formatMatchDate(matched.date || matched.createdAt);
        if (dateStr) metaParts.push(dateStr);

        const metaLine = document.createElement("div");
        metaLine.className = "match-meta-line";
        metaLine.textContent = metaParts.join(" · ");

        const sourceLine = document.createElement("div");
        sourceLine.className = "match-source-line";
        const reasons = Array.isArray(alert.matchReasons) && alert.matchReasons.length > 0
            ? ` · ${alert.matchReasons.join(" · ")}`
            : "";
        sourceLine.textContent = `Matches your lost report "${source.itemName || "Lost Item"}"${reasons}`;

        body.append(title, metaLine, sourceLine);

        const actions = document.createElement("div");
        actions.className = "match-actions";

        const claimLink = document.createElement("a");
        claimLink.className = "match-claim-link";
        claimLink.href = `../../Inventory/inventory.html?item=${encodeURIComponent(String(matched._id || ""))}`;
        claimLink.innerHTML = '<i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i> View &amp; Claim';

        const dismissBtn = document.createElement("button");
        dismissBtn.type = "button";
        dismissBtn.className = "match-dismiss-btn";
        dismissBtn.textContent = "Dismiss";
        dismissBtn.addEventListener("click", () => dismissMatchAlert(String(alert._id)));

        actions.append(claimLink, dismissBtn);
        row.append(thumb, body, actions);
        listEl.appendChild(row);
    });
}

async function loadPossibleMatches() {
    const token = getMatchesToken();
    if (!token) return;

    try {
        const res = await fetch("/api/matches", {
            method: "GET",
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json"
            },
            cache: "no-store"
        });
        if (!res.ok) return;
        const data = await res.json();
        possibleMatches = Array.isArray(data && data.matches) ? data.matches : [];
        renderPossibleMatches();
    } catch (_) {
        // Silent fail on transient disconnect
    }
}

async function dismissMatchAlert(alertId) {
    const token = getMatchesToken();
    if (!token || !alertId) return;

    const prev = possibleMatches.slice();
    possibleMatches = possibleMatches.filter((m) => String(m._id) !== String(alertId));
    renderPossibleMatches();

    try {
        const res = await fetch(`/api/matches/${encodeURIComponent(alertId)}/dismiss`, {
            method: "PATCH",
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json"
            }
        });
        if (!res.ok) throw new Error("Dismiss failed");
        if (typeof window.showToast === "function") {
            window.showToast("Match alert dismissed.", "info");
        }
    } catch (_) {
        possibleMatches = prev;
        renderPossibleMatches();
        if (typeof window.showToast === "function") {
            window.showToast("Could not dismiss match right now. Please try again.", "error");
        }
    }
}

window.refreshPossibleMatches = loadPossibleMatches;
window.prependPossibleMatch = function (alert) {
    if (!alert || !alert._id) return;
    if (possibleMatches.some((m) => String(m._id) === String(alert._id))) return;
    possibleMatches = [alert, ...possibleMatches];
    renderPossibleMatches();
};

// Initialize on page load
document.addEventListener("DOMContentLoaded", () => {
    loadReports();
    loadPossibleMatches();
});