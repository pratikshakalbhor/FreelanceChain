/* global BigInt */
import { useState, useEffect, useCallback } from "react";
import * as StellarSdk from "@stellar/stellar-sdk";
import { useWallet } from "../WalletContext";
import { signTransaction } from "../walletService";
import {
  NETWORK, NETWORK_PASSPHRASE,
  ESCROW_CONTRACT_ID,
  ESCROW_CONTRACT_CONFIGURED,
  SUPPORTED_TOKENS, SOROBAN_SERVER,
} from "../constants";
import { storeNotification } from "../utils/notificationService";
import { recordActivity } from "../utils/activityService";
import { readIndexedJobs, indexJobs } from "../utils/dataIndexer";
import { sorobanQueue, PRIORITY } from "../utils/requestQueue";
import { cacheManager } from "../utils/cacheManager";
import { perfMonitor } from "../utils/performanceMonitor";

const JOBS_CACHE_TTL = 3 * 60 * 1000; // 3 minutes
const JOBS_PAGE_SIZE = 10; // Paginated loading
const jobsCacheKey = (contractId) => `escrow/jobs/${NETWORK}/${contractId || "unconfigured"}`;

export const ESCROW_ERROR_MESSAGES = {
  1: "Contract is already initialized.",
  2: "Contract is not initialized.",
  3: "Unauthorized wallet for this action.",
  4: "Invalid amount. Amounts must be greater than zero.",
  5: "Invalid milestones. Provide 1-10 milestones with valid amounts.",
  6: "Selected token is not allowed by the contract.",
  7: "Job not found.",
  8: "This action is not valid for the current job state.",
  9: "Invalid milestone index.",
  10: "This milestone has already been released.",
  11: "Milestone has not been submitted yet.",
  12: "A freelancer is already assigned.",
  13: "Client cannot hire themselves.",
  14: "A dispute is active. Normal actions are frozen until resolution.",
  15: "No active dispute for this job.",
  16: "Invalid settlement amounts.",
  17: "Dispute timeout has not been reached yet.",
  18: "No funds available to refund.",
  19: "Input is too long.",
  20: "Amount calculation overflow.",
};

