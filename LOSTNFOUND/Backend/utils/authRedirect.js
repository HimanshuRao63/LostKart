/**
 * Pure post-login destination & JWT role decoding helpers.
 * Shared logic mirrored in Frontend/login/login.js and Frontend/Admin/dashboard.html.
 */

function decodeJwtPayload(token) {
    if (typeof token !== "string" || !token.includes(".")) return null;
    try {
        const parts = token.split(".");
        if (parts.length < 2) return null;
        const base64Url = parts[1];
        const base64 = base64Url.replace(/-/g, "+").replace(/_/g, "/");
        const padLength = (4 - (base64.length % 4)) % 4;
        const padded = base64 + "=".repeat(padLength);
        const jsonStr = Buffer.from(padded, "base64").toString("utf8");
        const parsed = JSON.parse(jsonStr);
        return parsed && typeof parsed === "object" ? parsed : null;
    } catch (_) {
        return null;
    }
}

function isAdminUser(user, token) {
    if (user && typeof user === "object" && typeof user.role === "string") {
        if (user.role.trim().toLowerCase() === "admin") return true;
        if (user.role.trim().toLowerCase() === "user") return false;
    }
    const payload = decodeJwtPayload(token);
    if (payload && typeof payload.role === "string") {
        return payload.role.trim().toLowerCase() === "admin";
    }
    return false;
}

function resolvePostLoginDestination(user, token) {
    return isAdminUser(user, token)
        ? "../Admin/dashboard.html"
        : "../homepage/index.html";
}

module.exports = {
    decodeJwtPayload,
    isAdminUser,
    resolvePostLoginDestination
};
