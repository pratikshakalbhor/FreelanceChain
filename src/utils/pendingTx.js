/**
 * Non-secret pending escrow tx metadata for recovery. Namespaced by network+contract+wallet.
 * Stored locally only; treated as untrusted and reconciled against chain state.
 */
const PREFIX = "fc_pending_escrow_v1";

function key(network, contractId, wallet) {
  return `${PREFIX}:${network || "unknown"}:${contractId || "none"}:${wallet || "anon"}`;
}

export function loadPendingEscrow({ network, contractId, wallet }) {
  try {
    const raw = localStorage.getItem(key(network, contractId, wallet));
    if (!raw) return null;
    const v = JSON.parse(raw);
    if (!v || typeof v !== "object") return null;
    // basic shape check
    if (v.network !== network || v.contractId !== contractId || v.wallet !== wallet) return null;
    return v;
  } catch {
    return null;
  }
}

export function savePendingEscrow(record) {
  if (!record?.wallet) return;
  try {
    localStorage.setItem(key(record.network, record.contractId, record.wallet), JSON.stringify({ ...record, updatedAt: Date.now() }));
  } catch {}
}

export function clearPendingEscrow({ network, contractId, wallet }) {
  try { localStorage.removeItem(key(network, contractId, wallet)); } catch {}
}

function lockKey(network, contractId, wallet) {
  return `${PREFIX}:lock:${network || "unknown"}:${contractId || "none"}:${wallet || "anon"}`;
}

export function acquireEscrowSubmitLock({ network, contractId, wallet }, ttlMs = 90000) {
  const k = lockKey(network, contractId, wallet);
  const now = Date.now();
  try {
    const raw = localStorage.getItem(k);
    if (raw) {
      const v = JSON.parse(raw);
      if (v && typeof v.ts === "number" && now - v.ts < ttlMs) {
        return { ok: false, ts: v.ts };
      }
    }
    localStorage.setItem(k, JSON.stringify({ ts: now }));
    // confirm we own it (best-effort cross-tab guard)
    const confirm = JSON.parse(localStorage.getItem(k) || "null");
    if (confirm?.ts !== now) return { ok: false, ts: confirm?.ts || null };
    return { ok: true, ts: now };
  } catch {
    // If storage unavailable, do not claim cross-tab protection.
    return { ok: true, ts: now, degraded: true };
  }
}

export function releaseEscrowSubmitLock({ network, contractId, wallet }, ts) {
  const k = lockKey(network, contractId, wallet);
  try {
    if (ts !== undefined && ts !== null) {
      const raw = localStorage.getItem(k);
      const v = raw ? JSON.parse(raw) : null;
      if (v?.ts !== ts) return; // don't clear someone else's lock
    }
    localStorage.removeItem(k);
  } catch {}
}

export function readEscrowSubmitLock({ network, contractId, wallet }) {
  try {
    const raw = localStorage.getItem(lockKey(network, contractId, wallet));
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}
