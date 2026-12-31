#!/usr/bin/env node
/**
 * Non-destructive legacy chat membership migration (local/emulator only).
 * Usage:
 *   node auth-server/scripts/migrate-chat-memberships.js --dry-run
 *   FIREBASE_DATABASE_EMULATOR_HOST=127.0.0.1:9000 FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node ... --dry-run
 *
 * NEVER run against production. Requires emulator env vars.
 */
import admin from 'firebase-admin';

const dryRun = process.argv.includes('--dry-run');
const projectId = process.env.GCLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID || 'demo-freelancechain';

function assertEmulatorOnly() {
  if (!process.env.FIREBASE_DATABASE_EMULATOR_HOST || !process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error('Refusing to run without FIREBASE_DATABASE_EMULATOR_HOST and FIRESTORE_EMULATOR_HOST set.');
  }
}

function isWallet(x) { return typeof x === 'string' && /^G[A-Z2-7]{20,}$/.test(x); }

async function hasTrustedRelationship(db, a, b) {
  // proposal relationship
  const q1 = await db.collection('proposals').where('freelancerAddress', '==', a).get();
  if (q1.docs.some(d => String(d.data().clientAddress) === b)) return { ok: true, type: 'proposal' };
  const q2 = await db.collection('proposals').where('freelancerAddress', '==', b).get();
  if (q2.docs.some(d => String(d.data().clientAddress) === a)) return { ok: true, type: 'proposal' };
  // gig/order relationship
  const o1 = await db.collection('order_snapshots').where('clientWallet','==',a).get();
  if (o1.docs.some(d => String(d.data().freelancerWallet) === b)) return { ok: true, type: 'order' };
  const o2 = await db.collection('order_snapshots').where('clientWallet','==',b).get();
  if (o2.docs.some(d => String(d.data().freelancerWallet) === a)) return { ok: true, type: 'order' };
  // gig owner + any conversation is not enough without evidence; skip
  return { ok: false };
}

async function main() {
  assertEmulatorOnly();
  if (!admin.apps.length) admin.initializeApp({ projectId, databaseURL: `http://${process.env.FIREBASE_DATABASE_EMULATOR_HOST}?ns=${projectId}-default-rtdb` });
  const rtdb = admin.database();
  const db = admin.firestore();

  const snap = await rtdb.ref('chats').get();
  const chats = snap.val() || {};
  const report = { total: 0, migrated: 0, skipped: [], dryRun };

  for (const [chatId] of Object.entries(chats)) {
    report.total++;
    const parts = String(chatId).split('_');
    // legacy format: WALLET_WALLET
    if (parts.length !== 2 || !isWallet(parts[0]) || !isWallet(parts[1])) {
      report.skipped.push({ chatId, reason: 'unparseable_chat_id' });
      continue;
    }
    const [a,b] = parts;
    if (a === b) { report.skipped.push({ chatId, reason: 'self_chat' }); continue; }
    const rel = await hasTrustedRelationship(db, a, b);
    if (!rel.ok) { report.skipped.push({ chatId, reason: 'no_verified_relationship' }); continue; }

    const conversationId = [a,b].sort().join('__');
    const updates = {};
    updates[`conversations/${conversationId}/members/${a}`] = true;
    updates[`conversations/${conversationId}/members/${b}`] = true;
    updates[`conversations/${conversationId}/meta`] = { conversationId, participants: [a,b], type: rel.type, migratedFrom: chatId, migratedAt: Date.now(), createdBy: 'migration' };
    updates[`userConversations/${a}/${conversationId}`] = { conversationId, otherWallet: b, type: rel.type, updatedAt: Date.now(), migrated: true };
    updates[`userConversations/${b}/${conversationId}`] = { conversationId, otherWallet: a, type: rel.type, updatedAt: Date.now(), migrated: true };

    if (!dryRun) {
      await rtdb.ref().update(updates);
    }
    report.migrated++;
  }

  console.log(JSON.stringify(report, null, 2));
  if (report.skipped.length) {
    console.error(`Skipped ${report.skipped.length} unresolved legacy conversations.`);
  }
}

main().catch((e) => { console.error(e.message || e); process.exit(1); });
