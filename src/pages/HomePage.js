import React, { useState } from "react";
import { Search, Code2, PenTool, Megaphone, Blocks, Palette, Wallet, Menu, X } from "lucide-react";

const CATEGORIES = [
  { name: "Development", icon: Code2 },
  { name: "Design", icon: Palette },
  { name: "Writing", icon: PenTool },
  { name: "Marketing", icon: Megaphone },
  { name: "Blockchain", icon: Blocks },
];

const FLogo = ({ size = 38 }) => (
  <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="fg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#0A8A43" />
        <stop offset="100%" stopColor="#047234" />
      </linearGradient>
    </defs>
    <rect x="6" y="6" width="52" height="52" rx="16" fill="url(#fg)" />
    <path d="M22 18H42V24H29V29H39V35H29V46H22V18Z" fill="#FFFFFF" />
    <circle cx="42.5" cy="39.5" r="5.5" fill="#E8B931" />
    <path d="M42.5 36.5V42.5L46.5 44.5" stroke="#047234" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
);

export default function HomePage({ onConnect, onNavigateProtected, authNotice }) {
  const [q, setQ] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const year = new Date().getFullYear();

  const goProtected = (path) => {
    if (onNavigateProtected) onNavigateProtected(path);
    else onConnect?.();
  };

  const navBtn = (label, active) => ({
    background: "none",
    border: "none",
    color: active ? "#071F29" : "#263B43",
    fontWeight: active ? 700 : 500,
    fontSize: "15px",
    cursor: "pointer",
    padding: "8px 0",
    borderBottom: active ? "2px solid #047234" : "2px solid transparent",
    lineHeight: 1.2,
  });

  return (
    <div style={{ background: "#FFFFFF", color: "#071F29", minHeight: "100vh" }}>
      {/* Nav */}
      <header style={{ position: "sticky", top: 0, zIndex: 20, background: "#FFFFFF", borderBottom: "1px solid #DCE6E2" }}>
        <div style={{ maxWidth: 1360, margin: "0 auto", padding: "0 32px", height: 76, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 20 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 220 }}>
            <FLogo />
            <span style={{ fontWeight: 800, fontSize: "2rem", fontFamily: "'Plus Jakarta Sans', sans-serif", color: "#071F29", letterSpacing: "-0.02em" }}>FreelanceChain</span>
          </div>

          <nav className="fc-home-nav" style={{ display: "flex", alignItems: "center", gap: 28 }}>
            <button style={navBtn("Home", true)} onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}>Home</button>
            <button style={navBtn("Find Jobs", false)} onClick={() => goProtected("/find-jobs")}>Find Jobs</button>
            <button style={navBtn("Explore Services", false)} onClick={() => goProtected("/categories")}>Explore Services</button>
            <button style={navBtn("How It Works", false)} onClick={() => document.getElementById("how-it-works")?.scrollIntoView({ behavior: "smooth" })}>How It Works</button>
          </nav>

          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <button onClick={onConnect} style={{ background: "#047234", color: "#fff", border: "none", padding: "12px 22px", borderRadius: 10, fontWeight: 700, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 10, fontSize: "15px" }}
              onMouseEnter={(e) => (e.currentTarget.style.background = "#005C29")}
              onMouseLeave={(e) => (e.currentTarget.style.background = "#047234")}>
              <Wallet size={18} /> Connect Wallet
            </button>
            <button className="fc-home-mobile-toggle" onClick={() => setMenuOpen(v=>!v)} aria-label="Menu" style={{ display: "none", background: "#fff", border: "1px solid #DCE6E2", borderRadius: 10, width: 44, height: 44, alignItems:"center", justifyContent:"center", color:"#071F29" }}>
              {menuOpen ? <X size={20}/> : <Menu size={20}/>}
            </button>
          </div>
        </div>
        {menuOpen && (
          <div className="fc-home-mobile-menu" style={{ borderTop: "1px solid #DCE6E2", background: "#fff", padding: "12px 24px 18px", display: "grid", gap: 10 }}>
            {[["Home", () => window.scrollTo({ top: 0, behavior: "smooth" })], ["Find Jobs", () => goProtected("/jobs")], ["Explore Services", () => goProtected("/gigs")], ["How It Works", () => document.getElementById("how-it-works")?.scrollIntoView({ behavior: "smooth" })]].map(([label, fn]) => (
              <button key={label} onClick={() => { setMenuOpen(false); fn(); }} style={{ textAlign:"left", background:"none", border:"none", color:"#071F29", fontWeight:600, padding:"10px 0" }}>{label}</button>
            ))}
          </div>
        )}
      </header>

      {authNotice && (
        <div style={{ maxWidth: 1360, margin: "14px auto 0", padding: "0 32px" }}>
          <div style={{ background: "#FFF9E8", border: "1px solid #ECDFAE", color: "#5F4E12", padding: "12px 14px", borderRadius: 10, fontSize: "0.92rem" }}>{authNotice}</div>
        </div>
      )}

      {/* Hero */}
      <section style={{ background: "#ECFAF5" }}>
        <div style={{ maxWidth: 1360, margin: "0 auto", padding: "34px 32px 28px", display: "grid", gridTemplateColumns: "minmax(0,45fr) minmax(0,55fr)", gap: 28, alignItems: "center" }} className="fc-hero-grid">
          <div style={{ maxWidth: 620 }}>
            <div style={{ display: "inline-flex", alignItems: "center", gap: 10, color: "#263B43", fontSize: "1rem", fontWeight: 600, marginBottom: 18 }}>
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 2l2.9 5.88 6.5.94-4.7 4.58 1.1 6.47L12 16.9 6.2 19.87l1.1-6.47L2.6 8.82l6.5-.94L12 2z" fill="#047234" opacity="0.18"/><path d="M7 8l5-3 5 3-5 3-5-3zm0 4l5 3 5-3M7 16l5 3 5-3" stroke="#047234" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/></svg>
              Stellar Testnet
            </div>
            <h1 style={{ fontFamily: "'Plus Jakarta Sans', sans-serif", fontSize: "clamp(42px,4.6vw,62px)", lineHeight: 1.06, margin: 0, fontWeight: 800, letterSpacing: "-0.03em", color: "#071F29" }}>
              <span style={{ display: "block" }}>Find talent.</span>
              <span style={{ display: "block" }}>Get work done.</span>
              <span style={{ display: "block", color: "#047234" }}>Pay securely.</span>
            </h1>
            <p style={{ marginTop: 22, maxWidth: 560, color: "#263B43", fontSize: "1.15rem", lineHeight: 1.65 }}>
              Hire freelancers or find work with milestone payments on Stellar.
            </p>

            <div style={{ marginTop: 26, background: "#FFFFFF", border: "1px solid #DCE6E2", borderRadius: 12, padding: 6, display: "flex", gap: 8, alignItems: "center", maxWidth: 620 }}>
              <div style={{ paddingLeft: 14, color: "#6E848B", display: "flex", alignItems: "center" }}><Search size={20} /></div>
              <input value={q} onChange={(e)=>setQ(e.target.value)} placeholder="Search jobs and services" style={{ flex: 1, border: "none", outline: "none", fontSize: "1rem", color: "#071F29", background: "transparent", minWidth: 0, padding: "12px 8px", height: 44 }} />
              <button onClick={() => goProtected(q.trim() ? `/find-jobs` : "/find-jobs")} style={{ background: "#047234", color: "#fff", border: "none", padding: "0 28px", height: 56, borderRadius: 10, fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap", fontSize: "1rem" }}
                onMouseEnter={(e) => (e.currentTarget.style.background = "#005C29")}
                onMouseLeave={(e) => (e.currentTarget.style.background = "#047234")}>Search</button>
            </div>

            <div style={{ marginTop: 18, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", color: "#263B43", fontSize: "0.95rem" }}>
              <span style={{ fontWeight: 500 }}>Popular:</span>
              {["Web design", "Solidity", "Branding"].map((t) => (
                <button key={t} onClick={() => { setQ(t); goProtected('/find-jobs'); }} style={{ background: "#FFFFFF", border: "1px solid #DCE6E2", color: "#263B43", cursor: "pointer", fontSize: "0.92rem", padding: "8px 16px", borderRadius: 999, fontWeight: 500 }}>{t}</button>
              ))}
            </div>
          </div>

          <div>
            <div style={{ borderRadius: 16, overflow: "hidden", border: "1px solid #DCE6E2", background: "#DDEAE5", aspectRatio: "1.57 / 1", width: "100%" }}>
              <img src={process.env.PUBLIC_URL + "/hero-freelancer.png"} alt="Freelancer working on a laptop" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block", objectPosition: "center 35%" }} />
            </div>
          </div>
        </div>
      </section>

      {/* Categories */}
      <section style={{ padding: "28px 32px 34px", background: "#FFFFFF" }}>
        <div style={{ maxWidth: 1360, margin: "0 auto" }}>
          <div style={{ marginBottom: 20 }}>
            <h2 style={{ margin: 0, fontSize: "2.2rem", fontFamily:"'Plus Jakarta Sans',sans-serif", color:"#071F29", letterSpacing:"-0.02em" }}>Explore by category</h2>
            <p style={{ margin: "8px 0 0", color:"#263B43", fontSize:"1rem" }}>Find the right talent or service for your next project.</p>
          </div>
          <div style={{ display:"grid", gridTemplateColumns:"repeat(5, minmax(0,1fr))", gap: 16 }} className="fc-cat-grid">
            {CATEGORIES.map(({ name, icon: Icon }) => (
              <button key={name} onClick={() => goProtected('/find-jobs')} style={{ background:"#FFFFFF", border:"1px solid #DCE6E2", borderRadius: 14, padding: "22px 20px", textAlign:"left", cursor:"pointer", minHeight: 136, boxShadow:"0 1px 2px rgba(7,31,41,0.03)" }}>
                <div style={{ width: 52, height: 52, borderRadius: 12, background:"#E8FAF3", color:"#047234", display:"flex", alignItems:"center", justifyContent:"center", marginBottom: 24 }}>
                  <Icon size={24} strokeWidth={1.8} />
                </div>
                <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", gap:10 }}>
                  <span style={{ color:"#071F29", fontWeight:700, fontSize:"1.02rem" }}>{name}</span>
                  <span style={{ color:"#8FA3A0", fontSize:"1.1rem" }}>›</span>
                </div>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* How it works (kept, compact) */}
      <section id="how-it-works" style={{ padding: "34px 32px 40px", background: "#FFFFFF", borderTop: "1px solid #DCE6E2" }}>
        <div style={{ maxWidth: 1360, margin: "0 auto" }}>
          <div style={{ marginBottom: 22 }}>
            <h2 style={{ margin:0, fontSize:"2rem", fontFamily:"'Plus Jakarta Sans',sans-serif", color:"#071F29" }}>How it works</h2>
            <p style={{ margin:"8px 0 0", color:"#263B43" }}>A simple, secure flow powered by Stellar escrow.</p>
          </div>
          <div style={{ display:"grid", gridTemplateColumns:"repeat(4, minmax(0,1fr))", gap: 16 }} className="fc-steps-grid">
            {[
              { n: "1", title: "Post a funded project", desc: "The client creates a job and funds escrow on-chain in the same flow. Funds are locked before work begins." },
              { n: "2", title: "Hire a freelancer", desc: "Review applications, choose the right freelancer, and assign the job with a confirmed on-chain transaction." },
              { n: "3", title: "Review milestone work", desc: "Freelancers submit milestones. Clients review deliverables with clear status and evidence." },
              { n: "4", title: "Approve and release payment", desc: "Approve completed work to release escrowed payment. Dispute and timeout safeguards remain available." },
            ].map((s) => (
              <div key={s.n} style={{ background:"#FFFFFF", border:"1px solid #DCE6E2", borderRadius: 14, padding: 22 }}>
                <div style={{ width: 40, height: 40, borderRadius: 10, background:"#E8FAF3", color:"#047234", display:"flex", alignItems:"center", justifyContent:"center", fontWeight:800, marginBottom: 14 }}>{s.n}</div>
                <h3 style={{ margin:"0 0 8px", color:"#071F29", fontSize:"1rem", fontFamily:"'Plus Jakarta Sans',sans-serif" }}>{s.title}</h3>
                <p style={{ margin:0, color:"#263B43", lineHeight:1.7, fontSize:"0.92rem" }}>{s.desc}</p>
              </div>
            ))}
          </div>
          <p style={{ marginTop: 14, color:"#5F747A", fontSize:"0.82rem" }}>Escrow funding happens when the job is posted on-chain. There is no separate second funding step.</p>
        </div>
      </section>

      <footer style={{ padding: "24px 32px 34px", borderTop: "1px solid #DCE6E2", background:"#FFFFFF" }}>
        <div style={{ maxWidth: 1360, margin: "0 auto", display:"flex", justifyContent:"space-between", gap:20, flexWrap:"wrap", alignItems:"center" }}>
          <div style={{ display:"flex", alignItems:"center", gap:10 }}>
            <FLogo size={30} />
            <span style={{ fontWeight:800, color:"#071F29", fontFamily:"'Plus Jakarta Sans',sans-serif" }}>FreelanceChain</span>
            <span style={{ color:"#8FA3A0", marginLeft: 8, fontSize:"0.84rem" }}>Educational Stellar Testnet prototype. Not for real funds.</span>
          </div>
          <div style={{ color:"#5F747A", fontSize:"0.84rem" }}>© {year} FreelanceChain</div>
        </div>
      </footer>

      <style>{`
        @media (max-width: 1100px){ .fc-hero-grid{ grid-template-columns:1fr !important; } .fc-cat-grid{ grid-template-columns:repeat(3,minmax(0,1fr)) !important; } .fc-steps-grid{ grid-template-columns:repeat(2,minmax(0,1fr)) !important; } }
        @media (max-width: 760px){ .fc-home-nav{ display:none !important; } .fc-home-mobile-toggle{ display:inline-flex !important; } .fc-cat-grid{ grid-template-columns:repeat(2,minmax(0,1fr)) !important; } .fc-steps-grid{ grid-template-columns:1fr !important; } .fc-hero-grid{ padding-top: 22px !important; } }
        @media (max-width: 420px){ .fc-cat-grid{ grid-template-columns:1fr !important; } }
      `}</style>
    </div>
  );
}
