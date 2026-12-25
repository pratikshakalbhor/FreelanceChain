import React, { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useWallet } from "../WalletContext";
import { getGigById, snapshotGigPackage } from "../utils/gigService";

export default function GigDetailsPage() {
  const { gigId } = useParams();
  const navigate = useNavigate();
  const { walletAddress } = useWallet();
  const [gig, setGig] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedKey, setSelectedKey] = useState("");

  useEffect(() => {
    (async () => {
      setLoading(true); setError("");
      try {
        const g = await getGigById(gigId);
        setGig(g);
        setSelectedKey(g?.packages?.[0]?.key || "");
      } catch (e) { setError(e?.message || "Failed to load gig."); }
      finally { setLoading(false); }
    })();
  }, [gigId]);

  if (loading) return <div style={{ padding: 24, color: "#fff" }}>Loading gig...</div>;
  if (error) return <div style={{ padding: 24, color: "#f87171" }}>{error}</div>;
  if (!gig) return <div style={{ padding: 24, color: "#fff" }}>Gig not found.</div>;

  const selected = (gig.packages || []).find((p) => p.key === selectedKey) || gig.packages?.[0];
  const isOwner = (walletAddress || "") !== "" && (walletAddress || "") === (gig.ownerWallet || "");
  if (gig.status !== "published" && !isOwner) return <div style={{ padding: 24, color: "#fff" }}>This gig is not available.</div>;

  const continueToEscrow = () => {
    try {
      if (!selected) throw new Error("Select a package.");
      if (isOwner) throw new Error("You cannot purchase your own gig.");
      const snapshot = snapshotGigPackage(gig, selected.key);
      navigate("/payment?tab=escrow", { state: { gigPurchase: snapshot } });
    } catch (e) { setError(e?.message || "Cannot continue to escrow."); }
  };

  return (
    <div style={{ padding: 24, maxWidth: 1100, margin: "0 auto", color: "#fff" }}>
      <button onClick={() => navigate(-1)} style={{ marginBottom: 16 }}>Back</button>
      <div style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 16, padding: 20 }}>
        <h1 style={{ marginTop: 0 }}>{gig.title}</h1>
        <p style={{ opacity: 0.8 }}>{gig.description}</p>
        <p style={{ opacity: 0.8 }}><strong>Category:</strong> {gig.category}</p>
        <p style={{ opacity: 0.8 }}><strong>Freelancer wallet:</strong> {gig.ownerWallet}</p>
        <p style={{ opacity: 0.8 }}><strong>Skills:</strong> {(gig.skills||[]).join(", ") || "—"}</p>
        <p style={{ opacity: 0.8 }}><strong>Status:</strong> {gig.status} (v{gig.version || 1})</p>
      </div>

      <h3 style={{ marginTop: 20 }}>Packages</h3>
      <div style={{ display:"grid", gap:12, gridTemplateColumns:"repeat(auto-fit,minmax(240px,1fr))" }}>
        {(gig.packages||[]).map((p) => (
          <button key={p.key} onClick={() => setSelectedKey(p.key)} style={{ textAlign:"left", padding:16, borderRadius:14, border: selectedKey===p.key?"2px solid #7c3aed":"1px solid rgba(255,255,255,0.1)", background:"rgba(255,255,255,0.04)", color:"#fff", cursor:"pointer" }}>
            <div style={{ fontWeight:800 }}>{p.name}</div>
            <div style={{ margin:"8px 0" }}>{p.description}</div>
            <div><strong>{p.priceXlm} XLM</strong></div>
            <div style={{ fontSize:13, opacity:0.8 }}>Delivery: {p.deliveryDays} day(s) • Revisions: {p.revisions}</div>
            <div style={{ fontSize:13, opacity:0.8, marginTop:6 }}>Includes: {(p.features||[]).join(", ") || "—"}</div>
          </button>
        ))}
      </div>

      {error && <div style={{ marginTop: 12, color: "#f87171" }}>{error}</div>}
      <div style={{ marginTop: 16 }}>
        <button onClick={continueToEscrow} disabled={!selected || gig.status !== "published" || isOwner} style={{ padding:"12px 16px", borderRadius:10, border:"none", background:"linear-gradient(135deg,#7c3aed,#4f46e5)", color:"#fff", fontWeight:700, cursor:"pointer" }}>
          Continue to Escrow
        </button>
        {isOwner && <p style={{ color: "#fbbf24" }}>You own this gig; self-purchase is not allowed.</p>}
        {gig.status !== "published" && <p style={{ color: "#fbbf24" }}>Only published gigs can be purchased.</p>}
      </div>
    </div>
  );
}
