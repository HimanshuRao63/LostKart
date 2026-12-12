(function () {
    const FALLBACK_THUMB =
        'data:image/svg+xml;charset=UTF-8,' +
        encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96">' +
                '<rect width="96" height="96" fill="#001f3f"/>' +
                '<rect x="14" y="14" width="68" height="68" rx="10" fill="#0c3b6e" stroke="#ffcc00" stroke-width="2" stroke-opacity="0.5"/>' +
                '<text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#ffcc00" font-family="Arial, sans-serif" font-size="18" font-weight="bold">LK</text>' +
                '</svg>'
        );

    const state = {
        activeDashTab: 'reports',
        handovers: [],
        filter: 'all',
        selectedId: null,
        selectedDetail: null,
        isLoadingList: true,
        ws: null,
        wsPingTimer: null,
        wsRetryAttempt: 0,
        wsReconnectTimer: null,
        wsSupported: true,
        sseController: null,
        sseConnected: false,
        sseRetryAttempt: 0,
        sseReconnectTimer: null,
        hasConnectedRealtimeOnce: false,
        fallbackSyncTimer: null,
        wsDestroyed: false,
        lastLocallyCompletedId: null
    };

    function getToken() {
        return (
            localStorage.getItem('token') ||
            localStorage.getItem('jwt_token') ||
            localStorage.getItem('authToken') ||
            ''
        );
    }

    function notify(msg, type = 'info') {
        if (typeof window.showToast === 'function') {
            window.showToast(msg, type);
        }
    }

    function safeImageSrc(url) {
        if (!url || typeof url !== 'string') return FALLBACK_THUMB;
        const trimmed = url.trim();
        if (
            /^https?:\/\//i.test(trimmed) ||
            (trimmed.startsWith('/') && !trimmed.startsWith('//')) ||
            /^data:image\/(png|jpe?g|webp);base64,/i.test(trimmed)
        ) {
            return trimmed;
        }
        if (
            trimmed.startsWith('data:image/svg+xml;charset=UTF-8,') &&
            (trimmed.includes('IMAGE%20HIDDEN') || trimmed.includes('LO%24TKART%20Campus%20Listing')) &&
            !/script|onload|onerror/i.test(trimmed)
        ) {
            return trimmed;
        }
        return FALLBACK_THUMB;
    }

    function formatCategory(cat) {
        const raw = String(cat || 'Other').trim();
        if (raw.toLowerCase() === 'stationary') return 'Stationery';
        return raw.charAt(0).toUpperCase() + raw.slice(1);
    }

    function formatShortTime(dateVal) {
        if (!dateVal) return '';
        const d = new Date(dateVal);
        if (Number.isNaN(d.getTime())) return '';
        return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }

    function formatDateTime(dateVal) {
        if (!dateVal) return '';
        const d = new Date(dateVal);
        if (Number.isNaN(d.getTime())) return '';
        return d.toLocaleString([], {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    }

    function formatPinDisplay(code) {
        if (!code || !/^\d{6}$/.test(String(code))) return '------';
        return `${String(code).slice(0, 3)} ${String(code).slice(3)}`;
    }

    function mergeMessagesById(existing = [], incoming = [], resolvedTempIds = null) {
        const resolvedSet = new Set(Array.isArray(resolvedTempIds) ? resolvedTempIds.map(String) : []);
        const serverById = new Map();
        const incomingServerMsgs = [];

        for (const msg of incoming) {
            if (!msg) continue;
            if (msg.clientTempId) resolvedSet.add(String(msg.clientTempId));
            if (msg._id && !msg.isOptimistic) {
                serverById.set(String(msg._id), msg);
                incomingServerMsgs.push(msg);
            }
        }

        const pendingOptimistic = [];
        for (const msg of existing) {
            if (!msg) continue;
            if (msg.isOptimistic) {
                const key = String(msg.clientTempId || msg._id || '');
                if (key && resolvedSet.has(key)) continue;

                // Match against any incoming confirmed message with same role, body & close timestamp
                const optTs = new Date(msg.createdAt || 0).getTime();
                const matchedServer = incomingServerMsgs.some((srv) => {
                    if (srv.senderRole !== msg.senderRole) return false;
                    if (srv.body !== msg.body) return false;
                    const srvTs = new Date(srv.createdAt || 0).getTime();
                    return Math.abs(srvTs - optTs) < 30000;
                });
                if (!matchedServer) {
                    pendingOptimistic.push(msg);
                }
                continue;
            }
            if (msg._id && !serverById.has(String(msg._id))) {
                serverById.set(String(msg._id), msg);
            }
        }

        const merged = [...serverById.values(), ...pendingOptimistic];
        merged.sort((a, b) => {
            const diff = new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
            if (diff !== 0) return diff;
            if (Boolean(a.isOptimistic) !== Boolean(b.isOptimistic)) {
                return a.isOptimistic ? 1 : -1;
            }
            return 0;
        });
        return merged;
    }

    async function apiFetch(path, options = {}) {
        const token = getToken();
        const headers = {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            ...(options.headers || {})
        };
        const res = await fetch(`/api/handovers${path}`, {
            cache: 'no-store',
            ...options,
            headers
        });
        const data = await res.json().catch(() => ({}));
        return { res, data };
    }

    /* =========================================================
       DASHBOARD VIEW TABS & ALERT BANNER
       ========================================================= */
    function switchDashboardTab(tab) {
        const nextTab = tab === 'handovers' ? 'handovers' : 'reports';
        state.activeDashTab = nextTab;

        const reportsPanel = document.getElementById('reportsPanel');
        const handoversPanel = document.getElementById('handoversPanel');
        const tabReportsBtn = document.getElementById('tabReportsBtn');
        const tabHandoversBtn = document.getElementById('tabHandoversBtn');

        if (reportsPanel) reportsPanel.hidden = nextTab !== 'reports';
        if (handoversPanel) handoversPanel.hidden = nextTab !== 'handovers';

        if (tabReportsBtn) {
            tabReportsBtn.classList.toggle('active', nextTab === 'reports');
            tabReportsBtn.setAttribute('aria-selected', String(nextTab === 'reports'));
        }
        if (tabHandoversBtn) {
            tabHandoversBtn.classList.toggle('active', nextTab === 'handovers');
            tabHandoversBtn.setAttribute('aria-selected', String(nextTab === 'handovers'));
        }

        updateAlertBanner();

        if (nextTab === 'handovers') {
            if (!state.selectedId && state.handovers.length > 0) {
                const firstActive = state.handovers.find((h) => h.status === 'active') || state.handovers[0];
                if (firstActive) {
                    selectHandover(firstActive._id);
                }
            } else if (state.selectedId) {
                loadHandoverDetail(state.selectedId, { markAsRead: true });
            }
        }
    }

    function updateAlertBanner() {
        const banner = document.getElementById('handoverAlertBanner');
        const titleEl = document.getElementById('handoverAlertTitle');
        const descEl = document.getElementById('handoverAlertDesc');
        const badgeEl = document.getElementById('handoverTabBadge');

        const activeHandovers = state.handovers.filter((h) => h.status === 'active');
        const totalUnread = state.handovers.reduce((sum, h) => sum + (Number(h.unreadCount) || 0), 0);

        if (badgeEl) {
            const badgeCount = totalUnread > 0 ? totalUnread : activeHandovers.length;
            if (badgeCount > 0) {
                badgeEl.textContent = String(badgeCount);
                badgeEl.hidden = false;
            } else {
                badgeEl.hidden = true;
            }
        }

        if (!banner) return;
        const shouldShow = activeHandovers.length > 0 && state.activeDashTab !== 'handovers';
        banner.hidden = !shouldShow;

        if (shouldShow && titleEl && descEl) {
            const first = activeHandovers[0];
            const itemName = (first.item && first.item.itemName) || 'a verified item';
            if (activeHandovers.length === 1) {
                titleEl.textContent = `Verified Handover Ready: ${itemName}`;
                descEl.textContent =
                    first.viewerRole === 'claimant'
                        ? `Your ownership claim was verified. Message ${first.counterparty.name} and use your 6-digit pickup PIN at handover.`
                        : `Admin verified ${first.counterparty.name}'s claim. Message them to arrange pickup and enter their 6-digit PIN at handover.`;
            } else {
                titleEl.textContent = `${activeHandovers.length} Verified Handovers Awaiting Pickup`;
                descEl.textContent =
                    totalUnread > 0
                        ? `You have ${totalUnread} unread handover ${totalUnread === 1 ? 'update' : 'updates'}. Open your private chat to coordinate campus pickup.`
                        : 'Coordinate campus pickup, optionally unlock contact details, and confirm handover with the 6-digit PIN.';
            }
        }
    }

    /* =========================================================
       RENDER: LEFT THREAD LIST RAIL
       ========================================================= */
    function renderThreadList() {
        const listEl = document.getElementById('handoverThreadList');
        const metaEl = document.getElementById('handoverRailMeta');
        if (!listEl) return;

        if (state.isLoadingList) {
            listEl.innerHTML =
                '<div class="handover-skeleton-wrap" aria-busy="true">' +
                '<div class="handover-skeleton-row"></div>' +
                '<div class="handover-skeleton-row"></div>' +
                '</div>';
            return;
        }

        const filtered = state.handovers.filter((h) => {
            if (state.filter === 'active') return h.status === 'active';
            if (state.filter === 'completed') return h.status === 'completed';
            return true;
        });

        if (metaEl) {
            const activeCount = state.handovers.filter((h) => h.status === 'active').length;
            metaEl.textContent =
                activeCount > 0
                    ? `${activeCount} active ${activeCount === 1 ? 'handover' : 'handovers'} awaiting pickup`
                    : `${state.handovers.length} verified ${state.handovers.length === 1 ? 'record' : 'records'}`;
        }

        listEl.innerHTML = '';

        if (filtered.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'handover-rail-empty';

            const icon = document.createElement('i');
            icon.className = 'fa-solid fa-inbox';
            icon.setAttribute('aria-hidden', 'true');

            const h4 = document.createElement('h4');
            h4.textContent = state.handovers.length === 0 ? 'No verified handovers yet' : 'No matching handovers';

            const p = document.createElement('p');
            p.textContent =
                state.handovers.length === 0
                    ? 'When an admin approves a claim on your item or your own claim, private handover chat unlocks here.'
                    : 'Switch the filter above to view your other verified handovers.';

            empty.append(icon, h4, p);
            listEl.appendChild(empty);
            return;
        }

        filtered.forEach((h) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `handover-thread-btn${String(h._id) === String(state.selectedId) ? ' active' : ''}`;
            btn.setAttribute('data-handover-id', h._id);
            btn.setAttribute('aria-current', String(h._id) === String(state.selectedId) ? 'true' : 'false');

            const thumb = document.createElement('img');
            thumb.className = 'thread-thumb';
            thumb.src = safeImageSrc(h.item && h.item.imagePath);
            thumb.alt = (h.item && h.item.itemName) || 'Item';
            thumb.width = 44;
            thumb.height = 44;
            thumb.onerror = function () {
                this.src = FALLBACK_THUMB;
            };

            const body = document.createElement('div');
            body.className = 'thread-body';

            const topRow = document.createElement('div');
            topRow.className = 'thread-top-row';

            const title = document.createElement('span');
            title.className = 'thread-title';
            title.textContent = (h.item && h.item.itemName) || 'Verified Item';

            const time = document.createElement('span');
            time.className = 'thread-time tabular-num';
            time.textContent = formatShortTime(h.updatedAt);

            topRow.append(title, time);

            const meta = document.createElement('div');
            meta.className = 'thread-meta';
            meta.textContent = `${h.counterparty.name} · ${h.counterparty.roleLabel}`;

            const bottomRow = document.createElement('div');
            bottomRow.className = 'thread-bottom-row';

            const statusText = document.createElement('span');
            statusText.className = `thread-status ${h.status === 'completed' ? 'is-returned' : 'is-active'}`;
            statusText.textContent = h.status === 'completed' ? 'Returned' : 'Awaiting Pickup';

            bottomRow.appendChild(statusText);

            if (h.unreadCount > 0) {
                const unread = document.createElement('span');
                unread.className = 'thread-unread tabular-num';
                unread.textContent = String(h.unreadCount);
                unread.setAttribute('aria-label', `${h.unreadCount} unread messages`);
                bottomRow.appendChild(unread);
            }

            body.append(topRow, meta, bottomRow);
            btn.append(thumb, body);

            btn.addEventListener('click', () => selectHandover(h._id));
            listEl.appendChild(btn);
        });
    }

    /* =========================================================
       RENDER: ACTIVE WORKSPACE (HEADER, CONTACT, PIN, CHAT)
       ========================================================= */
    function renderActiveWorkspace() {
        const shell = document.getElementById('handoverShell');
        const placeholder = document.getElementById('handoverPlaceholder');
        const activeWrap = document.getElementById('handoverActive');
        const detail = state.selectedDetail;

        if (!detail) {
            if (placeholder) placeholder.hidden = false;
            if (activeWrap) activeWrap.hidden = true;
            if (shell) shell.classList.remove('mobile-thread-open');
            return;
        }

        if (placeholder) placeholder.hidden = true;
        if (activeWrap) activeWrap.hidden = false;

        // 1. Header
        const thumbEl = document.getElementById('activeItemThumb');
        const titleEl = document.getElementById('activeItemTitle');
        const metaEl = document.getElementById('activeItemMeta');
        const stateEl = document.getElementById('activeHandoverState');

        if (thumbEl) {
            thumbEl.src = safeImageSrc(detail.item && detail.item.imagePath);
            thumbEl.alt = (detail.item && detail.item.itemName) || 'Verified item';
            thumbEl.onerror = function () {
                this.src = FALLBACK_THUMB;
            };
        }
        if (titleEl) {
            titleEl.textContent = (detail.item && detail.item.itemName) || 'Verified Item';
        }
        if (metaEl) {
            const cat = formatCategory(detail.item && detail.item.category);
            const loc = (detail.item && detail.item.location) || 'Campus';
            metaEl.textContent = `${cat} · ${loc} · ${detail.counterparty.roleLabel}: ${detail.counterparty.name}`;
        }
        if (stateEl) {
            const isDone = detail.status === 'completed';
            stateEl.textContent = isDone ? 'Returned' : 'Awaiting Pickup';
            stateEl.className = `handover-state-text ${isDone ? 'is-returned' : 'is-active'}`;
        }

        // 2. Optional Contact Unlock
        renderContactPanel(detail);

        // 3. 6-Digit Handover PIN Module
        renderPinPanel(detail);

        // 4. Messages & Composer
        renderMessages(detail);
    }

    function renderContactPanel(detail) {
        const toggleInput = document.getElementById('shareContactToggle');
        const toggleLabel = document.getElementById('contactToggleLabel');
        const toggleHeading = document.getElementById('contactToggleHeading');
        const toggleSub = document.getElementById('contactToggleSub');
        const box = document.getElementById('counterpartyContactBox');

        const isActive = detail.status === 'active';
        const contact = detail.contact || { myShared: false, counterpartyShared: false, counterpartyContact: null };

        if (toggleInput) {
            toggleInput.checked = Boolean(contact.myShared);
            toggleInput.disabled = !isActive;
        }
        if (toggleLabel) {
            toggleLabel.classList.toggle('is-disabled', !isActive);
        }
        if (toggleHeading) {
            toggleHeading.textContent = `Share my phone & email with ${detail.counterparty.name}`;
        }
        if (toggleSub) {
            if (!isActive) {
                toggleSub.textContent = 'Closed automatically after handover completion.';
            } else {
                toggleSub.textContent = contact.myShared
                    ? 'Visible to them now — toggle off anytime to hide.'
                    : 'Hidden by default until you opt in.';
            }
        }

        if (!box) return;
        box.innerHTML = '';

        if (!isActive) {
            const p = document.createElement('p');
            p.className = 'contact-private-note';
            p.textContent = 'Handover completed — personal contact details are automatically hidden again.';
            box.appendChild(p);
            return;
        }

        if (!contact.counterpartyShared || !contact.counterpartyContact) {
            const p = document.createElement('p');
            p.className = 'contact-private-note';
            p.textContent = `${detail.counterparty.name} hasn't unlocked their phone or email yet. You can coordinate safely in the private chat below.`;
            box.appendChild(p);
            return;
        }

        const c = contact.counterpartyContact;
        const header = document.createElement('div');
        header.className = 'unlocked-contact-header';
        header.textContent = `${c.name}'s Unlocked Contact`;

        const details = document.createElement('div');
        details.className = 'unlocked-contact-meta tabular-num';
        const parts = [];
        if (c.phone) parts.push(c.phone);
        if (c.email) parts.push(c.email);
        if (c.rollNo) parts.push(`Roll ${c.rollNo}`);
        details.textContent = parts.join(' · ');

        const linksRow = document.createElement('div');
        linksRow.className = 'unlocked-contact-actions';

        if (c.telHref) {
            const a = document.createElement('a');
            a.className = 'contact-action-link';
            a.href = c.telHref;
            a.innerHTML = '<i class="fa-solid fa-phone" aria-hidden="true"></i> Call';
            linksRow.appendChild(a);
        }
        if (c.whatsappHref) {
            const a = document.createElement('a');
            a.className = 'contact-action-link';
            a.href = c.whatsappHref;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.innerHTML = '<i class="fa-brands fa-whatsapp" aria-hidden="true"></i> WhatsApp';
            linksRow.appendChild(a);
        }
        if (c.mailtoHref) {
            const a = document.createElement('a');
            a.className = 'contact-action-link';
            a.href = c.mailtoHref;
            a.innerHTML = '<i class="fa-solid fa-envelope" aria-hidden="true"></i> Email';
            linksRow.appendChild(a);
        }

        box.append(header, details, linksRow);
    }

    function renderPinPanel(detail) {
        const metaEl = document.getElementById('pinMetaLabel');
        const claimantView = document.getElementById('claimantPinView');
        const reporterForm = document.getElementById('verifyPinForm');
        const completedView = document.getElementById('completedPinView');

        const isDone = detail.status === 'completed';
        const pin = detail.pin || {};

        if (claimantView) claimantView.hidden = true;
        if (reporterForm) reporterForm.hidden = true;
        if (completedView) completedView.hidden = true;

        if (isDone) {
            if (metaEl) metaEl.textContent = 'Verified';
            if (completedView) {
                completedView.hidden = false;
                const doneMeta = document.getElementById('completedPinMeta');
                if (doneMeta) {
                    doneMeta.textContent = detail.completedAt
                        ? `Confirmed and marked Returned on ${formatDateTime(detail.completedAt)}.`
                        : 'Item marked as Returned.';
                }
            }
            return;
        }

        if (detail.viewerRole === 'claimant') {
            if (claimantView) claimantView.hidden = false;
            const codeEl = document.getElementById('claimantPinCode');
            const hintEl = document.getElementById('claimantPinHint');
            const copyBtn = document.getElementById('copyPinBtn');

            if (pin.isLocked) {
                if (metaEl) metaEl.textContent = 'Locked';
                if (codeEl) codeEl.textContent = 'LOCKED';
                if (copyBtn) copyBtn.disabled = true;
                if (hintEl) {
                    hintEl.textContent = 'Too many incorrect entries by the reporter. Click Regenerate to issue a fresh 6-digit PIN.';
                }
            } else {
                if (metaEl) metaEl.textContent = 'Owner PIN';
                if (codeEl) codeEl.textContent = formatPinDisplay(pin.code);
                if (copyBtn) copyBtn.disabled = !pin.code;
                if (hintEl) {
                    hintEl.textContent = 'Share this 6-digit code with the reporter only after you inspect and receive your item in person.';
                }
            }
        } else {
            if (reporterForm) reporterForm.hidden = false;
            const pinInput = document.getElementById('handoverPinInput');
            const submitBtn = document.getElementById('verifyPinSubmitBtn');
            const feedback = document.getElementById('pinFeedbackMsg');

            if (metaEl) {
                metaEl.textContent = pin.isLocked
                    ? 'Locked'
                    : `${pin.remainingAttempts ?? 5} tries left`;
            }
            if (pinInput) pinInput.disabled = Boolean(pin.isLocked);
            if (submitBtn) submitBtn.disabled = Boolean(pin.isLocked);

            if (pin.isLocked && feedback) {
                feedback.textContent = 'PIN locked after 5 failed attempts. Ask the claimant to regenerate a new 6-digit PIN.';
                feedback.className = 'pin-feedback is-error';
            }
        }
    }

    function renderMessages(detail, { forceScrollBottom = false } = {}) {
        const container = document.getElementById('handoverMessages');
        const quickBar = document.getElementById('quickRepliesBar');
        const composer = document.getElementById('handoverComposerForm');
        const readonlyNote = document.getElementById('handoverReadonlyNote');

        const isActive = detail.status === 'active';
        if (quickBar) quickBar.hidden = !isActive;
        if (composer) composer.hidden = !isActive;
        if (readonlyNote) readonlyNote.hidden = isActive;

        if (!container) return;
        const wasNearBottom =
            forceScrollBottom ||
            container.scrollHeight - container.scrollTop - container.clientHeight < 120 ||
            container.children.length === 0;

        container.innerHTML = '';
        const messages = Array.isArray(detail.messages) ? detail.messages : [];

        messages.forEach((msg) => {
            if (msg.senderRole === 'system') {
                const sys = document.createElement('div');
                sys.className = 'chat-system-notice';

                const text = document.createElement('span');
                text.textContent = msg.body;

                const time = document.createElement('time');
                time.className = 'chat-sys-time tabular-num';
                time.textContent = formatShortTime(msg.createdAt);

                sys.append(text, time);
                container.appendChild(sys);
                return;
            }

            const isMine = msg.senderRole === detail.viewerRole;
            const row = document.createElement('div');
            row.className = `chat-msg-row ${isMine ? 'is-mine' : 'is-theirs'}${msg.isOptimistic ? ' is-optimistic' : ''}`;

            const bubble = document.createElement('div');
            bubble.className = 'chat-bubble';

            const head = document.createElement('div');
            head.className = 'chat-bubble-meta';

            const author = document.createElement('span');
            author.className = 'chat-author';
            author.textContent = isMine ? 'You' : (msg.senderName || detail.counterparty.name);

            const time = document.createElement('time');
            time.className = 'chat-time tabular-num';
            time.textContent = msg.isOptimistic ? 'Sending...' : formatShortTime(msg.createdAt);

            head.append(author, time);

            const body = document.createElement('p');
            body.className = 'chat-text';
            body.textContent = msg.body;

            bubble.append(head, body);
            row.appendChild(bubble);
            container.appendChild(row);
        });

        if (wasNearBottom) {
            container.scrollTop = container.scrollHeight;
        }
    }

    /* =========================================================
       DATA LOADING & ACTIONS
       ========================================================= */
    function upsertSummaryFromDetail(detail) {
        if (!detail || !detail._id) return;
        const idx = state.handovers.findIndex((h) => String(h._id) === String(detail._id));
        const nextSummary = {
            _id: detail._id,
            claimId: detail.claimId,
            itemId: detail.itemId,
            status: detail.status,
            viewerRole: detail.viewerRole,
            counterparty: detail.counterparty,
            item: detail.item,
            unreadCount: String(state.selectedId) === String(detail._id) && state.activeDashTab === 'handovers' ? 0 : (detail.unreadCount || 0),
            lastMessage: detail.lastMessage,
            completedAt: detail.completedAt,
            updatedAt: detail.updatedAt
        };
        if (idx === -1) {
            state.handovers.unshift(nextSummary);
        } else {
            state.handovers[idx] = nextSummary;
            state.handovers.sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
        }
    }

    async function loadHandoversList(showSpinner = false) {
        const refreshBtn = document.getElementById('refreshHandoversBtn');
        if (showSpinner && refreshBtn) refreshBtn.classList.add('spinning');

        try {
            const { res, data } = await apiFetch('/');
            if (!res.ok) throw new Error(data.message || 'Failed to load handovers');
            state.handovers = Array.isArray(data.handovers) ? data.handovers : [];
            state.isLoadingList = false;
            updateAlertBanner();
            renderThreadList();

            // If hash/query requested handovers, switch immediately on first load
            if (state.activeDashTab === 'handovers' && !state.selectedId && state.handovers.length > 0) {
                const firstActive = state.handovers.find((h) => h.status === 'active') || state.handovers[0];
                if (firstActive) selectHandover(firstActive._id);
            }
        } catch (err) {
            console.warn('Handovers load error:', err);
            state.isLoadingList = false;
            const listEl = document.getElementById('handoverThreadList');
            if (listEl) {
                listEl.innerHTML = '';
                const errBox = document.createElement('div');
                errBox.className = 'handover-rail-empty';
                const p = document.createElement('p');
                p.textContent = 'Could not load handovers right now. Click refresh to retry.';
                errBox.appendChild(p);
                listEl.appendChild(errBox);
            }
        } finally {
            if (refreshBtn) refreshBtn.classList.remove('spinning');
        }
    }

    async function loadHandoverDetail(handoverId, { markAsRead = true } = {}) {
        if (!handoverId) return;
        try {
            const { res, data } = await apiFetch(`/${encodeURIComponent(handoverId)}`);
            if (!res.ok || !data.handover) return;

            const incoming = data.handover;
            if (state.selectedDetail && String(state.selectedDetail._id) === String(incoming._id)) {
                incoming.messages = mergeMessagesById(state.selectedDetail.messages, incoming.messages);
            }

            state.selectedId = incoming._id;
            state.selectedDetail = incoming;
            upsertSummaryFromDetail(incoming);

            if (markAsRead && state.activeDashTab === 'handovers') {
                apiFetch(`/${encodeURIComponent(handoverId)}/read`, { method: 'PATCH' }).catch(() => {});
                const idx = state.handovers.findIndex((h) => String(h._id) === String(handoverId));
                if (idx !== -1) state.handovers[idx].unreadCount = 0;
            }

            updateAlertBanner();
            renderThreadList();
            renderActiveWorkspace();
        } catch (err) {
            console.warn('Handover detail error:', err);
        }
    }

    function selectHandover(handoverId) {
        state.selectedId = handoverId;
        const shell = document.getElementById('handoverShell');
        if (shell) shell.classList.add('mobile-thread-open');

        // Clear any stale PIN error message when switching threads
        const feedback = document.getElementById('pinFeedbackMsg');
        if (feedback) {
            feedback.textContent = '';
            feedback.className = 'pin-feedback';
        }
        const pinInput = document.getElementById('handoverPinInput');
        if (pinInput) pinInput.value = '';

        renderThreadList();
        loadHandoverDetail(handoverId, { markAsRead: true });
    }

    async function handleSendMessage(rawText) {
        const targetHandoverId = state.selectedId;
        if (!targetHandoverId) return;
        const body = String(rawText || '').trim();
        if (!body) return;

        const inputEl = document.getElementById('handoverMessageInput');
        const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const nowIso = new Date().toISOString();

        // Optimistically render the message immediately so sending feels instantaneous
        if (inputEl) {
            inputEl.value = '';
            inputEl.focus();
        }

        if (state.selectedDetail && String(state.selectedDetail._id) === String(targetHandoverId)) {
            const optimisticMsg = {
                _id: tempId,
                clientTempId: tempId,
                senderRole: state.selectedDetail.viewerRole,
                senderName: 'You',
                body,
                createdAt: nowIso,
                isOptimistic: true
            };
            state.selectedDetail = {
                ...state.selectedDetail,
                lastMessage: optimisticMsg,
                updatedAt: nowIso,
                messages: [...(state.selectedDetail.messages || []), optimisticMsg]
            };
            upsertSummaryFromDetail(state.selectedDetail);
            renderThreadList();
            renderMessages(state.selectedDetail, { forceScrollBottom: true });
        }

        const rollbackOptimistic = () => {
            if (state.selectedDetail && String(state.selectedDetail._id) === String(targetHandoverId)) {
                const remaining = (state.selectedDetail.messages || []).filter(
                    (m) => String(m._id) !== tempId && String(m.clientTempId || '') !== tempId
                );
                state.selectedDetail = {
                    ...state.selectedDetail,
                    messages: remaining,
                    lastMessage: remaining.length > 0 ? remaining[remaining.length - 1] : null
                };
                upsertSummaryFromDetail(state.selectedDetail);
                renderThreadList();
                renderMessages(state.selectedDetail);
            }
            if (inputEl && !inputEl.value.trim()) {
                inputEl.value = body;
                inputEl.focus();
            }
        };

        try {
            const { res, data } = await apiFetch(`/${encodeURIComponent(targetHandoverId)}/messages`, {
                method: 'POST',
                body: JSON.stringify({ body, clientTempId: tempId })
            });
            if (!res.ok) {
                rollbackOptimistic();
                notify(data.message || 'Could not send message.', 'error');
                return;
            }

            if (data.handover) {
                const isStillSelected =
                    state.selectedDetail && String(state.selectedDetail._id) === String(data.handover._id);
                if (isStillSelected) {
                    data.handover.messages = mergeMessagesById(
                        state.selectedDetail.messages,
                        data.handover.messages,
                        [tempId]
                    );
                    state.selectedDetail = data.handover;
                }
                upsertSummaryFromDetail(data.handover);
                updateAlertBanner();
                renderThreadList();
                if (isStillSelected) {
                    renderMessages(state.selectedDetail, { forceScrollBottom: true });
                }
            }
        } catch (err) {
            rollbackOptimistic();
            notify('Network error while sending message.', 'error');
        }
    }

    async function handleContactToggle(shared) {
        if (!state.selectedId) return;
        const toggleInput = document.getElementById('shareContactToggle');
        if (toggleInput) toggleInput.disabled = true;

        try {
            const { res, data } = await apiFetch(`/${encodeURIComponent(state.selectedId)}/contact`, {
                method: 'PATCH',
                body: JSON.stringify({ shared: Boolean(shared) })
            });
            if (!res.ok) {
                if (toggleInput) toggleInput.checked = !shared;
                notify(data.message || 'Could not update contact preference.', 'error');
                return;
            }
            if (data.handover) {
                state.selectedDetail = data.handover;
                upsertSummaryFromDetail(data.handover);
                renderThreadList();
                renderActiveWorkspace();
            }
            notify(data.message || 'Contact preference updated.', 'success');
        } catch (_) {
            if (toggleInput) toggleInput.checked = !shared;
            notify('Failed to update contact sharing.', 'error');
        } finally {
            if (toggleInput && state.selectedDetail && state.selectedDetail.status === 'active') {
                toggleInput.disabled = false;
            }
        }
    }

    async function handleRegeneratePin() {
        if (!state.selectedId) return;
        const btn = document.getElementById('regeneratePinBtn');
        if (btn) btn.disabled = true;

        try {
            const { res, data } = await apiFetch(`/${encodeURIComponent(state.selectedId)}/regenerate-pin`, {
                method: 'POST'
            });
            if (!res.ok) {
                notify(data.message || 'Could not regenerate PIN.', 'error');
                return;
            }
            if (data.handover) {
                state.selectedDetail = data.handover;
                upsertSummaryFromDetail(data.handover);
                renderThreadList();
                renderActiveWorkspace();
            }
            notify('Fresh 6-digit pickup PIN generated.', 'success');
        } catch (_) {
            notify('Failed to regenerate PIN.', 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    async function handleVerifyPinSubmit(e) {
        e.preventDefault();
        if (!state.selectedId) return;

        const pinInput = document.getElementById('handoverPinInput');
        const submitBtn = document.getElementById('verifyPinSubmitBtn');
        const feedback = document.getElementById('pinFeedbackMsg');

        const pinVal = pinInput ? pinInput.value.replace(/\s+/g, '') : '';
        if (!/^\d{6}$/.test(pinVal)) {
            if (feedback) {
                feedback.textContent = 'Enter all 6 digits from the verified claimant.';
                feedback.className = 'pin-feedback is-error';
            }
            return;
        }

        if (submitBtn) submitBtn.disabled = true;
        if (feedback) {
            feedback.textContent = '';
            feedback.className = 'pin-feedback';
        }

        try {
            const { res, data } = await apiFetch(`/${encodeURIComponent(state.selectedId)}/verify-pin`, {
                method: 'POST',
                body: JSON.stringify({ pin: pinVal })
            });

            if (!res.ok) {
                if (feedback) {
                    feedback.textContent = data.message || 'Incorrect handover PIN.';
                    feedback.className = 'pin-feedback is-error';
                }
                await loadHandoverDetail(state.selectedId, { markAsRead: false });
                return;
            }

            if (pinInput) pinInput.value = '';
            const completedId = String(state.selectedId);
            state.lastLocallyCompletedId = completedId;
            setTimeout(() => {
                if (state.lastLocallyCompletedId === completedId) {
                    state.lastLocallyCompletedId = null;
                }
            }, 5000);
            if (data.handover) {
                state.selectedDetail = data.handover;
                upsertSummaryFromDetail(data.handover);
                updateAlertBanner();
                renderThreadList();
                renderActiveWorkspace();
            }
            notify('Handover confirmed! Item marked as Returned.', 'success');
            if (typeof window.refreshDashboardReports === 'function') {
                window.refreshDashboardReports();
            }
        } catch (_) {
            if (feedback) {
                feedback.textContent = 'Network error verifying PIN. Please try again.';
                feedback.className = 'pin-feedback is-error';
            }
        } finally {
            if (submitBtn && state.selectedDetail && state.selectedDetail.status === 'active' && !(state.selectedDetail.pin && state.selectedDetail.pin.isLocked)) {
                submitBtn.disabled = false;
            }
        }
    }

    /* =========================================================
       REAL-TIME DUAL TRANSPORT: WEBSOCKET + AUTHENTICATED SSE
       ========================================================= */
    function isRealtimeConnected() {
        return (
            Boolean(state.ws && state.ws.readyState === WebSocket.OPEN) ||
            Boolean(state.sseConnected)
        );
    }

    function setReconnectNotice(visible) {
        const notice = document.getElementById('handoverReconnectNotice');
        if (notice) notice.hidden = !visible;
    }

    function stopFallbackSync() {
        if (state.fallbackSyncTimer) {
            clearInterval(state.fallbackSyncTimer);
            state.fallbackSyncTimer = null;
        }
    }

    function startFallbackSyncIfNeeded() {
        if (state.wsDestroyed || isRealtimeConnected() || state.fallbackSyncTimer) return;
        state.fallbackSyncTimer = setInterval(() => {
            if (state.wsDestroyed || isRealtimeConnected()) {
                stopFallbackSync();
                return;
            }
            if (document.visibilityState === 'hidden') return;
            if (state.activeDashTab === 'handovers' && state.selectedId) {
                loadHandoverDetail(state.selectedId, { markAsRead: true });
            } else {
                loadHandoversList(false);
            }
        }, 4000);
    }

    function syncAfterRealtimeReconnect() {
        loadHandoversList(false);
        if (state.selectedId) {
            loadHandoverDetail(state.selectedId, { markAsRead: state.activeDashTab === 'handovers' });
        }
    }

    function handleRealtimePacket(packet) {
        if (!packet || !packet.type) return;
        if (packet.type === 'match:created') {
            const alert = packet.data && packet.data.alert;
            if (alert && alert._id) {
                if (typeof window.prependPossibleMatch === 'function') {
                    window.prependPossibleMatch(alert);
                }
                const matchedName = (alert.matchedItem && alert.matchedItem.itemName) || 'a found item';
                const matchedId = alert.matchedItem && alert.matchedItem._id;
                notify(`Possible match found for your lost item: "${matchedName}"!`, 'success');
                if (window.LostKartPWA && typeof window.LostKartPWA.notify === 'function') {
                    window.LostKartPWA.notify({
                        title: 'Possible Match Found — LO$TKART',
                        body: `${matchedName} may match your lost report.`,
                        url: matchedId
                            ? `/Inventory/inventory.html?item=${encodeURIComponent(String(matchedId))}`
                            : '/homepage/dashboard/dashboard.html',
                        tag: `lk-match-${alert._id}`
                    });
                }
            }
            return;
        }
        if (
            packet.type === 'handover:created' ||
            packet.type === 'handover:updated' ||
            packet.type === 'message:new' ||
            packet.type === 'contact:updated' ||
            packet.type === 'handover:completed'
        ) {
            applyIncomingHandoverEvent(packet.type, packet.data);
        }
    }

    function applyIncomingHandoverEvent(eventType, payload) {
        const incoming = payload && payload.handover;
        if (!incoming || !incoming._id) return;

        const resolvedTempIds =
            payload && payload.message && payload.message.clientTempId
                ? [payload.message.clientTempId]
                : [];

        const isSelectedThread = String(state.selectedId) === String(incoming._id);
        const isViewingThread = state.activeDashTab === 'handovers' && isSelectedThread;

        if (isSelectedThread) {
            const merged = state.selectedDetail
                ? mergeMessagesById(state.selectedDetail.messages, incoming.messages || [], resolvedTempIds)
                : incoming.messages || [];
            incoming.messages = merged;
            state.selectedDetail = incoming;
        }

        if (isViewingThread) {
            const isOwnMessage =
                eventType === 'message:new' &&
                payload.message &&
                payload.message.senderRole === incoming.viewerRole;
            if (!isOwnMessage) {
                apiFetch(`/${encodeURIComponent(incoming._id)}/read`, { method: 'PATCH' }).catch(() => {});
            }
        }

        upsertSummaryFromDetail(incoming);
        updateAlertBanner();
        renderThreadList();
        if (isViewingThread) {
            if (eventType === 'message:new') {
                renderMessages(state.selectedDetail);
            } else {
                renderActiveWorkspace();
            }
        }

        if (eventType === 'handover:created') {
            const itemName = (incoming.item && incoming.item.itemName) || 'item';
            notify(`Verified handover unlocked for "${itemName}"!`, 'success');
            if (window.LostKartPWA && typeof window.LostKartPWA.notify === 'function') {
                window.LostKartPWA.notify({
                    title: 'Claim Verified — LO$TKART',
                    body: `Private handover chat & pickup PIN unlocked for "${itemName}".`,
                    url: `/homepage/dashboard/dashboard.html?tab=handovers&handover=${encodeURIComponent(String(incoming._id))}`,
                    tag: `lk-handover-${incoming._id}`
                });
            }
            if (typeof window.refreshDashboardReports === 'function') {
                window.refreshDashboardReports();
            }
            if (typeof window.refreshPossibleMatches === 'function') {
                window.refreshPossibleMatches();
            }
        } else if (eventType === 'handover:completed') {
            if (state.lastLocallyCompletedId !== String(incoming._id)) {
                notify(`Handover completed for "${(incoming.item && incoming.item.itemName) || 'item'}"!`, 'success');
            }
            if (typeof window.refreshDashboardReports === 'function') {
                window.refreshDashboardReports();
            }
        } else if (eventType === 'message:new') {
            const msg = payload.message;
            if (msg && msg.senderRole !== incoming.viewerRole) {
                const senderName = msg.senderName || incoming.counterparty.name;
                if (!isViewingThread) {
                    notify(`New handover message from ${senderName}`, 'info');
                }
                if (
                    (document.visibilityState === 'hidden' || !isViewingThread) &&
                    window.LostKartPWA &&
                    typeof window.LostKartPWA.notify === 'function'
                ) {
                    window.LostKartPWA.notify({
                        title: `Message from ${senderName}`,
                        body: String(msg.body || 'New handover message').slice(0, 120),
                        url: `/homepage/dashboard/dashboard.html?tab=handovers&handover=${encodeURIComponent(String(incoming._id))}`,
                        tag: `lk-msg-${incoming._id}`
                    });
                }
            }
        }
    }

    function stopSseStream() {
        clearTimeout(state.sseReconnectTimer);
        state.sseReconnectTimer = null;
        if (state.sseController) {
            try {
                state.sseController.abort();
            } catch (_) {
                // Ignore abort errors
            }
            state.sseController = null;
        }
        state.sseConnected = false;
    }

    async function connectSseStream() {
        const token = getToken();
        if (!token || state.wsDestroyed) return;
        if (state.ws && state.ws.readyState === WebSocket.OPEN) return;
        if (state.sseController) return;

        const controller = new AbortController();
        state.sseController = controller;

        try {
            const res = await fetch('/api/handovers/stream', {
                method: 'GET',
                headers: {
                    Authorization: `Bearer ${token}`,
                    Accept: 'text/event-stream'
                },
                cache: 'no-store',
                signal: controller.signal
            });

            if (res.status === 401 || res.status === 403) {
                state.sseController = null;
                return;
            }

            const contentType = String(res.headers.get('content-type') || '').toLowerCase();
            if (!res.ok || !res.body || !contentType.includes('text/event-stream')) {
                throw new Error(`SSE unavailable (${res.status})`);
            }

            const wasReconnect = state.hasConnectedRealtimeOnce;
            state.sseConnected = true;
            state.sseRetryAttempt = 0;
            state.hasConnectedRealtimeOnce = true;
            stopFallbackSync();
            setReconnectNotice(false);

            if (wasReconnect) {
                syncAfterRealtimeReconnect();
            }

            const reader = res.body.getReader();
            const decoder = new TextDecoder('utf-8');
            let buffer = '';

            while (!state.wsDestroyed) {
                const { value, done } = await reader.read();
                if (done) break;

                buffer += decoder.decode(value, { stream: true });
                const frames = buffer.split(/\r?\n\r?\n/);
                buffer = frames.pop() || '';

                for (const frame of frames) {
                    if (!frame || frame.startsWith(':')) continue;
                    const dataLines = [];
                    for (const line of frame.split(/\r?\n/)) {
                        if (line.startsWith('data:')) {
                            dataLines.push(line.slice(5).trimStart());
                        }
                    }
                    if (dataLines.length === 0) continue;
                    try {
                        const packet = JSON.parse(dataLines.join('\n'));
                        handleRealtimePacket(packet);
                    } catch (_) {
                        // Ignore malformed SSE payload
                    }
                }
            }
        } catch (err) {
            if (err && err.name === 'AbortError') return;
        } finally {
            if (state.sseController === controller) {
                state.sseController = null;
            }
            const wasConnected = state.sseConnected;
            state.sseConnected = false;

            if (!state.wsDestroyed && !(state.ws && state.ws.readyState === WebSocket.OPEN)) {
                state.sseRetryAttempt = wasConnected ? 0 : state.sseRetryAttempt + 1;
                if (state.sseRetryAttempt >= 2) {
                    setReconnectNotice(true);
                    startFallbackSyncIfNeeded();
                }
                const delay = wasConnected
                    ? 1000
                    : Math.min(10000, 1000 * Math.pow(2, Math.min(state.sseRetryAttempt, 4)));
                clearTimeout(state.sseReconnectTimer);
                state.sseReconnectTimer = setTimeout(connectSseStream, delay);
            }
        }
    }

    function connectWebSocket() {
        const token = getToken();
        if (!token || state.wsDestroyed) return;
        if (!state.wsSupported) {
            connectSseStream();
            return;
        }
        if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) {
            return;
        }

        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = `${protocol}//${window.location.host}/ws/handovers?token=${encodeURIComponent(token)}`;
        let openedOnce = false;

        try {
            const ws = new WebSocket(wsUrl);
            state.ws = ws;

            ws.addEventListener('open', () => {
                openedOnce = true;
                const wasReconnect = state.hasConnectedRealtimeOnce;
                state.wsRetryAttempt = 0;
                state.hasConnectedRealtimeOnce = true;
                stopSseStream();
                stopFallbackSync();
                setReconnectNotice(false);

                clearInterval(state.wsPingTimer);
                state.wsPingTimer = setInterval(() => {
                    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
                        try {
                            state.ws.send(JSON.stringify({ type: 'ping' }));
                        } catch (_) {
                            // Ignore
                        }
                    }
                }, 25000);

                if (wasReconnect) {
                    syncAfterRealtimeReconnect();
                }
            });

            ws.addEventListener('message', (evt) => {
                try {
                    const packet = JSON.parse(evt.data);
                    handleRealtimePacket(packet);
                } catch (_) {
                    // Ignore malformed frames
                }
            });

            ws.addEventListener('close', (evt) => {
                clearInterval(state.wsPingTimer);
                state.wsPingTimer = null;
                state.ws = null;
                if (state.wsDestroyed || evt.code === 4001) return;

                // If WebSocket failed before ever opening (e.g. HTTP-only proxy like Vercel),
                // switch immediately to the authenticated SSE push stream over /api/handovers/stream
                if (!openedOnce && !state.hasConnectedRealtimeOnce) {
                    state.wsSupported = false;
                    connectSseStream();
                    return;
                }

                state.wsRetryAttempt += 1;
                if (state.wsRetryAttempt >= 2) {
                    setReconnectNotice(true);
                    startFallbackSyncIfNeeded();
                    connectSseStream();
                    return;
                }

                const delay = Math.min(10000, 1000 * Math.pow(2, state.wsRetryAttempt));
                clearTimeout(state.wsReconnectTimer);
                state.wsReconnectTimer = setTimeout(connectWebSocket, delay);
            });

            ws.addEventListener('error', () => {
                // Close handler manages automatic SSE fallback or backoff reconnect
            });
        } catch (_) {
            state.wsSupported = false;
            connectSseStream();
        }
    }

    function ensureRealtimeConnection() {
        if (state.wsDestroyed || isRealtimeConnected()) return;
        if (state.wsSupported) {
            connectWebSocket();
        } else {
            connectSseStream();
        }
    }

    /* =========================================================
       INIT & EVENT BINDINGS
       ========================================================= */
    function initHandovers() {
        const token = getToken();
        if (!token) return;

        // Dashboard segmented tabs
        document.querySelectorAll('[data-dash-tab]').forEach((btn) => {
            btn.addEventListener('click', () => {
                switchDashboardTab(btn.getAttribute('data-dash-tab'));
            });
        });

        // Alert banner CTA
        const bannerBtn = document.getElementById('openHandoversBannerBtn');
        if (bannerBtn) {
            bannerBtn.addEventListener('click', () => {
                switchDashboardTab('handovers');
            });
        }

        // Rail refresh & filters
        const refreshBtn = document.getElementById('refreshHandoversBtn');
        if (refreshBtn) {
            refreshBtn.addEventListener('click', () => {
                loadHandoversList(true);
                if (state.selectedId) {
                    loadHandoverDetail(state.selectedId, { markAsRead: state.activeDashTab === 'handovers' });
                }
            });
        }

        document.querySelectorAll('[data-handover-filter]').forEach((btn) => {
            btn.addEventListener('click', () => {
                state.filter = btn.getAttribute('data-handover-filter') || 'all';
                document.querySelectorAll('[data-handover-filter]').forEach((b) => {
                    b.classList.toggle('active', b === btn);
                });
                renderThreadList();
            });
        });

        // Mobile back button
        const mobileBackBtn = document.getElementById('handoverMobileBackBtn');
        if (mobileBackBtn) {
            mobileBackBtn.addEventListener('click', () => {
                const shell = document.getElementById('handoverShell');
                if (shell) shell.classList.remove('mobile-thread-open');
            });
        }

        // Contact unlock switch
        const shareToggle = document.getElementById('shareContactToggle');
        if (shareToggle) {
            shareToggle.addEventListener('change', (e) => {
                handleContactToggle(e.target.checked);
            });
        }

        // Claimant PIN actions
        const copyPinBtn = document.getElementById('copyPinBtn');
        if (copyPinBtn) {
            copyPinBtn.addEventListener('click', async () => {
                const code = state.selectedDetail && state.selectedDetail.pin && state.selectedDetail.pin.code;
                if (!code) return;
                try {
                    await navigator.clipboard.writeText(code);
                    notify('6-digit handover PIN copied.', 'success');
                } catch (_) {
                    notify(`Your 6-digit PIN is ${code}`, 'info');
                }
            });
        }

        const regenBtn = document.getElementById('regeneratePinBtn');
        if (regenBtn) {
            regenBtn.addEventListener('click', handleRegeneratePin);
        }

        // Reporter PIN verify form
        const pinForm = document.getElementById('verifyPinForm');
        if (pinForm) {
            pinForm.addEventListener('submit', handleVerifyPinSubmit);
        }

        // Digits-only sanitizer on PIN input
        const pinInput = document.getElementById('handoverPinInput');
        if (pinInput) {
            pinInput.addEventListener('input', () => {
                pinInput.value = pinInput.value.replace(/[^\d]/g, '').slice(0, 6);
            });
        }

        // Quick meetup replies
        document.querySelectorAll('[data-quick-msg]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const text = btn.getAttribute('data-quick-msg');
                handleSendMessage(text);
            });
        });

        // Message composer submit
        const composerForm = document.getElementById('handoverComposerForm');
        if (composerForm) {
            composerForm.addEventListener('submit', (e) => {
                e.preventDefault();
                const input = document.getElementById('handoverMessageInput');
                if (input) handleSendMessage(input.value);
            });
        }

        // Deep link support (#handovers or ?tab=handovers)
        const params = new URLSearchParams(window.location.search);
        if (window.location.hash === '#handovers' || params.get('tab') === 'handovers') {
            switchDashboardTab('handovers');
        }

        window.addEventListener('hashchange', () => {
            if (window.location.hash === '#handovers') {
                switchDashboardTab('handovers');
            }
        });

        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
                ensureRealtimeConnection();
                if (state.activeDashTab === 'handovers' && state.selectedId) {
                    loadHandoverDetail(state.selectedId, { markAsRead: true });
                }
            }
        });

        window.addEventListener('online', () => {
            ensureRealtimeConnection();
            syncAfterRealtimeReconnect();
        });

        window.addEventListener('beforeunload', () => {
            state.wsDestroyed = true;
            clearInterval(state.wsPingTimer);
            clearTimeout(state.wsReconnectTimer);
            stopSseStream();
            stopFallbackSync();
            if (state.ws) state.ws.close();
        });

        loadHandoversList(false);
        connectWebSocket();
    }

    window.openHandoverById = async function (handoverId) {
        if (!handoverId) {
            switchDashboardTab('handovers');
            return;
        }
        switchDashboardTab('handovers');
        const exists = state.handovers.some((h) => String(h._id) === String(handoverId));
        if (!exists) {
            await loadHandoversList(false);
        }
        selectHandover(handoverId);
        const panel = document.getElementById('handoversPanel');
        if (panel && typeof panel.scrollIntoView === 'function') {
            panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    };

    document.addEventListener('DOMContentLoaded', initHandovers);
})();
