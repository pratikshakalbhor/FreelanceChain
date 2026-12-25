import { useState, useEffect, useMemo, lazy, Suspense } from "react";
import { Routes, Route, Navigate, useNavigate, useLocation } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { MessageCircle, Menu } from "lucide-react";
import "./App.css";
import * as StellarSdk from "@stellar/stellar-sdk";
import Sidebar from "./components/Sidebar";
import { HORIZON_URL } from "./constants";
import Background from "./components/Background";
import logo from "./assets/logo.png";
import ErrorBoundary from "./components/ErrorBoundary";
import { useWallet } from "./WalletContext";
import WalletModal from "./WalletModal";
import { runFullIndex, isIndexStale } from "./utils/dataIndexer";
import NotificationPanel from "./components/NotificationPanel";
import { useTheme } from "./context/ThemeContext";

// â”€â”€ Lazy-loaded pages (code splitting for scalability) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const PaymentPage = lazy(() => import("./pages/PaymentPage"));
const ActivityPage = lazy(() => import("./pages/ActivityPage"));
const PostJobPage = lazy(() => import("./pages/PostJobPage"));
const FindJobsPage = lazy(() => import("./pages/FindJobsPage"));
const MyJobsPage = lazy(() => import("./pages/MyJobsPage"));
const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const MonitoringPage = lazy(() => import("./pages/MonitoringPage"));
const ProfilePage = lazy(() => import("./components/ProfilePage"));
const ChatPage = lazy(() => import("./pages/ChatPage"));
const EscrowPage = lazy(() => import("./pages/EscrowPage"));
const ResolutionCenter = lazy(() => import("./pages/ResolutionCenter"));
const CategoriesPage = lazy(() => import("./pages/CategoriesPage"));

const MyGigsPage = lazy(() => import("./pages/MyGigsPage"));
const GigDetailsPage = lazy(() => import("./pages/GigDetailsPage"));

// â”€â”€ Loading Fallback â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const PageLoader = () => (
  <div style={{
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    minHeight: "400px",
    gap: "16px",
  }}>
    <div style={{
      width: "40px",
      height: "40px",
      border: "3px solid rgba(99,102,241,0.15)",
      borderTopColor: "#7c3aed",
      borderRadius: "50%",
      animation: "spin 0.8s linear infinite",
    }} />
    <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    <span style={{
      fontFamily: "'Inter', sans-serif",
      fontSize: "0.85rem",
      color: "rgba(255,255,255,0.4)",
    }}>Loading...</span>
  </div>
);

// â”€â”€ Protected Route Wrapper with ErrorBoundary + Suspense â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const ProtectedRoute = ({ walletAddress, firebaseUser, authReady, authStatus, isAuthenticated, children, pageName }) => {
  const authServerConfigured = Boolean((process.env.REACT_APP_AUTH_SERVER_URL || '').trim());
  const location = useLocation();
  if (!authServerConfigured) {
    return <div style={{ padding: 24, color: '#fca5a5' }}>Secure authentication server is not configured. Set REACT_APP_AUTH_SERVER_URL.</div>;
  }
  if (!authReady || authStatus === 'initializing' || authStatus === 'connecting' || authStatus === 'awaiting_signature' || authStatus === 'verifying') {
    return <div style={{ padding: 24, color: '#94a3b8' }}>Checking secure session...</div>;
  }
  if (!isAuthenticated) {
    if (location.pathname === '/login') return null;
    return <Navigate to="/login" replace />;
  }
  return (
    <ErrorBoundary title={`Error in ${pageName || 'this page'}`}>
      <Suspense fallback={<PageLoader />}>
        <div className="pages-container">{children}</div>
      </Suspense>
    </ErrorBoundary>
  );
};

