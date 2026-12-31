import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc, serverTimestamp } from "firebase/firestore";
import { ref, get, set, push, update } from "firebase/database";

const PROJECT_ID = "demo-freelancechain";
const rules = fs.readFileSync("firestore.rules", "utf8");
const rtdbRules = fs.readFileSync("database.rules.json", "utf8");

let testEnv;
async function setup() {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules, host: "127.0.0.1", port: 8080 },
    database: { rules: rtdbRules, host: "127.0.0.1", port: 9000 },
  });
}
async function cleanup() { if (testEnv) await testEnv.cleanup(); }

beforeEach(async () => {
  if (!testEnv) return;
  await testEnv.clearFirestore();
  await testEnv.clearDatabase();
});

function authedCtx(walletAddress, network = "TESTNET") {
  return testEnv.authenticatedContext(`stellar:${network}:${walletAddress}`, { walletAddress, network, authType: "stellar_wallet" });
}
function anonCtx() { return testEnv.unauthenticatedContext(); }

test("rules emulator: setup", async () => { await setup(); assert.ok(testEnv); });

test("unauthenticated profile read denied", async () => {
  const db = anonCtx().firestore();
  await assertFails(getDoc(doc(db, "users", "GWALLET")));
});

test("user can create/read own profile; cannot modify another user's profile or wallet identity", async () => {
  const alice = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  const bob =   "GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
  const adb = authedCtx(alice).firestore();
  const bdb = authedCtx(bob).firestore();

  await assertSucceeds(setDoc(doc(adb, "users", alice), { walletAddress: alice, displayName: "Alice", role: "client", network: "TESTNET" }));
  await assertSucceeds(getDoc(doc(adb, "users", alice)));
  await assertFails(setDoc(doc(bdb, "users", alice), { walletAddress: alice, displayName: "Hack", role: "client", network: "TESTNET" }));
  await assertFails(updateDoc(doc(adb, "users", alice), { walletAddress: bob }));
});

test("gigs: published readable by authenticated; draft readable only by owner; owner can create draft; cannot publish via client", async () => {
  const owner = "GOWNERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  const other = "GOTHERRAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  const odb = authedCtx(owner).firestore();
  const otherDb = authedCtx(other).firestore();

  await assertSucceeds(setDoc(doc(odb, "gigs", "g1"), { ownerWallet: owner, sellerWallet: owner, title: "T", category: "Dev", description: "D", status: "draft", network: "TESTNET", packages: [{ key:"basic", priceStroops:"10000000" }], createdAt: 1 }));
  await assertSucceeds(getDoc(doc(odb, "gigs", "g1")));
  await assertFails(getDoc(doc(otherDb, "gigs", "g1")));
  await assertFails(updateDoc(doc(odb, "gigs", "g1"), { status: "published" }));

  // seed published gig as admin
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), "gigs", "gpub"), { ownerWallet: owner, sellerWallet: owner, title: "Pub", category: "Dev", description: "D", status: "published", network: "TESTNET", packages: [{ key:"basic", priceStroops:"10000000" }] });
  });
  await assertSucceeds(getDoc(doc(otherDb, "gigs", "gpub")));
});

test("proposals: direct client writes denied (trusted backend only); participants can read", async () => {
  const freelancer = "GFREELAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  const client =     "GCLIENTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  const stranger =   "GSTRANGAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  const fdb = authedCtx(freelancer).firestore();
  const cdb = authedCtx(client).firestore();
  const sdb = authedCtx(stranger).firestore();
  const id = "proposal_testnet_unconfigured_1_" + freelancer;
  // Direct client create denied (trusted backend required)
  await assertFails(setDoc(doc(fdb, "proposals", id), { jobId: "1", jobTitle: "J", clientAddress: client, freelancerAddress: freelancer, status: "pending", network: "TESTNET", contractId: "" }));
  // Seed trusted proposal as admin/backend
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), "proposals", id), { jobId: "1", jobTitle: "J", clientAddress: client, freelancerAddress: freelancer, status: "pending", network: "TESTNET", contractId: "" });
  });
  // Participants can read; stranger cannot
  await assertSucceeds(getDoc(doc(fdb, "proposals", id)));
  await assertSucceeds(getDoc(doc(cdb, "proposals", id)));
  await assertFails(getDoc(doc(sdb, "proposals", id)));
  // Direct client decision/update denied
  await assertFails(updateDoc(doc(cdb, "proposals", id), { status: "rejected" }));
  await assertFails(updateDoc(doc(fdb, "proposals", id), { status: "selected" }));
});

