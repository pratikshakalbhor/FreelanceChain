import test from "node:test";
import assert from "node:assert/strict";
import { Keypair, Networks } from "@stellar/stellar-sdk";
import { createApp } from "./app.js";

const serverKp = Keypair.random();
const clientKp = Keypair.random();

function fakeAuthProvider() {
  const revoked = new Set();
  return {
    async createCustomToken(uid, claims) { return Buffer.from(JSON.stringify({ uid, ...claims, iat: Date.now() })).toString("base64url"); },
    async verifyIdToken(token) { const d = JSON.parse(Buffer.from(token, "base64url").toString("utf8")); if (revoked.has(d.uid)) throw new Error("revoked"); return d; },
    async revokeRefreshTokens(uid) { revoked.add(uid); },
  };
}
function fakeDb() {
  const store = new Map();
  return {
    collection(name) { return { doc(id) { return { _name:name,_id:id }; } }; },
    runTransaction(fn) {
      const tx = {
        async get(ref) { const key = ref._name+"/"+ref._id; const v = store.get(key); return { exists: !!v, data: () => v }; },
        create(ref, data) { const key = ref._name+"/"+ref._id; if (store.has(key)) { const e = new Error("already exists"); e.code=6; throw e; } store.set(key, JSON.parse(JSON.stringify(data))); },
        set(ref, data) { const key = ref._name+"/"+ref._id; store.set(key, JSON.parse(JSON.stringify(data))); },
        update(ref, data) { const key = ref._name+"/"+ref._id; const v = store.get(key) || {}; store.set(key, { ...v, ...JSON.parse(JSON.stringify(data)) }); },
      };
      return fn(tx);
    },
    _store: store,
  };
}
async function startApp(overrides={}) {
  const authProvider = overrides.authProvider || fakeAuthProvider();
  const dbProvider = overrides.dbProvider || fakeDb();
  const app = createApp({ NODE_ENV:"test", STELLAR_NETWORK:"TESTNET", NETWORK_PASSPHRASE: Networks.TESTNET, HOME_DOMAIN:"localhost", WEB_AUTH_DOMAIN:"localhost", ALLOWED_ORIGINS:["http://localhost:3000"], SERVER_SIGNING_SECRET: serverKp.secret(), FIREBASE_PROJECT_ID:"demo-freelancechain", RATE_LIMIT_MAX:100, authProvider, dbProvider, orderVerifier: overrides.orderVerifier || (async () => ({ ok: true })), ...overrides });
  const server = app.listen(0); await new Promise(r=>server.once("listening",r));
  const port = server.address().port; return { server, base:`http://127.0.0.1:${port}`, authProvider, dbProvider };
}
async function post(base, path, body, token) { const res = await fetch(`${base}${path}`, { method:"POST", headers:{"Content-Type":"application/json", ...(token?{Authorization:`Bearer ${token}`}:{})}, body: JSON.stringify(body)}); const data = await res.json().catch(()=>({})); return {res,data}; }
function tokenFor(wallet) { return Buffer.from(JSON.stringify({ uid:`stellar:TESTNET:${wallet}`, walletAddress: wallet, network:"TESTNET" })).toString("base64url"); }
const validSnapshot = () => ({ network:"TESTNET", contractId:"CCONTRACT", jobId:"42", txHash:"abc123", clientWallet:clientKp.publicKey(), freelancerWallet:Keypair.random().publicKey(), gigId:"g1", gigVersion:1, packageKey:"basic", title:"Logo", description:"desc", priceStroops:"10000000", deliveryDays:5, revisions:1, includedServices:["logo"], milestoneAmounts:["10000000"], arbitrator:Keypair.random().publicKey(), acceptedDisputePolicyVersion:"v1-timeout-7d-5050" });

test("order snapshot: verified create succeeds", async () => {
  const {server,base} = await startApp();
  try {
    const r = await post(base, "/orders/snapshots", validSnapshot(), tokenFor(clientKp.publicKey()));
    assert.equal(r.res.status, 201);
    assert.equal(r.data.created, true);
  } finally { server.close(); }
});

test("order snapshot: duplicate is idempotent", async () => {
  const {server,base} = await startApp();
  try {
    const snap = validSnapshot();
    const r1 = await post(base, "/orders/snapshots", snap, tokenFor(clientKp.publicKey()));
    const r2 = await post(base, "/orders/snapshots", snap, tokenFor(clientKp.publicKey()));
    assert.equal(r1.res.status, 201);
    assert.equal(r2.res.status, 200);
    assert.equal(r2.data.created, false);
  } finally { server.close(); }
});

test("order snapshot: wrong authenticated wallet rejected", async () => {
  const {server,base} = await startApp();
  try {
    const r = await post(base, "/orders/snapshots", validSnapshot(), tokenFor(Keypair.random().publicKey()));
    assert.equal(r.res.status, 403);
  } finally { server.close(); }
});

test("order snapshot: verifier failure is rejected (fail closed)", async () => {
  const {server,base} = await startApp({ orderVerifier: async () => ({ ok:false, error:"Blockchain verification failed" }) });
  try {
    const r = await post(base, "/orders/snapshots", validSnapshot(), tokenFor(clientKp.publicKey()));
    assert.equal(r.res.status, 400);
  } finally { server.close(); }
});

test("order snapshot: missing auth rejected", async () => {
  const {server,base} = await startApp();
  try {
    const r = await post(base, "/orders/snapshots", validSnapshot());
    assert.equal(r.res.status, 401);
  } finally { server.close(); }
});
