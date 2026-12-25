import { doc, runTransaction, serverTimestamp } from "firebase/firestore";
import { db } from "../firebase";
import { ESCROW_CONTRACT_ID, NETWORK } from "../constants";

export function buildProposalId({ jobId, freelancerAddress, network = NETWORK, contractId = ESCROW_CONTRACT_ID }) {
  const net = String(network || "UNKNOWN").toLowerCase();
  const contract = String(contractId || "unconfigured").toLowerCase();
  const job = String(jobId);
  const wallet = String(freelancerAddress);
  return `proposal_${net}_${contract}_${job}_${wallet}`;
}

/**
 * Atomically creates a proposal document if it does not already exist.
 * Transaction callback contains only Firestore reads/writes (no external side effects).
 *
 * @returns {Promise<{created: boolean, proposalId: string}>}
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

  const network = (NETWORK || "UNKNOWN").toLowerCase();
  const contractId = ESCROW_CONTRACT_ID || "";
  const proposalId = buildProposalId({ jobId, freelancerAddress, network, contractId });
  const proposalRef = doc(db, "proposals", proposalId);

  const result = await runTransaction(db, async (tx) => {
    const existing = await tx.get(proposalRef);
    if (existing.exists()) {
      return { created: false, proposalId };
    }

    tx.set(proposalRef, {
      jobId: String(jobId),
      jobTitle: jobTitle || "",
      clientAddress: String(clientAddress || ""),
      freelancerAddress,
      coverLetter: coverLetter || "",
      bidAmount: Number(bidAmount) || 0,
      originalBudget: Number(originalBudget) || 0,
      deliveryDays: Number(deliveryDays) || 0,
      token: token || "XLM",
      status: "pending",
      network,
      contractId,
      createdAt: serverTimestamp(),
    });

    return { created: true, proposalId };
  });

  return result;
}
