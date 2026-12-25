import React, { useState, useEffect } from "react";
import { motion } from "framer-motion";
import { useTheme } from "../context/ThemeContext";
import { useNavigate } from "react-router-dom";
import RatingModal from "../components/RatingModal";
import DisputeModal from "../components/DisputeModal";
import CertificateModal from "../components/CertificateModal";
import MilestoneCard, { isSafeHttpsUrl } from "../components/MilestoneCard";
import { getJobFinancials, formatXlm, toBigIntAmount } from "../utils/escrowMath";
import ViewApplicantsModal from "../components/ViewApplicantsModal";
import {
  ShieldAlert,
  FileUp,
  CheckCircle2,
  Award,
  Users,
  Clock,
  CheckCircle,
  PlayCircle,
  MessageCircle,
  Eye,
  CreditCard,
  SearchX,
  Inbox,
  Briefcase
} from "lucide-react";
import { SUPPORTED_TOKENS } from "../constants";
import { db } from "../firebase";
import { collection, query, where, onSnapshot } from "firebase/firestore";
import { useWallet } from "../WalletContext";

const STATUS_COLORS = {
  Open: { bg: "rgba(59,130,246,0.15)", color: "#60a5fa", label: "Open" },
  InProgress: { bg: "rgba(234,179,8,0.15)", color: "#facc15", label: "In Progress" },
  Submitted: { bg: "rgba(249,115,22,0.15)", color: "#fb923c", label: "Submitted" },
  Completed: { bg: "rgba(16,185,129,0.15)", color: "#34d399", label: "Completed" },
  Cancelled: { bg: "rgba(239,68,68,0.15)", color: "#f87171", label: "Cancelled" },
  Pending: { bg: "rgba(167,139,250,0.15)", color: "#a78bfa", label: "Pending" },
  Accepted: { bg: "rgba(52,211,153,0.15)", color: "#34d399", label: "Accepted" },
  Rejected: { bg: "rgba(239,68,68,0.15)", color: "#f87171", label: "Rejected" },
  0: { bg: "rgba(59,130,246,0.15)", color: "#60a5fa", label: "Open" },
  1: { bg: "rgba(234,179,8,0.15)", color: "#facc15", label: "In Progress" },
  2: { bg: "rgba(249,115,22,0.15)", color: "#fb923c", label: "Submitted" },
  3: { bg: "rgba(16,185,129,0.15)", color: "#34d399", label: "Completed" },
  4: { bg: "rgba(239,68,68,0.15)", color: "#f87171", label: "Cancelled" },
};

const getStatusKey = (status) => {
  const s = Array.isArray(status) ? status[0] : status;
  if (typeof s === "number") return s;
  if (typeof s === "string") return s;
  if (typeof s === "object" && s !== null) return Object.keys(s)[0];
  return 0;
};

const shortenAddr = (addr) => {
  if (!addr || typeof addr !== "string") return "";
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
};

const Loader2 = ({ className }) => (
  <div className={className} style={{ width: 40, height: 40, border: "4px solid rgba(99,102,241,0.2)", borderTop: "4px solid #6366f1", borderRadius: "50%", animation: "spin 1s linear infinite", margin: "0 auto" }}>
    <style>{`@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`}</style>
  </div>
);

