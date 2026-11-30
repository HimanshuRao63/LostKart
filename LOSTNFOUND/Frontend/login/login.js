// Use relative /api path so auth always targets the active backend (and Vercel /api proxy)

function decodeJwtPayloadSafe(token) {
    if (typeof token !== 'string' || !token.includes('.')) return null;
    try {
        const base64Url = token.split('.')[1];
        if (!base64Url) return null;
        const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
        const padLength = (4 - (base64.length % 4)) % 4;
        const jsonStr = atob(base64 + '='.repeat(padLength));
        return JSON.parse(jsonStr);
    } catch (_) {
        return null;
    }
}

function getPostLoginDestination(user, token) {
    const userRole = user && typeof user.role === 'string' ? user.role.trim().toLowerCase() : '';
    if (userRole === 'admin') return '../Admin/dashboard.html';
    if (userRole === 'user') return '../homepage/index.html';

    const payload = decodeJwtPayloadSafe(token);
    const tokenRole = payload && typeof payload.role === 'string' ? payload.role.trim().toLowerCase() : '';
    return tokenRole === 'admin' ? '../Admin/dashboard.html' : '../homepage/index.html';
}

const FLASH_PHRASES = [
    'Lost it? Track it down.',
    'Found it? Pass it back.',
    'Reunite campus belongings.',
    'Report fast. Claim safely.',
    'Back where it belongs.'
];

const FLASH_TIMING = {
    typeMs: 58,
    deleteMs: 34,
    holdMs: 1900,
    betweenMs: 320
};

function advanceFlashState(state, phrases, timing) {
    const idx = ((state.phraseIndex % phrases.length) + phrases.length) % phrases.length;
    const phrase = phrases[idx];

    if (state.phase === 'typing') {
        const nextChar = Math.min(phrase.length, state.charIndex + 1);
        const doneTyping = nextChar >= phrase.length;
        return {
            state: { phraseIndex: idx, charIndex: nextChar, phase: doneTyping ? 'pausing' : 'typing' },
            text: phrase.slice(0, nextChar),
            delayMs: doneTyping ? timing.holdMs : timing.typeMs,
            isTyping: !doneTyping
        };
    }

    if (state.phase === 'pausing') {
        return {
            state: { phraseIndex: idx, charIndex: phrase.length, phase: 'deleting' },
            text: phrase,
            delayMs: timing.deleteMs,
            isTyping: true
        };
    }

    if (state.phase === 'deleting') {
        const nextChar = Math.max(0, state.charIndex - 1);
        if (nextChar === 0) {
            return {
                state: { phraseIndex: (idx + 1) % phrases.length, charIndex: 0, phase: 'waiting' },
                text: '',
                delayMs: timing.betweenMs,
                isTyping: false
            };
        }
        return {
            state: { phraseIndex: idx, charIndex: nextChar, phase: 'deleting' },
            text: phrase.slice(0, nextChar),
            delayMs: timing.deleteMs,
            isTyping: true
        };
    }

    const nextChar = Math.min(phrase.length, 1);
    const doneTyping = nextChar >= phrase.length;
    return {
        state: { phraseIndex: idx, charIndex: nextChar, phase: doneTyping ? 'pausing' : 'typing' },
        text: phrase.slice(0, nextChar),
        delayMs: doneTyping ? timing.holdMs : timing.typeMs,
        isTyping: !doneTyping
    };
}

function initFlashTypewriter() {
    const headingEl = document.getElementById('flashHeading') || document.querySelector('.flash');
    const textEl = document.getElementById('flashText') || (headingEl && headingEl.querySelector('.flash-text'));
    if (!headingEl || !textEl || FLASH_PHRASES.length === 0) return;

    const prefersReducedMotion =
        window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let timerId = null;

    if (prefersReducedMotion) {
        let idx = 0;
        textEl.textContent = FLASH_PHRASES[0];
        timerId = window.setInterval(() => {
            if (document.hidden) return;
            idx = (idx + 1) % FLASH_PHRASES.length;
            textEl.textContent = FLASH_PHRASES[idx];
        }, 3500);
        window.addEventListener('pagehide', () => window.clearInterval(timerId), { once: true });
        return;
    }

    let state = { phraseIndex: 0, charIndex: 0, phase: 'typing' };
    textEl.textContent = '';

    function scheduleTick(delay) {
        window.clearTimeout(timerId);
        timerId = window.setTimeout(tick, delay);
    }

    function tick() {
        if (document.hidden) return;
        const step = advanceFlashState(state, FLASH_PHRASES, FLASH_TIMING);
        state = step.state;
        textEl.textContent = step.text;
        headingEl.classList.toggle('is-typing', step.isTyping);
        scheduleTick(step.delayMs);
    }

    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            window.clearTimeout(timerId);
        } else {
            scheduleTick(250);
        }
    });

    window.addEventListener('pagehide', () => window.clearTimeout(timerId), { once: true });
    scheduleTick(260);
}

document.addEventListener('DOMContentLoaded', () => {
    initFlashTypewriter();

    const loginForm = document.getElementById('loginForm');
    const loginBtn = document.getElementById('logbtn');

    if (loginForm && loginBtn) {
        loginForm.addEventListener('submit', async (e) => {
            e.preventDefault();

            const email = (document.getElementById('uid').value || '').trim();
            const password = document.getElementById('pass').value;

            if (!email || !password) {
                showToast('Please enter both your email address and password.', 'error');
                return;
            }

            const originalText = loginBtn.textContent;
            loginBtn.textContent = 'Logging in...';
            loginBtn.disabled = true;

            try {
                const API_BASE =
                    window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
                        ? ''
                        : 'https://lostkart.onrender.com';
                const loginUrl = `${API_BASE}/api/auth/login`;

                const net = window.LostKartNet;
                const fetcher = net
                    ? net.resilientFetch(
                        loginUrl,
                        {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ email, password })
                        },
                        {
                            retries: 0,
                            timeoutMs: 15000
                        }
                    )
                    : fetch(loginUrl, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ email, password })
                    });

                const response = await fetcher;
                const data = await response.json().catch(() => ({}));

                if (response.ok) {
                    localStorage.setItem('token', data.token);
                    localStorage.setItem('lostkartUser', JSON.stringify(data.user));
                    window.location.replace(getPostLoginDestination(data.user, data.token));
                } else {
                    showToast(data.message || 'Login failed. Please check your credentials.', 'error');
                }
            } catch (error) {
                console.warn('Login Error:', error);
                showToast('Could not reach the server. Please check your connection and try again.', 'error');
            } finally {
                loginBtn.textContent = originalText;
                loginBtn.disabled = false;
            }
        });
    }
});
