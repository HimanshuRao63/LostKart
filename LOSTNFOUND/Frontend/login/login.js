const API_BASE_URL = 'https://lostkart.onrender.com';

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

document.addEventListener('DOMContentLoaded', () => {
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
                const net = window.LostKartNet;
                const fetcher = net
                    ? net.resilientFetch(
                        `${API_BASE_URL}/api/auth/login`,
                        {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ email, password })
                        },
                        {
                            retries: 2,
                            timeoutMs: 10000,
                            onRetry: (attempt, total) => {
                                loginBtn.textContent = `Retrying (${attempt + 1}/${total})...`;
                            }
                        }
                    )
                    : fetch(`${API_BASE_URL}/api/auth/login`, {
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
