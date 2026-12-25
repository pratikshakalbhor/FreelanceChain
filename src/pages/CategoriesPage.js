/* global BigInt */
import React, { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { 
  Zap, 
  Brain, 
  Layout, 
  Globe, 
  PenTool, 
  Video, 
  Music, 
  BarChart,
  ArrowRight,
  LayoutGrid,
  Code2,
  Palette,
  Megaphone,
  FileText,
  VideoIcon,
  Music2,
  Briefcase,
  ChevronLeft
} from "lucide-react";
import "./CategoriesPage.css";
import { useEscrow } from "../hooks/useEscrow";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useWallet } from "../WalletContext";
import { SUPPORTED_TOKENS } from "../constants";
import { listPublishedGigs, getStartingPriceStroops, stroopsToXlm, isSafeImageUrl } from "../utils/gigService";


const CATEGORIES = [
  { id: 'all', name: "All Categories", icon: <LayoutGrid size={18} /> },
  { id: 1, name: "Programming & Tech", icon: <Zap size={18} /> },
  { id: 2, name: "AI Services", icon: <Brain size={18} /> },
  { id: 3, name: "Graphics & Design", icon: <Layout size={18} /> },
  { id: 4, name: "Digital Marketing", icon: <Globe size={18} /> },
  { id: 5, name: "Writing", icon: <PenTool size={18} /> },
  { id: 6, name: "Video & Animation", icon: <Video size={18} /> },
  { id: 7, name: "Music & Audio", icon: <Music size={18} /> },
  { id: 8, name: "Business", icon: <BarChart size={18} /> },
];

