import React, { useState, useEffect } from 'react';
import { NavLink } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { useWallet } from '../WalletContext';
import {
  LayoutDashboard, CreditCard, Briefcase, User, LogOut, Wallet,
  PlusCircle, Search, History, ShieldCheck, Scale, Compass
} from "lucide-react";
import { db } from "../firebase";
import { collection, query, where, getDocs } from "firebase/firestore";

const FLogo = ({ size = 38 }) => (
  <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="sfg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#0A8A43" />
        <stop offset="100%" stopColor="#047234" />
      </linearGradient>
    </defs>
    <rect x="6" y="6" width="52" height="52" rx="16" fill="url(#sfg)" />
    <path d="M22 18H42V24H29V29H39V35H29V46H22V18Z" fill="#FFFFFF" />
    <circle cx="42.5" cy="39.5" r="5.5" fill="#E8B931" />
    <path d="M42.5 36.5V42.5L46.5 44.5" stroke="#047234" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
);

const Sidebar = ({ walletAddress, isAuthenticated, onDisconnect, isOpen, setIsOpen }) => {
  const { userRole, setUserRole } = useWallet();
  const [appliedCount, setAppliedCount] = useState(0);

  useEffect(() => {
    if (!walletAddress || !isAuthenticated) return;
    const cached = sessionStorage.getItem(`sidebar_count_${walletAddress}`);
    if (cached) setAppliedCount(parseInt(cached, 10));

    const fetchCount = async () => {
      try {
        const q = query(collection(db, "jobs"), where("freelancer", "==", walletAddress));
        const snap = await getDocs(q);
        let count = 0;
        snap.forEach((doc) => { if (doc.data().status === "Open") count++; });
        setAppliedCount(count);
        sessionStorage.setItem(`sidebar_count_${walletAddress}`, count.toString());
      } catch (err) {
        console.error("Sidebar count error:", err);
      }
    };
    fetchCount();
  }, [walletAddress, isAuthenticated]);

  const shortenAddress = (addr) => addr ? `${addr.slice(0, 4)}...${addr.slice(-4)}` : "";

  const clientLinks = [
    { to: "/", icon: <LayoutDashboard size={20} />, label: "Dashboard" },
    { to: "/post-job", icon: <PlusCircle size={20} />, label: "Post a Job" },
    { to: "/my-jobs", icon: <Briefcase size={20} />, label: "My Jobs" },
    { to: "/categories", icon: <Compass size={20} />, label: "Explore Gigs" },
    { to: "/escrow", icon: <ShieldCheck size={20} />, label: "Escrow" },
    { to: "/payment", icon: <CreditCard size={20} />, label: "Payment" },
    { to: "/activity", icon: <History size={20} />, label: "Activity" },
    { to: "/resolution-center", icon: <Scale size={20} />, label: "Resolution" },
    { to: "/profile", icon: <User size={20} />, label: "Profile" },
  ];

  const freelancerLinks = [
    { to: "/", icon: <LayoutDashboard size={20} />, label: "Dashboard" },
    { to: "/find-jobs", icon: <Search size={20} />, label: "Find Jobs" },
    { to: "/my-jobs", icon: <Briefcase size={20} />, label: "My Jobs", badge: appliedCount > 0 ? appliedCount : null },
    { to: "/my-gigs", icon: <Compass size={20} />, label: "My Gigs" },
    { to: "/escrow", icon: <ShieldCheck size={20} />, label: "Escrow" },
    { to: "/payment", icon: <CreditCard size={20} />, label: "Payment" },
    { to: "/activity", icon: <History size={20} />, label: "Activity" },
    { to: "/resolution-center", icon: <Scale size={20} />, label: "Resolution" },
    { to: "/profile", icon: <User size={20} />, label: "Profile" },
  ];

  const links = (userRole === "client" ? clientLinks : freelancerLinks);

  const navItemStyle = (isActive) => ({
    display: "flex", alignItems: "center", gap: "12px",
    padding: "11px 16px", margin: "4px 12px", borderRadius: "10px",
    textDecoration: "none", fontSize: "0.92rem", fontWeight: isActive ? 700 : 500,
    color: isActive ? "#087F5B" : "#53665E",
    background: isActive ? "#DDF5E9" : "transparent",
    borderLeft: isActive ? "3px solid #087F5B" : "3px solid transparent",
    transition: "all 0.15s ease",
  });

  const handleLogout = () => { onDisconnect(); setIsOpen(false); };

  const sidebarContent = (
    <div style={{
      width: "250px", minWidth: "250px", height: "100vh", background: "#FFFFFF",
      borderRight: "1px solid #DCE5E0", display: "flex", flexDirection: "column",
      position: "fixed", top: 0, left: 0, zIndex: 50, fontFamily: "'Inter', sans-serif",
    }}>
      <div style={{ padding: "24px 20px 18px", borderBottom: "1px solid #DCE5E0", display: "flex", alignItems: "center", gap: "10px" }}>
        <FLogo size={40} />
        <span style={{ fontSize: "1.35rem", color: "#102A24", fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: 800, letterSpacing: "-0.4px" }}>FreelanceChain</span>
      </div>

      <div style={{ padding: "16px 16px 10px" }}>
        <div style={{ background: "#F5F7F6", padding: "4px", borderRadius: "12px", display: "flex", gap: "4px", border: "1px solid #DCE5E0" }}>
          {["client","freelancer"].map((r) => (
            <button key={r} onClick={() => setUserRole(r)} style={{ flex: 1, padding: "9px 8px", borderRadius: "9px", border: "none", fontSize: "0.82rem", fontWeight: 700, cursor: "pointer", background: userRole === r ? "#FFFFFF" : "transparent", color: userRole === r ? "#087F5B" : "#53665E", boxShadow: userRole === r ? "0 1px 3px rgba(16,42,36,0.08)" : "none", transition: "all 0.15s" }}>
              {r === "client" ? "Client" : "Freelancer"}
            </button>
          ))}
        </div>
      </div>

      <div className="sidebar-scroll" style={{ flex: 1, overflowY: "auto", overflowX: "hidden", paddingBottom: 8 }}>
        {links.filter(l => !l.hidden).map((link) => (
          <NavLink key={link.to} to={link.to} end={link.to === "/"} onClick={() => setIsOpen(false)} style={({ isActive }) => navItemStyle(isActive)}>
            {({ isActive }) => (
              <>
                <span style={{ display: "flex", alignItems: "center", color: isActive ? "#087F5B" : "#6B7C76" }}>{link.icon}</span>
                <span style={{ flex: 1 }}>{link.label}</span>
                {link.badge ? <span style={{ fontSize: "0.68rem", fontWeight: 700, background: "#DDF5E9", color: "#087F5B", padding: "2px 7px", borderRadius: "999px" }}>{link.badge}</span> : null}
              </>
            )}
          </NavLink>
        ))}
      </div>

      {isAuthenticated && (
        <div style={{ padding: "16px", borderTop: "1px solid #DCE5E0", display: "flex", flexDirection: "column", gap: "10px" }}>
          <div
            onClick={() => { navigator.clipboard.writeText(walletAddress); const el = document.getElementById("wallet-copy-hint"); if (el) { el.style.display = "block"; setTimeout(() => { el.style.display = "none"; }, 1500); } }}
            title="Click to copy wallet address"
            style={{ background: "#F5F7F6", padding: "12px", borderRadius: "12px", display: "flex", alignItems: "center", gap: "10px", border: "1px solid #DCE5E0", cursor: "pointer" }}
          >
            <div style={{ width: "8px", height: "8px", borderRadius: "50%", background: "#10b981", flexShrink: 0 }} />
            <span style={{ color: "#102A24", fontSize: "0.82rem", fontFamily: "'JetBrains Mono', monospace", fontWeight: 600, display: "flex", alignItems: "center", gap: "6px", flex: 1, minWidth: 0 }}>
              <Wallet size={14} color="#087F5B" />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{shortenAddress(walletAddress)}</span>
            </span>
            <span style={{ fontSize: "0.72rem", color: "#6B7C76" }}>Copy</span>
          </div>
          <div id="wallet-copy-hint" style={{ display: "none", textAlign: "center", fontSize: "0.75rem", color: "#087F5B", fontWeight: 600 }}>Copied!</div>
          <button onClick={handleLogout} style={{ width: "100%", padding: "12px", background: "#FFFFFF", border: "1px solid #F1D2CF", borderRadius: "12px", color: "#B42318", fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: "8px" }}>
            <LogOut size={16} /> Logout
          </button>
        </div>
      )}
    </div>
  );

  return (
    <>
      <div className="hidden md:block">{sidebarContent}</div>
      <AnimatePresence>
        {isOpen && (
          <>
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setIsOpen(false)} style={{ position: "fixed", top: 0, left: 0, right: 0, bottom: 0, background: "rgba(16,42,36,0.28)", zIndex: 45 }} className="md:hidden" />
            <motion.div initial={{ x: "-100%" }} animate={{ x: 0 }} exit={{ x: "-100%" }} transition={{ type: "spring", damping: 25, stiffness: 200 }} style={{ zIndex: 50, position: "fixed", top: 0, left: 0 }} className="md:hidden">
              {sidebarContent}
            </motion.div>
          </>
        )}
      </AnimatePresence>
      <style>{`
        @media (min-width: 768px) { .md\\:block { display: block !important; } .md\\:hidden { display: none !important; } }
        @media (max-width: 767px) { .hidden { display: none; } }
        .sidebar-scroll::-webkit-scrollbar { width: 4px; }
        .sidebar-scroll::-webkit-scrollbar-track { background: transparent; }
        .sidebar-scroll::-webkit-scrollbar-thumb { background: #DCE5E0; border-radius: 10px; }
      `}</style>
    </>
  );
};

export default Sidebar;
