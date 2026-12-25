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
