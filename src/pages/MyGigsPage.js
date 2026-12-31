import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useWallet } from "../WalletContext";
import { createGigDraft, updateGig, setGigStatus, listMyGigs, canPublishGigs, validateGigInput } from "../utils/gigService";

const CATEGORIES = ["Programming & Tech","AI Services","Graphics & Design","Digital Marketing","Writing","Video & Animation","Music & Audio","Business"];
const emptyPkg = (key, name) => ({ key, name, description: "", priceXlm: "", deliveryDays: 3, revisions: 1, featuresText: "" });
const emptyForm = (wallet) => ({ title:"", category:CATEGORIES[0], description:"", thumbnailUrl:"", skillsText:"", sellerWallet: wallet || "", packages:[emptyPkg("basic","Basic")], status:"draft" });

export default function MyGigsPage({ walletAddress }) {
  const { userRole } = useWallet();
  const navigate = useNavigate();
  const [gigs, setGigs] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(emptyForm(walletAddress));
  const [step, setStep] = useState(1);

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

  if (userRole === "client") return <div style={{ padding: 40, color: "#123932" }}><h2 style={{margin:"0 0 8px"}}>Freelancer mode required</h2><p style={{color:"#53665E",margin:0}}>Switch to Freelancer mode to manage gigs.</p></div>;

  const card = { background: "#FFFFFF", border: "1px solid #DCE5E0", borderRadius: 19, padding: 24, boxShadow: "0 6px 18px rgba(18,57,50,0.04)" };
  const label = { display:"block", marginBottom: 6, fontSize: 14, fontWeight: 700, color: "#123932" };
  const input = { width:"100%", padding:"12px 14px", borderRadius:10, border:"1px solid #DCE5E0", background:"#FFFFFF", color:"#123932", fontSize: 15, boxSizing:"border-box", outline:"none", fontFamily:"Manrope, sans-serif" };
  const hint = { fontSize: 13, color: "#5E716A", marginTop: 6, lineHeight: 1.6 };
  const btn = { padding:"11px 16px", borderRadius:10, border:"1px solid transparent", cursor:"pointer", fontWeight:700, fontSize: 14, fontFamily:"Manrope, sans-serif" };
  const primary = { ...btn, background:"#006B4D", color:"#FFFFFF" };
  const secondary = { ...btn, background:"#FFFFFF", color:"#123932", border:"1px solid #DCE5E0" };
  const stepItems = [
    { n: 1, title: "Gig details" },
    { n: 2, title: "Packages" },
    { n: 3, title: "Review" },
  ];
  const previewPkg = form.packages[0] || {};
  const previewPrice = previewPkg.priceXlm ? `${previewPkg.priceXlm} XLM` : "Set a price";
  const previewSkills = form.skillsText.split(",").map(s=>s.trim()).filter(Boolean).slice(0,4);

  return (
    <div style={{ padding: "32px 24px", maxWidth: 1280, margin: "0 auto", color: "#123932", fontFamily: "Manrope, sans-serif" }}>
      <div className="ds-page-header" style={{ borderRadius: 20, marginBottom: 24 }}>
        <p style={{ margin: "0 0 6px", color: "rgba(255,255,255,0.78)", fontSize: "0.82rem", fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", position: "relative", zIndex: 1 }}>Freelancer services</p>
        <h1 style={{ margin: 0, fontSize: 36, fontWeight: 800, color: "#FFFFFF", position: "relative", zIndex: 1 }}>My Gigs</h1>
        <p style={{ color: "rgba(255,255,255,0.84)", marginTop: 8, marginBottom: 0, lineHeight: 1.7, maxWidth: 760, position: "relative", zIndex: 1 }}>Create a clear service listing clients can trust. Drafts are saved safely, and publishing is {canPublishGigs() ? "available" : "disabled until secure wallet-bound auth"}.</p>
      </div>

      {error && <div style={{ marginBottom: 16, padding: "12px 14px", borderRadius: 12, background: "#FEF2F2", border: "1px solid #F3CFCF", color: "#B42318" }}>{error}</div>}

      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.8fr) minmax(320px, 1fr)", gap: 24, alignItems: "start" }}>
        <div style={{ display: "grid", gap: 24 }}>
          <div style={{ ...card, padding: 20 }}>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
              {stepItems.map((s) => {
                const active = step === s.n;
                const done = step > s.n;
                return (
                  <button key={s.n} type="button" onClick={() => setStep(s.n)} style={{ display:"flex", alignItems:"center", gap:10, padding:"10px 14px", borderRadius: 12, border: active ? "1px solid #B9D8CE" : "1px solid #E3EAE6", background: active ? "#F2FAF7" : "#FFFFFF", cursor:"pointer", color:"#123932", fontFamily:"Manrope, sans-serif" }}>
                    <span style={{ width: 28, height: 28, borderRadius: 999, display:"inline-flex", alignItems:"center", justifyContent:"center", fontWeight: 800, fontSize: 13, background: done ? "#006B4D" : active ? "#EAF6F1" : "#F4F7F5", color: done ? "#FFFFFF" : "#006B4D", border: "1px solid #CFE3DA" }}>{done ? "✓" : s.n}</span>
                    <span style={{ fontWeight: active ? 800 : 700, fontSize: 14 }}>{s.title}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div style={card}>
            <div style={{ display:"flex", justifyContent:"space-between", gap:12, alignItems:"flex-start", flexWrap:"wrap", marginBottom: 18 }}>
              <div>
                <p style={{ margin:"0 0 6px", color:"#006B4D", fontSize: 12, fontWeight: 800, letterSpacing:"0.06em", textTransform:"uppercase" }}>Step {step} of 3</p>
                <h2 style={{ margin: 0, fontSize: 24, fontWeight: 800, color:"#123932" }}>{step === 1 ? "Gig details" : step === 2 ? "Packages" : "Review & save"}</h2>
                <p style={{ margin: "8px 0 0", color: "#5E716A", fontSize: 14, lineHeight: 1.7 }}>{step === 1 ? "Describe the service clearly so clients know what they will receive." : step === 2 ? "Set transparent pricing and delivery expectations." : "Review your listing before saving it as a draft."}</p>
              </div>
              {editingId && <span style={{ fontSize:12, fontWeight:700, padding:"6px 10px", borderRadius:999, background:"#EEF6FF", color:"#1D4ED8" }}>Editing existing gig</span>}
            </div>

            <div style={{ display:"grid", gap:24 }}>
              <div style={{ display:"grid", gap:16 }}>
                <div style={{ fontSize:13, fontWeight:800, color:"#006B4D", textTransform:"uppercase", letterSpacing:"0.06em" }}>Step 1 — Gig details</div>
                <div><label style={label}>Gig title</label><input style={input} placeholder="Gig title (e.g. I will build a responsive website)" value={form.title} onChange={e=>setForm({...form,title:e.target.value})} /><div style={hint}>Use a clear title that explains the outcome.</div></div>
                <div style={{ display:"grid", gap:16, gridTemplateColumns:"repeat(auto-fit,minmax(240px,1fr))" }}>
                  <div><label style={label}>Category</label><select style={input} value={form.category} onChange={e=>setForm({...form,category:e.target.value})}>{CATEGORIES.map(c=><option key={c} value={c}>{c}</option>)}</select></div>
                  <div><label style={label}>Thumbnail URL (optional)</label><input style={input} placeholder="https://..." value={form.thumbnailUrl} onChange={e=>setForm({...form,thumbnailUrl:e.target.value})} /></div>
                </div>
                <div><label style={label}>Description</label><textarea style={{...input, minHeight:140, resize:"vertical"}} placeholder="Description - what you offer, what you need from the client, and what is included." value={form.description} onChange={e=>setForm({...form,description:e.target.value})} /></div>
                <div><label style={label}>Skills / tags</label><input style={input} placeholder="React, UI design, smart contracts" value={form.skillsText} onChange={e=>setForm({...form,skillsText:e.target.value})} /><div style={hint}>Separate skills with commas.</div></div>
                <div style={{ background:"#F7FAF8", border:"1px solid #DCE5E0", borderRadius: 12, padding: "12px 14px" }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color:"#344740", marginBottom: 4 }}>Seller wallet (from connected wallet)</div>
                  <code style={{ fontSize: 13, color:"#123932", wordBreak:"break-all" }}>{walletAddress || "Not connected"}</code>
                </div>
              </div>

              <div style={{ borderTop:"1px solid #E8EEEA", paddingTop: 20, display:"grid", gap:16 }}>
                <div style={{ fontSize:13, fontWeight:800, color:"#006B4D", textTransform:"uppercase", letterSpacing:"0.06em" }}>Step 2 — Packages</div>
                <div style={{ display:"flex", justifyContent:"space-between", gap:12, alignItems:"center", flexWrap:"wrap" }}>
                  <div>
                    <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800, color:"#123932" }}>Packages</h3>
                    <p style={{ margin: "4px 0 0", color:"#5E716A", fontSize: 14 }}>Add 1–3 pricing packages.</p>
                  </div>
                  {form.packages.length < 3 && <button style={{...btn, background:"#EAF6F1", color:"#006B4D", border:"1px solid #BFE3D5"}} onClick={addPkg}>Add package</button>}
                </div>
                {form.packages.map((p,i)=>(
                  <div key={i} style={{ background:"#FCFDFD", border:"1px solid #DCE5E0", borderRadius: 16, padding: 18 }}>
                    <div style={{ display:"flex", justifyContent:"space-between", gap:8, marginBottom:14, alignItems:"center", flexWrap:"wrap" }}>
                      <strong style={{ fontSize: 16, color:"#123932" }}>{p.name || `Package ${i+1}`}</strong>
                      {form.packages.length>1 && <button style={{...btn, background:"#FFFFFF", color:"#B42318", border:"1px solid #F1D2CF"}} onClick={()=>removePkg(i)}>Remove</button>}
                    </div>
                    <div style={{ display:"grid", gap:14, gridTemplateColumns:"repeat(auto-fit,minmax(220px,1fr))" }}>
                      <div><label style={label}>Package name</label><input style={input} placeholder="Package name" value={p.name} onChange={e=>setPkg(i,{name:e.target.value})} /></div>
                      <div><label style={label}>Price (XLM)</label><input style={input} placeholder="Price (XLM)" value={p.priceXlm} onChange={e=>setPkg(i,{priceXlm:e.target.value})} /></div>
                      <div><label style={label}>Delivery days</label><input style={input} type="number" min="1" placeholder="Delivery days" value={p.deliveryDays} onChange={e=>setPkg(i,{deliveryDays:e.target.value})} /></div>
                      <div><label style={label}>Revisions</label><input style={input} type="number" min="0" placeholder="Revisions" value={p.revisions} onChange={e=>setPkg(i,{revisions:e.target.value})} /></div>
                    </div>
                    <div style={{ marginTop: 14 }}><label style={label}>Package description</label><textarea style={{...input, minHeight:72, resize:"vertical"}} placeholder="Package description" value={p.description} onChange={e=>setPkg(i,{description:e.target.value})} /></div>
                    <div style={{ marginTop: 14 }}><label style={label}>Included features</label><input style={input} placeholder="Source files, support, deployment" value={p.featuresText} onChange={e=>setPkg(i,{featuresText:e.target.value})} /><div style={hint}>Separate features with commas.</div></div>
                  </div>
                ))}
              </div>

              <div style={{ borderTop:"1px solid #E8EEEA", paddingTop: 20, display:"grid", gap:16 }}>
                <div style={{ fontSize:13, fontWeight:800, color:"#006B4D", textTransform:"uppercase", letterSpacing:"0.06em" }}>Step 3 — Review & save</div>
                <div style={{ background:"#F7FAF8", border:"1px solid #DCE5E0", borderRadius: 14, padding: 18 }}>
                  <div style={{ fontSize: 13, color:"#5E716A", marginBottom: 4 }}>Title</div>
                  <div style={{ fontSize: 18, fontWeight: 800, color:"#123932" }}>{form.title || "Untitled gig"}</div>
                  <div style={{ marginTop: 10, fontSize: 14, color:"#5E716A" }}>{form.category} • {(form.packages||[]).length} package(s)</div>
                </div>
                <div style={{ background:"#F7FAF8", border:"1px solid #DCE5E0", borderRadius: 14, padding: 18 }}>
                  <div style={{ fontSize: 13, color:"#5E716A", marginBottom: 8 }}>Description</div>
                  <div style={{ fontSize: 14, color:"#123932", lineHeight: 1.7, whiteSpace:"pre-wrap" }}>{form.description || "No description yet."}</div>
                </div>
                <div style={{ display:"grid", gap:12 }}>
                  {form.packages.map((pkg, i) => (
                    <div key={i} style={{ border:"1px solid #DCE5E0", borderRadius: 14, padding: 16, background:"#FFFFFF" }}>
                      <div style={{ display:"flex", justifyContent:"space-between", gap:10, flexWrap:"wrap" }}>
                        <strong style={{ color:"#123932" }}>{pkg.name || `Package ${i+1}`}</strong>
                        <span style={{ color:"#006B4D", fontWeight: 800 }}>{pkg.priceXlm ? `${pkg.priceXlm} XLM` : "Price not set"}</span>
                      </div>
                      <div style={{ marginTop: 6, fontSize: 13, color:"#5E716A" }}>{pkg.deliveryDays || 0} day(s) • {pkg.revisions || 0} revision(s)</div>
                    </div>
                  ))}
                </div>
                <div style={{ background:"#FFF9EB", border:"1px solid #F0E2B8", borderRadius: 14, padding: 14, color:"#6B5A1E", fontSize: 14, lineHeight: 1.7 }}>
                  Saving creates a draft (or updates the existing gig). Publishing remains controlled by secure wallet-bound auth and your existing backend rules.
                </div>
              </div>
            </div>

            <div style={{ display:"flex", justifyContent:"space-between", gap:12, flexWrap:"wrap", marginTop: 24, paddingTop: 18, borderTop:"1px solid #E8EEEA" }}>
              <div>{editingId && <button style={secondary} onClick={()=>{setEditingId(null); setForm(emptyForm(walletAddress)); setStep(1);}}>Cancel</button>}</div>
              <div style={{ display:"flex", gap:10, flexWrap:"wrap" }}>
                <button style={primary} onClick={saveDraft}>{editingId ? "Save changes" : "Save draft"}</button>
              </div>
            </div>
          </div>
        </div>

        <div style={{ display:"grid", gap: 24 }}>
          <div style={card}>
            <div style={{ display:"flex", justifyContent:"space-between", gap:10, alignItems:"center", marginBottom: 14 }}>
              <h3 style={{ margin:0, fontSize: 18, fontWeight: 800, color:"#123932" }}>Live listing preview</h3>
              <span style={{ fontSize: 12, fontWeight: 700, color:"#006B4D", background:"#EAF6F1", padding:"5px 10px", borderRadius:999 }}>Preview</span>
            </div>
            <div style={{ border:"1px solid #DCE5E0", borderRadius: 16, overflow:"hidden", background:"#FFFFFF" }}>
              <div style={{ height: 140, background: form.thumbnailUrl ? `url(${form.thumbnailUrl}) center/cover no-repeat` : "linear-gradient(135deg, #DCEFE8 0%, #F3F7F4 100%)", display:"flex", alignItems:"center", justifyContent:"center", color:"#5E716A", fontWeight:700 }}>
                {!form.thumbnailUrl && "Thumbnail preview"}
              </div>
              <div style={{ padding: 16 }}>
                <div style={{ fontSize: 12, color:"#006B4D", fontWeight: 800, textTransform:"uppercase", letterSpacing:"0.05em", marginBottom: 6 }}>{form.category || "Category"}</div>
                <div style={{ fontSize: 18, fontWeight: 800, color:"#123932", lineHeight: 1.4, marginBottom: 8 }}>{form.title || "Your gig title will appear here"}</div>
                <div style={{ fontSize: 14, color:"#5E716A", lineHeight: 1.7, minHeight: 44 }}>{(form.description || "Your gig description will appear here. Keep it clear and specific.").slice(0, 140)}{(form.description||"").length > 140 ? "..." : ""}</div>
                <div style={{ display:"flex", gap:8, flexWrap:"wrap", marginTop: 12 }}>
                  {(previewSkills.length ? previewSkills : ["Skill tag"]).map((s, i) => <span key={i} style={{ fontSize: 12, padding:"5px 9px", borderRadius:999, background:"#F4F8F6", border:"1px solid #E3EAE6", color:"#53665E" }}>{s}</span>)}
                </div>
                <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", gap:10, marginTop: 16, paddingTop: 14, borderTop:"1px solid #EDF1EE" }}>
                  <span style={{ fontSize: 13, color:"#5E716A" }}>Starting at</span>
                  <span style={{ fontSize: 20, fontWeight: 800, color:"#123932" }}>{previewPrice}</span>
                </div>
              </div>
            </div>
          </div>

          <div style={{ ...card, background:"#FFF9EB", border:"1px solid #F0E2B8" }}>
            <p style={{ margin:"0 0 6px", color:"#8A6A12", fontSize: 12, fontWeight: 800, letterSpacing:"0.06em", textTransform:"uppercase" }}>Writing guidance</p>
            <h3 style={{ margin:"0 0 10px", fontSize: 18, fontWeight: 800, color:"#5C4A12" }}>Make your gig easy to trust</h3>
            <ul style={{ margin:0, paddingLeft: 18, color:"#6B5A1E", lineHeight: 1.8, fontSize: 14 }}>
              <li>Use a specific title with a clear outcome.</li>
              <li>Explain what is included and what you need from the client.</li>
              <li>Keep package pricing and delivery realistic.</li>
              <li>Add skills that match the work you actually deliver.</li>
            </ul>
          </div>
        </div>
      </div>

      <div style={{ marginTop: 28 }}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", gap:12, marginBottom: 14, flexWrap:"wrap" }}>
          <h2 style={{ margin: 0, fontSize: 26, fontWeight: 800, color:"#123932" }}>Your gigs</h2>
          <span style={{ color:"#5E716A", fontSize: 14 }}>{gigs.length} gig{gigs.length === 1 ? "" : "s"}</span>
        </div>
        {loading ? <div style={{...card, color:"#5E716A"}}>Loading gigs...</div> : gigs.length === 0 ? (
          <div style={{...card, textAlign:"center", padding:"40px 24px"}}>
            <div style={{ fontSize: 18, fontWeight: 800, color:"#123932", marginBottom: 8 }}>No gigs yet</div>
            <p style={{ color:"#5E716A", margin:0 }}>Create a draft above to offer your services.</p>
          </div>
        ) : (
          <div style={{ display:"grid", gap:12 }}>
            {gigs.map(g => (
              <div key={g.id} style={card}>
                <div style={{ display:"flex", justifyContent:"space-between", gap:16, flexWrap:"wrap", alignItems:"flex-start" }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display:"flex", alignItems:"center", gap:10, flexWrap:"wrap", marginBottom: 6 }}>
                      <div style={{ fontWeight:800, fontSize: 18, color:"#123932" }}>{g.title}</div>
                      <span style={{ fontSize:12, fontWeight:700, padding:"4px 10px", borderRadius:999, background: g.status === "published" ? "#DCF5E9" : g.status === "paused" ? "#FEF3C7" : g.status === "archived" ? "#F3F4F6" : "#EEF6FF", color: g.status === "published" ? "#087F5B" : g.status === "paused" ? "#925600" : g.status === "archived" ? "#53665E" : "#1D4ED8" }}>{g.status}</span>
                    </div>
                    <div style={{ fontSize:14, color:"#5E716A" }}>{g.category} - {(g.packages||[]).length} package(s) - v{g.version||1}</div>
                  </div>
                  <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
                    <button style={secondary} onClick={()=>navigate(`/gigs/${g.id}`)}>Preview</button>
                    {g.status !== "archived" && <button style={{...btn, background:"#FFFFFF", color:"#006B4D", border:"1px solid #BFE3D5"}} onClick={()=>{ startEdit(g); setStep(1); }}>Edit</button>}
                    {g.status !== "published" && g.status !== "archived" && <button style={primary} onClick={()=>doStatus(g,"published")} disabled={!canPublishGigs()}>Publish</button>}
                    {g.status === "published" && <button style={{...btn, background:"#FEF3C7", color:"#925600", border:"1px solid #F5DFA8"}} onClick={()=>doStatus(g,"paused")}>Pause</button>}
                    {g.status === "paused" && <button style={primary} onClick={()=>doStatus(g,"published")} disabled={!canPublishGigs()}>Republish</button>}
                    {g.status !== "archived" && <button style={{...btn, background:"#FFFFFF", color:"#B42318", border:"1px solid #F1D2CF"}} onClick={()=>doStatus(g,"archived")}>Archive</button>}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
