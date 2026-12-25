/**
 * FreelanceChain Data Indexer (read-only, local-cache)
 * - No frontend writes to protected Firebase paths.
 * - Uses read-only blockchain/Horizon queries and localStorage cache.
 */

import * as StellarSdk from "@stellar/stellar-sdk";
import { ESCROW_CONTRACT_ID, NETWORK_PASSPHRASE, SOROBAN_SERVER } from "../constants";
import { sorobanQueue, PRIORITY } from "./requestQueue";

const HORIZON_URL = "https://horizon-testnet.stellar.org";
const BATCH_SIZE = 5;
const CACHE_KEY = "fc_index_cache_v1";

const sanitizeBigInt = (data) => JSON.parse(JSON.stringify(data, (key, value) => typeof value === "bigint" ? value.toString() : value));

const loadCache = () => {
  try { return JSON.parse(localStorage.getItem(CACHE_KEY) || "{}"); } catch { return {}; }
};
const saveCache = (cache) => {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch {}
};

const fetchJobsBatched = async (walletAddress, total) => {
  const jobs = [];
  const dummyAccount = new StellarSdk.Account(walletAddress, "0");
  for (let batchStart = 1; batchStart <= total; batchStart += BATCH_SIZE) {
    const batchEnd = Math.min(batchStart + BATCH_SIZE - 1, total);
    const batchPromises = [];
    for (let id = batchStart; id <= batchEnd; id++) {
      batchPromises.push(
        sorobanQueue.enqueue(async () => {
          const jobTx = new StellarSdk.TransactionBuilder(dummyAccount, { fee: "100", networkPassphrase: NETWORK_PASSPHRASE })
            .addOperation(StellarSdk.Operation.invokeContractFunction({
              contract: ESCROW_CONTRACT_ID,
              function: "get_job",
              args: [StellarSdk.nativeToScVal(id, { type: "u32" })],
            }))
            .setTimeout(30).build();
          const sim = await SOROBAN_SERVER.simulateTransaction(jobTx);
          if (sim?.result?.retval) {
            const rawJob = StellarSdk.scValToNative(sim.result.retval);
            const job = sanitizeBigInt(rawJob);
            return { ...job, id, indexedAt: Date.now() };
          }
          return null;
        }, { key: `index_job:${id}`, priority: PRIORITY.LOW }).catch(() => null)
      );
    }
    const batchResults = await Promise.all(batchPromises);
    jobs.push(...batchResults.filter(Boolean));
  }
  return jobs;
};

export const indexJobs = async (walletAddress) => {
  if (!walletAddress) return [];
  try {
    const dummy = new StellarSdk.Account(walletAddress, "0");
    const totalTx = new StellarSdk.TransactionBuilder(dummy, { fee: "100", networkPassphrase: NETWORK_PASSPHRASE })
      .addOperation(StellarSdk.Operation.invokeContractFunction({ contract: ESCROW_CONTRACT_ID, function: "get_total", args: [] }))
      .setTimeout(30).build();
    const totalSim = await sorobanQueue.enqueue(() => SOROBAN_SERVER.simulateTransaction(totalTx), { key: "index_get_total", priority: PRIORITY.LOW });
    if (!totalSim?.result?.retval) return [];
    const total = Number(StellarSdk.scValToNative(totalSim.result.retval));
    const jobs = await fetchJobsBatched(walletAddress, total);
    const cache = loadCache();
    cache.jobs = { data: jobs, total, lastIndexed: Date.now() };
    saveCache(cache);
    console.log(`[Indexer] Indexed ${jobs.length} jobs (local cache)`);
    return jobs;
  } catch (e) {
    console.error("[Indexer] Job indexing error:", e);
    return [];
  }
};

export const indexTransactions = async (walletAddress) => {
  if (!walletAddress) return [];
  try {
    const horizonServer = new StellarSdk.Horizon.Server(HORIZON_URL);
    const txResponse = await horizonServer.transactions().forAccount(walletAddress).order("desc").limit(50).call();
    const txs = (txResponse.records || []).map(tx => ({
      hash: tx.hash, createdAt: tx.created_at, successful: tx.successful,
      operationCount: tx.operation_count, feeCharged: tx.fee_charged, indexedAt: Date.now(),
    }));
    const cache = loadCache();
    const key = `tx_${String(walletAddress).slice(0, 8)}`;
    cache[key] = { data: txs, lastIndexed: Date.now() };
    saveCache(cache);
    console.log(`[Indexer] Indexed ${txs.length} transactions (local cache)`);
    return txs;
  } catch (e) {
    // Unfunded/inactive account on testnet returns 404 from Horizon.
    const status = e?.response?.status || e?.status;
    const msg = String(e?.message || e || "");
    if (status === 404 || msg.includes("Not Found") || msg.includes("404")) {
      console.info("[Indexer] Account not activated on Stellar network yet; skipping transaction indexing.");
      return [];
    }
    console.warn("[Indexer] TX indexing error:", e?.message || e);
    return [];
  }
};

export const readIndexedJobs = async () => {
  try {
    const cache = loadCache();
    const data = cache.jobs;
    if (!data) return null;
    return { jobs: data.data || [], total: data.total, lastIndexed: data.lastIndexed };
  } catch { return null; }
};

let _indexInFlight = null;
let _indexKey = null;
export const runFullIndex = async (walletAddress) => {
  const key = String(walletAddress || "");
  if (_indexInFlight && _indexKey === key) return _indexInFlight;
  _indexKey = key;
  console.log("[Indexer] Starting read-only index (local cache)...");
  _indexInFlight = (async () => {
    try {
      const [jobs, txs] = await Promise.all([indexJobs(walletAddress), indexTransactions(walletAddress)]);
      console.log("[Indexer] Index complete:", { jobs: jobs?.length, txs: txs?.length });
      return { jobs, txs };
    } finally {
      _indexInFlight = null;
      _indexKey = null;
    }
  })();
  return _indexInFlight;
};

export const isIndexStale = async () => {
  try {
    const cache = loadCache();
    const lastIndexed = cache?.jobs?.lastIndexed;
    if (!lastIndexed) return true;
    return (Date.now() - Number(lastIndexed)) > 5 * 60 * 1000;
  } catch { return true; }
};
