const test = require("node:test");
const assert = require("node:assert/strict");
const {
    decodeJwtPayload,
    isAdminUser,
    resolvePostLoginDestination
} = require("./authRedirect");

function makeFakeJwt(payloadObj) {
    const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
    const payload = Buffer.from(JSON.stringify(payloadObj)).toString("base64url");
    return `${header}.${payload}.signature`;
}

test("resolvePostLoginDestination sends admin accounts to the Admin dashboard", () => {
    const adminToken = makeFakeJwt({ id: "a1", role: "admin" });
    assert.equal(
        resolvePostLoginDestination({ id: "a1", role: "admin" }, adminToken),
        "../Admin/dashboard.html"
    );
    assert.equal(
        resolvePostLoginDestination({ id: "a1", role: " ADMIN " }, ""),
        "../Admin/dashboard.html"
    );
});

test("resolvePostLoginDestination sends standard user accounts to the website homepage", () => {
    const userToken = makeFakeJwt({ id: "u1", role: "user" });
    assert.equal(
        resolvePostLoginDestination({ id: "u1", role: "user" }, userToken),
        "../homepage/index.html"
    );
    assert.equal(
        resolvePostLoginDestination({ id: "u2" }, userToken),
        "../homepage/index.html"
    );
});

test("resolvePostLoginDestination falls back to JWT payload when user.role is absent", () => {
    const adminToken = makeFakeJwt({ id: "a2", role: "admin" });
    assert.equal(
        resolvePostLoginDestination({ id: "a2", name: "Admin" }, adminToken),
        "../Admin/dashboard.html"
    );
    assert.equal(
        resolvePostLoginDestination(null, "not-a-jwt"),
        "../homepage/index.html"
    );
});

test("decodeJwtPayload safely handles base64url payloads and malformed tokens", () => {
    const token = makeFakeJwt({ id: "u_99", role: "admin", note: "a+b/c=?" });
    const decoded = decodeJwtPayload(token);
    assert.equal(decoded.id, "u_99");
    assert.equal(decoded.role, "admin");
    assert.equal(isAdminUser(null, token), true);
    assert.equal(decodeJwtPayload("broken"), null);
    assert.equal(decodeJwtPayload(null), null);
});