export default function MyJobs({ jobs = [], loading: initialLoading, walletAddress, onSubmitWork, onApprove, onCancel, onFindJobs, onAssignFreelancer, onAcceptAssignment, onRaiseDispute, onTimeoutResolve }) {
  const { isDark } = useTheme();
  const { userRole } = useWallet();
  const navigate = useNavigate();
  const [subTab, setSubTab] = useState(userRole === "freelancer" ? "applied_proposals" : "posted");
  const [workUrls, setWorkUrls] = useState({});
  const [appliedJobs, setAppliedJobs] = useState([]);
  const [loadingApplied, setLoadingApplied] = useState(false);

  // Modal states
  const [ratingModal, setRatingModal] = useState({ isOpen: false, jobId: null, jobTitle: "", targetWallet: "", role: "client" });
  const [disputeModal, setDisputeModal] = useState({ isOpen: false, jobId: null, jobTitle: "", counterParty: "" });
  const [showDisputeSuccess, setShowDisputeSuccess] = useState(false);
  const [acceptPolicyByJob, setAcceptPolicyByJob] = useState({});
  const [acceptingByJob, setAcceptingByJob] = useState({});

  useEffect(() => {
    // Reset wallet-specific UI state when account changes.
    setWorkUrls({});
    setAcceptPolicyByJob({});
    setAcceptingByJob({});
  }, [walletAddress]);
  const [certModal, setCertModal] = useState({ isOpen: false, job: null });
  const [applicantsModal, setApplicantsModal] = useState({ isOpen: false, job: null });
  const [jobMetadata, setJobMetadata] = useState({}); // To store applicants count from Firestore

  // â”€â”€ Real-time Fetch Applied Jobs from Firestore â”€â”€
  useEffect(() => {
    if (!walletAddress) return;
    setLoadingApplied(true);

    const q = query(
      collection(db, "proposals"),
      where("freelancerAddress", "==", walletAddress)
    );

    const unsub = onSnapshot(q, (snap) => {
      const list = snap.docs.map(d => ({
        id: d.id,
        ...d.data(),
        jobId: d.data().jobId || d.id
      }));
      setAppliedJobs(list);
      setLoadingApplied(false);
    }, (e) => {
      console.error("Applied jobs sync fail:", e);
      setLoadingApplied(false);
    });

    return () => unsub();
  }, [walletAddress]);

  // â”€â”€ Real-time Job Metadata (Applicants Count) for Clients â”€â”€
  useEffect(() => {
    if (!walletAddress || userRole !== "client") return;

    const q = query(
      collection(db, "jobs"),
      where("client", "==", walletAddress)
    );

    const unsub = onSnapshot(q, (snap) => {
      const meta = {};
      snap.forEach(doc => {
        meta[doc.id] = doc.data();
      });
      setJobMetadata(meta);
    }, (e) => {
      console.warn("Meta sync failed:", e);
    });

    return () => unsub();
  }, [walletAddress, userRole]);
  const handleIpfsButtonClick = () => {
    alert("IPFS upload is not configured in this build. Paste a real https:// URL to your deliverable (IPFS gateway, GitHub, Drive, etc.).");
  };

  const postedJobs = jobs.filter((j) => String(j.client) === walletAddress);

  // â”€â”€ Combined Working Jobs (On-chain + Recent Firestore Hires) â”€â”€â”€â”€â”€â”€
  const freelanceJobs = React.useMemo(() => {
    const onChain = jobs.filter((j) => String(j.freelancer) === walletAddress && String(j.freelancer) !== String(j.client));

    // Add jobs that are "accepted" in Firestore but might not be indexed on-chain yet
    const recentHires = appliedJobs
      .filter(p => p.status?.toLowerCase() === "accepted")
      .map(p => ({
        id: p.jobId,
        title: p.jobTitle,
        description: "Recently Hired - Start working now!",
        amount: p.bidAmount * 10_000_000, // convert back to stroops for consistency
        token: p.token || "XLM",
        client: p.clientAddress,
        freelancer: walletAddress,
        status: "InProgress",
        isRecentHire: true
      }));

    // Deduplicate by jobId: prefer on-chain record if available
    const seen = new Set(onChain.map(j => String(j.id)));
    return [...onChain, ...recentHires.filter(j => !seen.has(String(j.id)))];
  }, [jobs, appliedJobs, walletAddress]);

  const cardStyle = {
    background: isDark ? "rgba(255,255,255,0.04)" : "rgba(255,255,255,0.95)",
    border: isDark ? "1px solid rgba(255,255,255,0.08)" : "1px solid rgba(0,0,0,0.08)",
    borderRadius: "16px", padding: "20px", marginBottom: "16px",
    boxShadow: isDark ? "0 10px 30px rgba(0,0,0,0.2)" : "0 4px 24px rgba(0,0,0,0.08)", transition: "all 0.25s ease",
  };

  const subTabStyle = (key) => ({
    flex: 1, padding: "10px 16px", borderRadius: "10px", border: "none", cursor: "pointer",
    fontWeight: 700, fontSize: "0.85rem", transition: "all 0.2s",
    background: subTab === key ? "linear-gradient(135deg, #7c3aed, #4f46e5)" : "transparent",
    color: subTab === key ? "#fff" : isDark ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.5)",
    display: "flex", alignItems: "center", justifyContent: "center", gap: "6px",
  });

  const actionBtn = (gradient, label, onClick, icon = null) => (
    <button onClick={onClick}
      style={{ display: "flex", alignItems: "center", gap: "6px", padding: "9px 18px", background: gradient, border: "none", borderRadius: "10px", color: "#fff", fontWeight: 600, fontSize: "0.85rem", cursor: "pointer", transition: "all 0.2s" }}
      onMouseEnter={(e) => (e.currentTarget.style.opacity = "0.85")}
      onMouseLeave={(e) => (e.currentTarget.style.opacity = "1")}>
      {icon}
      {label}
    </button>
  );


  const FinancialSummary = ({ job }) => {
    const f = getJobFinancials(job);
    if (!f.accountingOk) {
      return (
        <div data-testid="financial-summary-error" style={{ marginBottom: 12, padding: 12, borderRadius: 10, background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.25)', color: '#fca5a5', fontSize: '0.82rem' }}>
          Accounting inconsistency detected (released + refunded + locked must equal total). Actions are disabled for safety.
        </div>
      );
    }
    return (
      <div data-testid="financial-summary" style={{ marginBottom: 12, padding: 12, borderRadius: 10, background: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.03)', border: isDark ? '1px solid rgba(255,255,255,0.06)' : '1px solid rgba(0,0,0,0.08)' }}>
        <div style={{ fontSize: '0.8rem', fontWeight: 700, marginBottom: 8, color: isDark ? '#fff' : '#1a1a2e' }}>Financial Summary</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 8, fontSize: '0.78rem' }}>
          <div>Total budget: <strong>{formatXlm(f.total)}</strong></div>
          <div>Total deposited: <strong>{formatXlm(f.total)}</strong></div>
          <div>Released: <strong style={{ color: '#34d399' }}>{formatXlm(f.released)}</strong></div>
          <div>Refunded: <strong style={{ color: '#fbbf24' }}>{formatXlm(f.refunded)}</strong></div>
          <div>Remaining locked: <strong style={{ color: '#93c5fd' }}>{formatXlm(f.locked)}</strong></div>
          <div>Milestones: <strong>{f.approvedMilestones}/{f.totalMilestones}</strong></div>
        </div>
        <div style={{ marginTop: 10, fontSize: '0.76rem', color: isDark ? 'rgba(255,255,255,0.7)' : 'rgba(0,0,0,0.7)' }}>
          Milestone completion: <strong>{f.milestoneCompletionPct.toFixed(2)}%</strong> · Payment progress: <strong>{f.paymentProgressPct.toFixed(2)}%</strong>
        </div>
        <div style={{ marginTop: 8, height: 8, borderRadius: 999, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
          <div data-testid="payment-progress-bar" style={{ width: `${Math.min(100, Math.max(0, f.paymentProgressPct))}%`, height: '100%', background: 'linear-gradient(90deg,#10b981,#3b82f6)' }} />
        </div>
      </div>
    );
  };
  const EmptyState = ({ icon, title, subtitle, btnLabel, onBtnClick }) => (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} style={{ textAlign: "center", padding: "60px 20px" }}>
      <div style={{ marginBottom: "12px", display: "flex", justifyContent: "center", color: "#94a3b8" }}>
        {React.isValidElement(icon) ? icon : <span style={{ fontSize: "3rem" }}>{icon}</span>}
      </div>
      <h3 style={{ color: isDark ? "#fff" : "#1a1a2e", margin: "0 0 8px" }}>{title}</h3>
      <p style={{ color: isDark ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.5)", marginBottom: "16px" }}>{subtitle}</p>
      {btnLabel && <button onClick={onBtnClick} style={{ padding: "10px 24px", background: "linear-gradient(135deg, #7c3aed, #4f46e5)", border: "none", borderRadius: "10px", color: "#fff", fontWeight: 600, cursor: "pointer" }}>{btnLabel}</button>}
    </motion.div>
  );

  const PostedJobCard = ({ job, i }) => {
    const statusKey = getStatusKey(job.status);
    const statusInfo = STATUS_COLORS[statusKey] || STATUS_COLORS[0];
    const token = SUPPORTED_TOKENS.find(t => t.contract === String(job.token)) || SUPPORTED_TOKENS[0];
    const amountVal = (Number(job.amount) / 10_000_000).toFixed(2);
    const freelancer = String(job.freelancer);
    const hasFreelancer = freelancer && freelancer !== walletAddress && freelancer.length > 10;
    const isSubmitted = statusKey === 2 || statusKey === "Submitted";
    const isInProgress = statusKey === 1 || statusKey === "InProgress";

    const meta = jobMetadata[String(job.id)] || {};
    const appCount = meta.applicants?.length || 0;

    return (
      <motion.div key={job.id} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.06 }} style={cardStyle}>
        <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "8px", marginBottom: "10px" }}>
          <div style={{ flex: 1 }}>
            <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "4px" }}>
              <h3 style={{ color: isDark ? "#fff" : "#1a1a2e", fontWeight: 700, margin: 0 }}>{job.title}</h3>
              {appCount > 0 && (
                <span style={{ background: "rgba(124, 58, 237, 0.15)", color: "#a78bfa", padding: "2px 8px", borderRadius: "6px", fontSize: "0.7rem", fontWeight: 800 }}>
<Users size={14} style={{display:'inline', verticalAlign:'text-bottom', marginRight:4}} /> {appCount} Applicants
                </span>
              )}
            </div>
            <p style={{ color: isDark ? "rgba(255,255,255,0.55)" : "rgba(0,0,0,0.55)", fontSize: "0.85rem", lineHeight: 1.5, margin: 0 }}>{job.description}</p>
          </div>
          <div style={{ textAlign: "right" }}><span style={{ display: "inline-block", padding: "4px 12px", borderRadius: "20px", background: statusInfo.bg, color: statusInfo.color, fontSize: "0.78rem", fontWeight: 700, marginBottom: "6px" }}>{statusInfo.label}</span><div style={{ color: "#34d399", fontFamily: "'JetBrains Mono', monospace", fontWeight: 700 }}>{amountVal} {token.symbol}</div></div>
        </div>
        <div style={{ fontSize: "0.72rem", color: isDark ? "rgba(255,255,255,0.35)" : "rgba(0,0,0,0.4)", fontFamily: "'JetBrains Mono', monospace", marginBottom: "12px" }}>Job #{job.id} • Posted by you {hasFreelancer && <span> â€¢ Freelancer: {shortenAddr(freelancer)}</span>}</div>
        {job.work_url && <div style={{ padding: "10px 14px", background: "rgba(99,102,241,0.08)", border: "1px solid rgba(99,102,241,0.18)", borderRadius: "10px", marginBottom: "12px", fontSize: "0.82rem", color: "#a5b4fc" }}>Work: <a href={String(job.work_url)} target="_blank" rel="noopener noreferrer" style={{ color: "#818cf8" }}>{String(job.work_url)}</a></div>}
        <FinancialSummary job={{ ...job, statusKey }} />
        {Array.isArray(job.milestones) && job.milestones.length > 0 && (
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: "0.8rem", fontWeight: 700, marginBottom: 8, color: isDark ? "#fff" : "#1a1a2e" }}>Milestones ({job.milestones.length})</div>
            {job.milestones.map((m, idx) => (
              <MilestoneCard
                key={idx}
                job={{ ...job, statusKey }}
                milestone={m}
                index={idx}
                isClient={true}
                isFreelancer={false}
                walletAddress={walletAddress}
                onApprove={(j, i) => {
                  const f = getJobFinancials(j);
                  if (!f.accountingOk) { alert('Accounting inconsistency detected. Approval blocked.'); return; }
                  const amount = formatXlm(j.milestones[i]?.amount || 0);
                  const remaining = (f.total - f.released - f.refunded - (toBigIntAmount(j.milestones[i]?.amount || 0)));
                  const ok = window.confirm(`Approve milestone #${i + 1}?\n\nMilestone: #${i + 1}\nAmount: ${amount}\nFreelancer: ${String(j.freelancer || '')}\nRemaining escrow after payment: ${formatXlm(remaining)}\n\nThis will release funds on-chain only after wallet signature + confirmation.`);
                  if (!ok) return;
                  onApprove?.(j.id, i);
                }}
                onDispute={(j, i) => setDisputeModal({ isOpen: true, jobId: j.id, jobTitle: j.title, counterParty: String(j.freelancer), milestoneIndex: i })}
                approving={false}
              />
            ))}
          </div>
        )}
        <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "center" }}>
          {(statusKey === 0 || statusKey === "Open") && actionBtn("linear-gradient(135deg, #dc2626, #b91c1c)", "Cancel Job", () => onCancel?.(job.id))}
          {(statusKey === 0 || statusKey === "Open") && actionBtn(
            "linear-gradient(135deg, #6366f1, #4f46e5)",
            `View Applicants (${appCount})`,
            () => setApplicantsModal({ isOpen: true, job }),
            <Users size={14} color="#fff" />
          )}
          {(statusKey === 3 || statusKey === "Completed") && hasFreelancer && actionBtn("linear-gradient(135deg, #f59e0b, #d97706)", "Rate", () => setRatingModal({ isOpen: true, jobId: job.id, jobTitle: job.title, targetWallet: freelancer, role: "client" }))}
          {(statusKey === 3 || statusKey === "Completed") && actionBtn("rgba(99, 102, 241, 0.15)", "Certificate", () => setCertModal({ isOpen: true, job }), <Award size={14} color="#a78bfa" />)}
          {hasFreelancer && (isInProgress || isSubmitted) && actionBtn("rgba(239, 68, 68, 0.15)", "Dispute", () => setDisputeModal({ isOpen: true, jobId: job.id, jobTitle: job.title, counterParty: freelancer, milestoneIndex: Number(job.current_milestone ?? 0) }), <ShieldAlert size={14} color="#f87171" />)}
          {hasFreelancer && <button onClick={() => navigate("/chat", { state: { recipientAddress: freelancer } })} style={{ padding: "9px 18px", background: "linear-gradient(135deg, #7c3aed, #4f46e5)", border: "none", borderRadius: "10px", color: "#fff", fontWeight: 600, fontSize: "0.85rem", cursor: "pointer" }}>ðŸ’¬ Chat</button>}
        </div>
      </motion.div>
    );
  };

  const AppliedJobCard = ({ job, i }) => {
    // job object here is actually the PROPOSAL document
    const status = job.status || "pending";
    const statusLabel = status.charAt(0).toUpperCase() + status.slice(1);
    const statusInfo = STATUS_COLORS[statusLabel] || STATUS_COLORS.Pending;
    const amountVal = Number(job.bidAmount || 0).toFixed(0);
    const clientAddress = job.clientAddress || "";

    return (
      <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.06 }} style={cardStyle}>
        <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "8px", marginBottom: "10px" }}>
          <div>
            <h3 style={{ color: isDark ? "#fff" : "#1a1a2e", fontWeight: 700, margin: "0 0 4px" }}>{job.jobTitle || "Untitled Job"}</h3>
            <span style={{ fontSize: "0.75rem", background: "rgba(255,255,255,0.05)", padding: "2px 8px", borderRadius: "6px", color: "rgba(255,255,255,0.4)" }}>Proposal ID: {job.id.slice(0, 8)}...</span>
          </div>
          <div style={{ textAlign: "right" }}>
            <span style={{ display: "inline-block", padding: "4px 12px", borderRadius: "6px", background: statusInfo.bg, color: statusInfo.color, fontSize: "0.7rem", fontWeight: 800, textTransform: "uppercase", marginBottom: "6px" }}>
              {status === "selected" ? "Selected - accept on-chain in Working Jobs" : status === "accepted" ? "Accepted (legacy metadata)" : statusInfo.label}
            </span>
            <div style={{ color: "#34d399", fontFamily: "'JetBrains Mono', monospace", fontWeight: 800 }}>{amountVal} XLM</div>
          </div>
        </div>

        <div style={{ fontSize: "0.72rem", color: isDark ? "rgba(255,255,255,0.35)" : "rgba(0,0,0,0.4)", fontFamily: "'JetBrains Mono', monospace", marginBottom: "12px" }}>
          Job #{job.jobId} • Client: {shortenAddr(clientAddress)}
        </div>

        <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", marginTop: "16px" }}>
           {actionBtn("rgba(99, 102, 241, 0.1)", "View Details", () => navigate(`/find-jobs?id=${job.jobId}`), <Eye size={14} color="#a78bfa" />)}
           {actionBtn("rgba(255,255,255,0.05)", "Message Client", () => navigate("/chat", { state: { recipientAddress: clientAddress } }), <MessageCircle size={14} color="#fff" />)}

           {status === "selected" && <span style={{ fontSize: "0.78rem", color: "#fbbf24", fontWeight: 600 }}>Open "Working Jobs" to review and accept on-chain.</span>}
           {status === "Completed" && actionBtn("rgba(16, 185, 129, 0.15)", "View Payment", () => navigate("/payment"), <CreditCard size={14} color="#34d399" />)}
        </div>
      </motion.div>
    );
  };

  const FreelanceJobCard = ({ job, i }) => {
    const statusKey = getStatusKey(job.status);
    const statusInfo = STATUS_COLORS[statusKey] || STATUS_COLORS[0];
    const token = SUPPORTED_TOKENS.find(t => t.contract === String(job.token)) || SUPPORTED_TOKENS[0];
    const amountVal = (Number(job.total_amount ?? job.amount ?? 0) / 10_000_000).toFixed(7).replace(/\.?0+$/, '');
    const isAssigned = statusKey === 1 || statusKey === "Assigned";
    const isInProgress = statusKey === 2 || statusKey === "InProgress";
    const isSubmitted = statusKey === 3 || statusKey === "Submitted";
    const isSelectedFreelancer = String(job.freelancer) === String(walletAddress);
    const url = workUrls[job.id] || "";
    const policyAccepted = !!acceptPolicyByJob[job.id];
    const accepting = !!acceptingByJob[job.id];

    return (
      <motion.div key={job.id} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.06 }} style={cardStyle}>
        <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "8px", marginBottom: "10px" }}>
          <div style={{ flex: 1 }}><h3 style={{ color: isDark ? "#fff" : "#1a1a2e", fontWeight: 700, margin: "0 0 4px" }}>{job.title}</h3><p style={{ color: isDark ? "rgba(255,255,255,0.55)" : "rgba(0,0,0,0.55)", fontSize: "0.85rem", lineHeight: 1.5, margin: 0 }}>{job.description}</p></div>
          <div style={{ textAlign: "right" }}><span style={{ display: "inline-block", padding: "4px 12px", borderRadius: "20px", background: statusInfo.bg, color: statusInfo.color, fontSize: "0.78rem", fontWeight: 700, marginBottom: "6px" }}>{statusInfo.label}</span><div style={{ color: "#34d399", fontFamily: "'JetBrains Mono', monospace", fontWeight: 700 }}>{amountVal} {token.symbol}</div></div>
        </div>
        <div style={{ fontSize: "0.72rem", color: isDark ? "rgba(255,255,255,0.35)" : "rgba(0,0,0,0.4)", fontFamily: "'JetBrains Mono', monospace", marginBottom: "12px", display: "flex", alignItems: "center", gap: "10px" }}>
          <span>Job #{job.id} • Client: {shortenAddr(String(job.client))}</span>
          {job.isRecentHire && (
            <span style={{
              background: "linear-gradient(135deg, #10b981, #3b82f6)",
              color: "#fff",
              padding: "2px 8px",
              borderRadius: "4px",
              fontSize: "0.6rem",
              fontWeight: 800,
              animation: "pulse 2s infinite"
            }}>
              NEW HIRE
            </span>
          )}
        </div>
        {isAssigned && isSelectedFreelancer && (
          <div style={{ marginBottom: "14px", padding: "14px", borderRadius: "12px", background: "rgba(99,102,241,0.08)", border: "1px solid rgba(99,102,241,0.25)" }}>
            <div style={{ color: "#c4b5fd", fontWeight: 800, marginBottom: 6 }}>You have been selected for this job.</div>
            <div style={{ fontSize: "0.82rem", color: isDark ? "rgba(255,255,255,0.75)" : "rgba(0,0,0,0.72)", lineHeight: 1.6 }}>
              <div><strong>Project:</strong> {job.title}</div>
              <div><strong>Total budget:</strong> {amountVal} {token.symbol}</div>
              <div><strong>Arbitrator:</strong> <span style={{ fontFamily: "'JetBrains Mono', monospace" }}>{String(job.arbiter || "Not set")}</span></div>
              <div><strong>Milestones:</strong> {(job.milestones || []).length || 0}</div>
              {(job.milestones || []).length > 0 && <div style={{ marginTop: 6 }}>{(job.milestones || []).map((m, idx) => (<div key={idx} style={{ fontSize: "0.78rem" }}>#{idx + 1}: {(Number(m.amount || 0) / 10_000_000).toFixed(7).replace(/\.?0+$/, '')} {token.symbol}</div>))}</div>}
              <div style={{ marginTop: 8, padding: "10px", borderRadius: 8, background: "rgba(245,158,11,0.08)", border: "1px solid rgba(245,158,11,0.2)", color: "#fcd34d" }}>
                <strong>7-day dispute policy:</strong> If a dispute is raised, only the arbitrator can resolve before 7 days. After 7 days, timeout settlement may refund the client if the current milestone was not submitted, or split only the disputed milestone 50/50 if submitted (future unsubmitted milestones refunded to client).
              </div>
            </div>
            <label style={{ display: "flex", gap: 8, alignItems: "flex-start", marginTop: 10, fontSize: "0.82rem", color: isDark ? "#fff" : "#1a1a2e" }}>
              <input type="checkbox" checked={policyAccepted} onChange={(e) => setAcceptPolicyByJob((p) => ({ ...p, [job.id]: e.target.checked }))} style={{ marginTop: 3 }} />
              <span>I understand and accept the escrow milestone and 7-day dispute policy before accepting this assignment.</span>
            </label>
            <div style={{ display: "flex", gap: 10, marginTop: 12, alignItems: "center", flexWrap: "wrap" }}>
              <button
                disabled={!policyAccepted || accepting}
                onClick={async () => {
                  if (!policyAccepted) return;
                  if (String(job.freelancer) !== String(walletAddress)) { alert("Only the selected freelancer can accept this assignment."); return; }
                  setAcceptingByJob((p) => ({ ...p, [job.id]: true }));
                  try { await onAcceptAssignment?.(job.id); }
                  catch (e) { alert(e?.message || "Failed to accept assignment."); }
                  finally { setAcceptingByJob((p) => ({ ...p, [job.id]: false })); }
                }}
                style={{ padding: "10px 16px", borderRadius: 10, border: "none", fontWeight: 700, cursor: (!policyAccepted || accepting) ? "not-allowed" : "pointer", background: (!policyAccepted || accepting) ? "rgba(255,255,255,0.12)" : "linear-gradient(135deg,#10b981,#059669)", color: "#fff" }}
              >
                {accepting ? "Accepting on-chain..." : "Accept Assignment"}
              </button>
              {!policyAccepted && <span style={{ fontSize: "0.75rem", color: "#fbbf24" }}>Accept the policy to continue.</span>}
            </div>
          </div>
        )}
        {isAssigned && !isSelectedFreelancer && (
          <div style={{ marginBottom: "12px", padding: "10px 12px", borderRadius: 10, background: "rgba(255,255,255,0.04)", color: "rgba(255,255,255,0.6)", fontSize: "0.82rem" }}>
            This job is assigned to another wallet. You cannot accept this assignment.
          </div>
        )}

        <FinancialSummary job={{ ...job, statusKey }} />
        {Array.isArray(job.milestones) && job.milestones.length > 0 && (
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: "0.8rem", fontWeight: 700, marginBottom: 8, color: isDark ? "#fff" : "#1a1a2e" }}>Milestones ({job.milestones.length})</div>
            {job.milestones.map((m, idx) => (
              <MilestoneCard
                key={idx}
                job={{ ...job, statusKey }}
                milestone={m}
                index={idx}
                isClient={false}
                isFreelancer={isSelectedFreelancer}
                walletAddress={walletAddress}
                onSubmit={() => {
                  const url = (workUrls[job.id] || '').trim();
                  if (!url) { alert('Enter a work URL for the current milestone first.'); return; }
                  if (!isSafeHttpsUrl(url)) { alert('Please enter a valid https:// work URL.'); return; }
                  onSubmitWork?.(job.id, url);
                }}
                onDispute={(j, i) => setDisputeModal({ isOpen: true, jobId: j.id, jobTitle: j.title, counterParty: String(j.client), milestoneIndex: i })}
                submitting={false}
              />
            ))}
          </div>
        )}
        {isInProgress && (
          <div style={{ marginBottom: "12px" }}>
            <label style={{ color: isDark ? "rgba(255,255,255,0.7)" : "rgba(0,0,0,0.7)", fontSize: "0.82rem", display: "block", marginBottom: "6px", fontWeight: 600 }}>Work URL / IPFS Proof</label>
            <div style={{ display: "flex", gap: "8px", marginBottom: "8px" }}>
              <input type="text" placeholder="https://..." value={url} onChange={(e) => setWorkUrls((p) => ({ ...p, [job.id]: e.target.value }))} style={{ flex: 1, padding: "9px 14px", borderRadius: "10px", background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.1)", color: "#fff" }} />
              {actionBtn("linear-gradient(135deg, #7c3aed, #4f46e5)", "Submit", () => {
                const v = url.trim();
                if (!v) return;
                if (!isSafeHttpsUrl(v)) { alert('Please enter a valid https:// work URL.'); return; }
                onSubmitWork?.(job.id, v);
              })}
            </div>
            <button
              onClick={handleIpfsButtonClick}
              style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: "8px", padding: "10px", background: "rgba(167,139,250,0.1)", border: "1px dashed rgba(167,139,250,0.3)", borderRadius: "10px", color: "#a78bfa", fontSize: "0.8rem", fontWeight: 600, cursor: "pointer" }}
            >
              <FileUp size={16} />
              Attach deliverable URL (no fake IPFS upload)
            </button>
          </div>
        )}

        <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "center" }}>
          {(statusKey === 3 || statusKey === "Completed") && actionBtn("linear-gradient(135deg, #f59e0b, #d97706)", "Rate Client", () => setRatingModal({ isOpen: true, jobId: job.id, jobTitle: job.title, targetWallet: String(job.client), role: "freelancer" }))}
          {(statusKey === 3 || statusKey === "Completed") && actionBtn("rgba(99, 102, 241, 0.15)", "Certificate", () => setCertModal({ isOpen: true, job }), <Award size={14} color="#a78bfa" />)}
          {(isInProgress || isSubmitted) && actionBtn("rgba(239, 68, 68, 0.15)", "Dispute", () => setDisputeModal({ isOpen: true, jobId: job.id, jobTitle: job.title, counterParty: String(job.client), milestoneIndex: Number(job.current_milestone ?? 0) }), <ShieldAlert size={14} color="#f87171" />)}
          <button onClick={() => navigate("/chat", { state: { recipientAddress: String(job.client) } })} style={{ padding: "9px 18px", background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: "10px", color: isDark ? "#a78bfa" : "#6d28d9", fontWeight: 600 }}>ðŸ’¬ Chat</button>
        </div>
      </motion.div>
    );
  };

  return (
    <div>
      {showDisputeSuccess && (
        <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} style={{ background: "rgba(16, 185, 129, 0.1)", border: "1px solid rgba(16, 185, 129, 0.3)", padding: "14px 20px", borderRadius: "12px", marginBottom: "20px", display: "flex", alignItems: "center", gap: "12px", color: "#10b981", fontWeight: 600 }}>
          <CheckCircle2 size={20} />
          Dispute action recorded. If raised on-chain, escrow actions are blocked by contract state until resolution/timeout.
          <button onClick={() => setShowDisputeSuccess(false)} style={{ marginLeft: "auto", background: "none", border: "none", color: "#10b981", cursor: "pointer", fontSize: "1.2rem" }}>×</button>
        </motion.div>
      )}

      {/* Primary Tab Navigation */}
      <div style={{ display: "flex", gap: "8px", background: isDark ? "rgba(255,255,255,0.03)" : "rgba(0,0,0,0.03)", padding: "6px", borderRadius: "18px", marginBottom: "28px", boxShadow: isDark ? "inset 0 2px 4px rgba(0,0,0,0.2)" : "inset 0 2px 4px rgba(0,0,0,0.05)" }}>
        <button style={subTabStyle("posted")} onClick={() => setSubTab("posted")}>
          <PlayCircle size={18} /> Posted by Me <span style={{ marginLeft: "8px", opacity: 0.7, background: "rgba(255,255,255,0.1)", padding: "2px 8px", borderRadius: "8px", fontSize: "0.75rem" }}>{postedJobs.length}</span>
        </button>
        <button style={subTabStyle("applied_proposals")} onClick={() => setSubTab("applied_proposals")}>
          <Clock size={18} /> My Applications <span style={{ marginLeft: "8px", opacity: 0.7, background: "rgba(255,255,255,0.1)", padding: "2px 8px", borderRadius: "8px", fontSize: "0.75rem" }}>{appliedJobs.length}</span>
        </button>
        <button style={subTabStyle("applied")} onClick={() => setSubTab("applied")}>
          <CheckCircle size={18} /> Working Jobs <span style={{ marginLeft: "8px", opacity: 0.7, background: "rgba(255,255,255,0.1)", padding: "2px 8px", borderRadius: "8px", fontSize: "0.75rem" }}>{freelanceJobs.length}</span>
        </button>
      </div>

      {subTab === "posted" && (
        initialLoading ? <div style={{ textAlign: "center", padding: "100px" }}><Loader2 className="animate-spin" /></div> :
        postedJobs.length === 0 ? <EmptyState icon={<SearchX size={48} />} title="No jobs posted" subtitle="Get started by posting a job." btnLabel="Post Job" onBtnClick={() => navigate("/escrow")} /> :
        postedJobs.map((j, i) => <PostedJobCard key={j.id} job={j} i={i} />)
      )}

      {subTab === "applied_proposals" && (
        loadingApplied ? <div style={{ textAlign: "center", padding: "100px" }}>Loading applications...</div> :
        appliedJobs.length === 0 ? <EmptyState icon={<Inbox size={48} />} title="No applications (yet)" subtitle="Explore jobs and start applying!" btnLabel="Find Jobs" onBtnClick={() => navigate("/find-jobs")} /> :
        appliedJobs.map((j, i) => <AppliedJobCard key={j.id} job={j} i={i} />)
      )}

      {subTab === "applied" && (
        initialLoading ? <div style={{ textAlign: "center", padding: "100px" }}>Loading jobs...</div> :
        freelanceJobs.length === 0 ? <EmptyState icon={<Briefcase size={48} />} title="No active work" subtitle="Check your applications to see if you were hired!" btnLabel="Check Applications" onBtnClick={() => setSubTab("applied_proposals")} /> :
        freelanceJobs.map((j, i) => <FreelanceJobCard key={j.id} job={j} i={i} />)
      )}

      <RatingModal isOpen={ratingModal.isOpen} onClose={() => setRatingModal((p) => ({ ...p, isOpen: false }))} jobId={ratingModal.jobId} jobTitle={ratingModal.jobTitle} targetWallet={ratingModal.targetWallet} role={ratingModal.role} />
      <DisputeModal isOpen={disputeModal.isOpen} onClose={() => setDisputeModal((p) => ({ ...p, isOpen: false }))} jobId={disputeModal.jobId} jobTitle={disputeModal.jobTitle} walletAddress={walletAddress} counterParty={disputeModal.counterParty} milestoneIndex={disputeModal.milestoneIndex ?? 0} onRaiseDispute={onRaiseDispute} onSuccess={() => { setShowDisputeSuccess(true); setTimeout(() => setShowDisputeSuccess(false), 5000); }} />
      <CertificateModal isOpen={certModal.isOpen} onClose={() => setCertModal({ isOpen: false, job: null })} job={certModal.job} />
      <ViewApplicantsModal
        isOpen={applicantsModal.isOpen}
        onClose={() => setApplicantsModal({ isOpen: false, job: null })}
        job={applicantsModal.job}
        walletAddress={walletAddress}
        onHire={async (jobId, freelancerAddress) => {
          if (!onAssignFreelancer) throw new Error("Assign action is not available.");
          return await onAssignFreelancer(jobId, freelancerAddress);
        }}
      />
    </div>
  );
}
