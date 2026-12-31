import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import crypto from "crypto";
import { Keypair, Networks, WebAuth } from "@stellar/stellar-sdk";
import admin from "firebase-admin";
import { createSorobanOrderVerifier } from "./orderVerifier.js";
import { readJobOnChain } from "./jobVerifier.js";

export function createApp(config = {}) {
  const NODE_ENV = config.NODE_ENV || process.env.NODE_ENV || "development";
  const NETWORK = config.NETWORK || process.env.STELLAR_NETWORK || "TESTNET";
  const NETWORK_PASSPHRASE = config.NETWORK_PASSPHRASE || (NETWORK === "PUBLIC" ? Networks.PUBLIC : Networks.TESTNET);
  const HOME_DOMAIN = config.HOME_DOMAIN || process.env.HOME_DOMAIN || "localhost";
  const WEB_AUTH_DOMAIN = config.WEB_AUTH_DOMAIN || process.env.WEB_AUTH_DOMAIN || "localhost";
  const ALLOWED_ORIGINS = config.ALLOWED_ORIGINS || (process.env.ALLOWED_ORIGINS || "http://localhost:3000,http://127.0.0.1:3000").split(",").map(s=>s.trim()).filter(Boolean);
  const CHALLENGE_TTL_SECONDS = Math.min(300, Math.max(60, Number(config.CHALLENGE_TTL_SECONDS || process.env.CHALLENGE_TTL_SECONDS || 300)));
  const SERVER_SIGNING_SECRET = config.SERVER_SIGNING_SECRET || process.env.SERVER_SIGNING_SECRET;
  const FIREBASE_PROJECT_ID = config.FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID;
  const RATE_LIMIT_MAX = Number(config.RATE_LIMIT_MAX || process.env.RATE_LIMIT_MAX || 30);

  if (!SERVER_SIGNING_SECRET) throw new Error("Missing required env: SERVER_SIGNING_SECRET");
  if (!FIREBASE_PROJECT_ID) throw new Error("Missing required env: FIREBASE_PROJECT_ID");
  if (!/^S[A-Z2-7]{55}$/.test(SERVER_SIGNING_SECRET)) throw new Error("SERVER_SIGNING_SECRET must be a valid Stellar secret key");
  if (NODE_ENV === "production" && process.env.FIREBASE_AUTH_EMULATOR_HOST) {
    throw new Error("Firebase emulator must not be used in production");
  }

  const serverKeypair = Keypair.fromSecret(SERVER_SIGNING_SECRET);
  const authProvider = config.authProvider || (() => {
    if (!admin.apps.length) {
      admin.initializeApp({ projectId: FIREBASE_PROJECT_ID });
    }
    return admin.auth();
  })();

  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(express.json({ limit: "16kb" }));
  app.use(cors({ origin(origin, cb) {
    if (!origin) return cb(null, true);
    if (ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
    return cb(new Error("CORS not allowed"));
  }, credentials: false }));

  const limiter = rateLimit({ windowMs: 60_000, max: RATE_LIMIT_MAX, standardHeaders: true, legacyHeaders: false });
  app.use("/auth/", limiter);

  const challenges = new Map(); // id -> { account, expiresAtMs, used, challengeXdr }
  function cleanupChallenges() {
    const now = Date.now();
    for (const [k,v] of challenges.entries()) if (v.expiresAtMs <= now || v.used) challenges.delete(k);
  }
  setInterval(cleanupChallenges, 60_000).unref();

  function isValidAccount(account) {
    try { Keypair.fromPublicKey(account); return true; } catch { return false; }
  }
  function challengeIdFor(xdr) {
    return crypto.createHash("sha256").update(xdr).digest("base64url");
  }
  function challengeKey(account) { return `stellar:${NETWORK}:${account}`; }

  app.get("/health", (_req, res) => res.json({ ok: true, network: NETWORK }));

  app.post("/auth/challenge", (req, res) => {
    try {
      const account = String(req.body?.account || "").trim();
      const network = String(req.body?.network || NETWORK).trim();
      if (network !== NETWORK) return res.status(400).json({ error: "Incorrect network" });
      if (!isValidAccount(account)) return res.status(400).json({ error: "Invalid wallet address" });

      const timeout = Math.floor(Date.now() / 1000) + CHALLENGE_TTL_SECONDS;
      const challengeXdr = WebAuth.buildChallengeTx(
        serverKeypair, account, HOME_DOMAIN, timeout, NETWORK_PASSPHRASE, WEB_AUTH_DOMAIN
      );
      const challengeId = challengeIdFor(challengeXdr);
      challenges.set(challengeId, { account, expiresAtMs: timeout * 1000, used: false, challengeXdr });
      cleanupChallenges();
      return res.json({ challengeXdr, challengeId, expiresAt: new Date(timeout * 1000).toISOString(), network: NETWORK });
    } catch (_e) {
      return res.status(400).json({ error: "Unable to create challenge" });
    }
  });

  function consumeChallenge(challengeId, account) {
    const entry = challenges.get(challengeId);
    if (!entry) return { ok: false, error: "Invalid or expired challenge" };
    if (entry.account !== account) return { ok: false, error: "Challenge account mismatch" };
    if (entry.used) return { ok: false, error: "Challenge already used" };
    if (entry.expiresAtMs <= Date.now()) { challenges.delete(challengeId); return { ok: false, error: "Challenge expired" }; }
    // atomic single-process consume
    challenges.delete(challengeId);
    return { ok: true, entry };
  }

  app.post("/auth/verify", async (req, res) => {
    try {
      const signedChallengeXdr = String(req.body?.signedChallengeXdr || "");
      const account = String(req.body?.account || "").trim();
      const challengeId = String(req.body?.challengeId || req.body?.nonce || "").trim(); // nonce accepted for compat
      if (!signedChallengeXdr || !account || !challengeId) return res.status(400).json({ error: "Missing authentication data" });
      if (!isValidAccount(account)) return res.status(400).json({ error: "Invalid wallet address" });

      const parsed = WebAuth.readChallengeTx(signedChallengeXdr, serverKeypair.publicKey(), NETWORK_PASSPHRASE, HOME_DOMAIN, WEB_AUTH_DOMAIN);
      if (parsed.clientAccountID !== account) return res.status(401).json({ error: "Challenge account mismatch" });
      const tx = parsed.tx || parsed.transaction;
      const maxTime = Number(tx?.timeBounds?.maxTime || 0);
      const minTime = Number(tx?.timeBounds?.minTime || 0);
      const now = Math.floor(Date.now() / 1000);
      if (!maxTime || now > maxTime || (minTime && now < minTime)) return res.status(401).json({ error: "Expired challenge" });

      // Verify signatures (real SDK). MVP: client account key must sign.
      WebAuth.verifyChallengeTxSigners(signedChallengeXdr, serverKeypair.publicKey(), NETWORK_PASSPHRASE, [account], HOME_DOMAIN, WEB_AUTH_DOMAIN);

      const consumed = consumeChallenge(challengeId, account);
      if (!consumed.ok) return res.status(401).json({ error: consumed.error });

      const uid = challengeKey(account);
      const firebaseToken = await authProvider.createCustomToken(uid, { walletAddress: account, network: NETWORK, authType: "stellar_wallet" });
      return res.json({ firebaseToken, user: { uid, walletAddress: account, network: NETWORK } });
    } catch (e) {
      const msg = String(e?.message || "");
      if (msg.toLowerCase().includes("signature")) return res.status(401).json({ error: "Invalid signature" });
      if (msg.toLowerCase().includes("expired") || msg.toLowerCase().includes("timebounds")) return res.status(401).json({ error: "Expired challenge" });
      return res.status(401).json({ error: "Authentication failed" });
    }
  });

  async function requireFirebaseAuth(req, res, next) {
    try {
      const header = String(req.headers.authorization || "");
      const token = header.startsWith("Bearer ") ? header.slice(7) : "";
      if (!token) return res.status(401).json({ error: "Missing authentication" });
      const decoded = await authProvider.verifyIdToken(token, true);
      req.user = decoded;
      next();
    } catch {
      return res.status(401).json({ error: "Invalid authentication token" });
    }
  }

  app.get("/auth/me", requireFirebaseAuth, (req, res) => {
    res.json({ uid: req.user.uid, walletAddress: req.user.walletAddress || null, network: req.user.network || null });
  });

  app.post("/auth/logout", requireFirebaseAuth, async (req, res) => {
    try { await authProvider.revokeRefreshTokens(req.user.uid); } catch (_) {}
    return res.json({ ok: true });
  });

  const dbProvider = config.dbProvider || (() => {
    try { return admin.firestore(); } catch { return null; }
  })();
  const verifyOrderOnChain = config.orderVerifier || ((config.SOROBAN_RPC_URL && config.ESCROW_CONTRACT_ID)
    ? createSorobanOrderVerifier({
        rpcUrl: config.SOROBAN_RPC_URL,
        networkPassphrase: config.NETWORK_PASSPHRASE,
        expectedContractId: config.ESCROW_CONTRACT_ID,
        expectedNetwork: NETWORK,
        expectedToken: config.EXPECTED_TOKEN,
      })
    : (async () => { throw new Error("Blockchain verification not configured"); }));

  function clean(v, max=200){ return String(v ?? '').trim().slice(0,max); }
  function nowMs(){ return Date.now(); }
  function makeId(prefix='pi'){ return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2,10)}`; }

  app.post("/orders/intents", requireFirebaseAuth, async (req, res) => {
    try {
      if (!dbProvider) return res.status(503).json({ error: "Order storage not configured" });
      const b = req.body || {};
      const authWallet = req.user.walletAddress;
      const authNetwork = req.user.network;
      const network = clean(b.network,40);
      const contractId = clean(b.contractId,120);
      const gigId = clean(b.gigId,120);
      const packageKey = clean(b.packageKey,40);
      const arbitrator = clean(b.arbitrator,80);
      const milestoneAmounts = Array.isArray(b.milestoneAmounts) ? b.milestoneAmounts.map(String) : [];
      if (!authWallet || !authNetwork) return res.status(401).json({ error: "Verified wallet identity required" });
      if (network !== authNetwork) return res.status(403).json({ error: "Network mismatch" });
      if (!gigId || !packageKey || !arbitrator || milestoneAmounts.length < 1) return res.status(400).json({ error: "Missing intent fields" });

      const gigSnap = await dbProvider.collection('gigs').doc(gigId).get();
      if (!gigSnap.exists) return res.status(404).json({ error: "Gig not found" });
      const gig = gigSnap.data() || {};
      if (gig.status !== 'published') return res.status(400).json({ error: "Gig is not published" });
      const pkg = Array.isArray(gig.packages) ? gig.packages.find(p => p.key === packageKey) : null;
      if (!pkg) return res.status(400).json({ error: "Package not found" });
      const sellerWallet = clean(gig.ownerWallet || gig.sellerWallet, 80);
      if (!sellerWallet) return res.status(400).json({ error: "Gig seller missing" });
      if (sellerWallet === authWallet) return res.status(400).json({ error: "Self-purchase not allowed" });

      const total = milestoneAmounts.reduce((a,v)=>a+BigInt(String(v)),0n);
      if (String(pkg.priceStroops) !== total.toString()) return res.status(400).json({ error: "Price/milestone mismatch" });

      const intentId = makeId('pi');
      const expiresAtMs = nowMs() + (15 * 60 * 1000);
      const intent = {
        id: intentId,
        network, contractId, gigId,
        gigVersion: Number(gig.version || 1),
        packageKey,
        clientWallet: authWallet,
        freelancerWallet: sellerWallet,
        arbitrator,
        title: clean(gig.title,120),
        description: clean(pkg.description || gig.description,4000),
        priceStroops: String(pkg.priceStroops),
        deliveryDays: Number(pkg.deliveryDays || 0),
        revisions: Number(pkg.revisions || 0),
        includedServices: Array.isArray(pkg.features) ? pkg.features.map(x=>clean(x,120)).filter(Boolean).slice(0,30) : [],
        milestoneAmounts,
        acceptedDisputePolicyVersion: clean(b.acceptedDisputePolicyVersion || 'v1-timeout-7d-5050',80),
        status: 'created',
        createdAtMs: nowMs(),
        expiresAtMs,
        usedTxHash: null,
        usedJobId: null,
      };
      await dbProvider.collection('purchase_intents').doc(intentId).set(intent);
      return res.status(201).json({ ok:true, intent });
    } catch (e) {
      return res.status(400).json({ error: e?.message || "Purchase intent failed" });
    }
  });

  app.post("/orders/snapshots", requireFirebaseAuth, async (req, res) => {
    try {
      if (!dbProvider) return res.status(503).json({ error: "Order storage not configured" });
      const b = req.body || {};
      const required = ["network","contractId","jobId","txHash","clientWallet","gigId","packageKey","title","priceStroops","arbitrator","milestoneAmounts"];
      for (const k of required) if (b[k] === undefined || b[k] === null || String(b[k]).trim() === "") return res.status(400).json({ error: `Missing field: ${k}` });
      if (!/^\d+$/.test(String(b.jobId))) return res.status(400).json({ error: "Invalid jobId" });
      if (!Array.isArray(b.milestoneAmounts) || b.milestoneAmounts.length < 1) return res.status(400).json({ error: "milestoneAmounts required" });

      const clientWallet = clean(b.clientWallet, 80);
      const freelancerWallet = clean(b.freelancerWallet || "", 80);
      const network = clean(b.network, 40);
      const contractId = clean(b.contractId, 120);
      const jobId = String(b.jobId);
      const txHash = clean(b.txHash, 120);
      const purchaseIntentId = clean(b.purchaseIntentId || "", 120);
      const authWallet = req.user.walletAddress;
      const authNetwork = req.user.network;
      if (!authWallet || authWallet !== clientWallet) return res.status(403).json({ error: "Authenticated wallet does not match clientWallet" });
      if (!authNetwork || authNetwork !== network) return res.status(403).json({ error: "Authenticated network does not match order network" });

      const orderId = `order_${network}_${contractId}_${jobId}`;

      // For gig purchases require trusted intent
      if (b.isGigPurchase && !purchaseIntentId) return res.status(400).json({ error: "purchaseIntentId required for gig purchases" });
      let intent = null;
      if (purchaseIntentId) {
        const intentRef = dbProvider.collection('purchase_intents').doc(purchaseIntentId);
        const intentSnap = await intentRef.get();
        if (!intentSnap.exists) return res.status(404).json({ error: "Purchase intent not found" });
        intent = { id: intentSnap.id, ...intentSnap.data() };
        if (intent.clientWallet !== authWallet) return res.status(403).json({ error: "Purchase intent ownership mismatch" });
        if (intent.network !== network || intent.contractId !== contractId) return res.status(400).json({ error: "Intent network/contract mismatch" });
        if (intent.gigId !== clean(b.gigId,120) || intent.packageKey !== clean(b.packageKey,40)) return res.status(400).json({ error: "Intent package mismatch" });
        if (intent.usedTxHash && intent.usedTxHash !== txHash) return res.status(400).json({ error: "Purchase intent already bound to another transaction" });
        if (intent.usedJobId && String(intent.usedJobId) !== jobId) return res.status(400).json({ error: "Purchase intent already bound to another job" });
        // allow expired intent only when same tx/job already bound (metadata retry)
        const isBoundRetry = intent.usedTxHash === txHash && String(intent.usedJobId) === jobId;
        if (Number(intent.expiresAtMs || 0) < nowMs() && !isBoundRetry) return res.status(400).json({ error: "Purchase intent expired" });
        // enforce trusted terms
        if (String(intent.priceStroops) !== String(b.priceStroops)) return res.status(400).json({ error: "Intent price mismatch" });
        if (JSON.stringify(intent.milestoneAmounts.map(String)) !== JSON.stringify((b.milestoneAmounts||[]).map(String))) return res.status(400).json({ error: "Intent milestone mismatch" });
      }

      // read-only blockchain verification (fail closed by default)
      const verified = await verifyOrderOnChain({ network, contractId, jobId, txHash, clientWallet, freelancerWallet: freelancerWallet || intent?.freelancerWallet || null, priceStroops: String((intent?.priceStroops) || b.priceStroops), milestoneAmounts: (intent?.milestoneAmounts || b.milestoneAmounts).map(String), arbitrator: clean((intent?.arbitrator) || b.arbitrator,80), token: b.token || config.EXPECTED_TOKEN || undefined, assignmentTxHash: b.assignmentTxHash || null });
      if (!verified || verified.ok !== true) return res.status(400).json({ error: verified?.error || "Blockchain verification failed" });

      const finalFreelancer = freelancerWallet || intent?.freelancerWallet || verified.verified?.freelancer || "";
      const snapshot = {
        id: orderId,
        network, contractId, jobId, txHash,
        clientWallet,
        freelancerWallet: finalFreelancer,
        gigId: clean((intent?.gigId) || b.gigId,120),
        gigVersion: Number((intent?.gigVersion) || b.gigVersion || 1),
        packageKey: clean((intent?.packageKey) || b.packageKey,40),
        title: clean((intent?.title) || b.title,120),
        description: clean((intent?.description) || b.description,4000),
        priceStroops: String((intent?.priceStroops) || b.priceStroops),
        deliveryDays: Number((intent?.deliveryDays) || b.deliveryDays || 0),
        revisions: Number((intent?.revisions) || b.revisions || 0),
        includedServices: Array.isArray(intent?.includedServices) ? intent.includedServices : (Array.isArray(b.includedServices) ? b.includedServices.map(x=>clean(x,120)).filter(Boolean).slice(0,30) : []),
        milestoneAmounts: (intent?.milestoneAmounts || b.milestoneAmounts).map(String),
        arbitrator: clean((intent?.arbitrator) || b.arbitrator,80),
        acceptedDisputePolicyVersion: clean((intent?.acceptedDisputePolicyVersion) || b.acceptedDisputePolicyVersion || "v1-timeout-7d-5050", 80),
        purchaseIntentId: purchaseIntentId || null,
        status: "funded_verified",
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        verifiedAt: admin.firestore.FieldValue.serverTimestamp(),
        verification: { source: "read_only_blockchain", txHash },
      };

      const orderRef = dbProvider.collection("order_snapshots").doc(orderId);
      const txRef = dbProvider.collection("order_tx_index").doc(`${network}_${contractId}_${txHash}`);
      const intentRef = purchaseIntentId ? dbProvider.collection("purchase_intents").doc(purchaseIntentId) : null;
      const result = await dbProvider.runTransaction(async (tx) => {
        const existingOrder = await tx.get(orderRef);
        const existingTx = await tx.get(txRef);
        let intentDoc = null;
        if (intentRef) {
          const snap = await tx.get(intentRef);
          if (!snap.exists) throw new Error("Purchase intent not found");
          intentDoc = { id: snap.id, ...snap.data() };
          if (intentDoc.clientWallet !== authWallet) throw new Error("Purchase intent ownership mismatch");
          if (intentDoc.usedTxHash && intentDoc.usedTxHash !== txHash) throw new Error("Purchase intent already bound to another transaction");
          const isBoundRetry = intentDoc.usedTxHash === txHash && String(intentDoc.usedJobId) === jobId;
          if (Number(intentDoc.expiresAtMs || 0) < nowMs() && !isBoundRetry) throw new Error("Purchase intent expired");
        }

        if (existingOrder.exists) {
          const existing = existingOrder.data();
          if (existing.txHash !== txHash || existing.clientWallet !== clientWallet) throw new Error("Conflicting duplicate order snapshot");
          if (existingTx.exists && existingTx.data()?.orderId !== orderId) throw new Error("Transaction hash already used by another order");
          if (intentRef && intentDoc && (!intentDoc.usedTxHash || !intentDoc.usedJobId)) {
            tx.update(intentRef, { usedTxHash: txHash, usedJobId: jobId, status: "consumed", consumedAtMs: nowMs() });
          }
          return { created: false, snapshot: existing };
        }
        if (existingTx.exists) throw new Error("Transaction hash already used by another order");
        tx.set(txRef, { network, contractId, txHash, orderId, purchaseIntentId: purchaseIntentId || null, createdAtMs: nowMs() });
        tx.set(orderRef, snapshot);
        if (intentRef) {
          tx.update(intentRef, { usedTxHash: txHash, usedJobId: jobId, status: "consumed", consumedAtMs: nowMs() });
        }
        return { created: true, snapshot: { ...snapshot, createdAt: null, verifiedAt: null } };
      });
      return res.status(result.created ? 201 : 200).json(result);
    } catch (e) {
      const msg = e?.message || "Order snapshot failed";
      const code = msg.includes("already used") || msg.includes("Conflicting") ? 409 : 400;
      return res.status(code).json({ error: msg });
    }
  });

  // -------------------- Trusted Gig Publishing (Phase 6A) --------------------
  function parseXlmToStroopsServer(value) {
    const raw = String(value ?? '').trim();
    if (!/^\d+(\.\d{1,7})?$/.test(raw)) return null;
    const [w, f=''] = raw.split('.');
    return (BigInt(w) * 10000000n + BigInt((f + '0000000').slice(0,7)));
  }
  function validateGigPayloadServer(body, { ownerWallet }) {
    const title = clean(body?.title,120);
    const category = clean(body?.category,60);
    const description = clean(body?.description,4000);
    const thumbnailUrl = clean(body?.thumbnailUrl,500);
    const skills = Array.isArray(body?.skills) ? body.skills.map(x=>clean(x,30)).filter(Boolean).slice(0,15) : [];
    const packages = Array.isArray(body?.packages) ? body.packages : [];
    if (!title) throw new Error('Gig title is required.');
    if (!category) throw new Error('Category is required.');
    if (!description) throw new Error('Description is required.');
    if (thumbnailUrl) { try { const u=new URL(thumbnailUrl); if(u.protocol!=='https:') throw new Error(); } catch { throw new Error('Thumbnail must be a valid HTTPS URL.'); } }
    if (packages.length < 1 || packages.length > 3) throw new Error('Provide 1 to 3 packages.');
    const seen = new Set();
    const validPackages = packages.map((pkg, i) => {
      const name = clean(pkg?.name,40);
      const pdesc = clean(pkg?.description,500);
      const key = clean(pkg?.key,20) || ['basic','standard','premium'][i] || `pkg_${i+1}`;
      const deliveryDays = Number(pkg?.deliveryDays);
      const revisions = Number(pkg?.revisions);
      const features = Array.isArray(pkg?.features) ? pkg.features.map(f=>clean(f,80)).filter(Boolean).slice(0,10) : [];
      const priceStroops = parseXlmToStroopsServer(pkg?.priceXlm ?? pkg?.priceStroops);
      if (!name) throw new Error(`Package ${i+1}: name is required.`);
      if (!pdesc) throw new Error(`Package ${i+1}: description is required.`);
      if (priceStroops === null || priceStroops <= 0n) throw new Error(`Package ${i+1}: invalid price.`);
      if (!Number.isInteger(deliveryDays) || deliveryDays < 1 || deliveryDays > 365) throw new Error(`Package ${i+1}: delivery days must be 1-365.`);
      if (!Number.isInteger(revisions) || revisions < 0 || revisions > 100) throw new Error(`Package ${i+1}: revisions must be 0-100.`);
      if (seen.has(key)) throw new Error('Package keys must be unique.');
      seen.add(key);
      return { key, name, description:pdesc, priceXlm:String(pkg?.priceXlm ?? ''), priceStroops: priceStroops.toString(), deliveryDays, revisions, features };
    });
    return { title, category, description, thumbnailUrl: thumbnailUrl || '', sellerWallet: ownerWallet, ownerWallet, skills, packages: validPackages };
  }

  async function requireVerifiedWallet(req, res) {
    const wallet = req.user?.walletAddress;
    const network = req.user?.network;
    if (!wallet || !network) { res.status(401).json({ error: 'Verified wallet identity required' }); return null; }
    if (network !== NETWORK) { res.status(403).json({ error: 'Network mismatch' }); return null; }
    return { wallet, network };
  }

  app.post('/gigs/drafts', requireFirebaseAuth, async (req, res) => {
    try {
      if (!dbProvider) return res.status(503).json({ error: 'Gig storage not configured' });
      const auth = await requireVerifiedWallet(req, res); if (!auth) return;
      const data = validateGigPayloadServer(req.body || {}, { ownerWallet: auth.wallet });
      const existingId = clean(req.body?.id, 120);
      if (existingId) {
        const ref = dbProvider.collection('gigs').doc(existingId);
        const result = await dbProvider.runTransaction(async (tx) => {
          const snap = await tx.get(ref);
          if (!snap.exists) throw new Error('Gig not found');
          const existing = snap.data() || {};
          if (clean(existing.ownerWallet,80) !== auth.wallet) throw new Error('Only the gig owner can modify this gig.');
          if (existing.status === 'archived') throw new Error('Archived gigs cannot be edited.');
          const nextVersion = Number(existing.version || 1) + 1;
          const payload = { ...data, version: nextVersion, status: existing.status || 'draft', ownerWallet: existing.ownerWallet, sellerWallet: existing.ownerWallet, network: existing.network || NETWORK, updatedAt: admin.firestore.FieldValue.serverTimestamp(), publishedAt: existing.publishedAt ?? null, createdAt: existing.createdAt ?? admin.firestore.FieldValue.serverTimestamp() };
          tx.set(ref, payload, { merge: false });
          return { id: existingId, ...payload };
        });
        return res.json({ ok:true, gig: { ...result, updatedAt: null, createdAt: null } });
      }
      const payload = { ...data, version: 1, status: 'draft', network: NETWORK, createdAt: admin.firestore.FieldValue.serverTimestamp(), updatedAt: admin.firestore.FieldValue.serverTimestamp(), publishedAt: null };
      const ref = await dbProvider.collection('gigs').add(payload);
      return res.status(201).json({ ok:true, gig: { id: ref.id, ...payload, createdAt: null, updatedAt: null } });
    } catch (e) { return res.status(400).json({ error: e?.message || 'Gig draft save failed' }); }
  });

  app.post('/gigs/:id/publish', requireFirebaseAuth, async (req, res) => {
    try {
      if (!dbProvider) return res.status(503).json({ error: 'Gig storage not configured' });
      const auth = await requireVerifiedWallet(req, res); if (!auth) return;
      const gigId = clean(req.params.id,120);
      const ref = dbProvider.collection('gigs').doc(gigId);
      const result = await dbProvider.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) throw new Error('Gig not found');
        const gig = snap.data() || {};
        if (clean(gig.ownerWallet,80) !== auth.wallet) throw new Error('Only the gig owner can publish this gig.');
        if (gig.status === 'archived') throw new Error('Archived gigs cannot be published.');
        // validate existing stored gig before publishing
        validateGigPayloadServer(gig, { ownerWallet: auth.wallet });
        if (gig.status === 'published') return { id: gigId, alreadyPublished: true, status: 'published' };
        tx.update(ref, { status: 'published', publishedAt: gig.publishedAt || admin.firestore.FieldValue.serverTimestamp(), updatedAt: admin.firestore.FieldValue.serverTimestamp() });
        return { id: gigId, alreadyPublished: false, status: 'published' };
      });
      return res.json({ ok:true, ...result });
    } catch (e) { return res.status(400).json({ error: e?.message || 'Gig publish failed' }); }
  });

  app.post('/gigs/:id/unpublish', requireFirebaseAuth, async (req, res) => {
    try {
      if (!dbProvider) return res.status(503).json({ error: 'Gig storage not configured' });
      const auth = await requireVerifiedWallet(req, res); if (!auth) return;
      const gigId = clean(req.params.id,120);
      const ref = dbProvider.collection('gigs').doc(gigId);
      const result = await dbProvider.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) throw new Error('Gig not found');
        const gig = snap.data() || {};
        if (clean(gig.ownerWallet,80) !== auth.wallet) throw new Error('Only the gig owner can modify this gig.');
        if (gig.status === 'draft') return { id: gigId, status: 'draft' };
        if (gig.status === 'archived') throw new Error('Archived gigs cannot be changed.');
        tx.update(ref, { status: 'paused', updatedAt: admin.firestore.FieldValue.serverTimestamp() });
        return { id: gigId, status: 'paused' };
      });
      return res.json({ ok:true, ...result });
    } catch (e) { return res.status(400).json({ error: e?.message || 'Gig unpublish failed' }); }
  });

  app.post('/gigs/:id/archive', requireFirebaseAuth, async (req, res) => {
    try {
      if (!dbProvider) return res.status(503).json({ error: 'Gig storage not configured' });
      const auth = await requireVerifiedWallet(req, res); if (!auth) return;
      const gigId = clean(req.params.id,120);
      const ref = dbProvider.collection('gigs').doc(gigId);
      const result = await dbProvider.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) throw new Error('Gig not found');
        const gig = snap.data() || {};
        if (clean(gig.ownerWallet,80) !== auth.wallet) throw new Error('Only the gig owner can modify this gig.');
        if (gig.status === 'archived') return { id: gigId, status: 'archived' };
        tx.update(ref, { status: 'archived', updatedAt: admin.firestore.FieldValue.serverTimestamp() });
        return { id: gigId, status: 'archived' };
      });
      return res.json({ ok:true, ...result });
    } catch (e) { return res.status(400).json({ error: e?.message || 'Gig archive failed' }); }
  });

  // -------------------- Trusted Proposal Authorization (Phase 6A) --------------------
  const proposalIdFor = ({ network, contractId, jobId, freelancerAddress }) => `proposal_${String(network||'UNKNOWN').toLowerCase()}_${String(contractId||'').toLowerCase()}_${String(jobId)}_${String(freelancerAddress)}`;
  const readJobOnChainFn = config.jobReader || readJobOnChain;

  async function getTrustedJobOrFail(jobId) {
    const cfg = config || {};
    const rpcUrl = cfg.SOROBAN_RPC_URL || process.env.SOROBAN_RPC_URL;
    const passphrase = cfg.NETWORK_PASSPHRASE || process.env.NETWORK_PASSPHRASE;
    const contractId = cfg.ESCROW_CONTRACT_ID || process.env.ESCROW_CONTRACT_ID;
    if (!rpcUrl || !passphrase || !contractId) throw new Error('Trusted on-chain job verification is not configured.');
    const job = await readJobOnChainFn({ rpcUrl, networkPassphrase: passphrase, contractId, jobId });
    if (!job) throw new Error('Job not found on-chain.');
    return { job, contractId };
  }

  app.post('/proposals', requireFirebaseAuth, async (req, res) => {
    try {
      if (!dbProvider) return res.status(503).json({ error: 'Proposal storage not configured' });
      const auth = await requireVerifiedWallet(req, res); if (!auth) return;
      const b = req.body || {};
      const jobId = String(b.jobId ?? '');
      if (!/^\d+$/.test(jobId)) return res.status(400).json({ error: 'Invalid jobId' });
      const coverLetter = clean(b.coverLetter, 5000).trim();
      const bidStroops = parseXlmToStroopsServer(b.bidAmount ?? b.bidAmountXlm);
      const deliveryDays = Number(b.deliveryDays);
      if (coverLetter.length < 30) return res.status(400).json({ error: 'Cover letter must be at least 30 characters.' });
      if (bidStroops === null || bidStroops <= 0n) return res.status(400).json({ error: 'Proposal bid amount must be greater than zero.' });
      if (!Number.isInteger(deliveryDays) || deliveryDays <= 0 || deliveryDays > 365) return res.status(400).json({ error: 'Delivery duration is required.' });

      const { job, contractId } = await getTrustedJobOrFail(jobId);
      if (String(job.client).toLowerCase() === auth.wallet.toLowerCase()) return res.status(400).json({ error: 'You cannot apply to your own job.' });
      if (job.status !== 'Open') return res.status(400).json({ error: 'Job is not open for proposals.' });
      // open job must not have assigned freelancer
      const freelancer = String(job.freelancer || '');
      if (freelancer && freelancer !== 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF') return res.status(400).json({ error: 'Job already has an assigned freelancer.' });

      const network = auth.network;
      const proposalId = proposalIdFor({ network, contractId, jobId, freelancerAddress: auth.wallet });
      const ref = dbProvider.collection('proposals').doc(proposalId);
      const result = await dbProvider.runTransaction(async (tx) => {
        const existing = await tx.get(ref);
        if (existing.exists) return { created: false, proposalId, proposal: existing.data() };
        const proposal = {
          jobId: String(job.id ?? jobId),
          jobTitle: clean(job.title, 200),
          clientAddress: String(job.client),
          freelancerAddress: auth.wallet,
          coverLetter,
          bidAmount: Number(String(bidStroops)) / 10000000,
          bidAmountStroops: bidStroops.toString(),
          originalBudget: Number(String(job.total_amount || '0')) / 10000000,
          deliveryDays,
          token: String(job.token || 'XLM'),
          status: 'pending',
          network,
          contractId,
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          source: 'trusted_backend',
        };
        tx.set(ref, proposal);
        return { created: true, proposalId, proposal };
      });
      if (result.created) {
        try { await createTrustedNotification({ recipientWallet: result.proposal.clientAddress, type: 'proposal_received', title: 'New proposal received', message: `A freelancer applied to your job #${result.proposal.jobId}.`, jobId: result.proposal.jobId, eventId: `proposal_received_${result.proposalId}` }); } catch {}
      }
      return res.status(result.created ? 201 : 200).json({ ok:true, ...result });
    } catch (e) {
      const msg = e?.message || 'Proposal creation failed';
      const code = msg.includes('not configured') ? 503 : 400;
      return res.status(code).json({ error: msg });
    }
  });

  app.post('/proposals/:id/reject', requireFirebaseAuth, async (req, res) => {
    try {
      if (!dbProvider) return res.status(503).json({ error: 'Proposal storage not configured' });
      const auth = await requireVerifiedWallet(req, res); if (!auth) return;
      const proposalId = clean(req.params.id, 200);
      const ref = dbProvider.collection('proposals').doc(proposalId);
      const out = await dbProvider.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) throw new Error('Proposal not found');
        const p = snap.data() || {};
        if (clean(p.clientAddress,80) !== auth.wallet) throw new Error('Only the job owner can manage proposals.');
        if (p.status !== 'pending') throw new Error('Only pending proposals can be rejected.');
        // verify ownership against trusted job record
        const { job } = await getTrustedJobOrFail(String(p.jobId));
        if (String(job.client) !== auth.wallet) throw new Error('Job ownership verification failed.');
        tx.update(ref, { status: 'rejected', rejectedAt: admin.firestore.FieldValue.serverTimestamp(), updatedAt: admin.firestore.FieldValue.serverTimestamp() });
        return { ok:true, id: proposalId, status: 'rejected', freelancerAddress: String(p.freelancerAddress||''), jobId: String(p.jobId||'') };
      });
      try { await createTrustedNotification({ recipientWallet: out.freelancerAddress, type: 'proposal_rejected', title: 'Proposal rejected', message: `Your proposal for job #${out.jobId} was rejected.`, jobId: out.jobId, eventId: `proposal_rejected_${out.id}` }); } catch {}
      return res.json(out);
    } catch (e) { return res.status(400).json({ error: e?.message || 'Proposal rejection failed' }); }
  });

  app.post('/proposals/:id/select', requireFirebaseAuth, async (req, res) => {
    try {
      if (!dbProvider) return res.status(503).json({ error: 'Proposal storage not configured' });
      const auth = await requireVerifiedWallet(req, res); if (!auth) return;
      const proposalId = clean(req.params.id, 200);
      const ref = dbProvider.collection('proposals').doc(proposalId);
      const out = await dbProvider.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) throw new Error('Proposal not found');
        const p = snap.data() || {};
        if (clean(p.clientAddress,80) !== auth.wallet) throw new Error('Only the job owner can manage proposals.');
        if (p.status !== 'pending' && p.status !== 'selected') throw new Error('Proposal is not selectable.');
        const { job } = await getTrustedJobOrFail(String(p.jobId));
        if (String(job.client) !== auth.wallet) throw new Error('Job ownership verification failed.');
        // Must match confirmed on-chain assignment. Never mark selected from mere tx submission.
        const assigned = String(job.freelancer || '');
        const isAssigned = assigned && assigned !== 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
        if (!isAssigned || assigned !== String(p.freelancerAddress)) {
          throw new Error('On-chain freelancer assignment not confirmed for this proposal.');
        }
        if (p.status === 'selected') return { ok:true, id: proposalId, status: 'selected', already:true, freelancerAddress: String(p.freelancerAddress||''), jobId: String(p.jobId||'') };
        tx.update(ref, { status: 'selected', selectedAt: admin.firestore.FieldValue.serverTimestamp(), updatedAt: admin.firestore.FieldValue.serverTimestamp(), onChainAssigned: true });
        return { ok:true, id: proposalId, status: 'selected', freelancerAddress: String(p.freelancerAddress||''), jobId: String(p.jobId||'') };
      });
      try { await createTrustedNotification({ recipientWallet: out.freelancerAddress, type: 'freelancer_selected', title: 'You were selected', message: `You were selected for job #${out.jobId}.`, jobId: out.jobId, eventId: `freelancer_selected_${out.id}` }); } catch {}
      return res.json(out);
    } catch (e) { return res.status(400).json({ error: e?.message || 'Proposal selection failed' }); }
  });

    // -------------------- Trusted Notifications (Phase 6B.2) --------------------
  async function createTrustedNotification({ recipientWallet, type, title, message, jobId = null, conversationId = null, eventId = null, metadata = {} }) {
    if (!dbProvider) throw new Error('Notification storage not configured');
    if (!recipientWallet || !type || !title || !message) throw new Error('Invalid notification payload');
    const recipient = clean(recipientWallet, 80);
    const safeType = clean(type, 60);
    const deterministic = eventId ? clean(eventId, 200) : makeId('evt');
    const notifId = `n_${safeType}_${deterministic}`.replace(/[^a-zA-Z0-9_\-]/g,'_').slice(0,200);
    const ref = dbProvider.collection('notifications').doc(recipient).collection('items').doc(notifId);
    const payload = {
      recipientWallet: recipient,
      type: safeType,
      title: clean(title, 120),
      message: clean(message, 1000),
      jobId: jobId ? String(jobId) : null,
      conversationId: conversationId ? clean(conversationId, 200) : null,
      eventId: deterministic,
      metadata: metadata && typeof metadata === 'object' ? metadata : {},
      read: false,
      createdAtMs: nowMs(),
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      source: 'trusted_backend',
    };
    await dbProvider.runTransaction(async (tx) => {
      const existing = await tx.get(ref);
      if (existing.exists) return; // dedupe
      tx.set(ref, payload);
    });
    return { ok:true, id: notifId };
  }

  app.get('/notifications', requireFirebaseAuth, async (req, res) => {
    try {
      if (!dbProvider) return res.status(503).json({ error: 'Notification storage not configured' });
      const auth = await requireVerifiedWallet(req, res); if (!auth) return;
      const snap = await dbProvider.collection('notifications').doc(auth.wallet).collection('items').orderBy('createdAtMs','desc').limit(50).get();
      const items = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      return res.json({ ok:true, items });
    } catch (e) { return res.status(400).json({ error: e?.message || 'Failed to load notifications' }); }
  });

  app.post('/notifications/:id/read', requireFirebaseAuth, async (req, res) => {
    try {
      if (!dbProvider) return res.status(503).json({ error: 'Notification storage not configured' });
      const auth = await requireVerifiedWallet(req, res); if (!auth) return;
      const id = clean(req.params.id, 200);
      const ref = dbProvider.collection('notifications').doc(auth.wallet).collection('items').doc(id);
      const snap = await ref.get();
      if (!snap.exists) return res.status(404).json({ error: 'Notification not found' });
      await ref.set({ read: true, readAtMs: nowMs() }, { merge: true });
      return res.json({ ok:true });
    } catch (e) { return res.status(400).json({ error: e?.message || 'Failed to mark read' }); }
  });

  app.post('/notifications/read-all', requireFirebaseAuth, async (req, res) => {
    try {
      if (!dbProvider) return res.status(503).json({ error: 'Notification storage not configured' });
      const auth = await requireVerifiedWallet(req, res); if (!auth) return;
      const snap = await dbProvider.collection('notifications').doc(auth.wallet).collection('items').where('read','==',false).limit(100).get();
      if (!snap.empty) {
        const batch = dbProvider.batch();
        snap.docs.forEach(d => batch.set(d.ref, { read: true, readAtMs: nowMs() }, { merge: true }));
        await batch.commit();
      }
      return res.json({ ok:true, updated: snap.size });
    } catch (e) { return res.status(400).json({ error: e?.message || 'Failed to mark all read' }); }
  });

  // -------------------- Trusted Reviews (Phase 6C) --------------------
  function reviewIdFor({ network, contractId, jobId, reviewerWallet }) {
    return `review_${String(network||'UNKNOWN').toLowerCase()}_${String(contractId||'').toLowerCase()}_${String(jobId)}_${String(reviewerWallet)}`;
  }

  app.post('/reviews', requireFirebaseAuth, async (req, res) => {
    try {
      if (!dbProvider) return res.status(503).json({ error: 'Review storage not configured' });
      const auth = await requireVerifiedWallet(req, res); if (!auth) return;
      const b = req.body || {};
      const jobId = String(b.jobId ?? '');
      if (!/^\d+$/.test(jobId)) return res.status(400).json({ error: 'Invalid jobId' });
      const rating = Number(b.rating);
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) return res.status(400).json({ error: 'Rating must be an integer between 1 and 5.' });
      const reviewText = clean(b.review, 1000).trim();
      if (reviewText.length < 10) return res.status(400).json({ error: 'Review must be at least 10 characters.' });
      if (reviewText.length > 500) return res.status(400).json({ error: 'Review must be 500 characters or less.' });

      const { job, contractId } = await getTrustedJobOrFail(jobId);
      // Eligibility: only unambiguous normal completion. Contract can mark dispute/timeout settlements as Completed too.
      // Fail closed when completion evidence is ambiguous.
      const milestones = Array.isArray(job.milestones) ? job.milestones : [];
      const allReleased = milestones.length > 0 && milestones.every(m => m && m.released === true);
      const noDisputeEvidence = String(job.previous_status || '') !== 'Disputed'
        && Number(job.dispute_raised_at || 0) === 0
        && Number(job.disputed_milestone || 0) === 0;
      const amountsConsistent = String(job.released_amount || '') === String(job.total_amount || '')
        && String(job.refunded_amount || '0') === '0';
      const isNormalCompleted = job.status === 'Completed' && noDisputeEvidence && allReleased && amountsConsistent;
      if (!isNormalCompleted) {
        const ambiguous = job.status === 'Completed' && !noDisputeEvidence;
        return res.status(400).json({ error: ambiguous
          ? 'Review not allowed: completed status is ambiguous (possible dispute/timeout settlement). Only unambiguous normal completion is eligible.'
          : 'Reviews are allowed only after verified, unambiguous on-chain job completion.' });
      }
      const client = String(job.client || '');
      const freelancer = String(job.freelancer || '');
      const reviewer = auth.wallet;
      if (reviewer !== client && reviewer !== freelancer) return res.status(403).json({ error: 'Only job participants can submit reviews.' });
      if (reviewer === client && reviewer === freelancer) return res.status(400).json({ error: 'Self-review is not allowed.' });
      const targetWallet = reviewer === client ? freelancer : client;
      if (!targetWallet || targetWallet === reviewer) return res.status(400).json({ error: 'Invalid review target.' });

      const reviewerRole = reviewer === client ? 'client' : 'freelancer';
      const network = auth.network;
      const id = reviewIdFor({ network, contractId, jobId, reviewerWallet: reviewer });
      const reviewRef = dbProvider.collection('reviews').doc(id);
      const statsRef = dbProvider.collection('review_stats').doc(targetWallet);

      const result = await dbProvider.runTransaction(async (tx) => {
        const existing = await tx.get(reviewRef);
        if (existing.exists) throw new Error('You have already submitted a review for this job.');
        const statsSnap = await tx.get(statsRef);
        const stats = statsSnap.exists ? (statsSnap.data() || {}) : { wallet: targetWallet, totalReviews: 0, ratingSum: 0, avgRating: 0, distribution: {1:0,2:0,3:0,4:0,5:0}, clientReviewCount: 0, freelancerReviewCount: 0 };
        const dist = { ...(stats.distribution || {1:0,2:0,3:0,4:0,5:0}) };
        dist[rating] = Number(dist[rating] || 0) + 1;
        const totalReviews = Number(stats.totalReviews || 0) + 1;
        const ratingSum = Number(stats.ratingSum || 0) + rating;
        const avgRating = Math.round((ratingSum / totalReviews) * 100) / 100;
        const nextStats = {
          wallet: targetWallet,
          totalReviews,
          ratingSum,
          avgRating,
          distribution: dist,
          clientReviewCount: Number(stats.clientReviewCount || 0) + (reviewerRole === 'client' ? 1 : 0),
          freelancerReviewCount: Number(stats.freelancerReviewCount || 0) + (reviewerRole === 'freelancer' ? 1 : 0),
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          updatedAtMs: nowMs(),
        };
        const reviewDoc = {
          jobId: String(job.id ?? jobId),
          jobTitle: clean(job.title, 200),
          reviewerWallet: reviewer,
          targetWallet,
          reviewerRole,
          rating,
          review: reviewText,
          network,
          contractId,
          status: 'verified',
          verified: true,
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
          createdAtMs: nowMs(),
          source: 'trusted_backend',
        };
        tx.set(reviewRef, reviewDoc);
        tx.set(statsRef, nextStats, { merge: true });
        return { id, review: reviewDoc, stats: nextStats };
      });

      return res.status(201).json({ ok:true, reviewId: result.id });
    } catch (e) {
      const msg = e?.message || 'Review submission failed';
      const code = msg.includes('already submitted') ? 409 : (msg.includes('not configured') ? 503 : 400);
      return res.status(code).json({ error: msg });
    }
  });

  app.get('/reviews/stats', async (req, res) => {
    try {
      if (!dbProvider) return res.status(503).json({ error: 'Review storage not configured' });
      const wallet = clean(req.query?.wallet, 80);
      if (!wallet) return res.status(400).json({ error: 'wallet required' });
      const snap = await dbProvider.collection('review_stats').doc(wallet).get();
      if (!snap.exists) return res.json({ ok:true, stats: { wallet, totalReviews: 0, avgRating: 0, distribution: {1:0,2:0,3:0,4:0,5:0}, clientReviewCount: 0, freelancerReviewCount: 0 } });
      const d = snap.data() || {};
      return res.json({ ok:true, stats: { wallet, totalReviews: Number(d.totalReviews||0), avgRating: Number(d.avgRating||0), distribution: d.distribution || {1:0,2:0,3:0,4:0,5:0}, clientReviewCount: Number(d.clientReviewCount||0), freelancerReviewCount: Number(d.freelancerReviewCount||0) } });
    } catch (e) {
      return res.status(400).json({ error: e?.message || 'Failed to load review stats' });
    }
  });

  // -------------------- Trusted Conversations (Phase 6B) --------------------
  function dbRTDB() {
    try { return admin.database(); } catch { return null; }
  }
  function convIdFor(a,b){ return [String(a),String(b)].sort().join('__'); }

  app.post('/conversations', requireFirebaseAuth, async (req, res) => {
    try {
      const auth = await requireVerifiedWallet(req, res); if (!auth) return;
      const b = req.body || {};
      const otherWallet = clean(b.otherWallet, 80);
      const type = clean(b.type, 30).toLowerCase();
      const jobId = b.jobId !== undefined && b.jobId !== null ? String(b.jobId) : '';
      const proposalId = clean(b.proposalId, 200);
      const gigId = clean(b.gigId, 120);
      if (!otherWallet) return res.status(400).json({ error: 'otherWallet required' });
      if (otherWallet === auth.wallet) return res.status(400).json({ error: 'Cannot create conversation with self' });

      let participants = null;
      let context = { type };
      if (type === 'job') {
        if (!/^\d+$/.test(jobId)) return res.status(400).json({ error: 'jobId required' });
        const { job } = await getTrustedJobOrFail(jobId);
        const client = String(job.client);
        const freelancer = String(job.freelancer || '');
        const allowed = (auth.wallet === client && otherWallet === freelancer) || (auth.wallet === freelancer && otherWallet === client);
        if (!allowed) return res.status(403).json({ error: 'Job relationship not verified for participants' });
        participants = [client, freelancer];
        context.jobId = String(job.id ?? jobId);
      } else if (type === 'proposal') {
        if (!proposalId) return res.status(400).json({ error: 'proposalId required' });
        if (!dbProvider) return res.status(503).json({ error: 'Storage not configured' });
        const snap = await dbProvider.collection('proposals').doc(proposalId).get();
        if (!snap.exists) return res.status(404).json({ error: 'Proposal not found' });
        const p = snap.data() || {};
        const client = clean(p.clientAddress,80);
        const freelancer = clean(p.freelancerAddress,80);
        const allowed = (auth.wallet === client && otherWallet === freelancer) || (auth.wallet === freelancer && otherWallet === client);
        if (!allowed) return res.status(403).json({ error: 'Proposal relationship not verified for participants' });
        participants = [client, freelancer];
        context.proposalId = proposalId; context.jobId = String(p.jobId || '');
      } else if (type === 'gig') {
        if (!gigId) return res.status(400).json({ error: 'gigId required' });
        if (!dbProvider) return res.status(503).json({ error: 'Storage not configured' });
        const snap = await dbProvider.collection('gigs').doc(gigId).get();
        if (!snap.exists) return res.status(404).json({ error: 'Gig not found' });
        const g = snap.data() || {};
        const owner = clean(g.ownerWallet || g.sellerWallet, 80);
        if (!owner) return res.status(400).json({ error: 'Gig owner missing' });
        const allowed = (auth.wallet === owner && otherWallet !== owner) || (otherWallet === owner && auth.wallet !== owner);
        if (!allowed) return res.status(403).json({ error: 'Gig relationship not verified for participants' });
        // require gig to be published for non-owner inquiries? allow draft only for owner self? no.
        if (g.status !== 'published' && auth.wallet !== owner) return res.status(403).json({ error: 'Gig is not available' });
        participants = [owner, auth.wallet === owner ? otherWallet : auth.wallet];
        context.gigId = gigId;
      } else {
        return res.status(400).json({ error: 'Unsupported conversation type' });
      }

      if (!participants || participants.length !== 2 || participants.some(p => !p)) return res.status(400).json({ error: 'Invalid participants' });
      if (!participants.includes(auth.wallet) || !participants.includes(otherWallet)) return res.status(403).json({ error: 'Authenticated wallet not in conversation' });

      const conversationId = convIdFor(participants[0], participants[1]);
      const rtdb = dbRTDB();
      if (!rtdb) return res.status(503).json({ error: 'Realtime database not configured' });

      const convRef = rtdb.ref(`conversations/${conversationId}`);
      const existing = await convRef.child('meta').get();
      if (existing.exists()) {
        const meta = existing.val() || {};
        const members = meta.participants || [];
        const ok = members.includes(participants[0]) && members.includes(participants[1]);
        if (!ok) return res.status(409).json({ error: 'Conversation membership conflict' });
        return res.json({ ok:true, created:false, conversationId, participants });
      }

      const now = Date.now();
      const updates = {};
      updates[`conversations/${conversationId}/members/${participants[0]}`] = true;
      updates[`conversations/${conversationId}/members/${participants[1]}`] = true;
      updates[`conversations/${conversationId}/meta`] = { conversationId, participants, type, context, createdAt: now, createdBy: auth.wallet };
      updates[`userConversations/${participants[0]}/${conversationId}`] = { conversationId, otherWallet: participants[1], type, context, updatedAt: now };
      updates[`userConversations/${participants[1]}/${conversationId}`] = { conversationId, otherWallet: participants[0], type, context, updatedAt: now };
      await rtdb.ref().update(updates);
      return res.status(201).json({ ok:true, created:true, conversationId, participants });
    } catch (e) {
      const msg = e?.message || 'Conversation creation failed';
      const code = msg.includes('not configured') ? 503 : 400;
      return res.status(code).json({ error: msg });
    }
  });

    app.use((err, _req, res, _next) => {
    if (String(err?.message || "").includes("CORS")) return res.status(403).json({ error: "Origin not allowed" });
    return res.status(500).json({ error: "Server error" });
  });

  return app;
}
