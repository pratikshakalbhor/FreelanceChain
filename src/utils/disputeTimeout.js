/* global BigInt */
export const DISPUTE_TIMEOUT_SECS = 7 * 24 * 60 * 60;

const toBig = (v) => {
  if (typeof v === "bigint") return v;
  if (typeof v === "number") return BigInt(Math.trunc(v));
  const s = String(v ?? "0").trim();
  if (s === "" || !/^-?\d+$/.test(s)) throw new Error("Invalid integer amount");
  return BigInt(s);
};

export function getTimeoutDeadline(disputeRaisedAtSec) {
  const raised = Number(disputeRaisedAtSec || 0);
  if (!Number.isFinite(raised) || raised <= 0) return null;
  return raised + DISPUTE_TIMEOUT_SECS;
}

export function getCountdownParts(disputeRaisedAtSec, nowSec) {
  const deadline = getTimeoutDeadline(disputeRaisedAtSec);
  if (deadline === null) return { available: false, expired: false, totalSeconds: 0, days: 0, hours: 0, minutes: 0, seconds: 0, deadline: null };
  const diff = deadline - Number(nowSec || 0);
  const clamped = Math.max(0, diff);
  const days = Math.floor(clamped / 86400);
  const hours = Math.floor((clamped % 86400) / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = Math.floor(clamped % 60);
  return { available: true, expired: diff <= 0, totalSeconds: clamped, days, hours, minutes, seconds, deadline };
}

export function computeTimeoutSettlement(job) {
  if (!job) throw new Error("Missing job");
  const milestones = Array.isArray(job.milestones) ? job.milestones : [];
  const disputedIndex = Number(job.disputed_milestone || 0);
  const ms = milestones[disputedIndex];
  if (!ms) throw new Error("Disputed milestone not found");
  const deposited = toBig(job.deposited_amount || 0);
  const released = toBig(job.released_amount || 0);
  const refunded = toBig(job.refunded_amount || 0);
  const remaining = deposited - released - refunded;
  if (remaining < 0n) throw new Error("Invalid accounting: negative remaining escrow");
  const disputedAmount = toBig(ms.amount || 0);
  const disputedReleased = !!ms.released;
  const disputedSubmitted = !!ms.submitted;
  if (disputedReleased) throw new Error("Disputed milestone already released");

  let freelancerAward = 0n;
  let clientRefund = 0n;
  let caseType = "A_UNSUBMITTED";

  if (!disputedSubmitted) {
    // Case A: refund entire remaining locked escrow to client.
    freelancerAward = 0n;
    clientRefund = remaining;
  } else {
    // Case B: split only disputed milestone equally; future unsubmitted milestones refund to client.
    caseType = "B_SUBMITTED";
    freelancerAward = disputedAmount / 2n; // floor
    const clientFromDisputed = disputedAmount - freelancerAward; // odd smallest unit to client
    let futureUnsubmitted = 0n;
    for (let i = disputedIndex + 1; i < milestones.length; i++) {
      const m = milestones[i];
      if (!m.released && !m.submitted) futureUnsubmitted += toBig(m.amount || 0);
      // submitted-but-not-released future milestones should not normally exist; ignore as not refundable here
    }
    clientRefund = clientFromDisputed + futureUnsubmitted;
    // Safety: if accounting includes only disputed+future, this equals remaining; validate below.
  }

  if (freelancerAward < 0n || clientRefund < 0n) throw new Error("Invalid settlement: negative amount");
  if (freelancerAward + clientRefund !== remaining) {
    throw new Error("Invalid accounting: settlement does not match remaining locked escrow");
  }
  return {
    caseType,
    disputedSubmitted,
    disputedAmount,
    remaining,
    freelancerAward,
    clientRefund,
    previouslyReleased: released,
    finalRemaining: 0n,
  };
}
