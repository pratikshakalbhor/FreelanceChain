import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import crypto from "crypto";
import { Keypair, Networks, WebAuth } from "@stellar/stellar-sdk";
import admin from "firebase-admin";
import { createSorobanOrderVerifier } from "./orderVerifier.js";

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

  app.use((err, _req, res, _next) => {
    if (String(err?.message || "").includes("CORS")) return res.status(403).json({ error: "Origin not allowed" });
    return res.status(500).json({ error: "Server error" });
  });

  return app;
}