test("disputes: participant can create/read; stranger cannot read", async () => {
  const initiator = "GINITAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  const counter =   "GCOUNTERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  const stranger =  "GSTRANGBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  const idb = authedCtx(initiator).firestore();
  const sdb = authedCtx(stranger).firestore();
  await assertSucceeds(setDoc(doc(idb, "disputes", "d1"), { initiator, counterParty: counter, reason: "Valid reason for dispute", status: "open" }));
  await assertSucceeds(getDoc(doc(idb, "disputes", "d1")));
  await assertFails(getDoc(doc(sdb, "disputes", "d1")));
});

test("RTDB notifications: owner can read own; cannot read others", async () => {
  const alice = "GALICEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  const bob =   "GBOBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
  // seed notification
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await set(ref(ctx.database(), `notifications/${alice}/n1`), { from: bob, message: "hi", timestamp: Date.now(), read: false });
  });
  const adb = authedCtx(alice).database();
  const bdb = authedCtx(bob).database();
  await assertSucceeds(get(ref(adb, `notifications/${alice}/n1`)));
  await assertFails(get(ref(bdb, `notifications/${alice}/n1`)));
});

test("RTDB conversations: explicit member can read/write; non-member denied; sender impersonation denied", async () => {
  const a = "GCHATAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  const b = "GCHATBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
  const c = "GCHATCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC";
  const conversationId = [a,b].sort().join("__");
  // seed explicit membership (trusted backend/admin only)
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await set(ref(ctx.database(), `conversations/${conversationId}/members/${a}`), true);
    await set(ref(ctx.database(), `conversations/${conversationId}/members/${b}`), true);
    await set(ref(ctx.database(), `conversations/${conversationId}/meta`), { conversationId, participants: [a,b], createdAt: Date.now() });
  });
  const adb = authedCtx(a).database();
  const cdb = authedCtx(c).database();
  // member can write own message
  await assertSucceeds(set(ref(adb, `conversations/${conversationId}/messages/m1`), { content: "hello", senderAddress: a, senderShort: "A", timestamp: Date.now() }));
  // member can read
  await assertSucceeds(get(ref(adb, `conversations/${conversationId}/messages/m1`)));
  // non-member denied read/write
  await assertFails(get(ref(cdb, `conversations/${conversationId}/messages/m1`)));
  await assertFails(set(ref(cdb, `conversations/${conversationId}/messages/m2`), { content: "x", senderAddress: c, senderShort: "C", timestamp: Date.now() }));
  // sender impersonation denied
  await assertFails(set(ref(adb, `conversations/${conversationId}/messages/m3`), { content: "spoof", senderAddress: b, senderShort: "B", timestamp: Date.now() }));
  // self-add membership denied
  await assertFails(set(ref(cdb, `conversations/${conversationId}/members/${c}`), true));
  // message validation (too long)
  await assertFails(set(ref(adb, `conversations/${conversationId}/messages/m4`), { content: "x".repeat(2001), senderAddress: a, senderShort: "A", timestamp: Date.now() }));
  // read-state: only own wallet
  await assertSucceeds(set(ref(adb, `conversations/${conversationId}/readState/${a}`), { lastReadAt: Date.now() }));
  await assertFails(set(ref(adb, `conversations/${conversationId}/readState/${b}`), { lastReadAt: Date.now() }));
});

test("RTDB legacy chats are inaccessible (no chatId-inferred membership)", async () => {
  const a = "GCHATAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  const b = "GCHATBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
  const chatId = [a,b].sort().join("_");
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await set(ref(ctx.database(), `chats/${chatId}/messages/m1`), { content: "legacy", senderAddress: a, timestamp: Date.now() });
  });
  const adb = authedCtx(a).database();
  await assertFails(get(ref(adb, `chats/${chatId}/messages/m1`)));
  await assertFails(set(ref(adb, `chats/${chatId}/messages/m2`), { content: "x", senderAddress: a, timestamp: Date.now() }));
});

test("order_snapshots: participant can read; stranger cannot; client cannot write", async () => {
  const client = "GCLIENTSNAPAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  const freelancer = "GFREELASNAPAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  const stranger = "GSTRANGSNAPAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), "order_snapshots", "order_TESTNET_C_1"), { clientWallet: client, freelancerWallet: freelancer, jobId: "1", network: "TESTNET" });
  });
  const cdb = authedCtx(client).firestore();
  const sdb = authedCtx(stranger).firestore();
  await assertSucceeds(getDoc(doc(cdb, "order_snapshots", "order_TESTNET_C_1")));
  await assertFails(getDoc(doc(sdb, "order_snapshots", "order_TESTNET_C_1")));
  await assertFails(setDoc(doc(cdb, "order_snapshots", "order_TESTNET_C_2"), { clientWallet: client, freelancerWallet: freelancer, jobId: "2", network: "TESTNET" }));
});

test("rules emulator: cleanup", async () => { await cleanup(); });
