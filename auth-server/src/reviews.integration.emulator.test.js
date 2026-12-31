import test from 'node:test';
import assert from 'node:assert/strict';
import admin from 'firebase-admin';
import { Keypair, Networks } from '@stellar/stellar-sdk';
import { createApp } from './app.js';

const passphrase = Networks.TESTNET;
const HOME_DOMAIN = 'localhost';
const WEB_AUTH_DOMAIN = 'localhost';
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || process.env.GCLOUD_PROJECT || 'demo-freelancechain';
process.env.FIREBASE_DATABASE_URL = process.env.FIREBASE_DATABASE_URL || `http://127.0.0.1:9000/?ns=${PROJECT_ID}-default-rtdb`;
if (!admin.apps.length) admin.initializeApp({ projectId: PROJECT_ID, databaseURL: process.env.FIREBASE_DATABASE_URL });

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
  return {server, base};
}
async function makeIdToken(wallet, network='TESTNET') {
  const custom = await admin.auth().createCustomToken(`wallet:${wallet}`, { walletAddress: wallet, network, authType:'wallet' });
  const ex = await postJson(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key`, { token: custom, returnSecureToken:true });
  assert.equal(ex.res.status, 200);
  return ex.data.idToken;
}

function normalCompletedJob(overrides={}) {
  return {
    id:'100', title:'Done job', client: overrides.client, freelancer: overrides.freelancer,
    status:'Completed', previous_status:'InProgress', dispute_raised_at:0, disputed_milestone:0,
    total_amount:'50000000', released_amount:'50000000', refunded_amount:'0', token:'native',
    milestones:[{amount:'50000000', released:true, submitted:true, work_url:'x'}],
    ...overrides,
  };
}

test('eligible review submission + accurate avg/count/distribution', async () => {
  mustEnv();
  const client = Keypair.random().publicKey();
  const freelancer = Keypair.random().publicKey();
  const job = normalCompletedJob({ id:'100', client, freelancer });
  const {server,base} = await startServer({ SOROBAN_RPC_URL:'http://rpc.test', NETWORK_PASSPHRASE:passphrase, ESCROW_CONTRACT_ID:'CCONTRACT', jobReader: async()=>job });
  try {
    const cToken = await makeIdToken(client);
    const r = await postJson(`${base}/reviews`, { jobId:'100', rating:5, review:'Excellent work, delivered on time and with quality.' }, cToken);
    assert.equal(r.res.status, 201);
    const stats = await getJson(`${base}/reviews/stats?wallet=${encodeURIComponent(freelancer)}`);
    assert.equal(stats.res.status, 200);
    assert.equal(stats.data.stats.totalReviews, 1);
    assert.equal(stats.data.stats.avgRating, 5);
    assert.equal(stats.data.stats.distribution['5'] || stats.data.stats.distribution[5], 1);
  } finally { server.close(); }
});

test('unauthorized, incomplete job, invalid rating rejected', async () => {
  mustEnv();
  const client = Keypair.random().publicKey();
  const freelancer = Keypair.random().publicKey();
  const stranger = Keypair.random().publicKey();
  let job = normalCompletedJob({ id:'101', client, freelancer });
  const {server,base} = await startServer({ SOROBAN_RPC_URL:'http://rpc.test', NETWORK_PASSPHRASE:passphrase, ESCROW_CONTRACT_ID:'CCONTRACT', jobReader: async()=>job });
  try {
    const sToken = await makeIdToken(stranger);
    const cToken = await makeIdToken(client);

    const unauth = await postJson(`${base}/reviews`, { jobId:'101', rating:5, review:'Great work and very professional delivery.' }, 'bad');
    assert.equal(unauth.res.status, 401);

    const strangerReview = await postJson(`${base}/reviews`, { jobId:'101', rating:5, review:'Great work and very professional delivery.' }, sToken);
    assert.equal(strangerReview.res.status, 403);

    const badRating = await postJson(`${base}/reviews`, { jobId:'101', rating:6, review:'Great work and very professional delivery.' }, cToken);
    assert.equal(badRating.res.status, 400);

    job = { ...job, status: 'InProgress' };
    const incomplete = await postJson(`${base}/reviews`, { jobId:'101', rating:5, review:'Great work and very professional delivery.' }, cToken);
    assert.equal(incomplete.res.status, 400);
  } finally { server.close(); }
});

test('ambiguous dispute/timeout settlement completed is rejected (fail closed) + cancelled/missing evidence', async () => {
  mustEnv();
  const client = Keypair.random().publicKey();
  const freelancer = Keypair.random().publicKey();
  let job = normalCompletedJob({ id:'110', client, freelancer, status:'Completed', previous_status:'Disputed', dispute_raised_at:123, disputed_milestone:0, milestones:[{amount:'50000000',released:false,submitted:true,work_url:'x'}] });
  const {server,base} = await startServer({ SOROBAN_RPC_URL:'http://rpc.test', NETWORK_PASSPHRASE:passphrase, ESCROW_CONTRACT_ID:'CCONTRACT', jobReader: async()=>job });
  try {
    const cToken = await makeIdToken(client);
    const disputed = await postJson(`${base}/reviews`, { jobId:'110', rating:5, review:'Should not be allowed for disputed settlement.' }, cToken);
    assert.equal(disputed.res.status, 400);
    assert.match(String(disputed.data.error), /ambiguous/i);

    // timeout settlement can also end as Completed when freelancer got funds (same ambiguous signal)
    job = { ...job, previous_status:'Disputed', dispute_raised_at:999, status:'Completed' };
    const timeoutSettled = await postJson(`${base}/reviews`, { jobId:'110', rating:5, review:'Should not be allowed for timeout settlement.' }, cToken);
    assert.equal(timeoutSettled.res.status, 400);

    job = normalCompletedJob({ id:'110', client, freelancer, status:'Cancelled' });
    const cancelled = await postJson(`${base}/reviews`, { jobId:'110', rating:5, review:'Cancelled jobs should not be reviewable.' }, cToken);
    assert.equal(cancelled.res.status, 400);

    job = normalCompletedJob({ id:'110', client, freelancer, status:'Completed', milestones:[{amount:'25000000',released:true,submitted:true,work_url:'x'},{amount:'25000000',released:false,submitted:false,work_url:''}], released_amount:'25000000', total_amount:'50000000' });
    const partial = await postJson(`${base}/reviews`, { jobId:'110', rating:5, review:'Partially completed jobs should not be reviewable.' }, cToken);
    assert.equal(partial.res.status, 400);

    job = normalCompletedJob({ id:'110', client, freelancer, status:'Completed', milestones:[] });
    const missingEvidence = await postJson(`${base}/reviews`, { jobId:'110', rating:5, review:'Missing evidence should fail closed.' }, cToken);
    assert.equal(missingEvidence.res.status, 400);
  } finally { server.close(); }
});

test('duplicate and concurrent review submission prevented; empty reputation state', async () => {
  mustEnv();
  const client = Keypair.random().publicKey();
  const freelancer = Keypair.random().publicKey();
  const job = normalCompletedJob({ id:'102', client, freelancer });
  const {server,base} = await startServer({ SOROBAN_RPC_URL:'http://rpc.test', NETWORK_PASSPHRASE:passphrase, ESCROW_CONTRACT_ID:'CCONTRACT', jobReader: async()=>job });
  try {
    const cToken = await makeIdToken(client);

    const empty = await getJson(`${base}/reviews/stats?wallet=${encodeURIComponent(freelancer)}`);
    assert.equal(empty.data.stats.totalReviews, 0);
    assert.equal(empty.data.stats.avgRating, 0);

    const first = await postJson(`${base}/reviews`, { jobId:'102', rating:4, review:'Good work overall, would hire again.' }, cToken);
    assert.equal(first.res.status, 201);
    const dup = await postJson(`${base}/reviews`, { jobId:'102', rating:5, review:'Trying to submit again should fail.' }, cToken);
    assert.equal(dup.res.status, 409);

    const client2 = Keypair.random().publicKey();
    const freelancer2 = Keypair.random().publicKey();
    const job2 = normalCompletedJob({ id:'103', client: client2, freelancer: freelancer2 });
    const {server:s2,base:b2} = await startServer({ SOROBAN_RPC_URL:'http://rpc.test', NETWORK_PASSPHRASE:passphrase, ESCROW_CONTRACT_ID:'CCONTRACT', jobReader: async()=>job2 });
    try {
      const c2 = await makeIdToken(client2);
      const [a,b] = await Promise.all([
        postJson(`${b2}/reviews`, { jobId:'103', rating:5, review:'Concurrent review attempt number one.' }, c2),
        postJson(`${b2}/reviews`, { jobId:'103', rating:4, review:'Concurrent review attempt number two.' }, c2),
      ]);
      const codes = [a.res.status,b.res.status].sort();
      assert.deepEqual(codes, [201,409]);
      const stats = await getJson(`${b2}/reviews/stats?wallet=${encodeURIComponent(freelancer2)}`);
      assert.equal(stats.data.stats.totalReviews, 1);
    } finally { s2.close(); }
  } finally { server.close(); }
});
