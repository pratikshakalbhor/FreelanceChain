import React, { useState, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useNavigate } from "react-router-dom";
import { useWallet } from "../WalletContext";
import { useEscrow, unitsToStroops } from "../hooks/useEscrow";
import { splitStroopsEqual, stroopsToXlmString } from "../utils/escrowMath";
import { CheckCircle2, ChevronRight, ChevronLeft, DollarSign, AlertCircle, Rocket, Shield, Plus, Trash2 } from "lucide-react";

const CATEGORIES = ["AI & Machine Learning", "Web Development", "Mobile Apps", "Design & Creative", "Marketing & SEO", "Other"];
const EXP_LEVELS = ["Entry", "Intermediate", "Expert"];

export default function PostJobPage() {
  const { userRole, walletAddress, walletType, setModalOpen } = useWallet();
  const navigate = useNavigate();
  const { loading, handlePostJob, status, statusType } = useEscrow();

  const [step, setStep] = useState(1);
  const [formData, setFormData] = useState({
    title: "",
    category: "Web Development",
    description: "",
    skills: [],
    expLevel: "Intermediate",
    jobType: "Fixed",
    budget: 500,
    deadline: "",
    arbiter: "",
  });
  const [milestones, setMilestones] = useState([{ amount: 500 }]);
  const [policyAccepted, setPolicyAccepted] = useState(false);
  const [confirmFunding, setConfirmFunding] = useState(false);
  const [skillInput, setSkillInput] = useState("");
  const arbiterError = (() => {
    const v = formData.arbiter.trim();
    if (!v) return "";
    if (!/^G[A-Z2-7]{55}$/.test(v)) return "Enter a valid Stellar public key (starts with G, 56 characters).";
    if (walletAddress && v === String(walletAddress)) return "Please enter a different Stellar wallet address for the arbitrator.";
    return "";
  })();

  const handleAddSkill = (e) => {
    if (e.key === "Enter" && skillInput.trim()) {
      if (!formData.skills.includes(skillInput.trim())) {
        setFormData({ ...formData, skills: [...formData.skills, skillInput.trim()] });
      }
      setSkillInput("");
      e.preventDefault();
    }
  };
  const removeSkill = (skill) => setFormData({ ...formData, skills: formData.skills.filter(s => s !== skill) });

  const milestoneTotal = useMemo(() => milestones.reduce((sum, m) => sum + (Number(m.amount) || 0), 0), [milestones]);
  const milestonesValid = milestones.length >= 1 && milestones.length <= 10 && milestones.every(m => Number(m.amount) > 0);
  const isFormValid = useMemo(() => {
    const arbiter = formData.arbiter.trim();
    const arbiterOk = /^G[A-Z2-7]{55}$/.test(arbiter) && (!walletAddress || arbiter !== String(walletAddress));
    return formData.title.trim() && formData.description.trim() && formData.budget > 0 && milestonesValid && Math.abs(milestoneTotal - Number(formData.budget)) < 0.0000001 && arbiterOk;
  }, [formData, milestonesValid, milestoneTotal, walletAddress]);

  const syncBudgetToSingleMilestone = (budget) => {
    if (milestones.length === 1) setMilestones([{ amount: Number(budget) || 0 }]);
  };

  const splitEqually = () => {
    const total = unitsToStroops(Number(formData.budget) || 0);
    if (!total || total <= 0) { alert('Enter a valid budget before splitting.'); return; }
    const count = milestones.length || 1;
    const parts = splitStroopsEqual(total, count);
    setMilestones(parts.map((p) => ({ amount: Number(stroopsToXlmString(p)) })));
  };

  const onSubmit = async () => {
    if (!policyAccepted) { alert('Please accept the 7-day dispute timeout policy before funding.'); return; }
    if (!confirmFunding) { alert('Please confirm the escrow funding details before signing.'); return; }
    try {
      const res = await handlePostJob(
        formData.title,
        formData.description,
        milestones.map(m => Number(m.amount)),
        "XLM",
        { arbiter: formData.arbiter.trim(), milestones: milestones.map(m => Number(m.amount)) }
      );
      if (res?.success) navigate("/my-jobs");
    } catch (e) {
      console.error("Post job failed", e);
    }
  };

  if (userRole === "freelancer") {
    return (
      <div style={{ padding: "100px 20px", textAlign: "center", color: "#123932" }}>
        <AlertCircle size={64} color="#B91C1C" style={{ marginBottom: "20px" }} />
        <h2 style={{ fontSize: "2rem", fontWeight: 800, color: "#123932" }}>Client Mode Required</h2>
        <p style={{ color: "#52676D", marginBottom: "32px", maxWidth: "420px", margin: "0 auto 32px", lineHeight: 1.7 }}>
          You are currently in Freelancer mode. Only clients can post jobs and hire freelancers.
        </p>
        <button onClick={() => navigate("/")} style={{ padding: "12px 24px", background: "#006B4D", border: "none", borderRadius: "12px", color: "#fff", fontWeight: 700, cursor: "pointer" }}>Go to Dashboard</button>
      </div>
    );
  }

  const inputStyle = { width: "100%", padding: "14px 16px", borderRadius: "12px", background: "#FFFFFF", border: "1px solid #DCE6E2", color: "#123932", outline: "none", fontSize: "1rem", boxSizing: "border-box" };
  const labelStyle = { display: "block", fontSize: "0.82rem", fontWeight: 700, color: "#203C42", marginBottom: "8px", textTransform: "uppercase", letterSpacing: "0.6px" };
  const cardStyle = { background: "#FFFFFF", borderRadius: "19px", padding: "28px", border: "1px solid #DCE6E2", boxShadow: "0 6px 18px rgba(7,31,41,0.04)" };

  return (
    <div style={{ maxWidth: "1200px", margin: "0 auto", padding: "32px 24px", color: "#123932" }}>
      <div className="ds-page-header" style={{ marginBottom: "28px", borderRadius: 20, textAlign: "left" }}>
        <p style={{ margin:"0 0 6px", color:"rgba(255,255,255,0.78)", fontSize:"0.82rem", fontWeight:700, letterSpacing:"0.06em", textTransform:"uppercase", position:"relative", zIndex:1 }}>Client workspace</p>
        <h1 style={{ fontSize: "clamp(2rem,4vw,2.8rem)", fontWeight: 800, color: "#FFFFFF", marginBottom: "8px", letterSpacing: "-0.02em", position:"relative", zIndex:1 }}>Create a New Project</h1>
        <p style={{ color: "rgba(255,255,255,0.84)", fontSize: "1rem", margin: 0, position:"relative", zIndex:1 }}>Hire talent and secure milestone payments with Stellar escrow.</p>
      </div>

      <div style={{ display: "flex", justifyContent: "center", gap: "14px", marginBottom: "36px", flexWrap: "wrap" }}>
        {[1, 2, 3].map((num) => (
          <div key={num} style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <div style={{ width: "36px", height: "36px", borderRadius: "50%", background: step >= num ? "#047234" : "#EAF4EF", display: "flex", alignItems: "center", justifyContent: "center", color: step >= num ? "#FFFFFF" : "#52676D", fontWeight: 800, border: step >= num ? "1px solid #006B4D" : "1px solid #DCE6E2" }}>
              {step > num ? <CheckCircle2 size={20} /> : num}
            </div>
            <span style={{ fontWeight: 700, fontSize: "0.9rem", color: step >= num ? "#071F29" : "#63777D" }}>{num === 1 ? "Details" : num === 2 ? "Preview" : "Confirm"}</span>
            {num < 3 && <div style={{ width: "40px", height: "2px", background: step > num ? "#006B4D" : "#DCE6E2" }} />}
          </div>
        ))}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: step === 2 ? "1fr" : "minmax(0,1.8fr) minmax(300px,0.9fr)", gap: "24px", alignItems: "start" }}>
        <div style={cardStyle}>
          <AnimatePresence mode="wait">
            {step === 1 && (
              <motion.div initial={{ opacity: 0, x: -20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 20 }}>
                <div style={{ display: "grid", gap: "22px" }}>
                  <div>
                    <label style={labelStyle}>Project Title</label>
                    <input placeholder="e.g. Build a Web3 Dashboard for Stellar" value={formData.title} onChange={(e) => setFormData({ ...formData, title: e.target.value })} style={inputStyle} />
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px,1fr))", gap: "18px" }}>
                    <div>
                      <label style={labelStyle}>Category</label>
                      <select value={formData.category} onChange={(e) => setFormData({ ...formData, category: e.target.value })} style={{ ...inputStyle, cursor: "pointer" }}>
                        {CATEGORIES.map(c => <option key={c} value={c} style={{ background: "#FFFFFF", color: "#123932" }}>{c}</option>)}
                      </select>
                    </div>
                    <div>
                      <label style={labelStyle}>Experience Level</label>
                      <select value={formData.expLevel} onChange={(e) => setFormData({ ...formData, expLevel: e.target.value })} style={{ ...inputStyle, cursor: "pointer" }}>
                        {EXP_LEVELS.map(l => <option key={l} value={l} style={{ background: "#FFFFFF", color: "#123932" }}>{l}</option>)}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label style={labelStyle}>Description</label>
                    <textarea placeholder="Provide a detailed overview of the project..." rows={5} value={formData.description} onChange={(e) => setFormData({ ...formData, description: e.target.value })} style={{ ...inputStyle, resize: "vertical" }} />
                  </div>
                  <div>
                    <label style={labelStyle}>Skills (optional)</label>
                    <input placeholder="Type a skill and press Enter" value={skillInput} onChange={(e) => setSkillInput(e.target.value)} onKeyDown={handleAddSkill} style={inputStyle} />
                    {formData.skills.length > 0 && (
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
                        {formData.skills.map((skill) => (
                          <span key={skill} style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 10px", borderRadius: 999, background: "#ECFDF5", color: "#047234", fontSize: "0.78rem", fontWeight: 600, border: "1px solid #D7EEE3" }}>
                            {skill}
                            <button type="button" onClick={() => removeSkill(skill)} style={{ background: "none", border: "none", color: "#047234", cursor: "pointer", padding: 0, lineHeight: 1 }}>×</button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div>
                    <label style={labelStyle}>Arbitrator Address (required)</label>
                    <input placeholder="G... Stellar public key" value={formData.arbiter} onChange={(e) => setFormData({ ...formData, arbiter: e.target.value.trim() })} style={{...inputStyle, borderColor: arbiterError ? "#E7BDBD" : "#DCE6E2"}} />
                    {arbiterError && <p style={{ marginTop: 8, fontSize: "0.8rem", color: "#B42318", lineHeight: 1.6 }}>{arbiterError}</p>}
                    <p style={{ marginTop: 8, fontSize: "0.8rem", color: "#52676D", lineHeight: 1.7 }}>The arbitrator can resolve disputes on-chain. They cannot be the client or assigned freelancer. Timeout policy (MVP): before timeout only arbitrator resolves; after 7 days, an unsubmitted milestone refunds the client; a submitted disputed milestone splits 50/50 and future unsubmitted milestones refund to the client (remainder to client).</p>
                  </div>
                  <div>
                    <label style={labelStyle}>Milestones (1-10)</label>
                    <div style={{ display: "grid", gap: 10 }}>
                      {milestones.map((m, i) => (
                        <div key={i} style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 10, alignItems: "center" }}>
                          <input type="number" min="0" step="0.0000001" value={m.amount} onChange={(e) => { const next = [...milestones]; next[i] = { amount: e.target.value }; setMilestones(next); }} style={inputStyle} placeholder={`Milestone ${i + 1} amount (XLM)`} />
                          {milestones.length > 1 && <button onClick={() => setMilestones(milestones.filter((_, idx) => idx !== i))} style={{ padding: "12px", borderRadius: 10, border: "1px solid #F3CFCF", background: "#FEF2F2", color: "#B91C1C", cursor: "pointer" }} aria-label="Remove milestone"><Trash2 size={16} /></button>}
                        </div>
                      ))}
                      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                        {milestones.length < 10 && <button onClick={() => setMilestones([...milestones, { amount: 0 }])} style={{ padding: "10px 14px", borderRadius: 10, border: "1px solid #BFE3CF", background: "#ECFDF5", color: "#047234", fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", gap: 6 }}><Plus size={14} /> Add milestone</button>}
                        <button onClick={splitEqually} style={{ padding: "10px 14px", borderRadius: 10, border: "1px solid #DCE6E2", background: "#FFFFFF", color: "#203C42", fontWeight: 700, cursor: "pointer" }}>Split equally</button>
                        <div style={{ marginLeft: "auto", fontSize: "0.85rem", color: Math.abs(milestoneTotal - Number(formData.budget)) < 0.0000001 ? "#15803D" : "#B91C1C", fontWeight: 700 }}>
                          Milestone total: {milestoneTotal} XLM / Budget: {Number(formData.budget)} XLM
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
                <div style={{ marginTop: "32px", display: "flex", justifyContent: "flex-end" }}>
                  <button onClick={() => setStep(2)} disabled={!isFormValid} style={{ padding: "14px 28px", background: isFormValid ? "#047234" : "#A7C7B4", color: "#fff", fontWeight: 800, border: "none", borderRadius: "12px", cursor: isFormValid ? "pointer" : "not-allowed", display: "flex", alignItems: "center", gap: "10px" }}>
                    Next: Review Preview <ChevronRight size={20} />
                  </button>
                </div>
                {!isFormValid && <p style={{ marginTop: 12, color: "#B91C1C", fontSize: "0.82rem" }}>Required: valid title/description, valid arbitrator (G...), 1-10 milestones, each &gt; 0, and milestone total must equal budget.</p>}
              </motion.div>
            )}

            {step === 2 && (
              <motion.div initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} style={{ maxWidth: "800px", margin: "0 auto" }}>
                <div style={{ textAlign: "center", marginBottom: "28px" }}>
                  <h2 style={{ fontSize: "1.8rem", color: "#123932", fontWeight: 800, marginBottom: 8 }}>Live Preview</h2>
                  <p style={{ color: "#52676D", margin: 0 }}>Review the on-chain escrow terms before funding.</p>
                </div>
                <div style={{ background: "#F9FCFA", borderRadius: "18px", padding: "28px", border: "1px solid #DCE6E2" }}>
                  <h3 style={{ color: "#123932", marginTop: 0, marginBottom: 10 }}>{formData.title}</h3>
                  <p style={{ color: "#203C42", whiteSpace: "pre-wrap", lineHeight: 1.75 }}>{formData.description}</p>
                  <p style={{ color: "#047234", fontWeight: 700 }}>Total escrow: {formData.budget} XLM ({milestones.length} milestone{milestones.length > 1 ? "s" : ""})</p>
                  <p style={{ color: "#203C42", fontSize: "0.9rem" }}><Shield size={14} style={{ verticalAlign: "middle", marginRight: 6 }} />Arbitrator: {formData.arbiter}</p>
                  <ul style={{ color: "#203C42", marginBottom: 0, paddingLeft: 20 }}>
                    {milestones.map((m, i) => <li key={i} style={{ marginBottom: 6 }}>Milestone {i + 1}: {m.amount} XLM</li>)}
                  </ul>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", marginTop: "32px", gap: 12, flexWrap: "wrap" }}>
                  <button onClick={() => setStep(1)} style={{ background: "#FFFFFF", border: "1px solid #DCE6E2", color: "#203C42", padding: "14px 24px", borderRadius: "12px", fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", gap: "10px" }}><ChevronLeft size={20} /> Edit Details</button>
                  <button onClick={() => setStep(3)} style={{ padding: "14px 28px", background: "#006B4D", color: "#fff", fontWeight: 800, border: "none", borderRadius: "12px", cursor: "pointer" }}>Ready to Post</button>
                </div>
              </motion.div>
            )}

            {step === 3 && (
              <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>
                <div style={{ padding: "28px", background: "#ECFDF5", border: "1px solid #BFE3CF", borderRadius: "18px", marginBottom: "24px", textAlign: "left" }}>
                  <Rocket size={36} color="#047234" style={{ marginBottom: "14px" }} />
                  <h2 style={{ color: "#123932", fontSize: "1.5rem", fontWeight: 800, marginBottom: "10px" }}>Escrow Funding Confirmation</h2>
                  <p style={{ color: "#203C42", lineHeight: 1.75, marginBottom: "12px" }}>
                    You will lock <strong>{formData.budget} XLM</strong> in the Soroban escrow contract. Funds are released only by on-chain milestone approvals or on-chain dispute resolution/timeout.
                  </p>
                  <p style={{ color: "#203C42", lineHeight: 1.75, marginBottom: "12px" }}>
                    <strong>Dispute timeout policy (MVP, explicit):</strong> before timeout only the arbitrator can resolve. After 7 days, if the current milestone was not submitted, remaining escrow is refunded to client. If the current milestone was submitted, only that disputed milestone is split 50/50 (odd smallest unit to client), future unsubmitted milestones are refunded to client, and previously released funds are preserved.
                  </p>
                  <p style={{ color: "#52676D", fontSize: "0.86rem", margin: 0 }}>Arbitrator: <span style={{ color: "#123932", wordBreak: "break-all" }}>{formData.arbiter}</span></p>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
                  <label style={{ display:"flex", gap:10, alignItems:"flex-start", color: "#203C42", fontSize:"0.9rem", textAlign:"left", lineHeight: 1.6 }}><input type="checkbox" checked={policyAccepted} onChange={(e)=>setPolicyAccepted(e.target.checked)} style={{ marginTop:4, accentColor: "#047234" }} /><span>I understand and accept the 7-day dispute timeout policy (MVP).</span></label>
                  <label style={{ display:"flex", gap:10, alignItems:"flex-start", color: "#203C42", fontSize:"0.9rem", textAlign:"left", lineHeight: 1.6 }}><input type="checkbox" checked={confirmFunding} onChange={(e)=>setConfirmFunding(e.target.checked)} style={{ marginTop:4, accentColor: "#047234" }} /><span>I reviewed the escrow details and authorize funding this contract.</span></label>
                  <button onClick={onSubmit} disabled={loading || !policyAccepted || !confirmFunding} style={{ padding: "16px 20px", background: (loading || !policyAccepted || !confirmFunding) ? "#A7C7B4" : "#047234", color: "#fff", fontWeight: 800, fontSize: "1.05rem", border: "none", borderRadius: "14px", cursor: (loading || !policyAccepted || !confirmFunding) ? "not-allowed" : "pointer" }}>
                    {loading ? "Waiting for wallet / confirmation..." : "Authorize & Fund Escrow"}
                  </button>
                  {!walletType && walletAddress && (
                    <div style={{ padding: "10px 12px", borderRadius: 10, background: "#FFFBEB", border: "1px solid #F5E3A3", color: "#925600", fontSize: "0.86rem" }}>
                      Wallet signing session unavailable. <button type="button" onClick={() => setModalOpen(true)} style={{ background: "none", border: "none", color: "#087F5B", fontWeight: 700, cursor: "pointer", textDecoration: "underline" }}>Reconnect wallet</button> before funding. Your form data will be preserved.
                    </div>
                  )}
                  <button onClick={() => setStep(2)} style={{ color: "#52676D", background: "none", border: "none", cursor: "pointer", fontWeight: 600 }}>Go Back</button>
                </div>
                {status && (
                  <div style={{ marginTop: "20px", padding: "12px 14px", borderRadius: "12px", background: statusType === "error" ? "#FEF2F2" : "#ECFDF5", color: statusType === "error" ? "#B91C1C" : "#047234", border: `1px solid ${statusType === "error" ? "#F3CFCF" : "#BFE3CF"}`, textAlign: "left" }}>{status}</div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {step === 1 && (
          <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
            <div style={{ ...cardStyle, padding: "24px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "18px" }}><div style={{ width: 40, height: 40, borderRadius: 12, background: "#E8FAF3", display: "flex", alignItems: "center", justifyContent: "center" }}><DollarSign size={20} color="#047234" /></div><h3 style={{ color: "#123932", fontSize: "1.15rem", fontWeight: 800, margin: 0 }}>Project Budget</h3></div>
              <div style={{ marginBottom: "18px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "10px", gap: 10 }}><span style={{ color: "#203C42", fontWeight: 700 }}>{formData.budget} XLM</span><span style={{ color: "#047234", fontWeight: 800 }}>Total</span></div>
                <input type="range" min="1" max="50000" step="1" value={formData.budget} onChange={(e) => { const v = Number(e.target.value); setFormData({ ...formData, budget: v }); syncBudgetToSingleMilestone(v); }} style={{ width: "100%", height: "6px", accentColor: "#047234", borderRadius: "10px", cursor: "pointer" }} />
              </div>
              <div style={{ position: "relative" }}>
                <input type="number" value={formData.budget} onChange={(e) => { const v = Number(e.target.value); setFormData({ ...formData, budget: v }); syncBudgetToSingleMilestone(v); }} style={{ ...inputStyle, paddingLeft: "68px" }} />
                <span style={{ position: "absolute", left: "16px", top: "50%", transform: "translateY(-50%)", color: "#047234", fontWeight: 800 }}>XLM</span>
              </div>
            </div>
            <div style={{ ...cardStyle, padding: "24px" }}>
              <h4 style={{ color: "#123932", fontWeight: 800, marginTop: 0, marginBottom: "14px" }}>Escrow Rules</h4>
              <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: "10px" }}>
                <li style={{ fontSize: "0.9rem", color: "#203C42", lineHeight: 1.6 }}>• Full budget is locked on-chain at posting.</li>
                <li style={{ fontSize: "0.9rem", color: "#203C42", lineHeight: 1.6 }}>• Milestone sum must exactly equal total budget.</li>
                <li style={{ fontSize: "0.9rem", color: "#203C42", lineHeight: 1.6 }}>• Only the designated arbitrator can resolve disputes before timeout.</li>
              </ul>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