function App() {
  const navigate = useNavigate();
  const location = useLocation();
  const {
    walletAddress,
    isModalOpen,
    setModalOpen,
    disconnectWallet,
    connectWallet,
    lastWalletType,
    firebaseUser,
    authReady,
    authStatus,
    authError,
    isAuthenticated,
  } = useWallet();
  const [accountStatus, setAccountStatus] = useState({ active: true, message: "" });
  const { isDark } = useTheme();
  const [balance, setBalance] = useState("0");

  const [accountDetails, setAccountDetails] = useState(null);
  const [jobsPosted, setJobsPosted] = useState(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const server = useMemo(
    () => new StellarSdk.Horizon.Server(HORIZON_URL),
    []
  );



  // â”€â”€ Parallel Initialization â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    // Parallel Initialization (graceful for unfunded testnet accounts)
  useEffect(() => {
    if (!walletAddress) return;
    let cancelled = false;
    const init = async () => {
      try {
        try {
          const account = await server.loadAccount(walletAddress);
          if (cancelled) return;
          setAccountDetails(account);
          setAccountStatus({ active: true, message: "" });
          const xlmBalance = account.balances.find(b => b.asset_type === "native");
          setBalance(parseFloat(xlmBalance?.balance || "0").toFixed(2));

          isIndexStale().then(stale => {
            if (!cancelled && stale) {
              console.log("[App] Index stale, running background refresh...");
              runFullIndex(walletAddress).catch(() => {});
            }
          }).catch(() => {});
        } catch (e) {
          if (cancelled) return;
          const status = e?.response?.status || e?.status;
          const msg = String(e?.message || e || "");
          const notFound = status === 404 || msg.includes("Not Found") || msg.includes("404");
          if (notFound) {
            setAccountDetails(null);
            setBalance("0.00");
            setAccountStatus({ active: false, message: "Account not activated on Stellar Testnet yet. Fund it with Friendbot to activate." });
            console.info("[App] Account not activated on Stellar Testnet yet.");
          } else {
            setAccountDetails(null);
            setBalance("N/A");
            setAccountStatus({ active: false, message: "Could not load account from Horizon. Check network connection." });
            console.warn("[App] Horizon account load failed:", e?.message || e);
          }
        }

        import("./pages/DashboardPage").catch(() => {});
        import("./pages/FindJobsPage").catch(() => {});
        import("./pages/MyJobsPage").catch(() => {});
      } catch (e) {
        console.error("Boot error:", e);
      }
    };
    init();
    return () => { cancelled = true; };
  }, [walletAddress, server]);

  return (
    <>
      <Background />
      <style>{`
        .main-content {
          flex: 1;
          width: 100%;
          min-height: 100vh;
          transition: margin-left 0.3s ease;
        }
        @media (min-width: 768px) {
          .main-content.with-sidebar {
            margin-left: 240px;
            width: calc(100% - 240px);
          }
        }
      `}</style>
      <div style={{ position: "relative", zIndex: 2, display: "flex", width: "100%", minHeight: "100vh" }}>
        <div
          className={`app-container ${walletAddress ? "loggedin" : "loggedout"}`}
          style={{
            display: "flex",
            width: "100%",
            color: isDark ? "#fff" : "#1a1a2e",
            minHeight: "100vh"
          }}
        >
          {/* Wallet Connection Modal */}
          {isModalOpen && (
            <WalletModal
              onClose={() => { if (authStatus !== 'connecting' && authStatus !== 'awaiting_signature' && authStatus !== 'verifying') setModalOpen(false); }}
              busy={authStatus === 'connecting' || authStatus === 'awaiting_signature' || authStatus === 'verifying'}
              status={authStatus === 'connecting' ? 'Connecting wallet...' : authStatus === 'awaiting_signature' ? 'Awaiting wallet signature...' : authStatus === 'verifying' ? 'Verifying secure login...' : ''}
              error={authStatus === 'error' ? (authError || '') : ''}
              onConnect={async (walletId) => {
                const typeMap = { freighter: 'FREIGHTER', albedo: 'ALBEDO', xbull: 'XBULL' };
                const walletType = typeMap[String(walletId).toLowerCase()];
                if (!walletType) throw new Error('Unsupported wallet type');
                await connectWallet(walletType);
              }}
            />
          )}

          {walletAddress && (
            <Sidebar
              walletAddress={walletAddress} firebaseUser={firebaseUser} authReady={authReady} authStatus={authStatus} isAuthenticated={isAuthenticated}
              onDisconnect={() => disconnectWallet()}
              isOpen={mobileMenuOpen}
              setIsOpen={setMobileMenuOpen}
            />
          )}

          {/* Top Navigation Bar */}
          {walletAddress && (
            <div style={{
              position: "fixed",
              top: 0,
              left: 0,
              right: 0,
              height: "60px",
              background: isDark ? "rgba(13,17,28,0.95)" : "rgba(255,255,255,0.95)",
              backdropFilter: "blur(12px)",
              borderBottom: isDark ? "1px solid rgba(255,255,255,0.06)" : "1px solid rgba(0,0,0,0.08)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "0 16px",
              gap: "8px",
              zIndex: 45,
            }}>

              {/* Left - Logo */}
              <div style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
              }}>
                <img src={logo} alt="FreelanceChain Logo" style={{ width: "32px", height: "32px", borderRadius: "8px", objectFit: "cover" }} />
                <span style={{
                  color: isDark ? "#fff" : "#1a1a2e",
                  fontFamily: "'Plus Jakarta Sans', sans-serif",
                  fontWeight: 800,
                  fontSize: "1rem",
                }}>FreelanceChain</span>
              </div>

              {/* Right - Icons + Wallet + Hamburger */}
              <div style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
              }}>
                {/* Chat Icon */}
                <div
                  onClick={() => navigate('/chat')}
                  style={{
                    width: "34px", height: "34px",
                    background: "rgba(99,102,241,0.15)",
                    border: "1px solid rgba(99,102,241,0.3)",
                    borderRadius: "10px",
                    display: "flex", alignItems: "center", justifyContent: "center",
                    cursor: "pointer",
                  }}
                  title="Chat"
                >
                  <MessageCircle size={16} color="#a78bfa" />
                </div>

                {/* Notification */}
                <NotificationPanel walletAddress={walletAddress} firebaseUser={firebaseUser} authReady={authReady} authStatus={authStatus} isAuthenticated={isAuthenticated} />

                {/* Wallet Address */}
                <div className="wallet-info-badge" style={{
                  padding: "4px 10px",
                  background: "rgba(99,102,241,0.15)",
                  border: "1px solid rgba(99,102,241,0.3)",
                  borderRadius: "10px",
                  fontSize: "0.72rem",
                  fontFamily: "'JetBrains Mono', monospace",
                  color: isDark ? "#a78bfa" : "#6d28d9",
                  fontWeight: 600,
                  display: "flex",
                  alignItems: "center",
                  gap: "4px",
                }}>
                  <div style={{ width: "6px", height: "6px", borderRadius: "50%", background: "#10b981" }} />
                  {walletAddress.slice(0, 4)}...{walletAddress.slice(-3)}
                </div>

                {/* Hamburger (Mobile Only) */}
                <div
                  className="mobile-menu-btn"
                  onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                  style={{
                    width: "34px", height: "34px",
                    display: "flex", alignItems: "center", justifyContent: "center",
                    cursor: "pointer",
                    fontSize: "20px",
                  }}>
                  <Menu size={24} color={isDark ? "#fff" : "#1a1a2e"} />
                </div>
              </div>
            </div>
          )}

          <main className={`main-content ${isAuthenticated ? 'with-sidebar' : ''}`}
            style={{ paddingTop: isAuthenticated ? "70px" : "0" }}
          >
            <AnimatePresence mode="wait">
              <motion.div
                key={location.pathname}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.25 }}
                style={{ width: "100%", minHeight: "100%" }}
              >
            {!accountStatus.active && isAuthenticated && walletAddress && (
              <div style={{ margin: '12px 16px', padding: '12px 16px', borderRadius: 10, background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.35)', color: '#fbbf24' }}>
                <strong>Account Not Activated.</strong> {accountStatus.message}{' '}
                {String(accountStatus.message || '').toLowerCase().includes('not activated') && (
                  <a href={`https://friendbot.stellar.org/?addr=${encodeURIComponent(walletAddress)}`} target="_blank" rel="noreferrer" style={{ color: '#93c5fd' }}>
                    Fund on Stellar Testnet (Friendbot)
                  </a>
                )}
              </div>
            )}
            <Routes>
              {/* Mobile Responsive Login Page */}
              <Route path="/login" element={
                (authStatus === 'initializing' || authStatus === 'connecting' || authStatus === 'awaiting_signature' || authStatus === 'verifying') ? (
                  <div style={{ minHeight: '100vh', display:'flex', alignItems:'center', justifyContent:'center', color:'#94a3b8' }}>Authenticating...</div>
                ) : !isAuthenticated ? (
                  <div style={{
                    minHeight: "100vh",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    padding: "16px",
                  }}>
                    <div style={{
                      background: isDark ? "rgba(255,255,255,0.05)" : "rgba(255,255,255,0.95)",
                      backdropFilter: "blur(20px)",
                      border: "1px solid rgba(255,255,255,0.1)",
                      borderRadius: "24px",
                      padding: "clamp(24px, 6vw, 48px)",
                      width: "100%",
                      maxWidth: "480px",
                      textAlign: "center",
                      boxShadow: isDark ? "0 25px 50px rgba(88,28,135,0.4)" : "0 4px 24px rgba(0,0,0,0.1)",
                    }}>
                      <img src={logo} alt="FreelanceChain Logo" style={{
                        width: "80px",
                        height: "80px",
                        borderRadius: "20px",
                        marginBottom: "24px",
                        display: "block",
                        margin: "0 auto 24px",
                        boxShadow: "0 10px 40px rgba(99,102,241,0.3)"
                      }} />

                      <h1 style={{
                        fontSize: "clamp(1.4rem, 5vw, 2rem)",
                        fontFamily: "'Plus Jakarta Sans', sans-serif",
                        fontWeight: 800,
                        color: isDark ? "#fff" : "#1a1a2e",
                        marginBottom: "10px",
                        lineHeight: 1.2,
                      }}>FreelanceChain</h1>

                      <p style={{
                        fontSize: "clamp(0.85rem, 3vw, 1rem)",
                        fontFamily: "'Inter', sans-serif",
                        color: isDark ? "rgba(255,255,255,0.6)" : "rgba(0,0,0,0.6)",
                        marginBottom: "8px",
                      }}>Decentralized Freelancer Platform</p>

                      <p style={{
                        fontSize: "0.8rem",
                        color: isDark ? "rgba(255,255,255,0.4)" : "rgba(0,0,0,0.4)",
                        marginBottom: "20px",
                      }}>{walletAddress && !isAuthenticated ? "Wallet connected. Complete secure sign-in to continue." : "Connect your wallet to get started"}</p>

                      {((walletAddress && !isAuthenticated) || authStatus === 'error' || authError) && !isAuthenticated && (
                        <div style={{ marginBottom: 16, padding: "10px 12px", borderRadius: 10, background: authStatus === 'error' ? "rgba(239,68,68,0.10)" : "rgba(99,102,241,0.10)", border: `1px solid ${authStatus === 'error' ? 'rgba(239,68,68,0.35)' : 'rgba(99,102,241,0.25)'}`, color: isDark ? "#e2e8f0" : "#334155", fontSize: "0.82rem", textAlign: "left" }}>
                          <div><strong>Status:</strong> {authStatus || 'disconnected'}</div>
                          {walletAddress && <div style={{ marginTop: 4, fontFamily: "monospace", fontSize: "0.75rem", opacity: 0.85 }}>Wallet: {String(walletAddress).slice(0,6)}...{String(walletAddress).slice(-4)}</div>}
                          {authError ? <div style={{ marginTop: 6, color: "#fca5a5" }}>{authError}</div> : null}
                        </div>
                      )}



                      <button
                        style={{
                          width: "100%",
                          background: "linear-gradient(135deg, #7c3aed, #4f46e5)",
                          color: "#fff",
                          fontFamily: "'Inter', sans-serif",
                          fontWeight: 600,
                          padding: "clamp(12px, 3vw, 16px)",
                          borderRadius: "14px",
                          border: "none",
                          cursor: "pointer",
                          fontSize: "clamp(0.9rem, 3vw, 1rem)",
                          boxShadow: "0 8px 24px rgba(124,58,237,0.4)",
                          transition: "all 0.3s ease",
                        }}
                        onClick={async () => {
                          if (!isAuthenticated && lastWalletType && (walletAddress || authStatus === 'error')) {
                            try { await connectWallet(lastWalletType); } catch (_) { /* error shown in UI */ }
                          } else {
                            setModalOpen(true);
                          }
                        }}
                        onMouseEnter={e => e.target.style.transform = "scale(1.02)"}
                        onMouseLeave={e => e.target.style.transform = "scale(1)"}
                      >
                        {(!isAuthenticated && (walletAddress || (authStatus === 'error' && lastWalletType))) ? (authStatus === 'error' ? 'Retry Secure Sign-In' : 'Continue Sign-In') : 'Connect Wallet'}
                      </button>

                      {walletAddress && !isAuthenticated && (
                        <button
                          style={{ width: "100%", marginTop: 10, background: "transparent", color: isDark ? "#cbd5e1" : "#475569", fontFamily: "'Inter', sans-serif", fontWeight: 600, padding: "12px", borderRadius: "12px", border: `1px solid ${isDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.12)'}`, cursor: "pointer" }}
                          onClick={() => disconnectWallet()}
                        >
                          Disconnect Wallet
                        </button>
                      )}

                      <p style={{
                        marginTop: "20px",
                        fontSize: "0.75rem",
                        color: isDark ? "rgba(255,255,255,0.3)" : "rgba(0,0,0,0.3)",
                      }}>
                        Supports Freighter • Albedo • xBull
                      </p>
                    </div>
                  </div>
                ) : <Navigate to="/" replace />
              } />

              <Route
                path="/"
                element={
                  <ProtectedRoute walletAddress={walletAddress} firebaseUser={firebaseUser} authReady={authReady} authStatus={authStatus} isAuthenticated={isAuthenticated} pageName="Dashboard">
                    <DashboardPage
                      walletAddress={walletAddress} firebaseUser={firebaseUser} authReady={authReady} authStatus={authStatus} isAuthenticated={isAuthenticated}
                      balance={balance}
                      jobs={[]}
                    />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/payment"
                element={
                  <ProtectedRoute walletAddress={walletAddress} firebaseUser={firebaseUser} authReady={authReady} authStatus={authStatus} isAuthenticated={isAuthenticated} pageName="Payment">
                    <PaymentPage
                      walletAddress={walletAddress} firebaseUser={firebaseUser} authReady={authReady} authStatus={authStatus} isAuthenticated={isAuthenticated}
                      balance={balance}
                      setBalance={setBalance}
                      server={server}
                    />
                  </ProtectedRoute>
                }
              />

              <Route
                path="/profile"
                element={
                  <ProtectedRoute walletAddress={walletAddress} firebaseUser={firebaseUser} authReady={authReady} authStatus={authStatus} isAuthenticated={isAuthenticated} pageName="Profile">
                    <ProfilePage account={accountDetails} />
                  </ProtectedRoute>
                }
              />

              <Route
                path="/activity"
                element={
                  <ProtectedRoute walletAddress={walletAddress} firebaseUser={firebaseUser} authReady={authReady} authStatus={authStatus} isAuthenticated={isAuthenticated} pageName="Activity">
                    <ActivityPage walletAddress={walletAddress} firebaseUser={firebaseUser} authReady={authReady} authStatus={authStatus} isAuthenticated={isAuthenticated} />
                  </ProtectedRoute>
                }
              />
              <Route path="/monitoring" element={
                <ProtectedRoute walletAddress={walletAddress} firebaseUser={firebaseUser} authReady={authReady} authStatus={authStatus} isAuthenticated={isAuthenticated} pageName="Monitoring">
                  <MonitoringPage walletAddress={walletAddress} firebaseUser={firebaseUser} authReady={authReady} authStatus={authStatus} isAuthenticated={isAuthenticated} />
                </ProtectedRoute>
              } />
              <Route
                path="/chat"
                element={
                  <ProtectedRoute walletAddress={walletAddress} firebaseUser={firebaseUser} authReady={authReady} authStatus={authStatus} isAuthenticated={isAuthenticated} pageName="Chat">
                    <ChatPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/post-job"
                element={
                  <ProtectedRoute walletAddress={walletAddress} firebaseUser={firebaseUser} authReady={authReady} authStatus={authStatus} isAuthenticated={isAuthenticated} pageName="Post Job">
                    <PostJobPage
                      walletAddress={walletAddress} firebaseUser={firebaseUser} authReady={authReady} authStatus={authStatus} isAuthenticated={isAuthenticated}
                      onJobPosted={() => setJobsPosted(jobsPosted + 1)}
                    />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/find-jobs"
                element={
                  <ProtectedRoute walletAddress={walletAddress} firebaseUser={firebaseUser} authReady={authReady} authStatus={authStatus} isAuthenticated={isAuthenticated} pageName="Find Jobs">
                    <FindJobsPage walletAddress={walletAddress} firebaseUser={firebaseUser} authReady={authReady} authStatus={authStatus} isAuthenticated={isAuthenticated} />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/my-jobs"
                element={
                  <ProtectedRoute walletAddress={walletAddress} firebaseUser={firebaseUser} authReady={authReady} authStatus={authStatus} isAuthenticated={isAuthenticated} pageName="My Jobs">
                    <MyJobsPage walletAddress={walletAddress} firebaseUser={firebaseUser} authReady={authReady} authStatus={authStatus} isAuthenticated={isAuthenticated} />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/escrow"
                element={
                  <ProtectedRoute walletAddress={walletAddress} firebaseUser={firebaseUser} authReady={authReady} authStatus={authStatus} isAuthenticated={isAuthenticated} pageName="Escrow">
                    <EscrowPage
                      walletAddress={walletAddress} firebaseUser={firebaseUser} authReady={authReady} authStatus={authStatus} isAuthenticated={isAuthenticated}
                      onJobPosted={() => setJobsPosted(jobsPosted + 1)}
                    />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/dashboard"
                element={<Navigate to="/" replace />}
              />
              <Route
                path="/resolution-center"
                element={
                  <ProtectedRoute walletAddress={walletAddress} firebaseUser={firebaseUser} authReady={authReady} authStatus={authStatus} isAuthenticated={isAuthenticated} pageName="Resolution Center">
                    <ResolutionCenter walletAddress={walletAddress} firebaseUser={firebaseUser} authReady={authReady} authStatus={authStatus} isAuthenticated={isAuthenticated} />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/categories"
                element={
                  <ErrorBoundary title="Error in Categories">
                    <Suspense fallback={<PageLoader />}>
                      <div className="pages-container">
                        <CategoriesPage />
                      </div>
                    </Suspense>
                  </ErrorBoundary>
                }
              />
              <Route
                path="/my-gigs"
                element={
                  <ProtectedRoute walletAddress={walletAddress} firebaseUser={firebaseUser} authReady={authReady} authStatus={authStatus} isAuthenticated={isAuthenticated} pageName="My Gigs">
                    <ErrorBoundary title="Error in My Gigs">
                      <Suspense fallback={<PageLoader />}>
                        <div className="pages-container">
                          <MyGigsPage walletAddress={walletAddress} />
                        </div>
                      </Suspense>
                    </ErrorBoundary>
                  </ProtectedRoute>
                }
              />
              <Route
                path="/gigs/:gigId"
                element={
                  <ErrorBoundary title="Error in Gig Details">
                    <Suspense fallback={<PageLoader />}>
                      <div className="pages-container">
                        <GigDetailsPage />
                      </div>
                    </Suspense>
                  </ErrorBoundary>
                }
              />
            </Routes>
              </motion.div>
            </AnimatePresence>
          </main>
        </div>
      </div>
    </>
  );
}

export default App;
