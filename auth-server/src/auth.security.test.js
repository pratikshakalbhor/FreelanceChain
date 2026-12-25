import test from "node:test";
import assert from "node:assert/strict";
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
    async createCustomToken(uid, claims) { return Buffer.from(JSON.stringify({ uid, ...claims, iat: Date.now() })).toString("base64url"); },
    async verifyIdToken(token) {
      const decoded = JSON.parse(Buffer.from(token, "base64url").toString("utf8"));
      if (revoked.has(decoded.uid)) throw new Error("revoked");
      return decoded;
    },
    async revokeRefreshTokens(uid) { revoked.add(uid); },
  };
}
async function startApp(overrides = {}) {
  const authProvider = overrides.authProvider || fakeAuthProvider();
  const app = createApp({ NODE_ENV: "test", STELLAR_NETWORK: "TESTNET", NETWORK_PASSPHRASE: passphrase, HOME_DOMAIN, WEB_AUTH_DOMAIN, ALLOWED_ORIGINS: ["http://localhost:3000"], CHALLENGE_TTL_SECONDS: 300, SERVER_SIGNING_SECRET: serverKp.secret(), FIREBASE_PROJECT_ID: "demo-freelancechain", RATE_LIMIT_MAX: 5, authProvider, ...overrides });
  const server = app.listen(0);
  await new Promise(r => server.once("listening", r));
  const port = server.address().port;
  return { server, base: `http://127.0.0.1:${port}`, authProvider, serverKp };
}
async function post(base, path, body, token) { const res = await fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }); const data = await res.json().catch(()=>({})); return {res,data}; }
function signChallenge(challengeXdr, kp = clientKp, sp = serverKp.publicKey(), hd=HOME_DOMAIN, wd=WEB_AUTH_DOMAIN) {
  const read = WebAuth.readChallengeTx(challengeXdr, sp, passphrase, hd, wd);
  const tx = read.tx || read.transaction; tx.sign(kp); return tx.toXDR();
}

test("expired challenge is rejected", async () => {
  const { server, base } = await startApp({ CHALLENGE_TTL_SECONDS: 60 });
  try {
    // build an already-expired challenge manually
    const expiredXdr = WebAuth.buildChallengeTx(serverKp, clientKp.publicKey(), HOME_DOMAIN, -1, passphrase, WEB_AUTH_DOMAIN);
    const read = WebAuth.readChallengeTx(expiredXdr, serverKp.publicKey(), passphrase, HOME_DOMAIN, WEB_AUTH_DOMAIN);
    const tx = read.tx || read.transaction; tx.sign(clientKp);
    const verify = await post(base, "/auth/verify", { account: clientKp.publicKey(), challengeId: "fake", signedChallengeXdr: tx.toXDR() });
    assert.equal(verify.res.status, 401);
  } finally { server.close(); }
});

test("incorrect home domain challenge is rejected", async () => {
  const { server, base } = await startApp();
  try {
    const badXdr = WebAuth.buildChallengeTx(serverKp, clientKp.publicKey(), "evil.com", 300, passphrase, WEB_AUTH_DOMAIN);
    const read = WebAuth.readChallengeTx(badXdr, serverKp.publicKey(), passphrase, "evil.com", WEB_AUTH_DOMAIN);
    const tx = read.tx || read.transaction; tx.sign(clientKp);
    const chal = await post(base, "/auth/challenge", { account: clientKp.publicKey(), network: "TESTNET" });
    const verify = await post(base, "/auth/verify", { account: clientKp.publicKey(), challengeId: chal.data.challengeId, signedChallengeXdr: tx.toXDR() });
    assert.equal(verify.res.status, 401);
  } finally { server.close(); }
});

test("incorrect web auth domain challenge is rejected", async () => {
  const { server, base } = await startApp();
  try {
    const badXdr = WebAuth.buildChallengeTx(serverKp, clientKp.publicKey(), HOME_DOMAIN, 300, passphrase, "evil.com");
    const read = WebAuth.readChallengeTx(badXdr, serverKp.publicKey(), passphrase, HOME_DOMAIN, "evil.com");
    const tx = read.tx || read.transaction; tx.sign(clientKp);
    const chal = await post(base, "/auth/challenge", { account: clientKp.publicKey(), network: "TESTNET" });
    const verify = await post(base, "/auth/verify", { account: clientKp.publicKey(), challengeId: chal.data.challengeId, signedChallengeXdr: tx.toXDR() });
    assert.equal(verify.res.status, 401);
  } finally { server.close(); }
});

test("modified challenge transaction is rejected (wrong server signature)", async () => {
  const { server, base } = await startApp();
  try {
    const otherServer = Keypair.random();
    const badXdr = WebAuth.buildChallengeTx(otherServer, clientKp.publicKey(), HOME_DOMAIN, 300, passphrase, WEB_AUTH_DOMAIN);
    const read = WebAuth.readChallengeTx(badXdr, otherServer.publicKey(), passphrase, HOME_DOMAIN, WEB_AUTH_DOMAIN);
    const tx = read.tx || read.transaction; tx.sign(clientKp);
    const chal = await post(base, "/auth/challenge", { account: clientKp.publicKey(), network: "TESTNET" });
    const verify = await post(base, "/auth/verify", { account: clientKp.publicKey(), challengeId: chal.data.challengeId, signedChallengeXdr: tx.toXDR() });
    assert.equal(verify.res.status, 401);
  } finally { server.close(); }
});

test("rate limit enforcement returns 429", async () => {
  const { server, base } = await startApp({ RATE_LIMIT_MAX: 2 });
  try {
    const body = { account: clientKp.publicKey(), network: "TESTNET" };
    const r1 = await post(base, "/auth/challenge", body);
    const r2 = await post(base, "/auth/challenge", body);
    const r3 = await post(base, "/auth/challenge", body);
    assert.equal(r1.res.status, 200);
    assert.equal(r2.res.status, 200);
    assert.equal(r3.res.status, 429);
  } finally { server.close(); }
});
