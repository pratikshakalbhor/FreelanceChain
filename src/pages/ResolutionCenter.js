/* global BigInt */
import React, { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";

import { ShieldAlert, Calendar, ExternalLink, ShieldCheck, Scale, AlertCircle } from "lucide-react";
import { useEscrow, getStatusKey } from "../hooks/useEscrow";
import { stroopsToXlmString } from "../utils/escrowMath";
import { computeTimeoutSettlement, getCountdownParts, DISPUTE_TIMEOUT_SECS } from "../utils/disputeTimeout";
import { db } from "../firebase";
import { collection, getDocs, query, where } from "firebase/firestore";
import "./ResolutionCenter.css";

const isDisputed = (job) => getStatusKey(job.status) === 5;
const isTimeoutEligibleBy = (job, nowSec) => isDisputed(job) && (Number(nowSec) - Number(job.dispute_raised_at || 0) >= DISPUTE_TIMEOUT_SECS);
const isResolvedLike = (job) => [4, 6].includes(getStatusKey(job.status)); // Completed/Refunded

export default function ResolutionCenter({ walletAddress }) {
  const { jobs, loading, handleResolveDispute, handleTimeoutResolve, refresh } = useEscrow();
  const [activeTab, setActiveTab] = useState("active");
  const [selected, setSelected] = useState(null);
  const [metaMap, setMetaMap] = useState({});
  const [amounts, setAmounts] = useState({ freelancer: "", client: "" });
  const amountsRef = React.useRef(amounts);
  useEffect(() => { amountsRef.current = amounts; }, [amounts]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [timeoutConfirmOpen, setTimeoutConfirmOpen] = useState(false);
  const [nowSecState, setNowSecState] = useState(Math.floor(Date.now() / 1000));

  useEffect(() => { refresh?.(); }, [refresh]);

  useEffect(() => {
    const id = setInterval(() => setNowSecState(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!walletAddress) return;
    (async () => {
      try {
        const q1 = query(collection(db, "disputes"), where("raisedBy", "==", walletAddress));
        const q2 = query(collection(db, "disputes"), where("againstWallet", "==", walletAddress));
        const [s1, s2] = await Promise.all([getDocs(q1), getDocs(q2)]);
        const map = {};
        [...s1.docs, ...s2.docs].forEach((d) => { const data = d.data(); map[String(data.jobId)] = { id: d.id, ...data }; });
        setMetaMap(map);
      } catch (_) { /* off-chain metadata unavailable; on-chain remains authoritative */ }
    })();
  }, [walletAddress]);

  const mine = (jobs || []).filter((j) => [j.client, j.freelancer, j.arbiter].includes(walletAddress));
  const activeDisputes = mine.filter(isDisputed);
  const awaitingArbitration = activeDisputes.filter((j) => !isTimeoutEligibleBy(j, nowSecState));
  const timeoutEligible = activeDisputes.filter((j) => isTimeoutEligibleBy(j, nowSecState));
  const myArbitrationCases = (jobs || []).filter((j) => j.arbiter === walletAddress && isDisputed(j));
  const resolvedDisputes = mine.filter((j) => isResolvedLike(j) && (Number(j.dispute_raised_at || 0) > 0 || !!metaMap[String(j.id)]));

  const lists = {
    active: activeDisputes,
    awaiting: awaitingArbitration,
    timeout: timeoutEligible,
    resolved: resolvedDisputes,
    arbitrator: myArbitrationCases,
  };
  const list = lists[activeTab] || [];

  const selectedJob = selected ? (jobs || []).find((j) => String(j.id) === String(selected.id)) || selected : null;
  const meta = selectedJob ? metaMap[String(selectedJob.id)] : null;

  const openDetails = (job) => { setSelected(job); setError(""); setConfirmOpen(false); setAmounts({ freelancer: "", client: "" }); };

  const parseStroops = (v) => {
    const s = String(v ?? "").trim();
    if (!/^\d+(\.\d{1,7})?$/.test(s)) return null;
    const [a,b=""] = s.split(".");
    return BigInt(a) * 10000000n + BigInt((b+"0000000").slice(0,7));
  };

  const remaining = selectedJob ? (BigInt(selectedJob.deposited_amount || 0) - BigInt(selectedJob.released_amount || 0) - BigInt(selectedJob.refunded_amount || 0)) : 0n;
  const released = selectedJob ? BigInt(selectedJob.released_amount || 0) : 0n;

  const validateSettlement = () => {
    const a = amountsRef.current || amounts;
    if (!selectedJob) return "No dispute selected.";
    if (!walletAddress) return "Connect a wallet.";
    if (selectedJob.arbiter !== walletAddress) return "Only the designated arbitrator can submit settlement.";
    if (!isDisputed(selectedJob)) return "This dispute is not active on-chain.";
    const fa = parseStroops(selectedJob ? a.freelancer : "");
    const ca = parseStroops(selectedJob ? a.client : "");
    if (fa === null || ca === null) return "Enter valid XLM amounts (max 7 decimals).";
    if (fa < 0n || ca < 0n) return "Amounts cannot be negative.";
    if (remaining <= 0n) return "No locked funds remaining to settle.";
    if (fa + ca !== remaining) return "Freelancer award + client refund must equal remaining locked funds.";
    return "";
  };

  const submitSettlement = async () => {
    setError("");
    const err = validateSettlement();
    if (err) { setError(err); return; }
    setBusy(true);
    try {
      const a = amountsRef.current || amounts;
      const fa = parseStroops(a.freelancer);
      const ca = parseStroops(a.client);
      await refresh?.();
      await handleResolveDispute(selectedJob.id, fa.toString(), ca.toString());
      setConfirmOpen(false);
      setSelected(null);
      await refresh?.();
    } catch (e) {
      setError(e?.message || "Settlement failed.");
      await refresh?.();
    } finally {
      setBusy(false);
    }
  };

  const getTimeoutPreview = (job) => {
    try { return { ok: true, value: computeTimeoutSettlement(job) }; }
    catch (e) { return { ok: false, error: e?.message || "Invalid accounting" }; }
  };

  const submitTimeoutResolve = async () => {
    if (!selectedJob) return;
    setError("");
    if (!walletAddress || (walletAddress !== selectedJob.client && walletAddress !== selectedJob.freelancer)) {
      setError("Only the client or assigned freelancer can trigger timeout resolution."); return;
    }
    const preview = getTimeoutPreview(selectedJob);
    if (!preview.ok) { setError(preview.error); return; }
    const countdown = getCountdownParts(selectedJob.dispute_raised_at, nowSecState);
    if (!countdown.available || !countdown.expired) { setError("Timeout deadline has not been reached yet."); return; }
    setBusy(true);
    try {
      await refresh?.();
      await handleTimeoutResolve(selectedJob.id);
      setTimeoutConfirmOpen(false);
      setSelected(null);
      await refresh?.();
    } catch (e) {
      const msg = e?.message || "Timeout settlement failed.";
      setError(/already|resolved|DisputeNotActive|InvalidState/i.test(msg) ? "This dispute has already been resolved." : msg);
      await refresh?.();
    } finally {
      setBusy(false);
    }
  };

  const fmtTimeLeft = (raisedAt) => {
    const end = Number(raisedAt || 0) + DISPUTE_TIMEOUT_SECS;
    const diff = end - Number(nowSecState || 0);
    if (diff <= 0) return "Timeout eligible now";
    const d = Math.floor(diff / 86400); const h = Math.floor((diff % 86400) / 3600);
    return `${d}d ${h}h remaining`;
  };

  const DisputeCard = ({ d }) => (
    <motion.div className="dispute-card" onClick={() => openDetails(d)}>
      <div className="dispute-card-header">
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <span className="status-badge status-open">{isTimeoutEligibleBy(d, nowSecState) ? "Timeout Eligible" : "Disputed"}</span>
          {d.arbiter === walletAddress && <span className="party-badge initiator">Arbitrator</span>}
        </div>
        <div className="dispute-date-box"><Calendar size={12} />#{d.id}</div>
      </div>
      <div className="dispute-card-body">
        <h3 className="dispute-job-title">{d.title || "Untitled Job"}</h3>
        <div className="dispute-reason-tag"><AlertCircle size={14} />Milestone {Number(d.disputed_milestone || 0) + 1} • {fmtTimeLeft(d.dispute_raised_at)}</div>
        <p className="dispute-preview-desc">Locked: {stroopsToXlmString(BigInt(d.deposited_amount||0)-BigInt(d.released_amount||0)-BigInt(d.refunded_amount||0))} XLM</p>
      </div>
      <div className="dispute-card-footer">
        <span className="case-id">Job #{d.id}</span>
        <button className="view-details-btn">View Details <ExternalLink size={14} /></button>
      </div>
    </motion.div>
  );

  return (
    <div className="resolution-center-container">
      <div className="resolution-header">
        <div>
          <h1>Resolution Center</h1>
          <p>On-chain dispute management for Soroban escrow jobs. Contract state is authoritative.</p>
        </div>
        <div className="stat-pill"><ShieldAlert size={18} /><span>{activeDisputes.length} Active Disputes</span></div>
      </div>

      <div className="resolution-tabs">
        {[
          ["active", `Active (${activeDisputes.length})`],
          ["awaiting", `Awaiting Arbitration (${awaitingArbitration.length})`],
          ["timeout", `Timeout Eligible (${timeoutEligible.length})`],
          ["arbitrator", `My Arbitration Cases (${myArbitrationCases.length})`],
          ["resolved", `Resolved (${resolvedDisputes.length})`],
        ].map(([k, label]) => (
          <button key={k} className={`tab-btn ${activeTab === k ? "active" : ""}`} onClick={() => setActiveTab(k)}>{label}</button>
        ))}
      </div>

      <AnimatePresence mode="wait">
        {!selectedJob ? (
          <motion.div key="list" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="disputes-list-grid">
            {loading ? <div className="empty-state"><p>Loading on-chain disputes...</p></div>
              : list.length === 0 ? <div className="empty-state"><ShieldCheck size={48} color="#10b981" /><h3>No cases in this section</h3><p>On-chain state shows no matching disputes.</p></div>
              : list.map((d) => <DisputeCard d={d} key={d.id} />)}
          </motion.div>
        ) : (
          <motion.div key="detail" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 16, padding: 20, color: "#fff" }}>
            <button className="view-details-btn" onClick={() => setSelected(null)}>Back</button>
            <h2 style={{ marginTop: 12 }}>{selectedJob.title} (Job #{selectedJob.id})</h2>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 10, marginTop: 12 }}>
              <div><strong>Status:</strong> {isDisputed(selectedJob) ? "Disputed (on-chain)" : String(getStatusKey(selectedJob.status))}</div>
              <div><strong>Client:</strong> {selectedJob.client}</div>
              <div><strong>Freelancer:</strong> {selectedJob.freelancer}</div>
              <div><strong>Arbitrator:</strong> {selectedJob.arbiter}</div>
              <div><strong>Disputed milestone:</strong> {Number(selectedJob.disputed_milestone || 0) + 1}</div>
              <div><strong>Milestone amount:</strong> {stroopsToXlmString(BigInt((selectedJob.milestones?.[Number(selectedJob.disputed_milestone||0)]?.amount) || 0))} XLM</div>
              <div><strong>Total deposited:</strong> {stroopsToXlmString(selectedJob.deposited_amount || 0)} XLM</div>
              <div><strong>Previously released:</strong> {stroopsToXlmString(selectedJob.released_amount || 0)} XLM</div>
              <div><strong>Remaining locked:</strong> {stroopsToXlmString(remaining)} XLM</div>
              <div><strong>Dispute raised at:</strong> {selectedJob.dispute_raised_at ? new Date(Number(selectedJob.dispute_raised_at) * 1000).toLocaleString() : "N/A"}</div>
              <div><strong>Timeout deadline:</strong> {selectedJob.dispute_raised_at ? new Date((Number(selectedJob.dispute_raised_at) + DISPUTE_TIMEOUT_SECS) * 1000).toLocaleString() : "N/A"}</div>
              <div><strong>Timeout status:</strong> {isTimeoutEligibleBy(selectedJob, nowSecState) ? "Eligible now (timeout_resolve available)" : fmtTimeLeft(selectedJob.dispute_raised_at)}</div>
            </div>
            <div style={{ marginTop: 14, padding: 12, borderRadius: 10, background: "rgba(255,255,255,0.04)" }}>
              <strong>On-chain dispute reason:</strong> {selectedJob.dispute_reason || "(none / unavailable)"}
              <div style={{ marginTop: 8, fontSize: 12, opacity: 0.7 }}>On-chain reason is public. Off-chain evidence is supporting only and may be unavailable.</div>
              {selectedJob.work_url ? <div style={{ marginTop: 8 }}><strong>Submission URL (on-chain):</strong> <a href={selectedJob.work_url} target="_blank" rel="noreferrer" style={{ color: "#93c5fd" }}>{selectedJob.work_url}</a></div> : <div style={{ marginTop: 8 }}><strong>Submission URL:</strong> unavailable</div>}
              {meta ? <div style={{ marginTop: 8 }}><strong>Off-chain metadata (non-authoritative):</strong> {meta.description || meta.reason || "Available"}{meta.txHash ? <span> • tx: {meta.txHash}</span> : null}</div> : <div style={{ marginTop: 8, opacity: 0.7 }}>Off-chain dispute metadata: unavailable.</div>}
            </div>

            {isDisputed(selectedJob) && (
              <div style={{ marginTop: 14, padding: 12, borderRadius: 10, background: "rgba(239,68,68,0.08)", border: "1px solid rgba(239,68,68,0.2)" }}>
                <strong>Escrow frozen.</strong> Ordinary milestone submission/approval/payment release/cancellation are blocked while disputed. Only authorized dispute resolution actions apply.
              </div>
            )}

            {isDisputed(selectedJob) && (() => {
              const cd = getCountdownParts(selectedJob.dispute_raised_at, nowSecState);
              const preview = getTimeoutPreview(selectedJob);
              const isParty = walletAddress === selectedJob.client || walletAddress === selectedJob.freelancer;
              const canTimeout = isParty && cd.available && cd.expired && preview.ok;
              const progress = cd.available ? Math.min(100, Math.max(0, ((DISPUTE_TIMEOUT_SECS - cd.totalSeconds) / DISPUTE_TIMEOUT_SECS) * 100)) : 0;
              return (
                <div style={{ marginTop: 16, padding: 16, borderRadius: 12, background: "rgba(245,158,11,0.08)", border: "1px solid rgba(245,158,11,0.2)" }}>
                  <h3 style={{ marginTop: 0 }}>7-Day Timeout Countdown</h3>
                  {!cd.available ? <div>Missing dispute timestamp. Timeout cannot be calculated.</div> : (
                    <>
                      <div style={{ fontSize: 13, lineHeight: 1.8 }}>
                        <div>Dispute created: {new Date(Number(selectedJob.dispute_raised_at) * 1000).toLocaleString()}</div>
                        <div>Deadline: {new Date(cd.deadline * 1000).toLocaleString()}</div>
                        <div><strong>Remaining:</strong> {cd.expired ? "Expired" : `${cd.days}d ${cd.hours}h ${cd.minutes}m ${cd.seconds}s`}</div>
                        <div><strong>Timeout eligible:</strong> {cd.expired ? "Yes" : "No"}</div>
                      </div>
                      <div style={{ marginTop: 8, height: 8, background: "rgba(255,255,255,0.1)", borderRadius: 999 }}>
                        <div style={{ width: `${progress}%`, height: "100%", background: cd.expired ? "#34d399" : "#f59e0b", borderRadius: 999 }} />
                      </div>
                      <div style={{ marginTop: 6, fontSize: 12, opacity: 0.7 }}>Visual countdown uses local time; transaction eligibility is validated against on-chain/ledger state on submit.</div>
                    </>
                  )}

                  <div style={{ marginTop: 12, padding: 12, borderRadius: 10, background: "rgba(255,255,255,0.04)" }}>
                    <strong>Timeout settlement preview (deterministic, non-binding until confirmed):</strong>
                    {!preview.ok ? <div style={{ color: "#fca5a5", marginTop: 6 }}>{preview.error}</div> : (
                      <div style={{ fontSize: 13, lineHeight: 1.8, marginTop: 6 }}>
                        <div>Case: {preview.value.caseType === "A_UNSUBMITTED" ? "A — current milestone not submitted (full remaining refund to client)" : "B — current milestone submitted (disputed milestone split 50/50; future unsubmitted refunded to client)"}</div>
                        <div>Disputed milestone: {Number(selectedJob.disputed_milestone || 0) + 1} ({preview.value.disputedSubmitted ? "Submitted" : "Not submitted"})</div>
                        <div>Previously released: {stroopsToXlmString(preview.value.previouslyReleased)} XLM</div>
                        <div>Remaining locked: {stroopsToXlmString(preview.value.remaining)} XLM</div>
                        <div>Freelancer award: {stroopsToXlmString(preview.value.freelancerAward)} XLM</div>
                        <div>Client refund: {stroopsToXlmString(preview.value.clientRefund)} XLM</div>
                        <div>Final remaining after settlement: {stroopsToXlmString(preview.value.finalRemaining)} XLM</div>
                        <div style={{ opacity: 0.75 }}>Odd smallest stroop remainder goes to client (Case B). Previously released payments preserved.</div>
                      </div>
                    )}
                  </div>

                  {isParty && (
                    <div style={{ marginTop: 12 }}>
                      <div style={{ fontSize: 12, opacity: 0.75, marginBottom: 8 }}>Arbitrator may still resolve after deadline while disputed (contract allows). If either settlement wins first, refresh and stop.</div>
                      {!timeoutConfirmOpen ? (
                        <button disabled={busy || !canTimeout} onClick={() => { setError(""); setTimeoutConfirmOpen(true); }} style={{ padding: "10px 14px" }}>
                          {busy ? "Processing..." : "Resolve After Timeout"}
                        </button>
                      ) : (
                        <div style={{ marginTop: 8, padding: 12, border: "1px solid rgba(255,255,255,0.15)", borderRadius: 10 }}>
                          <div style={{ fontWeight: 700 }}>Confirm timeout settlement</div>
                          <div style={{ fontSize: 13, lineHeight: 1.8, marginTop: 6 }}>
                            <div>Job: #{selectedJob.id}</div>
                            <div>Freelancer award: {preview.ok ? stroopsToXlmString(preview.value.freelancerAward) : "-"} XLM</div>
                            <div>Client refund: {preview.ok ? stroopsToXlmString(preview.value.clientRefund) : "-"} XLM</div>
                          </div>
                          <div style={{ display:"flex", gap:8, marginTop:10 }}>
                            <button disabled={busy || !canTimeout} onClick={submitTimeoutResolve}>{busy ? "Signing/Confirming..." : "Confirm & Sign Timeout Settlement"}</button>
                            <button disabled={busy} onClick={() => setTimeoutConfirmOpen(false)}>Cancel</button>
                          </div>
                        </div>
                      )}
                      {!canTimeout && <div style={{ marginTop: 8, fontSize: 12, opacity: 0.75 }}>{!cd.expired ? "Button unlocks after the 7-day deadline." : !preview.ok ? "Settlement preview invalid; cannot submit." : "Only client/freelancer can trigger timeout resolution."}</div>}
                    </div>
                  )}
                </div>
              );
            })()}

            {isDisputed(selectedJob) && selectedJob.arbiter === walletAddress && (
              <div style={{ marginTop: 16, padding: 16, borderRadius: 12, background: "rgba(99,102,241,0.08)", border: "1px solid rgba(99,102,241,0.2)" }}>
                <h3 style={{ marginTop: 0 }}><Scale size={16} /> Arbitrator Settlement (on-chain)</h3>
                <p style={{ fontSize: 13, opacity: 0.8 }}>Only the designated arbitrator can submit. Re-read on-chain state before signing. Settlement is a blockchain transaction and may be irreversible after confirmation.</p>
                <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))" }}>
                  <label>Freelancer award (XLM)<input value={amounts.freelancer} onChange={(e)=>{ const v=e.target.value; const n={...amountsRef.current, freelancer:v}; amountsRef.current=n; setAmounts(n); }} placeholder="0.0000000" style={{ width:"100%", marginTop:4 }} /></label>
                  <label>Client refund (XLM)<input value={amounts.client} onChange={(e)=>{ const v=e.target.value; const n={...amountsRef.current, client:v}; amountsRef.current=n; setAmounts(n); }} placeholder="0.0000000" style={{ width:"100%", marginTop:4 }} /></label>
                </div>
                <div style={{ marginTop: 10, fontSize: 13, opacity: 0.85 }}>
                  Current locked balance: {stroopsToXlmString(remaining)} XLM. Previously released: {stroopsToXlmString(released)} XLM (preserved).
                </div>
                {error && <div style={{ marginTop: 10, color: "#fca5a5" }}>{error}</div>}
                {!confirmOpen ? (
                  <button disabled={busy} onClick={() => { const err = validateSettlement(); if (err) { setError(err); return; } setError(""); setConfirmOpen(true); }} style={{ marginTop: 12, padding: "10px 14px" }}>{busy ? "Processing..." : "Review Settlement"}</button>
                ) : (
                  <div style={{ marginTop: 12, padding: 12, border: "1px solid rgba(255,255,255,0.15)", borderRadius: 10 }}>
                    <div style={{ fontWeight: 700, marginBottom: 8 }}>Confirm settlement</div>
                    <div style={{ fontSize: 13, lineHeight: 1.8 }}>
                      <div>Job: #{selectedJob.id}</div>
                      <div>Arbitrator: {walletAddress}</div>
                      <div>Freelancer award: {amounts.freelancer} XLM</div>
                      <div>Client refund: {amounts.client} XLM</div>
                      <div>Previously released: {stroopsToXlmString(released)} XLM</div>
                      <div>Resulting remaining locked after settlement: 0.0000000 XLM</div>
                    </div>
                    <div style={{ display:"flex", gap:8, marginTop:10 }}>
                      <button disabled={busy} onClick={submitSettlement}>{busy ? "Signing/Confirming..." : "Confirm & Sign Settlement"}</button>
                      <button disabled={busy} onClick={() => setConfirmOpen(false)}>Cancel</button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {isDisputed(selectedJob) && selectedJob.arbiter !== walletAddress && (
              <div style={{ marginTop: 16, fontSize: 13, opacity: 0.75 }}>
                {walletAddress === selectedJob.client || walletAddress === selectedJob.freelancer
                  ? "You are a party to this dispute. Only the designated arbitrator can submit on-chain settlement."
                  : "You are not the designated arbitrator for this job. Settlement controls are hidden."}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
