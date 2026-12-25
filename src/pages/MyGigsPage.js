import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useWallet } from "../WalletContext";
import { useTheme } from "../context/ThemeContext";
import { createGigDraft, updateGig, setGigStatus, listMyGigs, canPublishGigs, validateGigInput } from "../utils/gigService";

const CATEGORIES = ["Programming & Tech","AI Services","Graphics & Design","Digital Marketing","Writing","Video & Animation","Music & Audio","Business"];
const emptyPkg = (key, name) => ({ key, name, description: "", priceXlm: "", deliveryDays: 3, revisions: 1, featuresText: "" });
const emptyForm = (wallet) => ({ title:"", category:CATEGORIES[0], description:"", thumbnailUrl:"", skillsText:"", sellerWallet: wallet || "", packages:[emptyPkg("basic","Basic")], status:"draft" });

export default function MyGigsPage({ walletAddress }) {
  const { userRole } = useWallet();
  const { isDark } = useTheme();
  const navigate = useNavigate();
  const [gigs, setGigs] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(emptyForm(walletAddress));

  const load = async () => {
    if (!walletAddress) return;
    setLoading(true); setError("");
    try { setGigs(await listMyGigs(walletAddress)); }
    catch (e) { setError(e?.message || "Failed to load gigs."); }
    finally { setLoading(false); }
  };
  useEffect(() => { setForm((f) => ({ ...f, sellerWallet: walletAddress || "" })); load(); }, [walletAddress]); // eslint-disable-line

  const setPkg = (i, patch) => setForm((f) => { const packages=[...f.packages]; packages[i]={...packages[i],...patch}; return {...f, packages}; });
  const addPkg = () => setForm((f) => f.packages.length >= 3 ? f : ({...f, packages:[...f.packages, emptyPkg(["basic","standard","premium"][f.packages.length]||`pkg${f.packages.length+1}`, ["Basic","Standard","Premium"][f.packages.length]||`Package ${f.packages.length+1}`)]}));
  const removePkg = (i) => setForm((f) => f.packages.length <= 1 ? f : ({...f, packages:f.packages.filter((_,idx)=>idx!==i)}));

  const toInput = () => ({
    ...form,
    sellerWallet: walletAddress || "",
    skills: form.skillsText.split(",").map(s=>s.trim()).filter(Boolean),
    packages: form.packages.map(p => ({ ...p, features: String(p.featuresText||"").split(",").map(s=>s.trim()).filter(Boolean) })),
  });

  const saveDraft = async () => {
    setError("");
    try {
      const input = toInput();
      validateGigInput(input);
      if (editingId) await updateGig(editingId, input, { ownerWallet: walletAddress });
      else await createGigDraft(input);
      setForm(emptyForm(walletAddress)); setEditingId(null); await load();
    } catch (e) { setError(e?.message || "Failed to save draft."); }
  };

  const startEdit = (g) => {
    setEditingId(g.id);
    setForm({
      title:g.title||"", category:g.category||CATEGORIES[0], description:g.description||"", thumbnailUrl:g.thumbnailUrl||"",
      skillsText:(g.skills||[]).join(", "), sellerWallet: walletAddress||"",
      packages:(g.packages||[]).map(p=>({ key:p.key, name:p.name, description:p.description, priceXlm:p.priceXlm, deliveryDays:p.deliveryDays, revisions:p.revisions, featuresText:(p.features||[]).join(", ") })),
      status:g.status||"draft",
    });
  };

  const doStatus = async (g, status) => {
    setError("");
    try { await setGigStatus(g.id, status, { ownerWallet: walletAddress }); await load(); }
    catch (e) { setError(e?.message || "Status update failed."); }
  };

  if (userRole === "client") return <div style={{ padding: 40, color: isDark ? "#fff" : "#1a1a2e" }}><h2>Freelancer mode required</h2><p>Switch to Freelancer mode to manage gigs.</p></div>;

  const card = { background: isDark ? "rgba(255,255,255,0.04)" : "#fff", border: isDark?"1px solid rgba(255,255,255,0.08)":"1px solid rgba(0,0,0,0.08)", borderRadius: 16, padding: 20 };
  const input = { width:"100%", padding:"10px 12px", borderRadius:10, border:isDark?"1px solid rgba(255,255,255,0.1)":"1px solid rgba(0,0,0,0.12)", background:isDark?"rgba(0,0,0,0.2)":"#fff", color:isDark?"#fff":"#1a1a2e" };
  const btn = { padding:"8px 12px", borderRadius:8, border:"none", cursor:"pointer", fontWeight:700 };

  return (
    <div style={{ padding: "24px", maxWidth: 1100, margin: "0 auto", color: isDark ? "#fff" : "#1a1a2e" }}>
      <h1 style={{ marginBottom: 8 }}>My Gigs</h1>
      <p style={{ opacity: 0.7, marginBottom: 16 }}>Create and manage your freelancer services. Publishing is {canPublishGigs() ? "enabled for this environment" : "disabled until secure wallet-bound auth (Phase 4). Drafts are supported."}</p>
      {error && <div style={{ marginBottom: 12, padding: 12, borderRadius: 10, background: "rgba(239,68,68,0.1)", color: "#f87171" }}>{error}</div>}
      <div style={{ ...card, marginBottom: 20 }}>
        <h3 style={{ marginTop: 0 }}>{editingId ? "Edit Gig (creates new version on save)" : "Create Gig Draft"}</h3>
        <div style={{ display:"grid", gap:10 }}>
          <input style={input} placeholder="Gig title" value={form.title} onChange={e=>setForm({...form,title:e.target.value})} />
          <select style={input} value={form.category} onChange={e=>setForm({...form,category:e.target.value})}>{CATEGORIES.map(c=><option key={c} value={c}>{c}</option>)}</select>
          <textarea style={{...input, minHeight:100}} placeholder="Description" value={form.description} onChange={e=>setForm({...form,description:e.target.value})} />
          <input style={input} placeholder="Skills/tags (comma separated)" value={form.skillsText} onChange={e=>setForm({...form,skillsText:e.target.value})} />
          <input style={input} placeholder="Thumbnail HTTPS URL (optional)" value={form.thumbnailUrl} onChange={e=>setForm({...form,thumbnailUrl:e.target.value})} />
          <div style={{ fontSize: 13, opacity: 0.75 }}>Seller wallet (from connected wallet): <code>{walletAddress || "Not connected"}</code></div>
        </div>
        <h4>Packages (1-3)</h4>
        {form.packages.map((p,i)=>(
          <div key={i} style={{ ...card, marginBottom: 10, padding: 14 }}>
            <div style={{ display:"flex", justifyContent:"space-between", gap:8, marginBottom:8 }}>
              <strong>{p.name || `Package ${i+1}`}</strong>
              {form.packages.length>1 && <button style={{...btn, background:"rgba(239,68,68,0.15)", color:"#f87171"}} onClick={()=>removePkg(i)}>Remove</button>}
            </div>
            <div style={{ display:"grid", gap:8, gridTemplateColumns:"repeat(auto-fit,minmax(180px,1fr))" }}>
              <input style={input} placeholder="Package name" value={p.name} onChange={e=>setPkg(i,{name:e.target.value})} />
              <input style={input} placeholder="Price (XLM)" value={p.priceXlm} onChange={e=>setPkg(i,{priceXlm:e.target.value})} />
              <input style={input} type="number" min="1" placeholder="Delivery days" value={p.deliveryDays} onChange={e=>setPkg(i,{deliveryDays:e.target.value})} />
              <input style={input} type="number" min="0" placeholder="Revisions" value={p.revisions} onChange={e=>setPkg(i,{revisions:e.target.value})} />
            </div>
            <textarea style={{...input, marginTop:8, minHeight:60}} placeholder="Package description" value={p.description} onChange={e=>setPkg(i,{description:e.target.value})} />
            <input style={{...input, marginTop:8}} placeholder="Included features (comma separated)" value={p.featuresText} onChange={e=>setPkg(i,{featuresText:e.target.value})} />
          </div>
        ))}
        <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
          {form.packages.length < 3 && <button style={{...btn, background:"rgba(99,102,241,0.15)", color:"#a78bfa"}} onClick={addPkg}>Add package</button>}
          <button style={{...btn, background:"linear-gradient(135deg,#7c3aed,#4f46e5)", color:"#fff"}} onClick={saveDraft}>{editingId ? "Save changes" : "Save draft"}</button>
          {editingId && <button style={{...btn, background:"rgba(255,255,255,0.08)", color:isDark?"#fff":"#1a1a2e"}} onClick={()=>{setEditingId(null); setForm(emptyForm(walletAddress));}}>Cancel</button>}
        </div>
      </div>

      <h3>Your gigs</h3>
      {loading ? <p>Loading gigs...</p> : gigs.length === 0 ? <p style={{ opacity:0.7 }}>No gigs yet. Create a draft above.</p> : (
        <div style={{ display:"grid", gap:12 }}>
          {gigs.map(g => (
            <div key={g.id} style={card}>
              <div style={{ display:"flex", justifyContent:"space-between", gap:12, flexWrap:"wrap" }}>
                <div>
                  <div style={{ fontWeight:800 }}>{g.title} <span style={{ fontSize:12, opacity:0.7 }}>({g.status})</span></div>
                  <div style={{ fontSize:13, opacity:0.75 }}>{g.category} • { (g.packages||[]).length } package(s) • v{g.version||1}</div>
                </div>
                <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
                  <button style={{...btn, background:"rgba(255,255,255,0.08)", color:isDark?"#fff":"#1a1a2e"}} onClick={()=>navigate(`/gigs/${g.id}`)}>Preview</button>
                  {g.status !== "archived" && <button style={{...btn, background:"rgba(99,102,241,0.15)", color:"#a78bfa"}} onClick={()=>startEdit(g)}>Edit</button>}
                  {g.status !== "published" && g.status !== "archived" && <button style={{...btn, background:"rgba(16,185,129,0.15)", color:"#34d399"}} onClick={()=>doStatus(g,"published")} disabled={!canPublishGigs()}>Publish</button>}
                  {g.status === "published" && <button style={{...btn, background:"rgba(245,158,11,0.15)", color:"#fbbf24"}} onClick={()=>doStatus(g,"paused")}>Pause</button>}
                  {g.status === "paused" && <button style={{...btn, background:"rgba(16,185,129,0.15)", color:"#34d399"}} onClick={()=>doStatus(g,"published")} disabled={!canPublishGigs()}>Republish</button>}
                  {g.status !== "archived" && <button style={{...btn, background:"rgba(239,68,68,0.12)", color:"#f87171"}} onClick={()=>doStatus(g,"archived")}>Archive</button>}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
