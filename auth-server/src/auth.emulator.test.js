import test from "node:test";
import assert from "node:assert/strict";
import { Keypair, Networks, WebAuth } from "@stellar/stellar-sdk";
import { createApp } from "./app.js";

const passphrase = Networks.TESTNET;
const HOME_DOMAIN = "localhost";
const WEB_AUTH_DOMAIN = "localhost";
const EMULATOR_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || "127.0.0.1:9099";
const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || process.env.GCLOUD_PROJECT || "demo-freelancechain";

function mustEnv() {
  assert.ok(process.env.FIREBASE_AUTH_EMULATOR_HOST, "FIREBASE_AUTH_EMULATOR_HOST must be set (run under firebase emulators:exec)");
  assert.ok(PROJECT_ID, "FIREBASE_PROJECT_ID/GCLOUD_PROJECT must be set");
}

async function startServer() {
  const serverKp = Keypair.random(); // disposable local signing identity
  const app = createApp({
    NODE_ENV: "test",
    STELLAR_NETWORK: "TESTNET",
    NETWORK_PASSPHRASE: passphrase,
    HOME_DOMAIN,
    WEB_AUTH_DOMAIN,
    ALLOWED_ORIGINS: ["http://localhost:3000"],
    CHALLENGE_TTL_SECONDS: 300,
    SERVER_SIGNING_SECRET: serverKp.secret(),
    FIREBASE_PROJECT_ID: PROJECT_ID,
    RATE_LIMIT_MAX: 100,
    // no fake authProvider: use real firebase-admin (emulator)
  });
  const server = app.listen(0);
  await new Promise(r => server.once("listening", r));
  const port = server.address().port;
  return { server, base: `http://127.0.0.1:${port}`, serverKp };
}

async function postJson(url, body, token) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}
async function getJson(url, token) {
  const res = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

function signChallenge(challengeXdr, clientKp, serverPublicKey) {
  const read = WebAuth.readChallengeTx(challengeXdr, serverPublicKey, passphrase, HOME_DOMAIN, WEB_AUTH_DOMAIN);
  const tx = read.tx || read.transaction;
  tx.sign(clientKp);
  return tx.toXDR();
}

test("full auth flow against Firebase Auth Emulator (real admin SDK + emulator token exchange)", async () => {
  mustEnv();
  const clientKp = Keypair.random(); // disposable Stellar test identity
  const { server, base, serverKp } = await startServer();
  try {
    // health
    const health = await getJson(`${base}/health`);
    assert.equal(health.res.status, 200);
    assert.equal(health.data.ok, true);

    // challenge
    const chal = await postJson(`${base}/auth/challenge`, { account: clientKp.publicKey(), network: "TESTNET" });
    assert.equal(chal.res.status, 200);
    assert.ok(chal.data.challengeXdr);
    assert.ok(chal.data.challengeId);

    // sign with real Stellar SDK
    const signed = signChallenge(chal.data.challengeXdr, clientKp, serverKp.publicKey());

    // verify -> backend issues Firebase custom token (real Admin SDK against emulator)
    const verify = await postJson(`${base}/auth/verify`, { account: clientKp.publicKey(), challengeId: chal.data.challengeId, signedChallengeXdr: signed });
    assert.equal(verify.res.status, 200);
    assert.ok(verify.data.firebaseToken);
    assert.equal(verify.data.user.walletAddress, clientKp.publicKey());
    assert.equal(verify.data.user.network, "TESTNET");

    // exchange custom token for ID token via Auth Emulator
    const exchange = await postJson(`http://${EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key`, {
      token: verify.data.firebaseToken,
      returnSecureToken: true,
    });
    assert.equal(exchange.res.status, 200);
    assert.ok(exchange.data.idToken);

    // call authenticated /auth/me with real ID token
    const me = await getJson(`${base}/auth/me`, exchange.data.idToken);
    assert.equal(me.res.status, 200);
    assert.equal(me.data.walletAddress, clientKp.publicKey());
    assert.equal(me.data.network, "TESTNET");

    // logout
    const logout = await postJson(`${base}/auth/logout`, {}, exchange.data.idToken);
    assert.equal(logout.res.status, 200);

    // unauthenticated request rejection
    const noAuth = await getJson(`${base}/auth/me`);
    assert.equal(noAuth.res.status, 401);

    // replay rejection (same challenge)
    const replay = await postJson(`${base}/auth/verify`, { account: clientKp.publicKey(), challengeId: chal.data.challengeId, signedChallengeXdr: signed });
    assert.equal(replay.res.status, 401);
  } finally {
    server.close();
  }
});