export default function CategoriesPage() {
  const navigate = useNavigate();
  const walletCtx = useWallet();
  const isAuthenticated = !!walletCtx?.isAuthenticated;
  const authReady = walletCtx?.authReady ?? true;
  const [searchParams, setSearchParams] = useSearchParams();
  const { jobs, loading } = useEscrow();
  const [gigs, setGigs] = useState([]);
  const [gigsLoading, setGigsLoading] = useState(false);
  const [gigsError, setGigsError] = useState("");
  const [gigsCursor, setGigsCursor] = useState(null);
  const [gigsHasMore, setGigsHasMore] = useState(false);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState("newest");
  const [minPrice, setMinPrice] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [maxDelivery, setMaxDelivery] = useState("");
  
  const categoryParam = searchParams.get('category') || "All Categories";
  const [activeCategory, setActiveCategory] = useState(categoryParam);

  const loadGigs = async (reset = true) => {
    setGigsLoading(true); setGigsError('');
    try {
      const res = await listPublishedGigs({ pageSize: 12, cursor: reset ? null : gigsCursor });
      const items = Array.isArray(res) ? res : (res.items || []);
      setGigs((prev) => reset ? items : [...prev, ...items]);
      setGigsCursor(Array.isArray(res) ? null : res.cursor || null);
      setGigsHasMore(Array.isArray(res) ? false : !!res.hasMore);
    } catch (e) { setGigsError(e?.message || 'Failed to load gigs.'); }
    finally { setGigsLoading(false); }
  };
  useEffect(() => { if (authReady && isAuthenticated) loadGigs(true); }, [authReady, isAuthenticated]); // eslint-disable-line

  // Sync state with URL
  useEffect(() => {
    setActiveCategory(categoryParam);
    document.title = `${categoryParam} | Explore Markets`;
  }, [categoryParam]);

  const handleCategoryChange = (catName) => {
    setActiveCategory(catName);
    if (catName === "All Categories") {
      setSearchParams({});
    } else {
      setSearchParams({ category: catName });
    }
  };

  // Filter jobs by category
  const filteredJobs = jobs.filter(job => {
    if (activeCategory === "All Categories") return true;
    
    // In our simplified system, we'll map job titles/descriptions to categories 
    const num = Number(job.id) || 0;
    const cat = CATEGORIES.find(c => c.id !== 'all' && (num % (CATEGORIES.length-1)) === (Number(c.id)-1))?.name;
    return cat === activeCategory;
  });

  const getJobToken = (job) => {
    return SUPPORTED_TOKENS.find(t => t.contract === String(job.token)) || SUPPORTED_TOKENS[0];
  };

  return (
    <div className="categories-page">


      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '32px' }}>
        <button 
          onClick={() => navigate(-1)}
          style={{
            background: 'rgba(255,255,255,0.05)',
            border: '1px solid rgba(255,255,255,0.1)',
            borderRadius: '10px',
            padding: '8px',
            color: '#fff',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}
        >
          <ChevronLeft size={20} />
        </button>
        <div>
          <h1 style={{ color: '#fff', fontSize: '1.5rem', fontWeight: 800, margin: 0 }}>Explore Markets</h1>
          <p style={{ color: 'rgba(255,255,255,0.4)', fontSize: '0.85rem' }}>Browse services by professional category</p>
        </div>
      </div>

      {/* Horizontal Scroll Categories */}
      <div className="categories-tabs">
        {CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            className={`category-tab ${activeCategory === cat.name ? 'active' : ''}`}
            onClick={() => handleCategoryChange(cat.name)}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {cat.icon} {cat.name}
            </span>
          </button>
        ))}
      </div>

      <div style={{ marginBottom: 24, background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.06)", borderRadius: 16, padding: 16 }}>
        <div style={{ display:"flex", justifyContent:"space-between", gap:12, flexWrap:"wrap", alignItems:"center", marginBottom: 12 }}>
          <h3 style={{ color:'#fff', margin:0 }}>Published Freelancer Gigs</h3>
          <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
            <input placeholder="Search gigs..." value={q} onChange={(e)=>setQ(e.target.value)} style={{ padding:"8px 10px", borderRadius:8 }} />
            <input placeholder="Min XLM" value={minPrice} onChange={(e)=>setMinPrice(e.target.value)} style={{ padding:"8px 10px", borderRadius:8, width:90 }} />
            <input placeholder="Max XLM" value={maxPrice} onChange={(e)=>setMaxPrice(e.target.value)} style={{ padding:"8px 10px", borderRadius:8, width:90 }} />
            <input placeholder="Max days" value={maxDelivery} onChange={(e)=>setMaxDelivery(e.target.value)} style={{ padding:"8px 10px", borderRadius:8, width:90 }} />
            <select value={sort} onChange={(e)=>setSort(e.target.value)} style={{ padding:"8px 10px", borderRadius:8 }}>
              <option value="newest">Newest</option>
              <option value="price_low">Price: Low to High</option>
              <option value="price_high">Price: High to Low</option>
            </select>
            <button onClick={() => { setQ(""); setMinPrice(""); setMaxPrice(""); setMaxDelivery(""); setSort("newest"); }} style={{ padding:"8px 10px", borderRadius:8 }}>Clear filters</button>
          </div>
        </div>
        <div style={{ fontSize:12, color:"rgba(255,255,255,0.45)", marginBottom:10 }}>Filters apply to loaded published gigs.</div>
        {gigsLoading && gigs.length === 0 ? <div style={{ color:"rgba(255,255,255,0.5)" }}>Loading gigs...</div> : gigsError ? <div style={{ color:"#f87171" }}>{gigsError}</div> : (() => {
          const min = minPrice === "" ? null : Number(minPrice);
          const max = maxPrice === "" ? null : Number(maxPrice);
          const maxDays = maxDelivery === "" ? null : Number(maxDelivery);
          const filtered = gigs.filter(g => {
            if (activeCategory !== "All Categories" && g.category !== activeCategory) return false;
            if (q.trim() && !`${g.title} ${g.description} ${(g.skills||[]).join(" ")}`.toLowerCase().includes(q.toLowerCase())) return false;
            const sp = Number(stroopsToXlm(getStartingPriceStroops(g) || "0"));
            if (min !== null && !Number.isNaN(min) && sp < min) return false;
            if (max !== null && !Number.isNaN(max) && sp > max) return false;
            const fastest = Math.min(...((g.packages||[]).map(p => Number(p.deliveryDays || 0)).filter(n=>n>0)), Infinity);
            if (maxDays !== null && !Number.isNaN(maxDays) && fastest > maxDays) return false;
            return true;
          });
          const sorted = [...filtered].sort((a,b) => {
            const pa = BigInt(getStartingPriceStroops(a) || "0"); const pb = BigInt(getStartingPriceStroops(b) || "0");
            if (sort === "price_low") return pa < pb ? -1 : pa > pb ? 1 : 0;
            if (sort === "price_high") return pa > pb ? -1 : pa < pb ? 1 : 0;
            return Number(b.updatedAt?.seconds||0) - Number(a.updatedAt?.seconds||0);
          });
          if (sorted.length === 0) return <div style={{ color:"rgba(255,255,255,0.5)" }}>No published gigs found for current filters.</div>;
          return <div>
            <div style={{ display:"grid", gap:12, gridTemplateColumns:"repeat(auto-fit,minmax(240px,1fr))" }}>{sorted.map((g) => {
              const sp = getStartingPriceStroops(g);
              const thumb = isSafeImageUrl(g.thumbnailUrl) ? g.thumbnailUrl : "";
              return <div key={g.id} style={{ background:"rgba(255,255,255,0.04)", border:"1px solid rgba(255,255,255,0.08)", borderRadius:12, padding:14, color:"#fff" }}>
                {thumb ? <img src={thumb} alt={g.title} style={{ width:"100%", height:130, objectFit:"cover", borderRadius:8, marginBottom:8 }} onError={(e)=>{ e.currentTarget.style.display='none'; }} /> : <div style={{ width:"100%", height:130, borderRadius:8, marginBottom:8, background:"rgba(99,102,241,0.15)", display:"flex", alignItems:"center", justifyContent:"center", color:"#a5b4fc", fontSize:12 }}>No thumbnail</div>}
                <div style={{ fontWeight:800, marginBottom:6 }}>{g.title}</div>
                <div style={{ fontSize:12, opacity:0.7, marginBottom:6 }}>{g.category}</div>
                <div style={{ fontSize:13, opacity:0.8, marginBottom:8 }}>{(g.description||"").slice(0,90)}{(g.description||"").length>90?"...":""}</div>
                <div style={{ fontSize:13, marginBottom:8 }}>From <strong>{sp ? stroopsToXlm(sp) : "-"} XLM</strong></div>
                <button onClick={() => navigate(`/gigs/${g.id}`)} style={{ padding:"8px 10px", borderRadius:8, border:"none", background:"#7c3aed", color:"#fff", cursor:"pointer" }}>View Details</button>
              </div>;
            })}</div>
            <div style={{ marginTop: 12, display:"flex", gap:8, alignItems:"center" }}>
              {gigsHasMore && <button onClick={() => loadGigs(false)} disabled={gigsLoading} style={{ padding:"8px 10px", borderRadius:8 }}>{gigsLoading ? "Loading..." : "Load more"}</button>}
              <span style={{ fontSize:12, opacity:0.6 }}>{sorted.length} shown</span>
            </div>
          </div>;
        })()}
      </div>

      {/* Main Grid Section */}
      <div className="services-section-header" style={{ marginBottom: '24px' }}>
        <h3 style={{ color: '#fff', fontSize: '1.2rem', display: 'flex', alignItems: 'center', gap: '10px' }}>
          Open On-Chain Jobs in {activeCategory} <ArrowRight size={18} color="#6366f1" />
        </h3>
        <p style={{ color: "rgba(255,255,255,0.5)", fontSize: "0.8rem", marginTop: 6 }}>These are client-posted escrow jobs (not freelancer gig packages).</p>
      </div>

      <div className="service-grid">
        <AnimatePresence mode="popLayout">
          {loading ? (
            <div style={{ color: 'rgba(255,255,255,0.4)', textAlign: 'center', gridColumn: '1/-1', padding: '40px' }}>Loading real-time market data...</div>
          ) : filteredJobs.length === 0 ? (
            <div style={{ color: 'rgba(255,255,255,0.4)', textAlign: 'center', gridColumn: '1/-1', padding: '40px' }}>No active jobs in this category right now.</div>
          ) : filteredJobs.map((job, index) => {
            const token = getJobToken(job);
            
            // Map icons for professional look
            const iconMap = {
              "Programming & Tech": <Code2 size={48} />,
              "AI Services": <Brain size={48} />,
              "Graphics & Design": <Palette size={48} />,
              "Digital Marketing": <Megaphone size={48} />,
              "Writing": <FileText size={48} />,
              "Video & Animation": <VideoIcon size={48} />,
              "Music & Audio": <Music2 size={48} />,
              "Business": <Briefcase size={48} />,
              "default": <LayoutGrid size={48} />
            };

            const num = Number(job.id) || 0;
            const jobCategory = CATEGORIES.find(c => c.id !== 'all' && (num % (CATEGORIES.length-1)) === (Number(c.id)-1))?.name || "default";
            const CategoryIcon = iconMap[jobCategory] || iconMap.default;
            const colorPalette = ['#6366f1', '#f43f5e', '#10b981', '#f59e0b', '#8b5cf6', '#06b6d4'];
            const accentColor = colorPalette[index % colorPalette.length];

            return (
              <motion.div
                layout
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                transition={{ duration: 0.3, delay: index * 0.05 }}
                key={job.id}
                className="service-card"
                onClick={() => navigate(`/find-jobs?category=${encodeURIComponent(jobCategory === "default" ? activeCategory : jobCategory)}`)}
              >
                <div className="service-image-container" style={{ 
                  background: `radial-gradient(circle at center, ${accentColor}15, #0f172a)`,
                  borderBottom: `1px solid ${accentColor}20`
                }}>
                  <div style={{ 
                    color: accentColor, 
                    filter: `drop-shadow(0 0 15px ${accentColor}40)`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: '80px',
                    height: '80px',
                    borderRadius: '20px',
                    background: `rgba(255, 255, 255, 0.03)`,
                    border: `1px solid ${accentColor}30`,
                    backdropFilter: 'blur(10px)'
                  }}>
                    {CategoryIcon}
                  </div>
                  <div className="service-badge" style={{ borderColor: `${accentColor}40` }}>Escrow Secured</div>
                </div>
                <div className="service-content">
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'rgba(255,255,255,0.4)', fontSize: '0.75rem', marginBottom: '8px' }}>
                    <div style={{ width: '6px', height: '6px', borderRadius: '50%', background: accentColor }} />
                    {jobCategory === "default" ? activeCategory : jobCategory}
                  </div>
                  <h4 className="service-title">{job.title}</h4>
                  <div className="service-footer">
                    <div>
                      <div className="starting-at">Project Budget</div>
                      <div className="price-tag">{(Number(job.amount) / 10_000_000).toFixed(0)} <span>{token.symbol}</span></div>
                    </div>
                    <button style={{ 
                      background: `${accentColor}15`, 
                      border: `1px solid ${accentColor}30`, 
                      color: accentColor, 
                      padding: '8px 16px', 
                      borderRadius: '10px',
                      fontSize: '0.85rem',
                      fontWeight: 600,
                      cursor: 'pointer'
                    }}>
                      View Job
                    </button>
                  </div>
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>

      {/* Stats Section / Fiverr Style extra info */}
      <motion.div 
        initial={{ opacity: 0 }}
        whileInView={{ opacity: 1 }}
        style={{ 
          marginTop: '80px', 
          padding: '40px', 
          background: 'linear-gradient(135deg, rgba(99, 102, 241, 0.1), rgba(167, 139, 250, 0.1))',
          borderRadius: '32px',
          border: '1px solid rgba(99, 102, 241, 0.2)',
          textAlign: 'center'
        }}
      >
        <h2 style={{ color: '#fff', marginBottom: '12px' }}>A whole world of freelance talent at your fingertips</h2>
        <p style={{ color: 'rgba(255,255,255,0.5)', maxWidth: '700px', margin: '0 auto 32px' }}>
          From logo design and web development to digital marketing and AI services, get your projects done fast with verified pros from the Stellar community.
        </p>
        <div style={{ display: 'flex', justifyContent: 'center', gap: '40px', flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: '1.5rem', fontWeight: 800, color: '#fff' }}>10k+</div>
            <div style={{ color: 'rgba(255,255,255,0.4)', fontSize: '0.8rem' }}>Verified Freelancers</div>
          </div>
          <div>
            <div style={{ fontSize: '1.5rem', fontWeight: 800, color: '#fff' }}>50k+</div>
            <div style={{ color: 'rgba(255,255,255,0.4)', fontSize: '0.8rem' }}>Completed Jobs</div>
          </div>
          <div>
            <div style={{ fontSize: '1.5rem', fontWeight: 800, color: '#fff' }}>4.8/5</div>
            <div style={{ color: 'rgba(255,255,255,0.4)', fontSize: '0.8rem' }}>Customer Satisfaction</div>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
