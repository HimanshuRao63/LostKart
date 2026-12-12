const CACHE_NAME = 'lostkart-shell-v7';
const CORE_SHELL_ASSETS = [
    '/manifest.webmanifest',
    '/favicon.ico',
    '/Images/logo.jpg',
    '/icons/favicon-48x48.png',
    '/icons/pwa-192x192.png',
    '/icons/pwa-512x512.png',
    '/icons/apple-touch-icon.png',
    '/homepage/css/theme-utils.css',
    '/homepage/js/theme.js',
    '/homepage/js/toast.js',
    '/homepage/js/networkForm.js'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches
            .open(CACHE_NAME)
            .then((cache) => cache.addAll(CORE_SHELL_ASSETS).catch(() => {}))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches
            .keys()
            .then((keys) =>
                Promise.all(
                    keys
                        .filter((key) => key !== CACHE_NAME)
                        .map((key) => caches.delete(key))
                )
            )
            .then(() => self.clients.claim())
    );
});

function buildOfflineFallbackHtml() {
    return new Response(
        `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Offline | LO$TKART</title>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;font-family:system-ui,-apple-system,sans-serif;background:#0b1220;color:#f8fafc;text-align:center}
  .card{max-width:400px;width:100%;padding:28px 24px;border-radius:16px;background:#131e32;border:1px solid rgba(255,204,0,.28)}
  h1{margin:0 0 8px;font-size:22px;color:#ffcc00}
  p{margin:0 0 20px;font-size:14px;line-height:1.55;color:#cbd5e1}
  button{padding:11px 20px;border:none;border-radius:10px;background:#ffcc00;color:#001f3f;font-weight:700;font-size:14px;cursor:pointer}
</style>
</head>
<body>
  <div class="card">
    <h1>You're Offline</h1>
    <p>LO$TKART needs a connection to load this page. Any drafts or queued reports on your device are saved safely and will sync automatically when you're back online.</p>
    <button onclick="location.reload()">Try Again</button>
  </div>
</body>
</html>`,
        {
            status: 503,
            headers: { 'Content-Type': 'text/html; charset=utf-8' }
        }
    );
}

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;

    const url = new URL(req.url);
    if (url.origin !== self.location.origin) return;

    // Never intercept API calls, WebSockets, or SSE streams
    if (
        url.pathname.startsWith('/api/') ||
        url.pathname.startsWith('/ws/') ||
        (req.headers.get('accept') || '').includes('text/event-stream')
    ) {
        return;
    }

    // HTML page navigations: Network-first so auth/fresh HTML always wins; cached/offline fallback on disconnect
    if (req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html')) {
        event.respondWith(
            fetch(req)
                .then((response) => {
                    if (response && response.ok && response.type === 'basic') {
                        const copy = response.clone();
                        caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
                    }
                    return response;
                })
                .catch(async () => {
                    const cached = await caches.match(req);
                    return cached || buildOfflineFallbackHtml();
                })
        );
        return;
    }

    // CSS & JS: Network-first with MIME check so fresh stylesheets/scripts always win and HTML error pages never poison the cache
    if (/\.(?:css|js)$/i.test(url.pathname)) {
        const isCss = /\.css$/i.test(url.pathname);
        event.respondWith(
            fetch(req)
                .then((response) => {
                    const ct = (response.headers.get('content-type') || '').toLowerCase();
                    const validMime = isCss ? ct.includes('text/css') : ct.includes('javascript');
                    if (response && response.ok && response.type === 'basic' && validMime) {
                        const copy = response.clone();
                        caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
                    }
                    return response;
                })
                .catch(async () => {
                    const cached =
                        (await caches.match(req)) ||
                        (await caches.match(req, { ignoreSearch: true }));
                    return cached || Response.error();
                })
        );
        return;
    }

    // Images, icons, fonts & manifest: Stale-while-revalidate with safe fallback
    if (/\.(?:png|jpg|jpeg|webp|svg|ico|woff2?|webmanifest)$/i.test(url.pathname)) {
        event.respondWith(
            caches.match(req).then((cached) => {
                const networkFetch = fetch(req)
                    .then((response) => {
                        if (response && response.ok && response.type === 'basic') {
                            const copy = response.clone();
                            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
                        }
                        return response;
                    })
                    .catch(() => cached || Response.error());
                return cached || networkFetch;
            })
        );
    }
});

// Focus or open the exact target page when a student taps a LO$TKART notification
self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const targetUrl =
        (event.notification && event.notification.data && event.notification.data.url) ||
        '/homepage/dashboard/dashboard.html';

    event.waitUntil(
        self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
            const resolvedTarget = new URL(targetUrl, self.location.origin).href;
            for (const client of clientList) {
                if ('focus' in client && client.url.startsWith(self.location.origin)) {
                    if (client.url !== resolvedTarget && 'navigate' in client) {
                        client.navigate(resolvedTarget).catch(() => {});
                    }
                    return client.focus();
                }
            }
            if (self.clients.openWindow) {
                return self.clients.openWindow(resolvedTarget);
            }
            return null;
        })
    );
});
