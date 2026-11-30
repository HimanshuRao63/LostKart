const { WebSocketServer } = require('ws');
const jwt = require('jsonwebtoken');
const { getJwtSecret } = require('./passwordReset');

const userSockets = new Map(); // userId -> Set<ws>
let wssInstance = null;
let heartbeatInterval = null;

function addUserSocket(userId, ws) {
    const key = String(userId);
    if (!userSockets.has(key)) {
        userSockets.set(key, new Set());
    }
    userSockets.get(key).add(ws);
}

function removeUserSocket(userId, ws) {
    const key = String(userId);
    const set = userSockets.get(key);
    if (!set) return;
    set.delete(ws);
    if (set.size === 0) {
        userSockets.delete(key);
    }
}

function safeSend(ws, payload) {
    if (!ws || ws.readyState !== 1) return;
    try {
        ws.send(JSON.stringify(payload));
    } catch (_) {
        // Ignore broken pipe; heartbeat/close handler cleans up socket
    }
}

function emitToUser(userId, eventType, data) {
    if (!userId) return;
    const set = userSockets.get(String(userId));
    if (!set || set.size === 0) return;
    const packet = { type: eventType, data, ts: Date.now() };
    for (const ws of set) {
        safeSend(ws, packet);
    }
}

function extractTokenFromRequest(req) {
    try {
        const parsed = new URL(req.url || '/', 'http://localhost');
        const qToken = parsed.searchParams.get('token');
        if (qToken && qToken !== 'null' && qToken !== 'undefined') {
            return qToken.trim();
        }
    } catch (_) {
        // Fallback to authorization header
    }

    const authHeader = req.headers && req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
        return authHeader.slice(7).trim();
    }
    return '';
}

function attachHandoverWebSocket(httpServer) {
    if (wssInstance) return wssInstance;

    const wss = new WebSocketServer({
        server: httpServer,
        path: '/ws/handovers'
    });

    wss.on('connection', (ws, req) => {
        const token = extractTokenFromRequest(req);
        if (!token) {
            ws.close(4001, 'Authentication required');
            return;
        }

        let decoded;
        try {
            decoded = jwt.verify(token, getJwtSecret());
        } catch (_) {
            ws.close(4001, 'Invalid or expired token');
            return;
        }

        const userId = String(decoded.id || decoded._id || decoded.userId || '');
        if (!userId) {
            ws.close(4001, 'Invalid session');
            return;
        }

        ws.userId = userId;
        ws.isAlive = true;
        addUserSocket(userId, ws);

        safeSend(ws, {
            type: 'connection:ready',
            data: { userId },
            ts: Date.now()
        });

        ws.on('pong', () => {
            ws.isAlive = true;
        });

        ws.on('message', (raw) => {
            try {
                const msg = JSON.parse(String(raw || '{}'));
                if (msg && msg.type === 'ping') {
                    safeSend(ws, { type: 'pong', ts: Date.now() });
                }
            } catch (_) {
                // Ignore malformed client frames
            }
        });

        ws.on('close', () => {
            removeUserSocket(userId, ws);
        });

        ws.on('error', () => {
            removeUserSocket(userId, ws);
        });
    });

    heartbeatInterval = setInterval(() => {
        for (const ws of wss.clients) {
            if (ws.isAlive === false) {
                if (ws.userId) removeUserSocket(ws.userId, ws);
                ws.terminate();
                continue;
            }
            ws.isAlive = false;
            try {
                ws.ping();
            } catch (_) {
                // Ignore
            }
        }
    }, 30000);

    wss.on('close', () => {
        if (heartbeatInterval) {
            clearInterval(heartbeatInterval);
            heartbeatInterval = null;
        }
        userSockets.clear();
        wssInstance = null;
    });

    wssInstance = wss;
    return wss;
}

module.exports = {
    attachHandoverWebSocket,
    emitToUser
};