export function mapEscrowError(error) {
  const msg = String(error?.message || error || "Unknown error");
  const contractMatch = msg.match(/Error\(Contract,\s*#(\d+)\)/) || msg.match(/#(\d+)/);
  if (contractMatch) {
    const code = Number(contractMatch[1]);
    if (ESCROW_ERROR_MESSAGES[code]) return `${ESCROW_ERROR_MESSAGES[code]} (Contract error #${code})`;
  }
  if (msg.includes("trustline entry is missing")) return "Trustline missing for selected token. Add the token trustline before continuing.";
  if (msg.toLowerCase().includes("insufficient")) return "Insufficient balance for this transaction.";
  if (msg.toLowerCase().includes("cancel") || msg.toLowerCase().includes("rejected")) return "Transaction was cancelled in wallet.";
  if (msg.toLowerCase().includes("timeout")) return msg;
  return msg;
}

const normalizeStatus = (status) => {
  if (Array.isArray(status)) return status[0];
  return status;
};

export const getStatusKey = (status) => {
  const s = normalizeStatus(status);
  if (typeof s === "number") return s;
  if (typeof s === "string") return s;
  if (typeof s === "object" && s !== null) return Object.keys(s)[0];
  return 0;
};

const toI128 = (v) => StellarSdk.nativeToScVal(BigInt(v), { type: "i128" });
const toU32 = (v) => StellarSdk.nativeToScVal(Number(v), { type: "u32" });
const toStr = (v) => StellarSdk.nativeToScVal(String(v ?? ""), { type: "string" });
const toAddr = (v) => new StellarSdk.Address(v).toScVal();

export const stroopsToUnits = (stroops) => (Number(stroops) / 10_000_000);
export const unitsToStroops = (units) => {
  const n = Number(units);
  if (!Number.isFinite(n)) return NaN;
  return Math.round(n * 10_000_000);
};

const buildSignSubmit = async (txUnsigned, walletType, label, onStatus, onSubmitted) => {
  if (!walletType) {
    throw new Error("Wallet signing session is not available. Please reconnect your Freighter or xBull wallet, then try again.");
  }
  const isSoroban = txUnsigned.operations.some(op => op.type === "invokeHostFunction" || op.type === "invokeContractFunction");
  let assembled = txUnsigned;

  if (isSoroban) {
    onStatus(`Simulating ${label}...`, "info");
    let simulation;
    try {
      simulation = await sorobanQueue.enqueue(
        () => SOROBAN_SERVER.simulateTransaction(txUnsigned),
        { key: `sim:${label}:${Date.now()}`, priority: PRIORITY.URGENT }
      );
    } catch (e) {
      throw new Error(`${label} simulation failed: ${mapEscrowError(e)}`);
    }
    if (StellarSdk.rpc.Api.isSimulationError(simulation)) {
      throw new Error(`${label} simulation error: ${simulation.error}`);
    }
    try {
      assembled = StellarSdk.rpc.assembleTransaction(txUnsigned, simulation).build();
    } catch (e) {
      throw new Error(`${label} assembly failed: ${mapEscrowError(e)}`);
    }
  }

  onStatus(`Please sign ${label} in your wallet...`, "info");
  const signedXdr = await signTransaction(assembled.toXDR(), {
    walletType,
    network: NETWORK,
    networkPassphrase: NETWORK_PASSPHRASE,
  });

  if (!signedXdr) throw new Error(`${label}: signing cancelled.`);
  const signedTx = StellarSdk.TransactionBuilder.fromXDR(signedXdr, NETWORK_PASSPHRASE);

  if (isSoroban) {
    const response = await sorobanQueue.enqueue(
      () => SOROBAN_SERVER.sendTransaction(signedTx),
      { key: `send:${label}`, priority: PRIORITY.URGENT }
    );
    if (response.status === "ERROR") {
      throw new Error(`${label} error: ${JSON.stringify(response.errorResult ?? response)}`);
    }
    try { onSubmitted?.({ hash: response.hash, label }); } catch (_) {}
    onStatus(`Submitting ${label}... waiting for confirmation.`, "info");
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      const poll = await sorobanQueue.enqueue(
        () => SOROBAN_SERVER.getTransaction(response.hash),
        { key: `poll:${response.hash}:${i}`, priority: PRIORITY.URGENT }
      );
      if (poll.status === "SUCCESS") return { hash: response.hash, retval: poll.returnValue };
      if (poll.status === "FAILED") { const err = new Error(`${label} failed on-chain. Hash: ${response.hash}`); err.hash = response.hash; throw err; }
    }
    const timeoutErr = new Error(`${label} timed out. Hash: ${response.hash}`);
    timeoutErr.hash = response.hash;
    timeoutErr.code = "TX_CONFIRMATION_TIMEOUT";
    throw timeoutErr;
  } else {
    const HORIZON_URL = "https://horizon-testnet.stellar.org";
    const horizon = new StellarSdk.Horizon.Server(HORIZON_URL);
    onStatus(`Submitting ${label}...`, "info");
    const result = await horizon.submitTransaction(signedTx);
    return { hash: result.hash, retval: null };
  }
};

const isPlaceholderFreelancer = (job) => {
  if (!job) return true;
  const client = String(job.client || "");
  const freelancer = String(job.freelancer || "");
  return !freelancer || freelancer === client;
};

export const useEscrow = () => {
  const { walletAddress, walletType } = useWallet();
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState("");
  const [statusType, setStatusType] = useState("info");
  const [lastTxHash, setLastTxHash] = useState("");

  // Pagination state
  const [totalJobs, setTotalJobs] = useState(0);
  const [loadedCount, setLoadedCount] = useState(0);
  const [hasMore, setHasMore] = useState(false);

  const showStatus = useCallback((msg, type = "info") => {
    setStatus(msg);
    setStatusType(type);
    if (type === "success") setTimeout(() => setStatus(""), 8000);
  }, []);

  const fetchJobById = useCallback(async (id, walletAddr) => {
    const dummyAccount = new StellarSdk.Account(walletAddr, "0");
    const jobTx = new StellarSdk.TransactionBuilder(dummyAccount, {
      fee: "100", networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(StellarSdk.Operation.invokeContractFunction({
        contract: ESCROW_CONTRACT_ID, function: "get_job",
        args: [toU32(id)],
      }))
      .setTimeout(30).build();

    const jobSim = await sorobanQueue.enqueue(
      () => SOROBAN_SERVER.simulateTransaction(jobTx),
      { key: `get_job:${id}`, priority: PRIORITY.NORMAL }
    );

    if (jobSim?.result?.retval) {
      const job = StellarSdk.scValToNative(jobSim.result.retval);
      return { ...job, id };
    }
    return null;
  }, []);

  const loadJobs = useCallback(async (silent = false, page = null) => {
    if (!walletAddress) return;
    if (!ESCROW_CONTRACT_CONFIGURED) {
      setJobs([]);
      setTotalJobs(0);
      setLoadedCount(0);
      setHasMore(false);
      if (!silent) showStatus("Escrow contract not configured. Set REACT_APP_ESCROW_CONTRACT_ID to a deployed Phase 2.2 contract address before using on-chain actions.", "error");
      return;
    }
    const cacheKey = jobsCacheKey(ESCROW_CONTRACT_ID);
    const startTime = performance.now();
    if (!silent && page === null) {
      const cachedJobs = cacheManager.get(cacheKey);
      if (cachedJobs && cachedJobs.length > 0) setJobs(cachedJobs);
    }
    if (!silent) setLoading(true);
    try {
      const dummyAccount = new StellarSdk.Account(walletAddress, "0");
      const totalTx = new StellarSdk.TransactionBuilder(dummyAccount, {
        fee: "100", networkPassphrase: NETWORK_PASSPHRASE,
      })
        .addOperation(StellarSdk.Operation.invokeContractFunction({
          contract: ESCROW_CONTRACT_ID, function: "get_total", args: [],
        }))
        .setTimeout(30).build();

      const [firebaseCache, totalSim] = await Promise.all([
        page === null ? readIndexedJobs().catch(() => null) : Promise.resolve(null),
        sorobanQueue.enqueue(() => SOROBAN_SERVER.simulateTransaction(totalTx), { key: "get_total", priority: PRIORITY.HIGH })
      ]);

      if (firebaseCache && firebaseCache.jobs?.length > 0 && page === null) {
        setJobs(prev => prev.length === 0 ? firebaseCache.jobs : prev);
        setTotalJobs(firebaseCache.total);
      }

      if (!totalSim?.result?.retval) {
        if (!silent && jobs.length === 0) setJobs([]);
        return;
      }
      const total = Number(StellarSdk.scValToNative(totalSim.result.retval));
      setTotalJobs(total);
      if (!total) { if (!silent) setJobs([]); return; }

      const startId = page !== null ? (page * JOBS_PAGE_SIZE) + 1 : 1;
      const endId = page !== null ? Math.min(startId + JOBS_PAGE_SIZE - 1, total) : Math.min(JOBS_PAGE_SIZE, total);
      const idsToFetch = [];
      for (let i = startId; i <= endId; i++) idsToFetch.push(i);
      const newJobs = (await Promise.all(idsToFetch.map(id => fetchJobById(id, walletAddress).catch(() => null)))).filter(Boolean);

      if (page !== null && page > 0) {
        setJobs(prev => {
          const existingIds = new Set(prev.map(j => j.id));
          const unique = newJobs.filter(j => !existingIds.has(j.id));
          return [...prev, ...unique];
        });
      } else {
        setJobs(newJobs);
      }
      setLoadedCount(endId);
      setHasMore(endId < total);
      cacheManager.set(cacheKey, page !== null && page > 0 ? [...jobs, ...newJobs] : newJobs, JOBS_CACHE_TTL);
      indexJobs(walletAddress).catch(() => {});
      perfMonitor.trackApiCall("loadJobs_optimized", performance.now() - startTime, true);
    } catch (e) {
      console.error("loadJobs error:", e);
      perfMonitor.trackApiCall("loadJobs", performance.now() - startTime, false);
      showStatus(`Failed to load jobs: ${mapEscrowError(e)}`, "error");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [walletAddress, fetchJobById, jobs, showStatus]);

  const loadMoreJobs = useCallback(async () => {
    if (!hasMore || loading) return;
    const nextPage = Math.floor(loadedCount / JOBS_PAGE_SIZE);
    await loadJobs(false, nextPage);
  }, [hasMore, loading, loadedCount, loadJobs]);

  useEffect(() => { if (walletAddress) loadJobs(); }, [walletAddress]); // eslint-disable-line react-hooks/exhaustive-deps

  const invokeContract = async (fn, args, label) => {
    const account = await SOROBAN_SERVER.getAccount(walletAddress);
    const tx = new StellarSdk.TransactionBuilder(account, {
      fee: "1000000", networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(new StellarSdk.Contract(ESCROW_CONTRACT_ID).call(fn, ...args))
      .setTimeout(300).build();
    const res = await buildSignSubmit(tx, walletType, label, showStatus);
    setLastTxHash(res.hash);
    return res;
  };

  const ensureConnected = () => {
    if (!walletAddress) throw new Error("Connect a wallet first.");
    if (!walletType) throw new Error("Wallet signing session is not available. Please reconnect your wallet and try again.");
    if (!ESCROW_CONTRACT_CONFIGURED) {
      throw new Error("Escrow contract is not configured. Set REACT_APP_ESCROW_CONTRACT_ID to a deployed Phase 2.2 testnet contract address.");
    }
  };

  // New ABI: post_job(client, arbiter, token, title, description, milestone_amounts: Vec<i128>) -> u32
  const handlePostJob = async (title, description, amountOrMilestones, tokenSymbol = "XLM", options = {}) => {
    ensureConnected();
    if (!title?.trim()) throw new Error("Please enter a job title.");
    if (!description?.trim()) throw new Error("Please enter a description.");
    const token = SUPPORTED_TOKENS.find(t => t.symbol === tokenSymbol) || SUPPORTED_TOKENS[0];
    const arbiter = (options.arbiter || "").trim();
    if (!StellarSdk.StrKey.isValidEd25519PublicKey(arbiter)) {
      throw new Error("Please enter a valid arbitrator Stellar address (G...).");
    }
    if (arbiter === walletAddress) throw new Error("Arbitrator cannot be the client wallet.");

    // amountOrMilestones can be a number (total, single milestone) or array of unit amounts
    let milestoneUnits = [];
    if (Array.isArray(amountOrMilestones)) {
      milestoneUnits = amountOrMilestones.map(v => Number(v));
    } else if (Array.isArray(options.milestones) && options.milestones.length > 0) {
      milestoneUnits = options.milestones.map(v => Number(v));
    } else {
      milestoneUnits = [Number(amountOrMilestones)];
    }
    if (milestoneUnits.length < 1 || milestoneUnits.length > 10) throw new Error("Provide 1 to 10 milestones.");
    if (milestoneUnits.some(v => !Number.isFinite(v) || v <= 0)) throw new Error("Each milestone amount must be greater than zero.");

    const milestoneStroops = milestoneUnits.map(unitsToStroops);
    if (milestoneStroops.some(v => !Number.isFinite(v) || v <= 0)) throw new Error("Invalid milestone amount.");
    const totalStroops = milestoneStroops.reduce((a, b) => a + b, 0);

    setLoading(true);
    try {
      // No token approval step: contract uses direct client-authorized token.transfer in post_job.
      showStatus(`Creating on-chain job and depositing ${stroopsToUnits(totalStroops).toFixed(7).replace(/\.?0+$/, "")} ${token.symbol} into escrow...`, "info");
      const milestoneVec = StellarSdk.nativeToScVal(milestoneStroops.map(v => BigInt(v)), { type: ["i128"] });
      const postAccount = await SOROBAN_SERVER.getAccount(walletAddress);
      const postTx = new StellarSdk.TransactionBuilder(postAccount, {
        fee: "1000000", networkPassphrase: NETWORK_PASSPHRASE,
      })
        .addOperation(new StellarSdk.Contract(ESCROW_CONTRACT_ID).call(
          "post_job",
          toAddr(walletAddress),
          toAddr(arbiter),
          toAddr(token.contract),
          toStr(title.trim()),
          toStr(description.trim()),
          milestoneVec
        ))
        .setTimeout(300).build();
      const res = await buildSignSubmit(postTx, walletType, "post_job", showStatus, options?.onSubmitted);
      let jobId = null;
      try {
        if (res.retval) {
          const native = StellarSdk.scValToNative(res.retval);
          if (native !== null && native !== undefined && native !== "") jobId = Number(native);
        }
      } catch (_) {}

      showStatus(`Job posted on-chain${jobId !== null ? ` (Job #${jobId})` : ""}. Tx: ${res.hash}`, "success");
      cacheManager.invalidate("escrow");
      await recordActivity(walletAddress, {
        type: "job_posted",
        title: "Job Posted",
        description: `Posted "${title.trim()}" with ${milestoneStroops.length} milestone(s), total ${stroopsToUnits(totalStroops)} ${token.symbol}`,
        color: "#6366f1",
        txHash: res.hash,
      });
      await loadJobs();
      return { success: true, hash: res.hash, jobId };
    } catch (e) {
      const msg = mapEscrowError(e);
      showStatus(msg, "error");
      const out = new Error(msg);
      if (e?.hash) out.hash = e.hash;
      if (e?.code) out.code = e.code;
      throw out;
    } finally {
      setLoading(false);
    }
  };

  // New ABI: assign_freelancer(client, job_id, freelancer)
  const handleAssignFreelancer = async (jobId, freelancerAddress) => {
    ensureConnected();
    if (!StellarSdk.StrKey.isValidEd25519PublicKey(freelancerAddress)) throw new Error("Invalid freelancer address.");
    setLoading(true);
    try {
      const res = await invokeContract("assign_freelancer", [toAddr(walletAddress), toU32(jobId), toAddr(freelancerAddress)], "assign_freelancer");
      showStatus(`Freelancer assigned. Tx: ${res.hash}`, "success");
      cacheManager.invalidate("escrow");
      await recordActivity(walletAddress, { type: "freelancer_assigned", title: "Freelancer Assigned", description: `Assigned freelancer for job #${jobId}`, color: "#8b5cf6", txHash: res.hash });
      await loadJobs();
      return res;
    } catch (e) { const msg = mapEscrowError(e); showStatus(msg, "error"); throw new Error(msg); }
    finally { setLoading(false); }
  };

  // New ABI: accept_assignment(freelancer, job_id)
  const handleAcceptAssignment = async (jobId) => {
    ensureConnected();
    setLoading(true);
    try {
      const res = await invokeContract("accept_assignment", [toAddr(walletAddress), toU32(jobId)], "accept_assignment");
      showStatus(`Assignment accepted. Tx: ${res.hash}`, "success");
      cacheManager.invalidate("escrow");
      await recordActivity(walletAddress, { type: "assignment_accepted", title: "Assignment Accepted", description: `Accepted job #${jobId}`, color: "#facc15", txHash: res.hash });
      await loadJobs();
      return res;
    } catch (e) { const msg = mapEscrowError(e); showStatus(msg, "error"); throw new Error(msg); }
    finally { setLoading(false); }
  };

  // Backward-compat alias: old code called handleAcceptJob(jobId)
  const handleAcceptJob = async (jobId) => handleAcceptAssignment(jobId);

  // New ABI: submit_milestone(freelancer, job_id, milestone_index, work_url)
  const handleSubmitMilestone = async (jobId, milestoneIndex, workUrl) => {
    ensureConnected();
    if (!workUrl || !workUrl.trim()) throw new Error("Please provide a work URL.");
    if (!/^https?:\/\//i.test(workUrl.trim())) throw new Error("Work URL must start with http:// or https://");
    setLoading(true);
    try {
      const res = await invokeContract("submit_milestone", [toAddr(walletAddress), toU32(jobId), toU32(milestoneIndex), toStr(workUrl.trim())], "submit_milestone");
      showStatus(`Milestone submitted. Tx: ${res.hash}`, "success");
      cacheManager.invalidate("escrow");
      await recordActivity(walletAddress, { type: "milestone_submitted", title: "Milestone Submitted", description: `Submitted milestone ${Number(milestoneIndex) + 1} for job #${jobId}`, color: "#fb923c", txHash: res.hash });
      await loadJobs();
      return res;
    } catch (e) { const msg = mapEscrowError(e); showStatus(msg, "error"); throw new Error(msg); }
    finally { setLoading(false); }
  };

  // Backward-compat alias
  const handleSubmitWork = async (jobId, url) => {
    const job = jobs.find(j => String(j.id) === String(jobId));
    const idx = Number(job?.current_milestone ?? 0);
    return handleSubmitMilestone(jobId, idx, url);
  };

  // New ABI: approve_milestone(client, job_id, milestone_index)
  const handleApproveMilestone = async (jobId, milestoneIndex) => {
    ensureConnected();
    setLoading(true);
    try {
      const job = jobs.find(j => String(j.id) === String(jobId));
      const res = await invokeContract("approve_milestone", [toAddr(walletAddress), toU32(jobId), toU32(milestoneIndex)], "approve_milestone");
      const token = SUPPORTED_TOKENS.find(t => t.contract === String(job?.token)) || SUPPORTED_TOKENS[0];
      const msAmount = job?.milestones?.[milestoneIndex]?.amount ?? job?.milestones?.[Number(milestoneIndex)]?.amount;
      const amountLabel = msAmount != null ? `${stroopsToUnits(msAmount)} ${token.symbol}` : "milestone";
      showStatus(`Milestone approved and payment released (${amountLabel}). Tx: ${res.hash}`, "success");
      cacheManager.invalidate("escrow");
      if (job && !isPlaceholderFreelancer(job)) {
        const freelancer = String(job.freelancer);
        await Promise.all([
          storeNotification(freelancer, walletAddress, `Payment released: ${amountLabel} for "${job.title}" (milestone ${Number(milestoneIndex) + 1})`, String(job.title)),
          storeNotification(walletAddress, freelancer, `You released ${amountLabel} for "${job.title}" (milestone ${Number(milestoneIndex) + 1})`, String(job.title)),
        ]);
        await recordActivity(walletAddress, { type: "milestone_approved", title: "Milestone Approved", description: `Released ${amountLabel} for "${job.title}"`, color: "#34d399", txHash: res.hash });
        await recordActivity(freelancer, { type: "payment_received", title: "Payment Received", description: `Received ${amountLabel} for "${job.title}"`, color: "#34d399", txHash: res.hash });
      }
      await loadJobs();
      return res;
    } catch (e) { const msg = mapEscrowError(e); showStatus(msg, "error"); throw new Error(msg); }
    finally { setLoading(false); }
  };

  // Backward-compat alias
  const handleApproveJob = async (jobId) => {
    const job = jobs.find(j => String(j.id) === String(jobId));
    const idx = Number(job?.current_milestone ?? 0);
    return handleApproveMilestone(jobId, idx);
  };

  // New ABI: cancel_job(client, job_id) (Open/Assigned only)
  const handleCancelJob = async (jobId) => {
    ensureConnected();
    setLoading(true);
    try {
      const res = await invokeContract("cancel_job", [toAddr(walletAddress), toU32(jobId)], "cancel_job");
      showStatus(`Job cancelled and remaining escrow refunded. Tx: ${res.hash}`, "success");
      cacheManager.invalidate("escrow");
      await recordActivity(walletAddress, { type: "job_cancelled", title: "Job Cancelled", description: `Cancelled job #${jobId}`, color: "#f87171", txHash: res.hash });
      await loadJobs();
      return res;
    } catch (e) { const msg = mapEscrowError(e); showStatus(msg, "error"); throw new Error(msg); }
    finally { setLoading(false); }
  };

  // New ABI: mutual_cancel(client, freelancer, job_id) requires BOTH signatures.
  const handleMutualCancel = async () => {
    throw new Error("Mutual cancellation requires authorization from both parties. This feature is currently unavailable.");
  };

  // New ABI: raise_dispute(caller, job_id, milestone_index, reason)
  const handleRaiseDispute = async (jobId, milestoneIndex, reason) => {
    ensureConnected();
    if (!reason || !reason.trim()) throw new Error("Dispute reason is required.");
    setLoading(true);
    try {
      const res = await invokeContract("raise_dispute", [toAddr(walletAddress), toU32(jobId), toU32(milestoneIndex), toStr(reason.trim())], "raise_dispute");
      showStatus(`Dispute raised on-chain for milestone ${Number(milestoneIndex) + 1}. Tx: ${res.hash}`, "success");
      cacheManager.invalidate("escrow");
      await recordActivity(walletAddress, { type: "dispute_raised", title: "Dispute Raised", description: `Raised dispute for job #${jobId}, milestone ${Number(milestoneIndex) + 1}`, color: "#ef4444", txHash: res.hash });
      await loadJobs();
      return res;
    } catch (e) { const msg = mapEscrowError(e); showStatus(msg, "error"); throw new Error(msg); }
    finally { setLoading(false); }
  };

  // New ABI: resolve_dispute(arbiter, job_id, freelancer_amount, client_amount)
  const handleResolveDispute = async (jobId, freelancerAmountStroops, clientAmountStroops) => {
    ensureConnected();
    setLoading(true);
    try {
      const res = await invokeContract(
        "resolve_dispute",
        [toAddr(walletAddress), toU32(jobId), toI128(freelancerAmountStroops), toI128(clientAmountStroops)],
        "resolve_dispute"
      );
      showStatus(`Dispute resolved on-chain. Tx: ${res.hash}`, "success");
      cacheManager.invalidate("escrow");
      await recordActivity(walletAddress, { type: "dispute_resolved", title: "Dispute Resolved", description: `Resolved dispute for job #${jobId}`, color: "#10b981", txHash: res.hash });
      await loadJobs();
      return res;
    } catch (e) { const msg = mapEscrowError(e); showStatus(msg, "error"); throw new Error(msg); }
    finally { setLoading(false); }
  };

  // New ABI: timeout_resolve(caller, job_id)
  const handleTimeoutResolve = async (jobId) => {
    ensureConnected();
    setLoading(true);
    try {
      const res = await invokeContract("timeout_resolve", [toAddr(walletAddress), toU32(jobId)], "timeout_resolve");
      showStatus(`Timeout settlement executed on-chain. Tx: ${res.hash}`, "success");
      cacheManager.invalidate("escrow");
      await recordActivity(walletAddress, { type: "timeout_resolved", title: "Timeout Settlement", description: `Timeout settlement executed for job #${jobId}`, color: "#f59e0b", txHash: res.hash });
      await loadJobs();
      return res;
    } catch (e) { const msg = mapEscrowError(e); showStatus(msg, "error"); throw new Error(msg); }
    finally { setLoading(false); }
  };

  const getJob = useCallback(async (jobId) => {
    if (!walletAddress || !ESCROW_CONTRACT_CONFIGURED) return null;
    return fetchJobById(Number(jobId), walletAddress);
  }, [walletAddress, fetchJobById]);

  const isTokenAllowed = useCallback(async (tokenAddress) => {
    if (!walletAddress || !ESCROW_CONTRACT_CONFIGURED) return false;
    const dummyAccount = new StellarSdk.Account(walletAddress, "0");
    const tx = new StellarSdk.TransactionBuilder(dummyAccount, {
      fee: "100", networkPassphrase: NETWORK_PASSPHRASE,
    }).addOperation(StellarSdk.Operation.invokeContractFunction({
      contract: ESCROW_CONTRACT_ID,
      function: "is_token_allowed",
      args: [toAddr(tokenAddress)],
    })).setTimeout(30).build();
    const sim = await SOROBAN_SERVER.simulateTransaction(tx);
    if (sim?.result?.retval) return Boolean(StellarSdk.scValToNative(sim.result.retval));
    return false;
  }, [walletAddress]);

  const openJobsCount = jobs.filter(j => { const s = getStatusKey(j.status); return s === 0 || s === "Open"; }).length;
  const myJobsCount = jobs.filter(j => String(j.client) === walletAddress || (String(j.freelancer) === walletAddress && !isPlaceholderFreelancer(j))).length;

  return {
    jobs,
    loading,
    status,
    statusType,
    lastTxHash,
    contractConfigured: ESCROW_CONTRACT_CONFIGURED,
    contractId: ESCROW_CONTRACT_ID,
    loadJobs,
    loadMoreJobs,
    hasMore,
    totalJobs,
    showStatus,
    // New API
    handlePostJob,
    handleAssignFreelancer,
    handleAcceptAssignment,
    handleSubmitMilestone,
    handleApproveMilestone,
    handleCancelJob,
    handleMutualCancel,
    handleRaiseDispute,
    handleResolveDispute,
    handleTimeoutResolve,
    getJob,
    isTokenAllowed,
    // Backward-compatible aliases
    handleAcceptJob,
    handleSubmitWork,
    handleApproveJob,
    openJobsCount,
    myJobsCount,
    ESCROW_ERROR_MESSAGES,
    mapEscrowError,
  };
};
