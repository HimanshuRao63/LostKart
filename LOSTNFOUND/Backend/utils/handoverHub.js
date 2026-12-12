const { WebSocketServer } = require('ws');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../models/user');
const { memoryStore, isDbConnected } = require('../DB/memoryStore');
const { getJwtSecret } = require('./passwordReset');

const userSockets = new Map(); // userId -> Set<ws>
const userSseClients = new Map(); // userId -> Set<ServerResponse>
let wssInstance = null;
let heartbeatInterval = null;
let sseKeepaliveInterval = null;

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

function safeWriteSse(res, packet) {
    if (!res || res.writableEnded || res.destroyed) return false;
    try {
        const eventName = String(packet.type || 'message').replace(/[\r\n]/g, '');
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(packet)}\n\n`);
        if (typeof res.flush === 'function') {
            res.flush();
        }
        return true;
    } catch (_) {
        return false;
    }
}

function ensureSseKeepalive() {
    if (sseKeepaliveInterval) return;
    sseKeepaliveInterval = setInterval(() => {
        if (userSseClients.size === 0) {
            clearInterval(sseKeepaliveInterval);
            sseKeepaliveInterval = null;
            return;
        }
        for (const [userId, clients] of userSseClients.entries()) {
            for (const res of [...clients]) {
                if (!res || res.writableEnded || res.destroyed) {
                    removeSseClient(userId, res);
                    continue;
                }
                try {
                    res.write(': keepalive\n\n');
                    if (typeof res.flush === 'function') res.flush();
                } catch (_) {
                    removeSseClient(userId, res);
                }
            }
        }
    }, 15000);
    if (typeof sseKeepaliveInterval.unref === 'function') {
        sseKeepaliveInterval.unref();
    }
}

function registerSseClient(userId, res) {
    const key = String(userId || '');
    if (!key || !res) return;
    if (!userSseClients.has(key)) {
        userSseClients.set(key, new Set());
    }
    userSseClients.get(key).add(res);
    ensureSseKeepalive();

    safeWriteSse(res, {
        type: 'connection:ready',
        data: { userId: key, transport: 'sse' },
        ts: Date.now()
    });
}

function removeSseClient(userId, res) {
    const key = String(userId || '');
    const set = userSseClients.get(key);
    if (!set) return;
    set.delete(res);
    if (set.size === 0) {
        userSseClients.delete(key);
    }
    if (userSseClients.size === 0 && sseKeepaliveInterval) {
        clearInterval(sseKeepaliveInterval);
        sseKeepaliveInterval = null;
    }
}

function getConnectedClientCount(userId) {
    const key = String(userId || '');
    const wsCount = userSockets.has(key) ? userSockets.get(key).size : 0;
    const sseCount = userSseClients.has(key) ? userSseClients.get(key).size : 0;
    return wsCount + sseCount;
}

function disconnectUser(userId, reason = 'Account restricted') {
    const key = String(userId || '');
    if (!key) return;

    const wsSet = userSockets.get(key);
    if (wsSet && wsSet.size > 0) {
        for (const ws of [...wsSet]) {
            try {
                ws.close(4003, reason);
            } catch (_) {
                try {
                    ws.terminate();
                } catch (_) {
                    // ignore
                }
            }
        }
        userSockets.delete(key);
    }

    const sseSet = userSseClients.get(key);
    if (sseSet && sseSet.size > 0) {
        for (const res of [...sseSet]) {
            try {
                if (!res.writableEnded && !res.destroyed) {
                    res.end();
                }
            } catch (_) {
                // ignore
            }
            removeSseClient(key, res);
        }
    }
}

async function isActiveAllowedUser(userId) {
    if (!userId) return false;
    try {
        if (!isDbConnected()) {
            const u = memoryStore.findUserById(userId);
            return Boolean(u && !u.isBlocked);
        }
        if (!mongoose.Types.ObjectId.isValid(userId)) return false;
        const u = await User.findById(userId).select('_id isBlocked').lean();
        return Boolean(u && !u.isBlocked);
    } catch (_) {
        return false;
    }
}

function emitToUser(userId, eventType, data) {
    if (!userId) return;
    const key = String(userId);
    const wsSet = userSockets.get(key);
    const sseSet = userSseClients.get(key);
    if ((!wsSet || wsSet.size === 0) && (!sseSet || sseSet.size === 0)) return;

    const packet = { type: eventType, data, ts: Date.now() };

    if (wsSet && wsSet.size > 0) {
        for (const ws of wsSet) {
            safeSend(ws, packet);
        }
    }

    if (sseSet && sseSet.size > 0) {
        for (const res of [...sseSet]) {
            const ok = safeWriteSse(res, packet);
            if (!ok) {
                removeSseClient(key, res);
            }
        }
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
        path: '/ws/handovers',
        maxPayload: 16 * 1024
    });

    wss.on('connection', async (ws, req) => {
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

        const allowed = await isActiveAllowedUser(userId);
        if (!allowed) {
            ws.close(4003, 'Account inactive or restricted');
            return;
        }

        if (ws.readyState !== 1) return;

        ws.userId = userId;
        ws.isAlive = true;
        addUserSocket(userId, ws);

        safeSend(ws, {
            type: 'connection:ready',
            data: { userId, transport: 'ws' },
            ts: Date.now()
        });

        ws.on('pong', () => {
            ws.isAlive = true;
        });

        ws.on('message', (raw) => {
            try {
                const msg = JSON.parse(String(raw || '{}'));
                if (msg && msg.type === 'ping') {
                    ws.isAlive = true;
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
    if (typeof heartbeatInterval.unref === 'function') {
        heartbeatInterval.unref();
    }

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
    registerSseClient,
    removeSseClient,
    getConnectedClientCount,
    disconnectUser,
    emitToUser
};
