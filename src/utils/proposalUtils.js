import { ESCROW_CONTRACT_ID, NETWORK } from "../constants";

async function getAuthToken() {
  const { auth } = await import("../firebase");
  const user = auth?.currentUser;
  if (!user) throw new Error("Authenticated Firebase session required.");
  return user.getIdToken();
}
async function authedPost(path, body) {
  const base = (process.env.REACT_APP_AUTH_SERVER_URL || "").trim();
  if (!base) throw new Error("Authentication server is not configured.");
  const token = await getAuthToken();
  const res = await fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data;
}

export function buildProposalId({ jobId, freelancerAddress, network = NETWORK, contractId = ESCROW_CONTRACT_ID }) {
  const net = String(network || "UNKNOWN").toLowerCase();
  const contract = String(contractId || "unconfigured").toLowerCase();
  const job = String(jobId);
  const wallet = String(freelancerAddress);
  return `proposal_${net}_${contract}_${job}_${wallet}`;
}

/**
 * Trusted backend proposal creation (Phase 6A).
 * Server verifies wallet auth, on-chain job existence/eligibility/ownership, and prevents self-apply/duplicates.
 */
export async function createProposalIfNotExists({
  jobId,
  jobTitle,
  clientAddress,
  freelancerAddress,
  coverLetter,
  bidAmount,
  originalBudget,
  deliveryDays,
  token = "XLM",
}) {
  if (!freelancerAddress) throw new Error("Wallet address is required.");
  if (!jobId && jobId !== 0) throw new Error("Job ID is required.");
  if (!clientAddress) throw new Error("Job client address is required.");
  if (String(freelancerAddress) === String(clientAddress)) throw new Error("You cannot apply to your own job.");

  const bid = Number(bidAmount);
  if (!Number.isFinite(bid) || bid <= 0) throw new Error("Proposal bid amount must be greater than zero.");
  const days = Number(deliveryDays);
  if (!Number.isFinite(days) || days <= 0) throw new Error("Delivery duration is required.");
  const letter = String(coverLetter || "").trim();
  if (letter.length < 30) throw new Error("Cover letter must be at least 30 characters.");

  const res = await authedPost('/proposals', {
    jobId: String(jobId),
    jobTitle: jobTitle || "",
    coverLetter: letter,
    bidAmount: bid,
    originalBudget: Number(originalBudget) || 0,
    deliveryDays: days,
    token: token || "XLM",
  });
  return { created: !!res.created, proposalId: res.proposalId || buildProposalId({ jobId, freelancerAddress }) };
}

export async function rejectProposalTrusted(proposalId) {
  return authedPost(`/proposals/${encodeURIComponent(proposalId)}/reject`, {});
}

export async function selectProposalTrusted(proposalId) {
  return authedPost(`/proposals/${encodeURIComponent(proposalId)}/select`, {});
}
