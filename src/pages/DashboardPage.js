/* global BigInt */
import React, { useState, useEffect, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useNavigate } from "react-router-dom";
import {
  Wallet, Briefcase, CheckCircle, Star, Clock, PlusCircle,
  FileText, CreditCard, Search, Package
} from "lucide-react";
import { db } from "../firebase";
import { collection, query, where, getDocs, orderBy, limit } from "firebase/firestore";
import { useWallet } from "../WalletContext";
import "./DashboardPage.css";

const shortenAddr = (addr) => (!addr || typeof addr !== "string" ? "" : `${addr.slice(0, 6)}...${addr.slice(-4)}`);
const toXlm = (stroops) => {
  // exact integer stroops -> XLM string/number for display
  try {
    const n = typeof stroops === "bigint" ? stroops : BigInt(String(stroops || "0"));
    const sign = n < 0n ? "-" : "";
    const abs = n < 0n ? -n : n;
    const whole = abs / 10000000n;
    const frac = (abs % 10000000n).toString().padStart(7, "0").replace(/0+$/, "");
    return Number(`${sign}${whole.toString()}${frac ? "." + frac : ""}`);
  } catch { return 0; }
};

export default function DashboardPage({ walletAddress, balance }) {
  const navigate = useNavigate();
  const { role } = useWallet();
  const isClient = role === "client";

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [stats, setStats] = useState({
    totalEarnings: 0,
    totalSpending: 0,
    activeJobs: 0,
    completedJobs: 0,
    avgRating: null,
    totalReviews: 0,
    pendingProposals: 0,
    postedJobs: 0,
    activeContracts: 0,
    lockedEscrow: 0,
    refunds: 0,
  });
  const [orders, setOrders] = useState([]);
  const [activities, setActivities] = useState([]);

  useEffect(() => {
    if (!walletAddress) { setLoading(false); return; }
    let cancelled = false;
    const withTimeout = (promise, ms, fallback) => {
      let timer;
      return Promise.race([
        Promise.resolve(promise).catch(() => fallback),
        new Promise((resolve) => { timer = setTimeout(() => resolve(fallback), ms); }),
      ]).finally(() => clearTimeout(timer));
    };

    const fetchDashboardData = async () => {
      setLoading(true);
      setError("");
      try {
        const wallet = String(walletAddress);
        const [clientJobsSnap, freelancerJobsSnap, pendingPropsSnap, ordersClientSnap, ordersFreelancerSnap, actSnap, reviewStatsRes] = await Promise.all([
          withTimeout(getDocs(query(collection(db, "jobs"), where("client", "==", wallet))), 8000, null),
          withTimeout(getDocs(query(collection(db, "jobs"), where("freelancer", "==", wallet))), 8000, null),
          withTimeout(getDocs(query(collection(db, "proposals"), where(isClient ? "clientAddress" : "freelancerAddress", "==", wallet), where("status", "==", "pending"))), 8000, null),
          withTimeout(getDocs(query(collection(db, "order_snapshots"), where("clientWallet", "==", wallet), limit(100))), 8000, null),
          withTimeout(getDocs(query(collection(db, "order_snapshots"), where("freelancerWallet", "==", wallet), limit(100))), 8000, null),
          withTimeout(getDocs(query(collection(db, "activities"), where("userAddress", "==", wallet), orderBy("timestamp", "desc"), limit(5))), 8000, null),
          withTimeout(fetch(`${(process.env.REACT_APP_AUTH_SERVER_URL || "").trim()}/reviews/stats?wallet=${encodeURIComponent(wallet)}`).then(r => r.json()).catch(() => null), 8000, null),
        ]);
        if (cancelled) return;

        const jobs = new Map();
        const addJobs = (snap) => { if (snap?.forEach) snap.forEach((d) => jobs.set(d.id, { id: d.id, ...(d.data() || {}) })); };
        addJobs(clientJobsSnap); addJobs(freelancerJobsSnap);
        const allJobs = Array.from(jobs.values());

        const isCompleted = (s) => s === "Completed" || s === "completed" || s === 3 || s === "3";
        const isActive = (s) => s === "In Progress" || s === "InProgress" || s === "Open" || s === "open" || s === 1 || s === "2" || s === 0;

        const asRoleJobs = isClient ? allJobs.filter(j => String(j.client) === wallet) : allJobs.filter(j => String(j.freelancer) === wallet);
        const postedJobs = allJobs.filter(j => String(j.client) === wallet).length;
        const activeJobs = asRoleJobs.filter(j => isActive(j.status)).length;
        const completedJobs = asRoleJobs.filter(j => isCompleted(j.status)).length;
        const activeContracts = allJobs.filter(j => (String(j.client) === wallet || String(j.freelancer) === wallet) && isActive(j.status)).length;

        const orderMap = new Map();
        const addOrders = (snap) => { if (snap?.forEach) snap.forEach((d) => orderMap.set(d.id, { id: d.id, ...(d.data() || {}) })); };
        addOrders(ordersClientSnap); addOrders(ordersFreelancerSnap);
        const allOrders = Array.from(orderMap.values());
        setOrders(allOrders);

        // Financials: immutable order_snapshots prove funding only (priceStroops).
        // Released/refunded settlement evidence is not stored in current snapshot schema, so we fail closed (no unsupported zeros).
        let fundedEscrow = 0n;
        let hasFinancialEvidence = false;
        for (const o of allOrders) {
          const amount = BigInt(String(o.priceStroops || "0"));
          const released = o.releasedStroops !== undefined ? BigInt(String(o.releasedStroops || "0")) : null;
          const refunded = o.refundedStroops !== undefined ? BigInt(String(o.refundedStroops || "0")) : null;
          if (String(o.clientWallet) === wallet) fundedEscrow += amount;
          if (released !== null || refunded !== null) hasFinancialEvidence = true; // only if explicit settlement fields exist
        }

        const reviewStats = reviewStatsRes?.stats || null;
        const avgRating = reviewStats && Number(reviewStats.totalReviews) > 0 ? Number(reviewStats.avgRating) : null;
        const totalReviews = reviewStats ? Number(reviewStats.totalReviews || 0) : 0;

        setStats({
          totalEarnings: hasFinancialEvidence ? 0 : null,
          totalSpending: hasFinancialEvidence ? 0 : null,
          fundedEscrow: toXlm(fundedEscrow),
          activeJobs,
          completedJobs,
          avgRating,
          totalReviews,
          pendingProposals: pendingPropsSnap?.size || 0,
          postedJobs,
          activeContracts,
          lockedEscrow: hasFinancialEvidence ? 0 : null,
          refunds: hasFinancialEvidence ? 0 : null,
          financialEvidenceAvailable: hasFinancialEvidence,
        });

        if (actSnap && !actSnap.empty && Array.isArray(actSnap.docs)) {
          setActivities(actSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
        } else {
          setActivities([]);
        }
      } catch (e) {
        console.error("Dashboard fetch error:", e);
        if (!cancelled) setError("Failed to load some dashboard data.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchDashboardData();
    return () => { cancelled = true; };
  }, [walletAddress, isClient]);

  const weekly = useMemo(() => {
    // Funding snapshots exist, but released-earnings timestamps/amounts are not verifiably tracked in current snapshot schema.
    const hasSettlementEvidence = orders.some(o => o.releasedStroops !== undefined || o.refundedStroops !== undefined);
    const days = [];
    const now = new Date();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now); d.setHours(0,0,0,0); d.setDate(d.getDate() - i); days.push(d);
    }
    return { days, values: days.map(()=>0), total: 0, hasSettlementEvidence };
  }, [orders]);

  const StatItem = ({ label, value, icon, tone = "#DDF7EE" }) => (
    <div className="stat-card-premium" style={{ background: "#FFFFFF", border: "1px solid #DCE7E6", borderRadius: 16, padding: "18px 18px", display: "flex", alignItems: "center", gap: 14, boxShadow: "0 4px 14px rgba(16,47,55,0.03)" }}>
      <div style={{ width: 44, height: 44, borderRadius: 14, background: tone, display: "flex", alignItems: "center", justifyContent: "center", color: "#00866A", flexShrink: 0 }}>{icon}</div>
      <div style={{ minWidth: 0 }}>
        <p style={{ color: "#587176", fontSize: "0.82rem", margin: "0 0 4px", fontWeight: 600 }}>{label}</p>
        <h3 style={{ color: "#102F37", margin: 0, fontSize: "1.35rem", fontWeight: 800, lineHeight: 1.2 }}>{value}</h3>
      </div>
    </div>
  );

  const WalletWave = () => (
    <svg viewBox="0 0 520 260" width="100%" height="100%" preserveAspectRatio="xMaxYMid slice" aria-hidden="true" style={{ position: "absolute", inset: 0 }}>
      <defs>
        <linearGradient id="dw1" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stopColor="#BDEDE7" stopOpacity="0.9"/><stop offset="100%" stopColor="#DDF7EE" stopOpacity="0.2"/></linearGradient>
        <linearGradient id="dw2" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stopColor="#F3E2AE" stopOpacity="0.9"/><stop offset="100%" stopColor="#FFF0C9" stopOpacity="0.15"/></linearGradient>
      </defs>
      <path d="M120 260 C160 190 220 210 270 150 C320 90 390 110 430 40 L520 40 L520 260 Z" fill="url(#dw1)"/>
      <path d="M220 260 C250 210 300 225 350 175 C400 125 450 145 520 90 L520 260 Z" fill="url(#dw2)"/>
      <path d="M170 235 C210 175 255 195 300 145 C345 95 400 115 450 60" fill="none" stroke="#8CCFB8" strokeWidth="2.5"/>
      <path d="M250 250 C285 205 325 220 365 175 C405 130 450 145 500 100" fill="none" stroke="#E7C96A" strokeWidth="2.5"/>
      <circle cx="300" cy="145" r="5" fill="#00866A"/><circle cx="365" cy="175" r="4" fill="#E7B94F"/><circle cx="450" cy="60" r="4" fill="#00866A"/>
    </svg>
  );

  if (!walletAddress) {
    return (
      <div style={{ textAlign: "center", padding: "100px 20px" }}>
        <Wallet size={64} color="#B7CDCA" style={{ marginBottom: "20px" }} />
        <h2 style={{ color: "#102F37" }}>Connect your wallet to view your dashboard</h2>
        <button onClick={() => navigate("/")} style={{ background: "#00866A", border: "none", color: "#fff", padding: "12px 24px", borderRadius: "12px", marginTop: "20px", fontWeight: 700, cursor: "pointer" }}>Go Back Home</button>
      </div>
    );
  }

  const quickActions = isClient ? [
    { label: "View Proposals", icon: <FileText size={18} />, path: "/my-jobs" },
    { label: "My Jobs", icon: <Briefcase size={18} />, path: "/my-jobs" },
    { label: "Payments", icon: <CreditCard size={18} />, path: "/escrow" },
    { label: "Messages", icon: <Clock size={18} />, path: "/chat" },
  ] : [
    { label: "My Gigs", icon: <Package size={18} />, path: "/my-gigs" },
    { label: "My Applications", icon: <FileText size={18} />, path: "/my-jobs" },
    { label: "Earnings", icon: <CreditCard size={18} />, path: "/my-jobs" },
    { label: "My Jobs", icon: <Briefcase size={18} />, path: "/my-jobs" },
  ];

  const displayStats = isClient ? [
    { label: "Active contracts", value: stats.activeContracts, icon: <Clock size={20} />, tone: "#DDF7EE" },
    { label: "Posted jobs", value: stats.postedJobs, icon: <Briefcase size={20} />, tone: "#E8F6F2" },
    { label: "Pending proposals", value: stats.pendingProposals, icon: <FileText size={20} />, tone: "#FFF0C9" },
    { label: "Completed jobs", value: stats.completedJobs, icon: <CheckCircle size={20} />, tone: "#FDEBD8" },
  ] : [
    { label: "Active jobs", value: stats.activeJobs, icon: <Briefcase size={20} />, tone: "#DDF7EE" },
    { label: "Pending applications", value: stats.pendingProposals, icon: <FileText size={20} />, tone: "#FFF0C9" },
    { label: "Average rating", value: stats.avgRating == null ? "No reviews yet" : Number(stats.avgRating).toFixed(2), icon: <Star size={20} />, tone: "#FDEBD8" },
    { label: "Completed jobs", value: stats.completedJobs, icon: <CheckCircle size={20} />, tone: "#E8F6F2" },
  ];

  return (
    <div className="dashboard-container" style={{ position: "relative", maxWidth: 1280 }}>
      <AnimatePresence>
        {loading && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            style={{ position: "absolute", top: 10, right: 20, zIndex: 10, display: "flex", alignItems: "center", gap: "8px", background: "#DDF7EE", padding: "6px 12px", borderRadius: "10px", border: "1px solid #BFE3D5" }}>
            <div className="spinner" style={{ width: "12px", height: "12px", margin: 0 }} />
            <span style={{ fontSize: "0.75rem", color: "#00866A", fontWeight: 600 }}>Synchronizing...</span>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="ds-page-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "24px", gap: 16, flexWrap: "wrap", borderRadius: 20 }}>
        <div style={{ position: "relative", zIndex: 1 }}>
          <p style={{ margin: "0 0 6px", color: "rgba(255,255,255,0.78)", fontSize: "0.9rem", fontWeight: 600 }}>Smart Dashboard</p>
          <h1 style={{ color: "#FFFFFF", fontSize: "clamp(1.8rem,3vw,2.5rem)", fontWeight: 800, margin: 0, fontFamily: "'Manrope', sans-serif" }}>{isClient ? "Client dashboard" : "Freelancer dashboard"}</h1>
          <p style={{ color: "#587176", margin: "8px 0 0", fontSize: "0.98rem" }}>Welcome back. Hereâ€™s a clear view of your work and escrow.</p>
          {isClient && <p style={{ color: "rgba(255,255,255,0.72)", margin: "6px 0 0", fontSize: "0.82rem" }}>Average rating: {stats.avgRating == null ? "No reviews yet" : Number(stats.avgRating).toFixed(2)}</p>}
        </div>
        <button onClick={() => navigate(isClient ? "/post-job" : "/find-jobs")} style={{ background: "#D9A520", color: "#16302A", border: "none", padding: "12px 20px", borderRadius: 12, fontWeight: 800, cursor: "pointer", boxShadow: "0 8px 20px rgba(0,0,0,0.12)", position: "relative", zIndex: 1 }}>
          {isClient ? "Post a Job" : "Find Jobs"}
        </button>
      </div>

      {error && <div style={{ marginBottom: 16, color: "#C93C48", fontSize: "0.85rem", background: "#FBE9EB", border: "1px solid #E8B9BE", padding: "10px 12px", borderRadius: 10 }}>{error}</div>}

      {/* Wallet summary card */}
      <div style={{ position: "relative", overflow: "hidden", background: "linear-gradient(135deg, #EAF8F5 0%, #F7F1DD 100%)", border: "1px solid #D7EAE5", borderRadius: 22, padding: "28px 28px", marginBottom: 24, minHeight: 170 }}>
        <div style={{ position: "absolute", right: 0, top: 0, bottom: 0, width: "55%", pointerEvents: "none" }}><WalletWave /></div>
        <div style={{ position: "relative", zIndex: 1, maxWidth: 520 }}>
          <p style={{ margin: 0, color: "#587176", fontSize: "0.82rem", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.04em" }}>Wallet balance</p>
          <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginTop: 10, flexWrap: "wrap" }}>
            <span style={{ color: "#102F37", fontSize: "clamp(2rem,4vw,3rem)", fontWeight: 800, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>{balance || "0.00"}</span>
            <span style={{ color: "#587176", fontSize: "1.1rem", fontWeight: 700 }}>XLM</span>
          </div>
          <div style={{ display: "flex", gap: 18, marginTop: 18, flexWrap: "wrap" }}>
            <div style={{ background: "rgba(255,255,255,0.72)", border: "1px solid rgba(220,231,230,0.9)", borderRadius: 12, padding: "10px 14px", minWidth: 140 }}>
              <div style={{ fontSize: "0.72rem", color: "#587176", marginBottom: 4 }}>Network</div>
              <div style={{ color: "#102F37", fontWeight: 700, fontSize: "0.9rem" }}>Stellar Testnet</div>
            </div>
            <div style={{ background: "rgba(255,255,255,0.72)", border: "1px solid rgba(220,231,230,0.9)", borderRadius: 12, padding: "10px 14px", minWidth: 160 }}>
              <div style={{ fontSize: "0.72rem", color: "#587176", marginBottom: 4 }}>Verified funded escrow</div>
              <div style={{ color: "#102F37", fontWeight: 700, fontSize: "0.9rem" }}>{typeof stats.fundedEscrow === "number" ? `${stats.fundedEscrow.toFixed(2)} XLM` : "0.00 XLM"}</div>
            </div>
            <div style={{ background: "rgba(255,255,255,0.72)", border: "1px solid rgba(220,231,230,0.9)", borderRadius: 12, padding: "10px 14px", minWidth: 160 }}>
              <div style={{ fontSize: "0.72rem", color: "#587176", marginBottom: 4 }}>{isClient ? "Spending" : "Verified earnings"}</div>
              <div style={{ color: "#102F37", fontWeight: 700, fontSize: "0.9rem" }}>{(isClient ? stats.totalSpending : stats.totalEarnings) == null ? "Unavailable" : `${Number(isClient ? stats.totalSpending : stats.totalEarnings).toFixed(2)} XLM`}</div>
            </div>
          </div>
          <p style={{ margin: "14px 0 0", color: "#6E878B", fontSize: "0.78rem" }}>Wallet balance is on-chain wallet balance. Escrow and earnings are shown separately.</p>
        </div>
      </div>

      {/* Stats */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 16, marginBottom: 24 }}>
        {displayStats.map((s) => <StatItem key={s.label} label={s.label} value={s.value} icon={s.icon} tone={s.tone} />)}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1.7fr) minmax(280px,1fr)", gap: 20, alignItems: "start" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div className="quick-actions-card" style={{ background: "#FFFFFF", border: "1px solid #DCE7E6", borderRadius: 18, padding: 24 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 18, gap: 12, flexWrap: "wrap" }}>
              <h3 style={{ color: "#102F37", margin: 0, fontSize: "1.15rem", fontWeight: 800 }}>{isClient ? "Active Contracts" : "Active Jobs"}</h3>
              <button onClick={() => navigate("/my-jobs")} style={{ background: "transparent", border: "none", color: "#00866A", fontWeight: 700, cursor: "pointer" }}>View My Jobs</button>
            </div>
            {activities.length === 0 ? (
              <div style={{ padding: "34px 20px", textAlign: "center", border: "1px dashed #DCE7E6", borderRadius: 16, background: "#FBFDFD" }}>
                <div style={{ width: 72, height: 72, margin: "0 auto 14px", borderRadius: 20, background: "#DDF7EE", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <Briefcase size={30} color="#00866A" />
                </div>
                <p style={{ color: "#102F37", margin: "0 0 6px", fontWeight: 700 }}>No active jobs yet</p>
                <p style={{ color: "#587176", margin: 0, fontSize: "0.9rem" }}>{isClient ? "Post a job to start hiring securely." : "When you start work, your active jobs will appear here."}</p>
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {activities.slice(0, 4).map((act, i) => (
                  <div key={act.id || i} style={{ padding: "14px 0", borderBottom: i < Math.min(activities.length,4) - 1 ? "1px solid #EDF3F2" : "none", display: "flex", justifyContent: "space-between", gap: 12 }}>
                    <div>
                      <div style={{ color: "#102F37", fontWeight: 600, fontSize: "0.92rem" }}>{act.action || act.type || "Activity"}</div>
                      <div style={{ color: "#7A9498", fontSize: "0.78rem", marginTop: 4 }}>{act.timestamp?.toDate ? act.timestamp.toDate().toLocaleString() : ""}</div>
                    </div>
                    <div style={{ color: "#587176", fontSize: "0.78rem", textAlign: "right" }}>{act.amount ? `${act.amount} XLM` : ""}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="quick-actions-card" style={{ background: "#FFFFFF", border: "1px solid #DCE7E6", borderRadius: 18, padding: 24 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "18px", gap: 12, flexWrap: "wrap" }}>
              <div>
                <h3 style={{ color: "#102F37", margin: 0, fontSize: "1.15rem", fontWeight: 800 }}>{isClient ? "Spending overview" : "Revenue overview"}</h3>
                <p style={{ color: "#7A9498", fontSize: "0.78rem", margin: "4px 0 0" }}>Only verified settlement records are shown.</p>
              </div>
              <div style={{ background: "#F6FAFA", color: "#587176", padding: "6px 10px", borderRadius: "8px", fontSize: "0.75rem", fontWeight: 700, border: "1px solid #DCE7E6" }}>Unavailable</div>
            </div>
            <div style={{ padding: "26px 10px", textAlign: "center", color: "#587176", fontSize: "0.9rem", background: "#FBFDFD", borderRadius: 14, border: "1px dashed #DCE7E6" }}>
              {weekly.hasSettlementEvidence
                ? "Settlement evidence exists but weekly aggregation is not yet indexed."
                : "Verified released/refund settlement data is unavailable. Escrow funding is not counted as revenue."}
            </div>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div className="quick-actions-card" style={{ background: "#FFFFFF", border: "1px solid #DCE7E6", borderRadius: 18, padding: 24 }}>
            <h3 style={{ color: "#102F37", margin: "0 0 16px", fontSize: "1.15rem", fontWeight: 800 }}>Quick Actions</h3>
            <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 10 }}>
              {quickActions.map((action) => (
                <button key={action.label} className="action-btn-premium" onClick={() => navigate(action.path)} style={{ display: "flex", alignItems: "center", gap: 12, padding: "14px 14px", borderRadius: 14, border: "1px solid #DCE7E6", background: "#FBFDFD", color: "#102F37", cursor: "pointer", textAlign: "left", fontWeight: 600 }}>
                  <span style={{ width: 38, height: 38, borderRadius: 12, background: "#DDF7EE", color: "#00866A", display: "flex", alignItems: "center", justifyContent: "center" }}>{action.icon}</span>
                  <span>{action.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="quick-actions-card" style={{ background: "#FFFFFF", border: "1px solid #DCE7E6", borderRadius: 18, padding: 24 }}>
            <h3 style={{ color: "#102F37", margin: "0 0 14px", fontSize: "1.05rem", fontWeight: 800 }}>Recent activity</h3>
            {activities.length === 0 ? (
              <p style={{ color: "#587176", margin: 0, fontSize: "0.9rem" }}>No recent activity yet.</p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {activities.slice(0, 5).map((act, i) => (
                  <div key={act.id || i} style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
                    <div style={{ width: 8, height: 8, borderRadius: 99, background: "#34B27B", marginTop: 6, flexShrink: 0 }} />
                    <div>
                      <div style={{ color: "#102F37", fontSize: "0.84rem", lineHeight: 1.5 }}>{act.action || act.type || "Activity"}</div>
                      <div style={{ color: "#7A9498", fontSize: "0.74rem" }}>{act.timestamp?.toDate ? act.timestamp.toDate().toLocaleDateString() : ""}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
      <style>{`@media (max-width: 980px){ .dashboard-container > div:last-of-type{ grid-template-columns: 1fr !important; } }`}</style>
    </div>
  );
}
