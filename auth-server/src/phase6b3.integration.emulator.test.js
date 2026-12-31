import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import { spawnSync } from 'child_process';
import path from 'path';
import admin from 'firebase-admin';
import { Keypair, Networks, WebAuth } from '@stellar/stellar-sdk';
import { createApp } from './app.js';

const passphrase = Networks.TESTNET;
const HOME_DOMAIN = 'localhost';
const WEB_AUTH_DOMAIN = 'localhost';
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || process.env.GCLOUD_PROJECT || 'demo-freelancechain';
process.env.FIREBASE_DATABASE_URL = process.env.FIREBASE_DATABASE_URL || `http://127.0.0.1:9000/?ns=${PROJECT_ID}-default-rtdb`;
if (!admin.apps.length) {
  admin.initializeApp({ projectId: PROJECT_ID, databaseURL: process.env.FIREBASE_DATABASE_URL });
}

function mustEnv() {
  assert.ok(process.env.FIREBASE_AUTH_EMULATOR_HOST, 'FIREBASE_AUTH_EMULATOR_HOST required');
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'FIRESTORE_EMULATOR_HOST required');
}

async function postJson(url, body, token) {
  const res = await fetch(url, { method:'POST', headers:{'Content-Type':'application/json', ...(token?{Authorization:`Bearer ${token}`}:{})}, body: JSON.stringify(body||{}) });
  const data = await res.json().catch(()=>({}));
  return {res,data};
}
async function getJson(url, token) {
  const res = await fetch(url, { headers: token?{Authorization:`Bearer ${token}`} : {} });
  const data = await res.json().catch(()=>({}));
  return {res,data};
}

