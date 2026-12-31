import React, { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import * as StellarSdk from "@stellar/stellar-sdk";
import { useEscrow, unitsToStroops } from "../hooks/useEscrow";
import { useWallet } from "../WalletContext";
import { Zap, Briefcase, ChevronRight, ArrowLeft, Plus, Trash2, Shield, AlertCircle } from "lucide-react";
import GigPackages from "../components/GigPackages";
import { splitStroopsEqual, stroopsToXlmString, parseXlmToStroops, getNativeAvailableStroops } from "../utils/escrowMath";
import { NETWORK, ESCROW_CONTRACT_ID, SOROBAN_SERVER, HORIZON_URL } from "../constants";
import { loadPendingEscrow, savePendingEscrow, clearPendingEscrow, acquireEscrowSubmitLock, releaseEscrowSubmitLock } from "../utils/pendingTx";
import { extractPostJobJobId } from "../utils/sorobanTx";
import { getGigById, snapshotGigPackage, buildOrderSnapshot, persistOrderSnapshot } from "../utils/gigService";
import { createPurchaseIntent } from "../utils/orderApi";
import "./EscrowPage.css";

const MAX_MILESTONES = 10;
const isValidAddr = (a) => {
  try { return StellarSdk.StrKey.isValidEd25519PublicKey(String(a || "").trim()); } catch { return false; }
};

export default function EscrowPage({ walletAddress, onJobPosted }) {
  const { loading, handlePostJob, handleAssignFreelancer, handleCancelJob, status, statusType, showStatus } = useEscrow();
  const { walletAddress: connectedWallet, walletType, setModalOpen } = useWallet();
  const location = useLocation();
  const gigPurchase = location.state?.gigPurchase || null;

  const [activeTab, setActiveTab] = useState("options");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [budget, setBudget] = useState("");
  const [arbiter, setArbiter] = useState("");
  const [selectedFreelancer, setSelectedFreelancer] = useState("");
  const [milestones, setMilestones] = useState([{ amount: "" }]);
  const [policyAccepted, setPolicyAccepted] = useState(false);
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [selectedPackage, setSelectedPackage] = useState(null);
  const [localError, setLocalError] = useState("");
  const [fundedJobId, setFundedJobId] = useState(null);
  const [assignPending, setAssignPending] = useState(false);
  const [pendingRecord, setPendingRecord] = useState(null);
  const [statusCheckPending, setStatusCheckPending] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [metadataSyncPending, setMetadataSyncPending] = useState(false);

  const pendingKeyCtx = useMemo(() => ({ network: NETWORK, contractId: ESCROW_CONTRACT_ID || "unconfigured", wallet: walletAddress || "" }), [walletAddress]);

  useEffect(() => {
    if (!walletAddress) { setPendingRecord(null); return; }
    const rec = loadPendingEscrow(pendingKeyCtx);
    setPendingRecord(rec);
    if (rec) {
      if (rec.title) setTitle(rec.title);
      if (rec.description) setDescription(rec.description);
      if (rec.budget) setBudget(String(rec.budget));
      if (rec.arbiter) setArbiter(rec.arbiter);
      if (rec.selectedFreelancer) setSelectedFreelancer(rec.selectedFreelancer);
      if (Array.isArray(rec.milestones) && rec.milestones.length) setMilestones(rec.milestones.map((m) => ({ amount: String(m) })));
      if (rec.selectedPackage) setSelectedPackage(rec.selectedPackage);
      if (rec.fundedJobId !== null && rec.fundedJobId !== undefined) setFundedJobId(Number(rec.fundedJobId));
      if (rec.metadataSyncPending) setMetadataSyncPending(true);
      if (rec.stage === "funded_but_unassigned" || rec.stage === "funded_job_id_unknown" || rec.stage === "confirmation_unknown" || rec.stage === "funded_unassigned_open") setActiveTab("custom");
    }
  }, [walletAddress, pendingKeyCtx.network, pendingKeyCtx.contractId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!walletAddress) return undefined;
    const onStorage = (e) => {
      if (!e?.key) return;
      if (e.key.includes("fc_pending_escrow_v1") && e.key.includes(String(walletAddress))) {
        const rec = loadPendingEscrow(pendingKeyCtx);
        setPendingRecord(rec);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [walletAddress, pendingKeyCtx]);

  useEffect(() => {
    if (!gigPurchase) return;
    setSelectedPackage({ tier: gigPurchase.packageName || gigPurchase.packageKey, title: gigPurchase.title, price: gigPurchase.priceXlm, delivery: gigPurchase.deliveryDays, revisions: gigPurchase.revisions, features: gigPurchase.features || [] });
    setTitle(gigPurchase.title || "");
    setDescription(`Gig: ${gigPurchase.title}\nPackage: ${gigPurchase.packageName}\n${gigPurchase.packageDescription || ""}\nIncludes: ${(gigPurchase.features || []).join(", ")}\nDelivery: ${gigPurchase.deliveryDays} day(s)\nRevisions: ${gigPurchase.revisions}`);
    setBudget(String(gigPurchase.priceXlm || ""));
    setMilestones([{ amount: String(gigPurchase.priceXlm || "") }]);
    setSelectedFreelancer(gigPurchase.sellerWallet || "");
    setActiveTab("custom");
  }, [gigPurchase?.gigId, gigPurchase?.packageKey, gigPurchase?.gigVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  const totalStroops = useMemo(() => {
    const n = Number(budget);
    if (!Number.isFinite(n) || n <= 0) return null;
    return unitsToStroops(n);
  }, [budget]);

  const milestoneStroops = useMemo(() => milestones.map((m) => {
    const n = Number(m.amount);
    if (!Number.isFinite(n) || n <= 0) return null;
    return unitsToStroops(n);
  }), [milestones]);

  const allocatedStroops = useMemo(() => milestoneStroops.reduce((a, v) => (a === null || v === null ? null : a + v), 0), [milestoneStroops]);
  const remainingStroops = (totalStroops !== null && allocatedStroops !== null) ? (totalStroops - allocatedStroops) : null;

  const hasBlockingPendingFunding = !!pendingRecord && ["submitted", "confirmation_unknown", "funded_but_unassigned", "funded_job_id_unknown", "funded_unassigned_open"].includes(pendingRecord.stage);

  const validationError = () => {
    if (!title.trim()) return "Project title is required.";
    if (!description.trim()) return "Description is required.";
    if (!budget || Number(budget) <= 0) return "Budget must be greater than zero.";
    if (!/^\d+(\.\d{1,7})?$/.test(String(budget).trim())) return "Budget must have at most 7 decimal places.";
    if (!isValidAddr(arbiter)) return "Enter a valid arbitrator Stellar address (G...).";
    if (arbiter.trim() === String(walletAddress || "")) return "Client cannot act as arbitrator.";
    if (selectedFreelancer.trim() && !isValidAddr(selectedFreelancer)) return "Selected freelancer address is invalid.";
    if (selectedFreelancer.trim() && selectedFreelancer.trim() === String(walletAddress || "")) return "Client cannot purchase/assign their own gig.";
    if (selectedFreelancer.trim() && selectedFreelancer.trim() === arbiter.trim()) return "Selected freelancer cannot be the arbitrator.";
    if (milestones.length < 1 || milestones.length > MAX_MILESTONES) return "Provide 1 to 10 milestones.";
    for (const m of milestones) {
      if (m.amount === "" || Number(m.amount) <= 0) return "All milestone amounts must be greater than zero.";
      if (!/^\d+(\.\d{1,7})?$/.test(String(m.amount).trim())) return "Milestone amounts must have at most 7 decimal places.";
    }
    if (totalStroops === null || allocatedStroops === null) return "Invalid budget or milestone amounts.";
    if (allocatedStroops !== totalStroops) return "Milestone total must exactly equal the budget.";
    if (!policyAccepted) return "You must accept the 7-day dispute timeout policy.";
    if (!confirmChecked) return "Please confirm the escrow funding details before signing.";
    return "";
  };

  const setMilestoneAmount = (i, value) => {
    const next = [...milestones];
    next[i] = { amount: value };
    setMilestones(next);
  };

  const addMilestone = () => { if (milestones.length < MAX_MILESTONES) setMilestones([...milestones, { amount: "" }]); };
  const removeMilestone = (i) => { if (milestones.length > 1) setMilestones(milestones.filter((_, idx) => idx !== i)); };

  const splitEqually = () => {
    if (!totalStroops || totalStroops <= 0) { setLocalError("Enter a valid budget before splitting."); return; }
    const count = milestones.length || 1;
    const parts = splitStroopsEqual(totalStroops, count);
    setMilestones(parts.map((p) => ({ amount: stroopsToXlmString(p) })));
    setLocalError("");
  };

  const clearRecovery = (force = false) => {
    if (!force && (pendingRecord?.metadataSyncPending || ["submitted","confirmation_unknown","funded_but_unassigned","funded_job_id_unknown","funded_unassigned_open"].includes(pendingRecord?.stage))) {
      setLocalError("Cannot dismiss an unresolved funding/metadata record. Resolve it (check status / retry metadata sync / retry assignment / cancel) to avoid duplicate deposits.");
      return;
    }
    clearPendingEscrow(pendingKeyCtx);
    setPendingRecord(null);
    setFundedJobId(null);
    setMetadataSyncPending(false);
  };

  const resetForm = () => {
    setTitle(""); setDescription(""); setBudget(""); setArbiter(""); setSelectedFreelancer("");
    setMilestones([{ amount: "" }]); setPolicyAccepted(false); setConfirmChecked(false);
    setSelectedPackage(null); setLocalError(""); setFundedJobId(null);
    clearRecovery();
  };

  const doAssign = async (jobId, freelancer) => {
    setAssignPending(true);
    try {
      await handleAssignFreelancer(jobId, freelancer);
      showStatus?.(`Job #${jobId} funded and assigned on-chain to ${freelancer.slice(0, 6)}...${freelancer.slice(-4)}. Freelancer must accept.`, "success");
      clearRecovery();
      resetForm();
      onJobPosted?.();
      setActiveTab("options");
    } catch (e) {
      setFundedJobId(jobId);
      const rec = {
        network: NETWORK, contractId: ESCROW_CONTRACT_ID || "unconfigured", wallet: walletAddress || "",
        stage: "funded_but_unassigned", fundedJobId: Number(jobId), fundingHash: pendingRecord?.fundingHash || null,
        selectedFreelancer: freelancer, title, description, budget, arbiter, milestones: milestones.map((m) => m.amount), selectedPackage,
      };
      savePendingEscrow(rec); setPendingRecord(rec);
      setLocalError(`Escrow funded (Job #${jobId}) but assignment failed: ${e?.message || "Unknown error"}. You can retry assignment without redeposit, or cancel the open job if eligible.`);
    } finally {
      setAssignPending(false);
    }
  };

  const attemptMetadataSync = async (rec) => {
    try {
      if (!rec?.fundedJobId || !rec?.gigPurchaseSnapshot) return { ok: true, skipped: true };
      const snapshot = buildOrderSnapshot({
        network: rec.network,
        contractId: rec.contractId,
        jobId: rec.fundedJobId,
        txHash: rec.fundingHash || "unknown",
        clientWallet: rec.wallet,
        freelancerWallet: rec.selectedFreelancer || rec.gigPurchaseSnapshot?.sellerWallet,
        gigId: rec.gigPurchaseSnapshot.gigId,
        gigVersion: rec.gigPurchaseSnapshot.gigVersion,
        packageKey: rec.gigPurchaseSnapshot.packageKey,
        title: rec.gigPurchaseSnapshot.title,
        description: rec.gigPurchaseSnapshot.packageDescription || rec.description || "",
        priceStroops: rec.gigPurchaseSnapshot.priceStroops,
        deliveryDays: rec.gigPurchaseSnapshot.deliveryDays,
        revisions: rec.gigPurchaseSnapshot.revisions,
        includedServices: rec.gigPurchaseSnapshot.features || [],
        milestoneAmounts: rec.milestones || [],
        arbitrator: rec.arbiter,
        acceptedDisputePolicyVersion: "v1-timeout-7d-5050",
        purchaseIntentId: rec.purchaseIntentId || null,
        isGigPurchase: true,
      });
      await persistOrderSnapshot(snapshot);
      const next = { ...rec, orderSnapshot: snapshot, metadataSyncPending: false };
      savePendingEscrow(next); setPendingRecord(next); setMetadataSyncPending(false);
      return { ok: true };
    } catch (e) {
      const next = { ...rec, metadataSyncPending: true, metadataSyncError: e?.message || "Metadata sync failed" };
      savePendingEscrow(next); setPendingRecord(next); setMetadataSyncPending(true);
      setLocalError(`Funding confirmed but order metadata synchronization is pending: ${e?.message || "unknown error"}. Do not redeposit. Retry metadata sync.`);
      return { ok: false, error: e };
    }
  };

  const retryMetadataSync = async () => {
    if (!pendingRecord) return;
    setStatusCheckPending(true);
    try { await attemptMetadataSync(pendingRecord); }
    finally { setStatusCheckPending(false); }
  };

  const handleCustomSubmit = async () => {
    setLocalError("");
    if (submittingRef.current || submitting) return;
    if (hasBlockingPendingFunding) {
      setLocalError("A previous funding attempt exists for this wallet/contract. Do not redeposit. Use recovery actions below (check status / retry assignment / cancel).");
      return;
    }
    const err = validationError();
    if (err) { setLocalError(err); return; }
    if (!connectedWallet) { setLocalError("Connect a wallet before funding escrow."); return; }

    // Cross-tab/concurrent guard (best-effort). Does not claim exactly-once funding.
    const latestPending = loadPendingEscrow(pendingKeyCtx);
    if (latestPending && ["submitted", "confirmation_unknown", "funded_but_unassigned", "funded_job_id_unknown", "funded_unassigned_open"].includes(latestPending.stage)) {
      setPendingRecord(latestPending);
      setLocalError("A previous funding attempt exists for this wallet/contract. Do not redeposit. Use recovery actions below.");
      return;
    }
    const submitLock = acquireEscrowSubmitLock(pendingKeyCtx, 90000);
    if (!submitLock.ok) {
      setLocalError("Another escrow funding submission appears to be in progress in this browser. Please wait and check status before retrying.");
      return;
    }
    const submitLockTs = submitLock.ts;
    submittingRef.current = true;
    setSubmitting(true);

    // Preflight: verify spendable XLM covers escrow amount + reserve/fees (read-only Horizon, integer stroops).
    try {
      const horizon = new StellarSdk.Horizon.Server(HORIZON_URL || "https://horizon-testnet.stellar.org");
      const account = await horizon.loadAccount(connectedWallet);
      const availableStroops = getNativeAvailableStroops(account);
      const requiredStroops = parseXlmToStroops(budget);
      if (requiredStroops === null || requiredStroops <= 0n) {
        setLocalError("Invalid escrow amount.");
        releaseEscrowSubmitLock(pendingKeyCtx, submitLockTs); submittingRef.current = false; setSubmitting(false); return;
      }
      if (availableStroops === null) {
        setLocalError("Could not determine your XLM balance from Horizon. Please try again.");
        releaseEscrowSubmitLock(pendingKeyCtx, submitLockTs); submittingRef.current = false; setSubmitting(false); return;
      }
      if (availableStroops < requiredStroops) {
        setLocalError(`Insufficient spendable XLM balance. Spendable (after reserve/liabilities/fee buffer): ${stroopsToXlmString(availableStroops)} XLM. Required escrow: ${stroopsToXlmString(requiredStroops)} XLM.`);
        releaseEscrowSubmitLock(pendingKeyCtx, submitLockTs); submittingRef.current = false; setSubmitting(false); return;
      }
    } catch (balErr) {
      const msg = String(balErr?.message || balErr || "");
      if (msg.includes("Not Found") || balErr?.response?.status === 404) {
        setLocalError("Your wallet account is not activated on Stellar Testnet. Fund it with Friendbot before creating escrow.");
        releaseEscrowSubmitLock(pendingKeyCtx, submitLockTs); submittingRef.current = false; setSubmitting(false); return;
      }
      // Horizon unavailable: fail closed for this preflight (do not fabricate balance/success).
      setLocalError("Could not verify your XLM balance because Horizon is unavailable. Please try again later. No funds were sent.");
      releaseEscrowSubmitLock(pendingKeyCtx, submitLockTs); submittingRef.current = false; setSubmitting(false); return;
    }
    const freelancer = selectedFreelancer.trim();
    const ms = milestones.map((m) => Number(m.amount));
    if (gigPurchase) {
      try {
        const latest = await getGigById(gigPurchase.gigId);
        const latestSnap = snapshotGigPackage(latest, gigPurchase.packageKey);
        const same = latest && String(latestSnap.sellerWallet) === String(gigPurchase.sellerWallet)
          && String(latestSnap.priceStroops) === String(gigPurchase.priceStroops)
          && Number(latestSnap.gigVersion) === Number(gigPurchase.gigVersion)
          && String(latestSnap.packageKey) === String(gigPurchase.packageKey)
          && String(latestSnap.title) === String(gigPurchase.title);
        if (!same) { setLocalError("This gig/package changed, was paused, or is no longer available. Please review the latest gig details before funding."); releaseEscrowSubmitLock(pendingKeyCtx, submitLockTs); submittingRef.current = false; setSubmitting(false); return; }
        if (String(freelancer) !== String(gigPurchase.sellerWallet)) { setLocalError("Seller wallet cannot be changed for a gig purchase."); releaseEscrowSubmitLock(pendingKeyCtx, submitLockTs); submittingRef.current = false; setSubmitting(false); return; }
        if (String(budget) !== String(gigPurchase.priceXlm)) { setLocalError("Package price cannot be changed for a gig purchase."); releaseEscrowSubmitLock(pendingKeyCtx, submitLockTs); submittingRef.current = false; setSubmitting(false); return; }
      } catch (e) {
        setLocalError(e?.message || "Failed to validate gig before funding. Please review the gig and try again.");
        releaseEscrowSubmitLock(pendingKeyCtx, submitLockTs); submittingRef.current = false; setSubmitting(false); return;
      }
    }
    let purchaseIntentId = null;
    if (gigPurchase) {
      try {
        const intentRes = await createPurchaseIntent({
          network: NETWORK,
          contractId: ESCROW_CONTRACT_ID || "unconfigured",
          gigId: gigPurchase.gigId,
          packageKey: gigPurchase.packageKey,
          gigVersion: gigPurchase.gigVersion,
          arbitrator: arbiter.trim(),
          milestoneAmounts: ms,
          acceptedDisputePolicyVersion: "v1-timeout-7d-5050",
        });
        purchaseIntentId = intentRes?.intent?.id || null;
        if (!purchaseIntentId) throw new Error("Purchase intent was not created.");
      } catch (e) {
        setLocalError(e?.message || "Failed to create trusted purchase intent. Funding was not started.");
        releaseEscrowSubmitLock(pendingKeyCtx, submitLockTs); submittingRef.current = false; setSubmitting(false); return;
      }
    }
    const baseRecord = {
      network: NETWORK, contractId: ESCROW_CONTRACT_ID || "unconfigured", wallet: walletAddress || "",
      stage: "signing", selectedFreelancer: freelancer || null, title, description, budget, arbiter: arbiter.trim(),
      milestones: ms, selectedPackage, fundingHash: null, fundedJobId: null,
      gigPurchaseSnapshot: gigPurchase || null,
      purchaseIntentId,
    };
    savePendingEscrow(baseRecord); setPendingRecord(baseRecord);
    try {
      const res = await handlePostJob(title, description, ms, "XLM", {
        arbiter: arbiter.trim(),
        onSubmitted: ({ hash }) => {
          const rec = { ...baseRecord, stage: "submitted", fundingHash: hash || null };
          savePendingEscrow(rec); setPendingRecord(rec);
        },
      });
      if (res?.success) {
        const jobId = res.jobId;
        if (freelancer) {
          if (jobId === null || jobId === undefined || Number.isNaN(Number(jobId))) {
            const rec = { ...baseRecord, stage: "funded_job_id_unknown", fundingHash: res.hash || pendingRecord?.fundingHash || null, fundedJobId: null };
            savePendingEscrow(rec); setPendingRecord(rec); setFundedJobId(null);
            setLocalError("Escrow funded but the confirmed job ID could not be read from the transaction. Do not redeposit. Refresh jobs and assign the funded job manually from My Jobs when the ID is visible.");
            return;
          }
          const rec = { ...baseRecord, stage: "funded_but_unassigned", fundingHash: res.hash || null, fundedJobId: Number(jobId) };
          savePendingEscrow(rec); setPendingRecord(rec); setFundedJobId(Number(jobId));
          await attemptMetadataSync(rec);
          await doAssign(Number(jobId), freelancer);
          return;
        }
        const fundedRec = { ...baseRecord, stage: "funded_unassigned_open", fundingHash: res.hash || null, fundedJobId: jobId ?? null };
        savePendingEscrow(fundedRec); setPendingRecord(fundedRec);
        const meta = await attemptMetadataSync(fundedRec);
        if (!meta.ok) {
          setFundedJobId(jobId ?? null);
          return; // keep funded state; do not reset/redeposit
        }
        clearRecovery();
        resetForm();
        onJobPosted?.();
        setActiveTab("options");
      }
    } catch (e) {
      const code = e?.code;
      const hash = e?.hash || pendingRecord?.fundingHash || null;
      if (code === "TX_CONFIRMATION_TIMEOUT" || (hash && /timed out/i.test(String(e?.message || "")))) {
        const rec = { ...baseRecord, stage: "confirmation_unknown", fundingHash: hash, fundedJobId: null };
        savePendingEscrow(rec); setPendingRecord(rec);
        setLocalError(`Funding transaction submitted but confirmation is unknown. Do NOT redeposit. Tx hash: ${hash || "unknown"}. Use "Check Status" to reconcile.`);
      } else {
        // if we never got a submitted hash, clear the local pending record (no on-chain submission evidence)
        if (!hash) { clearRecovery(); }
        else {
          const rec = { ...baseRecord, stage: "confirmation_unknown", fundingHash: hash, fundedJobId: null };
          savePendingEscrow(rec); setPendingRecord(rec);
        }
        setLocalError(e?.message || "Escrow funding failed.");
      }
    } finally {
      releaseEscrowSubmitLock(pendingKeyCtx, submitLockTs);
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handlePackageSelect = (pkg) => {
    setSelectedPackage(pkg);
    setTitle(pkg.title);
    setDescription(`Package: ${pkg.tier}. ${pkg.description}\nIncludes: ${pkg.features.join(", ")}\nDelivery: ${pkg.delivery} days\nRevisions: ${pkg.revisions}`);
    setBudget(String(pkg.price));
    setMilestones([{ amount: String(pkg.price) }]);
    setSelectedFreelancer("");
    setPolicyAccepted(false);
    setConfirmChecked(false);
    setLocalError("");
    setActiveTab("custom");
  };

  const checkFundingStatus = async () => {
    const hash = pendingRecord?.fundingHash;
    if (!hash) { setLocalError("No funding transaction hash is stored for this pending attempt."); return; }
    setStatusCheckPending(true);
    setLocalError("");
    try {
      const tx = await SOROBAN_SERVER.getTransaction(hash);
      if (tx.status === "SUCCESS") {
        // Reliable recovery only: decode post_job return value from confirmed tx when available.
        let recoveredJobId = pendingRecord?.fundedJobId != null ? Number(pendingRecord.fundedJobId) : null;
        if (recoveredJobId === null || Number.isNaN(recoveredJobId)) {
          let networkPassphrase = null;
          try {
            const net = await SOROBAN_SERVER.getNetwork();
            networkPassphrase = net?.networkPassphrase || net?.passphrase || null;
          } catch {
            networkPassphrase = null;
          }
          const expectedNetworkPassphrase = (process.env.REACT_APP_NETWORK_PASSPHRASE || (NETWORK === 'TESTNET' ? 'Test SDF Network ; September 2015' : ''));
          const decoded = extractPostJobJobId(tx, {
            expectedContractId: ESCROW_CONTRACT_ID,
            expectedWallet: walletAddress || pendingRecord?.wallet,
            expectedNetwork: NETWORK,
            network: NETWORK,
            expectedNetworkPassphrase,
            networkPassphrase,
          });
          if (decoded !== null) recoveredJobId = decoded;
        }
        const rec = { ...(pendingRecord || {}), stage: (recoveredJobId != null ? "funded_but_unassigned" : "funded_job_id_unknown"), fundingHash: hash, fundedJobId: recoveredJobId };
        savePendingEscrow(rec); setPendingRecord(rec);
        if (recoveredJobId != null) setFundedJobId(Number(recoveredJobId));
        setLocalError(recoveredJobId != null
          ? `Funding transaction confirmed (Job #${recoveredJobId}). Job ID recovered from confirmed transaction. You can retry assignment without redeposit.`
          : "Funding transaction confirmed on-chain, but job ID could not be proven from the transaction response. Do NOT redeposit. Refresh My Jobs and assign/cancel the confirmed funded job by its ID.");
      } else if (tx.status === "FAILED") {
        clearRecovery();
        setLocalError(`Funding transaction failed on-chain (hash: ${hash}). You may start a new escrow funding attempt.`);
      } else {
        const rec = { ...(pendingRecord || {}), stage: "confirmation_unknown", fundingHash: hash };
        savePendingEscrow(rec); setPendingRecord(rec);
        setLocalError(`Transaction still pending/unknown (${tx.status || "NOT_FOUND"}). Do not redeposit. Check again later.`);
      }
    } catch (e) {
      setLocalError(`Could not check transaction status: ${e?.message || "unknown error"}. Do not redeposit.`);
    } finally {
      setStatusCheckPending(false);
    }
  };

  const cancelRecoveredFunding = async () => {
    const jobId = fundedJobId ?? pendingRecord?.fundedJobId;
    if (jobId === null || jobId === undefined || Number.isNaN(Number(jobId))) {
      setLocalError("No confirmed funded job ID available to cancel. Refresh My Jobs and cancel the funded open job there if eligible.");
      return;
    }
    setAssignPending(true);
    setLocalError("");
    try {
      await handleCancelJob(Number(jobId));
      clearRecovery();
      resetForm();
      onJobPosted?.();
    } catch (e) {
      setLocalError(`Cancellation failed: ${e?.message || "unknown error"}. If the job is not eligible, resolve it from My Jobs.`);
    } finally {
      setAssignPending(false);
    }
  };

  const retryAssign = async () => {
    setLocalError("");
    const freelancer = selectedFreelancer.trim();
    if (!freelancer) { setLocalError("Enter the freelancer wallet to retry assignment."); return; }
    if (!isValidAddr(freelancer)) { setLocalError("Selected freelancer address is invalid."); return; }
    const jobId = fundedJobId ?? pendingRecord?.fundedJobId;
    if (jobId === null || jobId === undefined || Number.isNaN(Number(jobId))) { setLocalError("No funded job ID available for retry."); return; }
    await doAssign(Number(jobId), freelancer);
  };

  const review = (
    <div style={{ marginTop: 16, padding: 16, borderRadius: 12, background: "#F5F7F6", border: "1px solid rgba(99,102,241,0.2)" }}>
      <div style={{ fontWeight: 700, marginBottom: 8, color: "#087F5B" }}>Escrow Funding Review</div>
      <div style={{ fontSize: "0.82rem", color: "#203C42", lineHeight: 1.8 }}>
        <div><strong>Project:</strong> {title || "—"}</div>
        {selectedPackage && <div><strong>Package:</strong> {selectedPackage.tier} ({selectedPackage.delivery} days, {selectedPackage.revisions} revisions)</div>}
        {gigPurchase && <div><strong>Gig purchase:</strong> {gigPurchase.gigId} / {gigPurchase.packageKey} / v{gigPurchase.gigVersion} (seller locked)</div>}
        <div><strong>Client wallet:</strong> {walletAddress || "Not connected"}</div>
        <div><strong>Selected freelancer:</strong> {selectedFreelancer.trim() || "None (open job; assign later)"}</div>
        <div><strong>Arbitrator:</strong> {arbiter.trim() || "—"}</div>
        <div><strong>Total escrow deposit:</strong> {budget || "0"} XLM</div>
        <div><strong>Milestones:</strong> {milestones.map((m, i) => `#${i + 1}: ${m.amount || "0"} XLM`).join(" | ")}</div>
        <div><strong>Token/Network:</strong> XLM / Stellar Testnet (Soroban)</div>
        <div><strong>Funding effect:</strong> Signing will transfer tokens from your wallet into the Soroban escrow contract.</div>
        <div style={{ marginTop: 8, color: "#925600" }}><strong>7-day dispute timeout (MVP):</strong> before timeout only arbitrator resolves. After 7 days, if current milestone not submitted, remaining escrow refunds client. If submitted, only disputed milestone is split 50/50 (odd smallest unit to client), future unsubmitted milestones refund client, previously released funds preserved.</div>
      </div>
      <label style={{ display: "flex", gap: 8, marginTop: 12, fontSize: "0.82rem", color: "#071F29" }}>
        <input type="checkbox" checked={policyAccepted} onChange={(e) => setPolicyAccepted(e.target.checked)} />
        <span>I understand and accept the escrow milestone and 7-day dispute timeout policy.</span>
      </label>
      <label style={{ display: "flex", gap: 8, marginTop: 8, fontSize: "0.82rem", color: "#071F29" }}>
        <input type="checkbox" checked={confirmChecked} onChange={(e) => setConfirmChecked(e.target.checked)} />
        <span>I reviewed the funding details and authorize the on-chain escrow deposit.</span>
      </label>
    </div>
  );

  return (
    <div className="escrow-page-container">
      <AnimatePresence>
        {status && (
          <motion.div initial={{ opacity: 0, y: -20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -20 }} className={`status-banner ${statusType}`}>
            {status}
          </motion.div>
        )}
      </AnimatePresence>

      <div className="escrow-page-header">
        {activeTab !== "options" && (
          <button className="back-btn" onClick={() => setActiveTab("options")}><ArrowLeft size={18} /> Back</button>
        )}
        <h1 className="escrow-title">Secure Jobs & Gigs</h1>
        <p className="escrow-subtitle">Lock XLM in decentralized escrow for 100% protection</p>
      </div>

      <div className="escrow-content">
        <AnimatePresence mode="wait">
          {activeTab === "options" && (
            <motion.div key="options" initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }} className="options-grid-container">
              <div className="option-card" onClick={() => { setSelectedPackage(null); setActiveTab("custom"); }}>
                <div className="option-icon-wrapper blue"><Briefcase size={32} /></div>
                <h3>Post a Custom Job</h3>
                <p>Describe your specific requirements and set your own budget.</p>
                <div className="option-meta">Set custom milestones</div>
                <button className="option-action-btn">Post Job <ChevronRight size={16} /></button>
              </div>
              <div className="option-card featured" onClick={() => setActiveTab("gig")}>
                <div className="featured-tag">Recommended</div>
                <div className="option-icon-wrapper purple"><Zap size={32} /></div>
                <h3>Order a Gig Package</h3>
                <p>Choose from pre-defined, high-quality service packages.</p>
                <div className="option-meta">3 Tiers: Basic to Premium</div>
                <button className="option-action-btn">View Packages <ChevronRight size={16} /></button>
              </div>
            </motion.div>
          )}

          {activeTab === "custom" && (
            <motion.div key="custom" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }} className="custom-job-form-container">
              <div className="form-card">
                <div className="form-header"><Shield size={20} /><span>{selectedPackage ? `Gig Package: ${selectedPackage.tier}` : "Custom Escrow Configuration"}</span></div>

                <div className="form-field">
                  <label>What do you need help with?</label>
                  <input placeholder="e.g. FullStack DApp with Soroban" value={title} onChange={(e) => setTitle(e.target.value)} />
                </div>

                <div className="form-field">
                  <label>Service Description</label>
                  <textarea placeholder="Provide a detailed list of requirements..." rows={5} value={description} onChange={(e) => setDescription(e.target.value)} />
                </div>

                <div className="form-row">
                  <div className="form-field">
                    <label>Total Budget (XLM)</label>
                    <div className="input-with-icon">
                      <input type="number" min="0" step="0.0000001" placeholder="500" value={budget} onChange={(e) => { if (!gigPurchase) setBudget(e.target.value); }} disabled={!!gigPurchase} />
                      <span>XLM</span>
                    </div>
                    {gigPurchase && <p style={{ marginTop: 8, fontSize: "0.78rem", color: "#925600" }}>Package price is locked for this gig purchase.</p>}
                  </div>
                </div>

                <div className="form-field">
                  <label>Milestones (1-10)</label>
                  {milestones.map((m, i) => (
                    <div key={i} style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 8, marginBottom: 8 }}>
                      <input type="number" min="0" step="0.0000001" placeholder={`Milestone ${i + 1} amount (XLM)`} value={m.amount} onChange={(e) => setMilestoneAmount(i, e.target.value)} />
                      {milestones.length > 1 && <button type="button" onClick={() => removeMilestone(i)} style={{ padding: "10px 12px", borderRadius: 8, border: "1px solid rgba(239,68,68,0.3)", background: "#FEF2F2", color: "#B42318", cursor: "pointer" }}><Trash2 size={14} /></button>}
                    </div>
                  ))}
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    {milestones.length < MAX_MILESTONES && <button type="button" onClick={addMilestone} style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid rgba(99,102,241,0.3)", background: "#DDF5E9", color: "#087F5B", cursor: "pointer" }}><Plus size={13} style={{ verticalAlign: "middle" }} /> Add milestone</button>}
                    <button type="button" onClick={splitEqually} style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid rgba(16,185,129,0.3)", background: "#ECFDF5", color: "#087F5B", cursor: "pointer" }}>Split equally</button>
                    <div style={{ marginLeft: "auto", fontSize: "0.8rem", color: remainingStroops === 0 ? "#86efac" : "#fca5a5" }}>
                      Allocated: {allocatedStroops !== null ? stroopsToXlmString(allocatedStroops) : "—"} / {totalStroops !== null ? stroopsToXlmString(totalStroops) : "—"} XLM
                      {remainingStroops !== null && <span> (Remaining: {stroopsToXlmString(remainingStroops)} XLM)</span>}
                    </div>
                  </div>
                </div>

                <div className="form-field">
                  <label>Arbitrator Address (required)</label>
                  <input placeholder="G... arbitrator wallet" value={arbiter} onChange={(e) => setArbiter(e.target.value.trim())} />
                  {arbiter.trim() && !isValidAddr(arbiter) && <p style={{ marginTop: 8, fontSize: "0.8rem", color: "#B42318" }}>Enter a valid Stellar public key (starts with G, 56 characters).</p>}
                  {arbiter.trim() && isValidAddr(arbiter) && walletAddress && arbiter.trim() === String(walletAddress) && <p style={{ marginTop: 8, fontSize: "0.8rem", color: "#B42318" }}>Please enter a different Stellar wallet address for the arbitrator.</p>}
                  {arbiter.trim() && isValidAddr(arbiter) && selectedFreelancer.trim() && arbiter.trim() === selectedFreelancer.trim() && <p style={{ marginTop: 8, fontSize: "0.8rem", color: "#B42318" }}>Please enter a different Stellar wallet address for the arbitrator.</p>}
                  <p style={{ marginTop: 8, fontSize: "0.78rem", color: "#52676D" }}>
                    The arbitrator resolves disputes on-chain. They cannot be the client or the selected freelancer.
                  </p>
                </div>

                <div className="form-field">
                  <label>Selected Freelancer Wallet (optional for custom job; required to assign after gig funding)</label>
                  <input placeholder="G... freelancer wallet (leave empty for open job)" value={selectedFreelancer} onChange={(e) => { if (!gigPurchase) setSelectedFreelancer(e.target.value.trim()); }} disabled={!!gigPurchase} />
                  <p style={{ marginTop: 8, fontSize: "0.78rem", color: "#52676D" }}>
                    If provided, the app will fund escrow first, then request a separate on-chain assignment transaction. Funding and assignment are not atomic.
                  </p>
                </div>

                {review}

                {pendingRecord && hasBlockingPendingFunding && (
                  <div style={{ marginTop: 12, padding: 12, borderRadius: 10, background: "rgba(245,158,11,0.08)", border: "1px solid rgba(245,158,11,0.25)", color: "#925600", fontSize: "0.82rem" }}>
                    <div style={{ fontWeight: 700, marginBottom: 6 }}>Pending escrow recovery (no redeposit)</div>
                    <div>Stage: {pendingRecord.stage}</div>
                    {pendingRecord.fundingHash && <div>Funding tx: {pendingRecord.fundingHash}</div>}
                    {metadataSyncPending && <div style={{ color: "#fbbf24" }}>Order metadata sync pending (trusted backend required).</div>}
                    {(fundedJobId !== null || pendingRecord.fundedJobId != null) && <div>Funded job ID: {fundedJobId ?? pendingRecord.fundedJobId}</div>}
                    <div style={{ marginTop: 8, display: "flex", gap: 8, flexWrap: "wrap" }}>
                      {pendingRecord.fundingHash && <button type="button" onClick={checkFundingStatus} disabled={statusCheckPending} style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid rgba(245,158,11,0.4)", background: "transparent", color: "#925600", cursor: "pointer" }}>{statusCheckPending ? "Checking..." : "Check Status"}</button>}
                      {(fundedJobId !== null || pendingRecord.fundedJobId != null) && <button type="button" onClick={retryAssign} disabled={assignPending} style={{ padding: "8px 12px", borderRadius: 8, border: "none", background: "#f59e0b", color: "#111827", fontWeight: 700, cursor: assignPending ? "not-allowed" : "pointer" }}>{assignPending ? "Assigning..." : "Retry Assignment (No Redeposit)"}</button>}
                      {(fundedJobId !== null || pendingRecord.fundedJobId != null) && <button type="button" onClick={cancelRecoveredFunding} disabled={assignPending} style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid rgba(239,68,68,0.35)", background: "transparent", color: "#B42318", cursor: "pointer" }}>Cancel funded job</button>}
                      {pendingRecord?.metadataSyncPending && <button type="button" onClick={retryMetadataSync} disabled={statusCheckPending} style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid rgba(245,158,11,0.4)", background: "transparent", color: "#925600", cursor: "pointer" }}>{statusCheckPending ? "Syncing..." : "Retry Metadata Sync"}</button>}
                      <button type="button" onClick={() => clearRecovery(false)} style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid #CBDAD4", background: "transparent", color: "#071F29", cursor: "pointer" }}>Dismiss local record</button>
                    </div>
                    <div style={{ marginTop: 8, color: "#203C42" }}>Local recovery metadata is untrusted; on-chain state is authoritative. Never redeposit for the same funded attempt.</div>
                  </div>
                )}

                {localError && (
                  <div style={{ marginTop: 12, padding: 12, borderRadius: 10, background: "rgba(239,68,68,0.08)", border: "1px solid rgba(239,68,68,0.2)", color: "#B42318", fontSize: "0.82rem" }}>
                    <AlertCircle size={14} style={{ verticalAlign: "middle" }} /> {localError}
                  </div>
                )}

                {fundedJobId !== null && !pendingRecord && (
                  <div style={{ marginTop: 12, padding: 12, borderRadius: 10, background: "rgba(245,158,11,0.08)", border: "1px solid rgba(245,158,11,0.2)", color: "#925600", fontSize: "0.82rem" }}>
                    Funded but unassigned job detected (Job #{fundedJobId}). You can retry assignment without redeposit.
                    <div style={{ marginTop: 8 }}>
                      <button type="button" onClick={retryAssign} disabled={assignPending} style={{ padding: "8px 12px", borderRadius: 8, border: "none", background: "#f59e0b", color: "#111827", fontWeight: 700, cursor: assignPending ? "not-allowed" : "pointer" }}>
                        {assignPending ? "Assigning..." : "Retry Assignment (No Redeposit)"}
                      </button>
                    </div>
                  </div>
                )}

                <button className={`submit-job-btn ${loading || assignPending || submitting || hasBlockingPendingFunding ? 'loading' : ''}`} onClick={handleCustomSubmit} disabled={loading || assignPending || submitting || hasBlockingPendingFunding}>
                  {loading || submitting ? "Signing / Confirming..." : assignPending ? "Assigning..." : hasBlockingPendingFunding ? "Funding blocked (resolve pending attempt)" : "Create & Fund Escrow"}
                </button>
              </div>
            </motion.div>
          )}

          {activeTab === "gig" && (
            <motion.div key="gig" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }}>
              <div style={{ marginBottom: '32px' }}>
                <h2 style={{ color: '#071F29', fontSize: '1.5rem', marginBottom: '8px' }}>Demo Service Packages</h2>
                <p style={{ color: 'rgba(255,255,255,0.5)' }}>Demo templates only (not real freelancer listings). Selecting a package pre-fills escrow details; you must provide a real freelancer wallet, review arbitrator/milestones/policy, and fund on-chain before any assignment. For real freelancer-owned gigs, use Explore Markets / Gig Details.</p>
              </div>
              <GigPackages onSelect={handlePackageSelect} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
