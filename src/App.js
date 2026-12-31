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
import { getAuthServerUrl } from "./utils/walletAuth";
import WalletModal from "./WalletModal";
import { runFullIndex, isIndexStale } from "./utils/dataIndexer";
import NotificationPanel from "./components/NotificationPanel";
import { useTheme } from "./context/ThemeContext";
import HomePage from "./pages/HomePage";

// Ã¢â€â‚¬Ã¢â€â‚¬ Lazy-loaded pages (code splitting for scalability) Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬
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

// Ã¢â€â‚¬Ã¢â€â‚¬ Loading Fallback Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬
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
      border: "3px solid #DCE6E2",
      borderTopColor: "#047234",
      borderRadius: "50%",
      animation: "spin 0.8s linear infinite",
    }} />
    <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    <span style={{
      fontFamily: "'Inter', sans-serif",
      fontSize: "0.85rem",
      color: "#63777D",
    }}>Loading...</span>
  </div>
);

// Ã¢â€â‚¬Ã¢â€â‚¬ Protected Route Wrapper with ErrorBoundary + Suspense Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬
const ProtectedRoute = ({ walletAddress, firebaseUser, authReady, authStatus, isAuthenticated, children, pageName }) => {
  const authServerConfigured = Boolean((process.env.REACT_APP_AUTH_SERVER_URL || '').trim());
  const location = useLocation();
  const { setModalOpen } = useWallet();

  useEffect(() => {
    if (!authReady || isAuthenticated) return;
    try { sessionStorage.setItem('fc_auth_next', location.pathname + (location.search || '')); } catch {}
    setModalOpen(true);
  }, [authReady, isAuthenticated, location.pathname, location.search, setModalOpen]);


  if (!authServerConfigured) {
    return <div style={{ padding: 24, color: '#B91C1C', background: '#FFF5F5', border: '1px solid #F3CFCF', borderRadius: 12, margin: 16 }}>Secure authentication server is not configured. Set REACT_APP_AUTH_SERVER_URL.</div>;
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

  // After successful auth, continue to intended protected page.
  useEffect(() => {
    if (!isAuthenticated) return;
    let next = '';
    try { next = sessionStorage.getItem('fc_auth_next') || ''; } catch {}
    if (next && next.startsWith('/')) {
      try { sessionStorage.removeItem('fc_auth_next'); } catch {}
      navigate(next, { replace: true });
    }
  }, [isAuthenticated, navigate]);

  // /login opens wallet modal for unauthenticated users.
  useEffect(() => {
    if (!authReady) return;
    if (!isAuthenticated && location.pathname === '/login') {
      setModalOpen(true);
    }
  }, [authReady, isAuthenticated, location.pathname, setModalOpen]);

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



  // Ã¢â€â‚¬Ã¢â€â‚¬ Parallel Initialization Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬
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
              height: "68px",
              background: "rgba(255,255,255,0.96)",
              backdropFilter: "blur(12px)",
              borderBottom: "1px solid #DCE7E6",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "0 20px",
              gap: "12px",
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
                  color: "#102F37",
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
                    background: "#DDF7EE",
                    border: "1px solid #BFE3D5",
                    borderRadius: "10px",
                    display: "flex", alignItems: "center", justifyContent: "center",
                    cursor: "pointer",
                  }}
                  title="Chat"
                >
                  <MessageCircle size={16} color="#00866A" />
                </div>

                {/* Notification */}
                <NotificationPanel walletAddress={walletAddress} firebaseUser={firebaseUser} authReady={authReady} authStatus={authStatus} isAuthenticated={isAuthenticated} />

                {/* Wallet Address */}
                <div className="wallet-info-badge" style={{
                  padding: "6px 12px",
                  background: "#F6FAFA",
                  border: "1px solid #DCE7E6",
                  borderRadius: "10px",
                  fontSize: "0.72rem",
                  fontFamily: "'JetBrains Mono', monospace",
                  color: "#102F37",
                  fontWeight: 600,
                  display: "flex",
                  alignItems: "center",
                  gap: "4px",
                }}>
                  <div style={{ width: "6px", height: "6px", borderRadius: "50%", background: "#16845B" }} />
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
                  <Menu size={24} color="#102F37" />
                </div>
              </div>
            </div>
          )}

          <main className={`main-content ${isAuthenticated ? 'with-sidebar' : ''}`}
            style={{ paddingTop: isAuthenticated ? "84px" : "0" }}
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
              <div style={{ margin: '12px 16px', padding: '12px 16px', borderRadius: 10, background: '#FFFBEB', border: '1px solid #F3DCA8', color: '#92400E' }}>
                <strong>Account Not Activated.</strong> {accountStatus.message}{' '}
                {String(accountStatus.message || '').toLowerCase().includes('not activated') && (
                  <a href={`https://friendbot.stellar.org/?addr=${encodeURIComponent(walletAddress)}`} target="_blank" rel="noreferrer" style={{ color: '#93c5fd' }}>
                    Fund on Stellar Testnet (Friendbot)
                  </a>
                )}
              </div>
            )}
            <Routes>
              {/* Public homepage / login */}
              <Route path="/login" element={
                isAuthenticated ? <Navigate to="/" replace /> : (
                  <HomePage
                      onConnect={() => setModalOpen(true)}
                      onNavigateProtected={(path) => { try { sessionStorage.setItem('fc_auth_next', path); } catch {} setModalOpen(true); }}
                      authNotice={!getAuthServerUrl() ? 'Secure authentication server is not configured. Wallet sign-in is unavailable until REACT_APP_AUTH_SERVER_URL is set.' : (authError || '')}
                    />
                )
              } />

              <Route
                path="/"
                element={
                  isAuthenticated ? (
                    <ProtectedRoute walletAddress={walletAddress} firebaseUser={firebaseUser} authReady={authReady} authStatus={authStatus} isAuthenticated={isAuthenticated} pageName="Dashboard">
                      <DashboardPage
                        walletAddress={walletAddress} firebaseUser={firebaseUser} authReady={authReady} authStatus={authStatus} isAuthenticated={isAuthenticated}
                        balance={balance}
                        jobs={[]}
                      />
                    </ProtectedRoute>
                  ) : (
                    <HomePage
                        onConnect={() => setModalOpen(true)}
                        onNavigateProtected={(path) => { try { sessionStorage.setItem('fc_auth_next', path); } catch {} setModalOpen(true); }}
                        authNotice={!getAuthServerUrl() ? 'Secure authentication server is not configured. Wallet sign-in is unavailable until REACT_APP_AUTH_SERVER_URL is set.' : (authError || '')}
                      />
                  )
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
              {/* Route aliases for compatibility */}
              <Route path="/gigs" element={<Navigate to="/categories" replace />} />
              <Route path="/jobs" element={<Navigate to="/find-jobs" replace />} />
              <Route path="/create-job" element={<Navigate to="/post-job" replace />} />
              <Route path="/my-applications" element={<Navigate to="/my-jobs" replace />} />
              <Route path="/resolution" element={<Navigate to="/resolution-center" replace />} />
              <Route path="*" element={
                <div style={{ padding: 40, maxWidth: 720, margin: "0 auto" }}>
                  <div style={{ background: "#FFFFFF", border: "1px solid #DCE5E0", borderRadius: 16, padding: 28 }}>
                    <h1 style={{ margin: "0 0 8px", fontSize: 28, color: "#102A24" }}>Page not found</h1>
                    <p style={{ margin: 0, color: "#53665E", lineHeight: 1.7 }}>The page you requested does not exist. Use the sidebar navigation to continue.</p>
                  </div>
                </div>
              } />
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
