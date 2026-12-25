import React, { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Users, CheckCircle, XCircle,
  MessageSquare, ChevronDown, ChevronUp, X, Star
} from "lucide-react";
import { db } from "../firebase";
import {
  collection, query, where, onSnapshot,
  doc, updateDoc, addDoc, getDoc, serverTimestamp
} from "firebase/firestore";

const shortenAddr = (addr) => {
  if (!addr || typeof addr !== "string") return "";
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
};

export default function ViewApplicantsModal({
  isOpen, onClose, job, walletAddress, onHire
}) {
  // onHire is expected to perform ON-CHAIN assign_freelancer(jobId, freelancerAddress) and return tx result.
  const [proposals, setProposals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState(null);
  const [hiringId, setHiringId] = useState(null);
  const [freelancerProfiles, setFreelancerProfiles] = useState({});

  useEffect(() => {
    if (!isOpen || !job?.id) return;
    setLoading(true);

    const q = query(
      collection(db, "proposals"),
      where("jobId", "==", String(job.id))
    );

    const unsub = onSnapshot(q, async (snap) => {
      const data = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

      // Batch-fetch profiles in parallel; allSettled silences offline errors
      const uncachedAddresses = data
        .map((p) => p.freelancerAddress)
        .filter((addr, idx, arr) => arr.indexOf(addr) === idx)
        .filter((addr) => addr && !freelancerProfiles[addr]);

      if (uncachedAddresses.length > 0) {
        const results = await Promise.allSettled(
          uncachedAddresses.map((addr) => getDoc(doc(db, "users", addr)))
        );
        const newProfiles = {};
        results.forEach((result, i) => {
          if (result.status === "fulfilled" && result.value.exists()) {
            newProfiles[uncachedAddresses[i]] = result.value.data();
          }
          // rejected silently ignored - offline is expected
        });
        if (Object.keys(newProfiles).length > 0) {
          setFreelancerProfiles((prev) => ({ ...prev, ...newProfiles }));
        }
      }

      data.sort((a, b) => {
        const order = { pending: 0, accepted: 1, rejected: 2 };
        return (order[a.status] ?? 3) - (order[b.status] ?? 3);
      });
      setProposals(data);
      setLoading(false);
    });

    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, job?.id]);

  const handleHire = async (proposal) => {
    const jobClient = String(job?.client || "");
    const jobArbiter = String(job?.arbiter || "");
    const freelancer = String(proposal.freelancerAddress || "");
    if (String(walletAddress) !== jobClient) { alert("Only the job owner can assign a freelancer."); return; }
    const statusKey = (job?.status && typeof job.status === "object") ? Object.keys(job.status)[0] : job?.status;
    if (!(statusKey === "Open" || statusKey === 0 || statusKey === "0")) { alert("Job is not open for assignment."); return; }
    if (freelancer === jobClient) { alert("You cannot assign yourself."); return; }
    if (jobArbiter && freelancer === jobArbiter) { alert("Freelancer cannot be the arbitrator."); return; }
    if (!window.confirm(`Assign ${shortenAddr(freelancer)} as freelancer for this job? This requires an on-chain wallet transaction.`)) return;

    setHiringId(proposal.id);
    try {
      // On-chain assignment is the source of truth.
      await onHire?.(job.id, freelancer, proposal);

      // Off-chain metadata only (non-authoritative).
      const others = proposals.filter((p) => p.id !== proposal.id && p.status === "pending");
      await Promise.allSettled([
        updateDoc(doc(db, "proposals", proposal.id), { status: "selected", selectedAt: serverTimestamp(), onChainAssigned: true }),
        ...others.map((p) => updateDoc(doc(db, "proposals", p.id), { status: "not_selected", updatedAt: serverTimestamp() })),
        updateDoc(doc(db, "jobs", String(job.id)), { selectedFreelancer: freelancer, updatedAt: serverTimestamp() }),
        addDoc(collection(db, "notifications"), {
          toWallet: freelancer,
          userId: freelancer,
          message: "You were selected for a job. Open My Jobs to accept the assignment on-chain.",
          title: "Job Assignment Pending Acceptance",
          jobId: String(job.id),
          jobTitle: job.title,
          type: "assignment_selected",
          read: false,
          timestamp: serverTimestamp(),
          createdAt: new Date(),
        }),
      ]);

      alert("Freelancer assigned on-chain. They must accept the assignment from My Jobs.");
      onClose();
    } catch (e) {
      console.error("Assign error:", e);
      alert(`Assignment failed: ${e?.message || "Please check wallet/transaction and try again."}`);
    } finally {
      setHiringId(null);
    }
  };

  const handleReject = async (proposal) => {
    try {
      await updateDoc(doc(db, "proposals", proposal.id), {
        status: "rejected",
        rejectedAt: serverTimestamp(),
      });
      alert("Application rejected");
    } catch (e) {
      console.error("Reject error:", e);
    }
  };

  if (!isOpen || !job) return null;

  const ProposalCard = ({ proposal, i }) => {
    const isExpanded = expandedId === proposal.id;
    const isHiring = hiringId === proposal.id;
    const profile = freelancerProfiles[proposal.freelancerAddress] || {};
    const createdDate = proposal.createdAt?.toDate
      ? proposal.createdAt.toDate().toLocaleString()
      : "Recently";

    return (
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: i * 0.05 }}
        style={{
          background: proposal.status === "accepted" ? "rgba(16,185,129,0.06)" : "rgba(255,255,255,0.03)",
          border: proposal.status === "accepted" ? "1px solid rgba(16,185,129,0.25)" : "1px solid rgba(255,255,255,0.07)",
          borderRadius: "16px",
          padding: "16px 20px",
          marginBottom: "10px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "12px", flex: 1 }}>
            <div style={{
              width: "40px", height: "40px", borderRadius: "50%",
              background: "linear-gradient(135deg, #6366f1, #a855f7)",
              display: "flex", alignItems: "center", justifyContent: "center",
              color: "#fff", fontWeight: 800, fontSize: "0.85rem",
            }}>
              {proposal.freelancerAddress?.slice(0, 2).toUpperCase()}
            </div>
            <div>
              <div style={{ color: "#fff", fontWeight: 700, fontSize: "0.9rem", display: "flex", alignItems: "center", gap: "8px" }}>
                {shortenAddr(proposal.freelancerAddress)}
                {profile.rating && (
                  <span style={{ color: "#fbbf24", fontSize: "0.75rem", display: "flex", alignItems: "center", gap: "2px" }}>
                    <Star size={12} fill="#fbbf24" /> {profile.rating}
                  </span>
                )}
              </div>
              <div style={{ color: "rgba(255,255,255,0.35)", fontSize: "0.72rem" }}>{createdDate}</div>
            </div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div style={{ color: "#34d399", fontWeight: 800, fontSize: "1rem" }}>{proposal.bidAmount} XLM</div>
            <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "0.7rem", textTransform: "uppercase" }}>{proposal.status}</div>
          </div>
          <button aria-label="Expand proposal" onClick={() => setExpandedId(isExpanded ? null : proposal.id)} style={{ background: "transparent", border: "none", color: "rgba(255,255,255,0.3)", cursor: "pointer" }}>
            {isExpanded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
          </button>
        </div>

        <AnimatePresence>
          {isExpanded && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} style={{ overflow: "hidden" }}>
              <div style={{ marginTop: "16px", paddingTop: "16px", borderTop: "1px solid rgba(255,255,255,0.06)" }}>
                <div style={{ color: "rgba(255,255,255,0.3)", fontSize: "0.7rem", fontWeight: 600, marginBottom: "8px", display: "flex", alignItems: "center", gap: "6px" }}>
                  <MessageSquare size={12} /> PROPOSAL MESSAGE
                </div>
                <p style={{ color: "rgba(255,255,255,0.7)", fontSize: "0.85rem", background: "rgba(255,255,255,0.02)", padding: "12px", borderRadius: "10px", margin: "0 0 16px" }}>
                  {proposal.coverLetter || "No message provided."}
                </p>
                {profile.skills && profile.skills.length > 0 && (
                  <div style={{ marginBottom: "16px" }}>
                    <div style={{ color: "rgba(255,255,255,0.3)", fontSize: "0.7rem", fontWeight: 600, marginBottom: "8px" }}>SKILLS</div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                      {profile.skills.map((s) => (
                        <span key={s} style={{ background: "rgba(99,102,241,0.1)", color: "#a5b4fc", fontSize: "0.7rem", padding: "3px 8px", borderRadius: "4px" }}>{s}</span>
                      ))}
                    </div>
                  </div>
                )}
                {proposal.status === "pending" && String(job.client) === walletAddress && (
                  <div style={{ display: "flex", gap: "10px" }}>
                    <button
                      onClick={() => handleHire(proposal)}
                      disabled={isHiring}
                      style={{ flex: 1, padding: "10px", background: "linear-gradient(135deg, #10b981, #059669)", border: "none", borderRadius: "8px", color: "#fff", fontWeight: 700, cursor: isHiring ? "not-allowed" : "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: "6px" }}
                    >
                      <CheckCircle size={16} /> {isHiring ? "Assigning on-chain..." : "Assign Freelancer"}
                    </button>
                    <button
                      onClick={() => handleReject(proposal)}
                      disabled={isHiring}
                      style={{ padding: "10px 16px", background: "rgba(239,68,68,0.1)", border: "1px solid rgba(239,68,68,0.3)", borderRadius: "8px", color: "#f87171", fontWeight: 700, cursor: isHiring ? "not-allowed" : "pointer" }}
                    >
                      <XCircle size={16} />
                    </button>
                  </div>
                )}
                {proposal.status === "selected" && (
                  <div style={{ padding: "10px 12px", borderRadius: 8, background: "rgba(245,158,11,0.12)", color: "#fbbf24", fontSize: "0.82rem", fontWeight: 600 }}>
                    Selected for on-chain assignment. Waiting for freelancer to accept on-chain.
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    );
  };

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(8,13,26,0.9)", backdropFilter: "blur(10px)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1100, padding: "20px" }}>
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        style={{ background: "#0f172a", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "20px", width: "100%", maxWidth: "550px", padding: "24px", maxHeight: "80vh", overflow: "hidden", display: "flex", flexDirection: "column" }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
          <div>
            <h2 style={{ color: "#fff", fontSize: "1.25rem", margin: 0, display: "flex", alignItems: "center", gap: "10px" }}>
              <Users size={20} color="#6366f1" /> Applicants
            </h2>
            <p style={{ color: "rgba(255,255,255,0.4)", fontSize: "0.75rem", margin: "4px 0 0" }}>{job.title} \u2022 {proposals.length} total</p>
          </div>
          <button onClick={onClose} style={{ background: "transparent", border: "none", color: "rgba(255,255,255,0.3)", cursor: "pointer" }}>
            <X size={24} />
          </button>
        </div>
        <div style={{ overflowY: "auto", flex: 1, paddingRight: "4px" }}>
          {loading ? (
            <div style={{ textAlign: "center", padding: "40px", color: "rgba(255,255,255,0.4)" }}>Loading candidates...</div>
          ) : proposals.length === 0 ? (
            <div style={{ textAlign: "center", padding: "60px 20px", color: "rgba(255,255,255,0.3)" }}>No applicants yet.</div>
          ) : (
            proposals.map((p, i) => <ProposalCard key={p.id} proposal={p} i={i} />)
          )}
        </div>
      </motion.div>
    </div>
  );
}
