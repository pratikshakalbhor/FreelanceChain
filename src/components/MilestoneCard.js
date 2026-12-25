import React from "react";
import { CheckCircle, Clock, Lock, ExternalLink, Send, ShieldAlert } from "lucide-react";
import { formatXlm, getMilestoneStatus } from "../utils/escrowMath";

const STATUS_STYLE = {
  Pending: { bg: "rgba(148,163,184,0.12)", color: "#94a3b8", icon: Clock },
  Active: { bg: "rgba(59,130,246,0.12)", color: "#60a5fa", icon: Clock },
  Submitted: { bg: "rgba(245,158,11,0.12)", color: "#fbbf24", icon: Send },
  Released: { bg: "rgba(16,185,129,0.12)", color: "#34d399", icon: CheckCircle },
  Disputed: { bg: "rgba(239,68,68,0.12)", color: "#f87171", icon: ShieldAlert },
  Refunded: { bg: "rgba(148,163,184,0.12)", color: "#cbd5e1", icon: Lock },
};

function isSafeHttpsUrl(url) {
  try {
    const u = new URL(String(url));
    return u.protocol === "https:";
  } catch {
    return false;
  }
}

export default function MilestoneCard({
  job,
  milestone,
  index,
  isClient,
  isFreelancer,
  walletAddress,
  onSubmit,
  onApprove,
  onDispute,
  submitting,
  approving,
}) {
  const status = getMilestoneStatus({ ...milestone, index }, { ...job, statusKey: job.statusKey, disputed_milestone: job.disputed_milestone, current_milestone: job.current_milestone });
  const style = STATUS_STYLE[status] || STATUS_STYLE.Pending;
  const Icon = style.icon || Clock;
  const isCurrent = Number(job.current_milestone ?? 0) === index;
  const jobStatus = job.statusKey;
  const jobDisputed = jobStatus === "Disputed";
  const jobCompleted = jobStatus === "Completed" || jobStatus === "Cancelled";
  const hasWorkUrl = typeof job.work_url === "string" && job.work_url.length > 0;
  const canShowWorkUrl = hasWorkUrl && isCurrent && (milestone.submitted || milestone.released || status === "Disputed" || jobStatus === "Submitted" || jobStatus === "Completed");
  // Contract stores only current job-level work_url. Older milestones' evidence is unavailable.
  const historicalUrlUnavailable = !isCurrent && (milestone.submitted || milestone.released);
  const safeWorkUrl = canShowWorkUrl && isSafeHttpsUrl(job.work_url) ? job.work_url : null;

  const canFreelancerSubmit = isFreelancer && isCurrent && status === "Active" && !jobDisputed && !jobCompleted;
  const canClientApprove = isClient && isCurrent && status === "Submitted" && !jobDisputed && !jobCompleted;
  const canDispute = (isClient || isFreelancer) && isCurrent && (status === "Active" || status === "Submitted") && !jobDisputed && !jobCompleted;

  const disabledReason = () => {
    if (jobDisputed) return "Dispute is active. On-chain actions are frozen until resolution/timeout.";
    if (jobCompleted) return "Job is closed.";
    if (!isCurrent && !milestone.released) return "Only the current milestone can be acted on.";
    if (milestone.released) return "Milestone already released.";
    if (isFreelancer && status === "Submitted") return "Already submitted. Awaiting client review.";
    if (isClient && status === "Active") return "Waiting for freelancer submission.";
    return null;
  };

  const reason = disabledReason();

  return (
    <div data-testid={`milestone-card-${index}`} style={{ border: "1px solid rgba(255,255,255,0.08)", borderRadius: 12, padding: 14, marginBottom: 10, background: "rgba(255,255,255,0.02)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start", flexWrap: "wrap" }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
            <strong style={{ color: "#fff" }}>Milestone #{index + 1}</strong>
            {isCurrent && <span style={{ fontSize: "0.7rem", padding: "2px 8px", borderRadius: 999, background: "rgba(99,102,241,0.15)", color: "#a5b4fc" }}>Current</span>}
          </div>
          <div style={{ color: "#34d399", fontWeight: 700, fontSize: "0.95rem" }}>{formatXlm(milestone.amount)}</div>
        </div>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 10px", borderRadius: 999, background: style.bg, color: style.color, fontSize: "0.78rem", fontWeight: 700 }}>
          <Icon size={14} /> {status}
        </div>
      </div>

      <div style={{ marginTop: 10, fontSize: "0.8rem", color: "rgba(255,255,255,0.72)", lineHeight: 1.6 }}>
        <div><strong>Payment:</strong> {milestone.released ? "Released on-chain" : "Not released"}</div>
        {canShowWorkUrl && safeWorkUrl && (
          <div>
            <strong>Work URL:</strong>{" "}
            <a href={safeWorkUrl} target="_blank" rel="noopener noreferrer" style={{ color: "#93c5fd" }}>
              {safeWorkUrl} <ExternalLink size={12} style={{ verticalAlign: "middle" }} />
            </a>
          </div>
        )}
        {canShowWorkUrl && hasWorkUrl && !safeWorkUrl && (
          <div style={{ color: "#fca5a5" }}><strong>Work URL:</strong> Invalid/unsafe URL (https required).</div>
        )}
        {historicalUrlUnavailable && (
          <div style={{ color: "rgba(255,255,255,0.55)" }}><strong>Submission history:</strong> Submission history unavailable (contract stores only current job-level work URL).</div>
        )}
        {!canShowWorkUrl && !historicalUrlUnavailable && <div><strong>Submission:</strong> No submission recorded for this milestone.</div>}
      </div>

      {reason && <div style={{ marginTop: 8, fontSize: "0.75rem", color: "rgba(255,255,255,0.5)" }}>{reason}</div>}

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
        {isFreelancer && canFreelancerSubmit && (
          <button
            data-testid={`submit-milestone-${index}`}
            onClick={() => onSubmit?.(job, index)}
            disabled={submitting}
            style={{ padding: "8px 12px", borderRadius: 8, border: "none", background: "linear-gradient(135deg,#7c3aed,#4f46e5)", color: "#fff", fontWeight: 700, cursor: submitting ? "not-allowed" : "pointer" }}
          >
            {submitting ? "Submitting..." : "Submit Milestone"}
          </button>
        )}
        {isClient && canClientApprove && (
          <button
            data-testid={`approve-milestone-${index}`}
            onClick={() => onApprove?.(job, index)}
            disabled={approving}
            style={{ padding: "8px 12px", borderRadius: 8, border: "none", background: "linear-gradient(135deg,#059669,#047857)", color: "#fff", fontWeight: 700, cursor: approving ? "not-allowed" : "pointer" }}
          >
            {approving ? "Releasing..." : "Approve & Release"}
          </button>
        )}
        {canDispute && (
          <button
            data-testid={`dispute-milestone-${index}`}
            onClick={() => onDispute?.(job, index)}
            style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid rgba(239,68,68,0.35)", background: "rgba(239,68,68,0.08)", color: "#fca5a5", fontWeight: 700, cursor: "pointer" }}
          >
            Raise Dispute
          </button>
        )}
        {safeWorkUrl && (
          <a href={safeWorkUrl} target="_blank" rel="noopener noreferrer" style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid rgba(255,255,255,0.12)", color: "#e5e7eb", textDecoration: "none", fontSize: "0.82rem" }}>
            Open Submitted Work
          </a>
        )}
      </div>
    </div>
  );
}

export { isSafeHttpsUrl };