async function startServer(overrides={}) {
  const serverKp = Keypair.random();
  const app = createApp({
    NODE_ENV:'test', STELLAR_NETWORK:'TESTNET', NETWORK_PASSPHRASE:passphrase,
    HOME_DOMAIN, WEB_AUTH_DOMAIN, ALLOWED_ORIGINS:['http://localhost:3000'],
    CHALLENGE_TTL_SECONDS:300, SERVER_SIGNING_SECRET: serverKp.secret(),
    FIREBASE_PROJECT_ID: PROJECT_ID, RATE_LIMIT_MAX: 500,
    ...overrides,
  });
  const server = app.listen(0);
  await new Promise(r=>server.once('listening',r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {server, base, serverKp};
}

async function makeIdToken(wallet, network='TESTNET') {
  // create custom token via admin SDK (emulator) then exchange
  const custom = await admin.auth().createCustomToken(`wallet:${wallet}`, { walletAddress: wallet, network, authType:'wallet' });
  const ex = await postJson(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key`, { token: custom, returnSecureToken:true });
  assert.equal(ex.res.status, 200, `token exchange failed: ${JSON.stringify(ex.data)}`);
  return ex.data.idToken;
}

function signChallenge(challengeXdr, clientKp, serverPublicKey) {
  const read = WebAuth.readChallengeTx(challengeXdr, serverPublicKey, passphrase, HOME_DOMAIN, WEB_AUTH_DOMAIN);
  const tx = read.tx || read.transaction; tx.sign(clientKp); return tx.toXDR();
}

async function loginViaChallenge(base, serverKp, clientKp) {
  const chal = await postJson(`${base}/auth/challenge`, { account: clientKp.publicKey(), network:'TESTNET' });
  assert.equal(chal.res.status, 200);
  const signed = signChallenge(chal.data.challengeXdr, clientKp, serverKp.publicKey());
  const verify = await postJson(`${base}/auth/verify`, { account: clientKp.publicKey(), challengeId: chal.data.challengeId, signedChallengeXdr: signed });
  assert.equal(verify.res.status, 200);
  const ex = await postJson(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key`, { token: verify.data.firebaseToken, returnSecureToken:true });
  assert.equal(ex.res.status, 200);
  return { idToken: ex.data.idToken, wallet: clientKp.publicKey() };
}

function validGig(overrides={}) {
  return {
    title:'Logo Design', category:'design', description:'I will design a professional logo for your business.',
    packages:[{name:'Basic', priceXlm:'10', deliveryDays:3, description:'Basic package', revisions:1, features:['Logo']}],
    ...overrides
  };
}

test('POST /gigs/drafts authorized draft creation', async () => {
  mustEnv();
  const {server,base} = await startServer();
  try {
    const wallet = Keypair.random().publicKey();
    const token = await makeIdToken(wallet);
    const r = await postJson(`${base}/gigs/drafts`, validGig(), token);
    assert.equal(r.res.status, 201);
    assert.equal(r.data.ok, true);
    const gid = r.data?.gig?.id || r.data?.gigId; assert.ok(gid);
    // persisted
    const snap = await admin.firestore().collection('gigs').doc(gid).get();
    assert.ok(snap.exists);
    assert.equal(snap.data().ownerWallet, wallet);
    assert.equal(snap.data().status, 'draft');
  } finally { server.close(); }
});

test('POST /gigs/:id/publish valid publication and duplicate publish', async () => {
  mustEnv();
  const {server,base} = await startServer();
  try {
    const wallet = Keypair.random().publicKey();
    const token = await makeIdToken(wallet);
    const draft = await postJson(`${base}/gigs/drafts`, validGig(), token);
    const id = draft.data?.gig?.id || draft.data?.gigId;
    const pub = await postJson(`${base}/gigs/${id}/publish`, {}, token);
    assert.equal(pub.res.status, 200);
    assert.equal(pub.data.status, 'published');
    // duplicate publish
    const pub2 = await postJson(`${base}/gigs/${id}/publish`, {}, token);
    assert.equal(pub2.res.status, 200);
    assert.equal(pub2.data.status, 'published');
    const snap = await admin.firestore().collection('gigs').doc(id).get();
    assert.equal(snap.data().status, 'published');
    assert.ok(snap.data().publishedAt);
  } finally { server.close(); }
});

test('gig publish unauthorized / wrong owner / invalid pricing / invalid auth', async () => {
  mustEnv();
  const {server,base} = await startServer();
  try {
    const owner = Keypair.random().publicKey();
    const other = Keypair.random().publicKey();
    const ownerToken = await makeIdToken(owner);
    const otherToken = await makeIdToken(other);
    const draft = await postJson(`${base}/gigs/drafts`, validGig(), ownerToken);
    const id = draft.data?.gig?.id || draft.data?.gigId;

    const noAuth = await postJson(`${base}/gigs/${id}/publish`, {}, null);
    assert.equal(noAuth.res.status, 401);

    const wrongOwner = await postJson(`${base}/gigs/${id}/publish`, {}, otherToken);
    assert.equal(wrongOwner.res.status, 400);
    assert.match(String(wrongOwner.data.error || ''), /owner/i);

    // invalid pricing on draft
    const bad = await postJson(`${base}/gigs/drafts`, validGig({ packages:[{name:'Basic', priceXlm:'-1', deliveryDays:3, description:'Basic package', revisions:1, features:['Logo']}] }), ownerToken);
    assert.equal(bad.res.status, 400);

    // invalid auth token
    const badAuth = await postJson(`${base}/gigs/drafts`, validGig(), 'bad-token');
    assert.equal(badAuth.res.status, 401);
  } finally { server.close(); }
});

test('concurrent publication keeps single active gig state', async () => {
  mustEnv();
  const {server,base} = await startServer();
  try {
    const wallet = Keypair.random().publicKey();
    const token = await makeIdToken(wallet);
    const draft = await postJson(`${base}/gigs/drafts`, validGig(), token);
    const id = draft.data?.gig?.id || draft.data?.gigId;
    const [a,b] = await Promise.all([
      postJson(`${base}/gigs/${id}/publish`, {}, token),
      postJson(`${base}/gigs/${id}/publish`, {}, token),
    ]);
    assert.ok([a.res.status,b.res.status].every(s=>s===200));
    const snap = await admin.firestore().collection('gigs').doc(id).get();
    assert.equal(snap.data().status, 'published');
    assert.equal(snap.data().ownerWallet, wallet);
  } finally { server.close(); }
});

test('valid unpublish/archive, immutable ownership, existing purchase snapshot preservation', async () => {
  mustEnv();
  const {server,base} = await startServer();
  try {
    const owner = Keypair.random().publicKey();
    const other = Keypair.random().publicKey();
    const token = await makeIdToken(owner);
    const otherToken = await makeIdToken(other);
    const draft = await postJson(`${base}/gigs/drafts`, validGig(), token);
    const id = draft.data?.gig?.id || draft.data?.gigId;
    await postJson(`${base}/gigs/${id}/publish`, {}, token);

    // create purchase snapshot referencing gig (simulate existing purchase)
    await admin.firestore().collection('order_snapshots').doc(`order_${id}`).set({
      gigId: id, sellerWallet: owner, gigTitle: 'Logo Design', gigPrice: 10, createdAtMs: Date.now()
    });

    const unpub = await postJson(`${base}/gigs/${id}/unpublish`, {}, token);
    assert.equal(unpub.res.status, 200);
    assert.equal(unpub.data.status, 'paused');

    // ownership immutable / wrong owner cannot archive
    const badArchive = await postJson(`${base}/gigs/${id}/archive`, {}, otherToken);
    assert.equal(badArchive.res.status, 400);

    const arch = await postJson(`${base}/gigs/${id}/archive`, {}, token);
    assert.equal(arch.res.status, 200);
    const snap = await admin.firestore().collection('gigs').doc(id).get();
    assert.equal(snap.data().status, 'archived');
    assert.equal(snap.data().ownerWallet, owner);

    // existing purchase snapshot preserved
    const orderSnap = await admin.firestore().collection('order_snapshots').doc(`order_${id}`).get();
    assert.ok(orderSnap.exists);
    assert.equal(orderSnap.data().gigTitle, 'Logo Design');
  } finally { server.close(); }
});

function proposalBody(overrides={}) {
  return { jobId: '1', coverLetter: 'I am a great fit for this role because I have done similar work.', bidAmount: '5', deliveryDays: 7, ...overrides };
}

test('POST /proposals valid creation, duplicate prevention, self-application/closed/invalid job rejected', async () => {
  mustEnv();
  const client = Keypair.random().publicKey();
  const freelancer = Keypair.random().publicKey();
  const other = Keypair.random().publicKey();
  const job = { id: '1', title: 'Build site', client, freelancer: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF', status: 'Open', total_amount: '50000000', token: 'native' };
  const {server,base} = await startServer({
    SOROBAN_RPC_URL:'http://rpc.test', NETWORK_PASSPHRASE:passphrase, ESCROW_CONTRACT_ID:'CCONTRACT',
    jobReader: async () => job,
  });
  try {
    const fToken = await makeIdToken(freelancer);
    const cToken = await makeIdToken(client);
    const r = await postJson(`${base}/proposals`, proposalBody(), fToken);
    assert.equal(r.res.status, 201);
    assert.equal(r.data.ok, true);
    assert.equal(r.data.created, true);

    // duplicate
    const dup = await postJson(`${base}/proposals`, proposalBody(), fToken);
    assert.equal(dup.res.status, 200);
    assert.equal(dup.data.created, false);

    // self application
    const self = await postJson(`${base}/proposals`, proposalBody(), cToken);
    assert.equal(self.res.status, 400);

    // closed job
    const {server:s2,base:b2} = await startServer({ SOROBAN_RPC_URL:'http://rpc.test', NETWORK_PASSPHRASE:passphrase, ESCROW_CONTRACT_ID:'CCONTRACT', jobReader: async () => ({...job, status:'InProgress'}) });
    try {
      const r2 = await postJson(`${b2}/proposals`, proposalBody({ jobId:'2' }), fToken);
      assert.equal(r2.res.status, 400);
    } finally { s2.close(); }

    // invalid job
    const {server:s3,base:b3} = await startServer({ SOROBAN_RPC_URL:'http://rpc.test', NETWORK_PASSPHRASE:passphrase, ESCROW_CONTRACT_ID:'CCONTRACT', jobReader: async () => null });
    try {
      const r3 = await postJson(`${b3}/proposals`, proposalBody({ jobId:'3' }), fToken);
      assert.equal(r3.res.status, 400);
      assert.match(String(r3.data.error), /not found/i);
    } finally { s3.close(); }
  } finally { server.close(); }
});

test('POST /proposals concurrent creation prevents duplicates', async () => {
  mustEnv();
  const client = Keypair.random().publicKey();
  const freelancer = Keypair.random().publicKey();
  const job = { id: '10', title: 'Concurrent', client, freelancer: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF', status: 'Open', total_amount: '50000000', token: 'native' };
  const {server,base} = await startServer({ SOROBAN_RPC_URL:'http://rpc.test', NETWORK_PASSPHRASE:passphrase, ESCROW_CONTRACT_ID:'CCONTRACT', jobReader: async () => job });
  try {
    const fToken = await makeIdToken(freelancer);
    const [a,b] = await Promise.all([
      postJson(`${base}/proposals`, proposalBody({ jobId:'10' }), fToken),
      postJson(`${base}/proposals`, proposalBody({ jobId:'10' }), fToken),
    ]);
    const statuses = [a.res.status,b.res.status].sort();
    assert.deepEqual(statuses, [200,201]);
    // only one doc
    const pid = a.data.proposalId || b.data.proposalId;
    const snap = await admin.firestore().collection('proposals').doc(pid).get();
    assert.ok(snap.exists);
  } finally { server.close(); }
});

test('proposal reject/select authorization, unconfirmed/confirmed assignment, RPC unavailable', async () => {
  mustEnv();
  const client = Keypair.random().publicKey();
  const freelancer = Keypair.random().publicKey();
  const stranger = Keypair.random().publicKey();
  let jobState = { id: '20', title: 'Select', client, freelancer: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF', status: 'Open', total_amount: '50000000', token: 'native' };
  const {server,base} = await startServer({ SOROBAN_RPC_URL:'http://rpc.test', NETWORK_PASSPHRASE:passphrase, ESCROW_CONTRACT_ID:'CCONTRACT', jobReader: async () => jobState });
  try {
    const cToken = await makeIdToken(client);
    const fToken = await makeIdToken(freelancer);
    const sToken = await makeIdToken(stranger);
    const created = await postJson(`${base}/proposals`, proposalBody({ jobId:'20' }), fToken);
    assert.equal(created.res.status, 201);
    const pid = created.data.proposalId;

    // unauthorized reject
    const badReject = await postJson(`${base}/proposals/${pid}/reject`, {}, sToken);
    assert.equal(badReject.res.status, 400);

    // unauthorized select
    const badSelect = await postJson(`${base}/proposals/${pid}/select`, {}, sToken);
    assert.equal(badSelect.res.status, 400);

    // unconfirmed assignment rejected
    const unconfirmed = await postJson(`${base}/proposals/${pid}/select`, {}, cToken);
    assert.equal(unconfirmed.res.status, 400);
    assert.match(String(unconfirmed.data.error), /not confirmed/i);

    // confirmed assignment accepted
    jobState = { ...jobState, freelancer: freelancer, status: 'InProgress' };
    const selected = await postJson(`${base}/proposals/${pid}/select`, {}, cToken);
    assert.equal(selected.res.status, 200);
    assert.equal(selected.data.status, 'selected');

    // verify persisted
    const snap = await admin.firestore().collection('proposals').doc(pid).get();
    assert.equal(snap.data().status, 'selected');
    assert.equal(snap.data().onChainAssigned, true);
  } finally { server.close(); }
});

test('proposal reject works for owner and trusted RPC unavailable fails closed', async () => {
  mustEnv();
  const client = Keypair.random().publicKey();
  const freelancer = Keypair.random().publicKey();
  const job = { id: '30', title: 'Reject', client, freelancer: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF', status: 'Open', total_amount: '50000000', token: 'native' };
  const {server,base} = await startServer({ SOROBAN_RPC_URL:'http://rpc.test', NETWORK_PASSPHRASE:passphrase, ESCROW_CONTRACT_ID:'CCONTRACT', jobReader: async () => job });
  try {
    const cToken = await makeIdToken(client);
    const fToken = await makeIdToken(freelancer);
    const created = await postJson(`${base}/proposals`, proposalBody({ jobId:'30' }), fToken);
    const pid = created.data.proposalId;
    // wrong owner cannot reject
    const wrong = await postJson(`${base}/proposals/${pid}/reject`, {}, fToken);
    assert.equal(wrong.res.status, 400);
    // owner rejects
    const ok = await postJson(`${base}/proposals/${pid}/reject`, {}, cToken);
    assert.equal(ok.res.status, 200);
    assert.equal(ok.data.status, 'rejected');
  } finally { server.close(); }

  // RPC unavailable / not configured
  const {server:s2,base:b2} = await startServer({ jobReader: async () => { throw new Error('RPC down'); }, SOROBAN_RPC_URL:'http://rpc.test', NETWORK_PASSPHRASE:passphrase, ESCROW_CONTRACT_ID:'CCONTRACT' });
  try {
    const client2 = Keypair.random().publicKey();
    const freelancer2 = Keypair.random().publicKey();
    const cToken = await makeIdToken(client2);
    const fToken = await makeIdToken(freelancer2);
    // cannot create because verification fails closed
    const r = await postJson(`${b2}/proposals`, proposalBody({ jobId:'31' }), fToken);
    assert.equal(r.res.status, 400);
    assert.match(String(r.data.error), /RPC down|not configured|fail/i);
  } finally { s2.close(); }
});
