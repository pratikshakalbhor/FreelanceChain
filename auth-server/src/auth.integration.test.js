import test from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import { Keypair, Networks, WebAuth } from "@stellar/stellar-sdk";
import { createApp } from "./app.js";

const serverKp = Keypair.random();
const clientKp = Keypair.random();
const passphrase = Networks.TESTNET;
const HOME_DOMAIN = "localhost";
const WEB_AUTH_DOMAIN = "localhost";

function fakeAuthProvider() {
  const revoked = new Set();
  return {
    async createCustomToken(uid, claims) {
      return Buffer.from(JSON.stringify({ uid, ...claims, iat: Date.now() })).toString("base64url");
    },
    async verifyIdToken(token) {
      const decoded = JSON.parse(Buffer.from(token, "base64url").toString("utf8"));
      if (revoked.has(decoded.uid)) throw new Error("revoked");
      return decoded;
    },
    async revokeRefreshTokens(uid) { revoked.add(uid); },
    _revoked: revoked,
  };
}

async function startApp(overrides = {}) {
  const authProvider = overrides.authProvider || fakeAuthProvider();
  const app = createApp({
    NODE_ENV: "test",
    STELLAR_NETWORK: "TESTNET",
    NETWORK_PASSPHRASE: passphrase,
    HOME_DOMAIN,
    WEB_AUTH_DOMAIN,
    ALLOWED_ORIGINS: ["http://localhost:3000"],
    CHALLENGE_TTL_SECONDS: 300,
    SERVER_SIGNING_SECRET: serverKp.secret(),
    FIREBASE_PROJECT_ID: "demo-freelancechain",
    RATE_LIMIT_MAX: 100,
    authProvider,
    ...overrides,
  });
  const server = app.listen(0);
  await new Promise(r => server.once("listening", r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  return { app, server, base, authProvider };
}

async function post(base, path, body, token) {
  const res = await fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}
async function get(base, path, token) {
  const res = await fetch(`${base}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

function signChallenge(challengeXdr, kp = clientKp) {
  const read = WebAuth.readChallengeTx(challengeXdr, serverKp.publicKey(), passphrase, HOME_DOMAIN, WEB_AUTH_DOMAIN);
  const tx = read.tx || read.transaction;
  tx.sign(kp);
  return tx.toXDR();
}

test("GET /health returns ok", async () => {
  const { server, base } = await startApp();
  try {
    const { res, data } = await get(base, "/health");
    assert.equal(res.status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.network, "TESTNET");
  } finally { server.close(); }
});

test("challenge + verify happy path issues firebase token and /auth/me works", async () => {
  const { server, base } = await startApp();
  try {
    const chal = await post(base, "/auth/challenge", { account: clientKp.publicKey(), network: "TESTNET" });
    assert.equal(chal.res.status, 200);
    assert.ok(chal.data.challengeXdr);
    assert.ok(chal.data.challengeId);
    const signed = signChallenge(chal.data.challengeXdr);
    const verify = await post(base, "/auth/verify", { account: clientKp.publicKey(), challengeId: chal.data.challengeId, signedChallengeXdr: signed });
    assert.equal(verify.res.status, 200);
    assert.ok(verify.data.firebaseToken);
    assert.equal(verify.data.user.walletAddress, clientKp.publicKey());
    const me = await get(base, "/auth/me", verify.data.firebaseToken);
    assert.equal(me.res.status, 200);
    assert.equal(me.data.walletAddress, clientKp.publicKey());
  } finally { server.close(); }
});

test("invalid signature is rejected", async () => {
  const { server, base } = await startApp();
  try {
    const chal = await post(base, "/auth/challenge", { account: clientKp.publicKey(), network: "TESTNET" });
    const wrong = Keypair.random();
    const signed = signChallenge(chal.data.challengeXdr, wrong);
    const verify = await post(base, "/auth/verify", { account: clientKp.publicKey(), challengeId: chal.data.challengeId, signedChallengeXdr: signed });
    assert.equal(verify.res.status, 401);
  } finally { server.close(); }
});

test("reused challenge is rejected", async () => {
  const { server, base } = await startApp();
  try {
    const chal = await post(base, "/auth/challenge", { account: clientKp.publicKey(), network: "TESTNET" });
    const signed = signChallenge(chal.data.challengeXdr);
    const first = await post(base, "/auth/verify", { account: clientKp.publicKey(), challengeId: chal.data.challengeId, signedChallengeXdr: signed });
    assert.equal(first.res.status, 200);
    const second = await post(base, "/auth/verify", { account: clientKp.publicKey(), challengeId: chal.data.challengeId, signedChallengeXdr: signed });
    assert.equal(second.res.status, 401);
    assert.match(String(second.data.error), /used|invalid|expired/i);
  } finally { server.close(); }
});

test("wrong wallet/account is rejected", async () => {
  const { server, base } = await startApp();
  try {
    const chal = await post(base, "/auth/challenge", { account: clientKp.publicKey(), network: "TESTNET" });
    const signed = signChallenge(chal.data.challengeXdr);
    const other = Keypair.random().publicKey();
    const verify = await post(base, "/auth/verify", { account: other, challengeId: chal.data.challengeId, signedChallengeXdr: signed });
    assert.equal(verify.res.status, 401);
  } finally { server.close(); }
});

test("incorrect network is rejected", async () => {
  const { server, base } = await startApp();
  try {
    const chal = await post(base, "/auth/challenge", { account: clientKp.publicKey(), network: "PUBLIC" });
    assert.equal(chal.res.status, 400);
  } finally { server.close(); }
});

test("missing/invalid token rejected on protected endpoints", async () => {
  const { server, base } = await startApp();
  try {
    const me = await get(base, "/auth/me");
    assert.equal(me.res.status, 401);
    const bad = await get(base, "/auth/me", "not-a-real-token");
    assert.equal(bad.res.status, 401);
  } finally { server.close(); }
});

test("logout revokes session", async () => {
  const { server, base, authProvider } = await startApp();
  try {
    const chal = await post(base, "/auth/challenge", { account: clientKp.publicKey(), network: "TESTNET" });
    const signed = signChallenge(chal.data.challengeXdr);
    const verify = await post(base, "/auth/verify", { account: clientKp.publicKey(), challengeId: chal.data.challengeId, signedChallengeXdr: signed });
    assert.equal(verify.res.status, 200);
    const logout = await post(base, "/auth/logout", {}, verify.data.firebaseToken);
    assert.equal(logout.res.status, 200);
    const me = await get(base, "/auth/me", verify.data.firebaseToken);
    assert.equal(me.res.status, 401);
  } finally { server.close(); }
});

test("modified challenge (different challengeId) is rejected", async () => {
  const { server, base } = await startApp();
  try {
    const chal = await post(base, "/auth/challenge", { account: clientKp.publicKey(), network: "TESTNET" });
    const signed = signChallenge(chal.data.challengeXdr);
    const verify = await post(base, "/auth/verify", { account: clientKp.publicKey(), challengeId: "wrong-id", signedChallengeXdr: signed });
    assert.equal(verify.res.status, 401);
  } finally { server.close(); }
});

test("concurrent challenge consumption allows only one success", async () => {
  const { server, base } = await startApp();
  try {
    const chal = await post(base, "/auth/challenge", { account: clientKp.publicKey(), network: "TESTNET" });
    const signed = signChallenge(chal.data.challengeXdr);
    const body = { account: clientKp.publicKey(), challengeId: chal.data.challengeId, signedChallengeXdr: signed };
    const [a,b] = await Promise.all([post(base, "/auth/verify", body), post(base, "/auth/verify", body)]);
    const statuses = [a.res.status, b.res.status].sort();
    assert.deepEqual(statuses, [200, 401]);
  } finally { server.close(); }
});
