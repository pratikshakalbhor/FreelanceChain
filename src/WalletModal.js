import { useState, useEffect } from "react";
import { checkConnection } from "./walletService";
import "./WalletModal.css";

const isMobileDevice = () => /android|iphone|ipad/i.test(navigator.userAgent);

const INSTALL_URLS = {
  freighter: {
    desktop: "https://chromewebstore.google.com/detail/freighter/bcacfldlkkdogcmkkibnjlakofdplcbk",
    android: "https://play.google.com/store/apps/details?id=app.freighter",
    ios: "https://apps.apple.com/app/freighter/id1556917909",
  },
  xbull: {
    desktop: "https://chromewebstore.google.com/detail/xbull-wallet/omajpeaffjgmlpmhbfdjepdejoemkkd",
    android: "https://play.google.com/store/apps/details?id=io.xbull.app",
    ios: "https://apps.apple.com/app/xbull-wallet/id1583190078",
  },
  albedo: {
    desktop: "https://albedo.link",
    android: "https://albedo.link",
    ios: "https://albedo.link",
  },
};

const getInstallUrl = (walletId) => {
  const urls = INSTALL_URLS[walletId] || {};
  const ua = navigator.userAgent;
  if (/android/i.test(ua)) return urls.android;
  if (/iphone|ipad/i.test(ua)) return urls.ios;
  return urls.desktop;
};

const WALLETS = [
  { id: "freighter", name: "Freighter", subtitle: "Stellar Extension", letter: "F", color: "#7C3AED" },
  { id: "albedo",    name: "Albedo",    subtitle: "Web Wallet (limited signing support)", letter: "A", color: "#2563EB" },
  { id: "xbull",    name: "xBull",     subtitle: "Stellar Wallet", letter: "X", color: "#0891B2" },
];

export default function WalletModal({ onClose, onConnect, busy = false, status = "", error: externalError = "" }) {
  const [selected, setSelected] = useState(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState("");
  const [installing, setInstalling] = useState(null);
  const [detecting, setDetecting] = useState(true);
  const [walletStatus, setWalletStatus] = useState({ freighter: false, xbull: false });

  useEffect(() => {
    const detect = async () => {
      setDetecting(true);
      try {
        const statusRes = await checkConnection();
        setWalletStatus(statusRes);
      } catch (e) {
        console.warn("[WalletModal] Detection error:", e);
        setWalletStatus({ freighter: false, xbull: false });
      } finally {
        setDetecting(false);
      }
    };
    const timer = setTimeout(detect, 300);
    return () => clearTimeout(timer);
  }, []);

  const isInstalled = (walletId) => {
    if (walletId === "albedo") return true;
    return walletStatus[walletId] === true;
  };

  const handleWalletClick = async (wallet) => {
    setError("");
    setSelected(wallet.id);

    if (!isInstalled(wallet.id)) {
      setInstalling(wallet.id);
      setTimeout(() => {
        window.open(getInstallUrl(wallet.id), "_blank");
        setInstalling(null);
        setSelected(null);
      }, 800);
      return;
    }

    try {
      setConnecting(true);
      // Delegate to the secure auth flow (WalletContext.connectWallet).
      // It must handle challenge -> sign popup -> backend verify -> Firebase custom token.
      await onConnect?.(wallet.id);
      // on success, context closes modal; keep safe fallback
      onClose?.();
    } catch (err) {
      console.error("[WalletModal] Secure connect error:", err);
      setError(err?.message ? String(err.message) : `${wallet.name} connection failed.`);
      setSelected(null);
    } finally {
      setConnecting(false);
    }
  };

  const shownError = error || externalError;
  const isBusy = connecting || busy;

  return (
    <div className="wm-overlay" onClick={(e) => e.target === e.currentTarget && !isBusy && onClose?.()}>
      <div className="wm-modal">
        <div className="wm-header">
          <h2 className="wm-title">Connect Wallet</h2>
          <button className="wm-close" onClick={() => !isBusy && onClose?.()} disabled={isBusy}>✕</button>
        </div>

        {detecting ? (
          <div style={{ textAlign: "center", padding: "40px 0" }}>
            <div className="wm-spinner" style={{ margin: "0 auto 16px", width: "32px", height: "32px" }} />
            <p className="wm-subtitle" style={{ margin: 0 }}>Detecting wallets...</p>
          </div>
        ) : (
          <>
            <p className="wm-subtitle">Select a wallet to connect and sign in securely</p>
            <div className="wm-list">
              {WALLETS.map((wallet) => {
                const installed = isInstalled(wallet.id);
                const isSelected = selected === wallet.id;
                const isLoading = installing === wallet.id || (isBusy && isSelected);
                const isMobile = isMobileDevice();
                return (
                  <button
                    key={wallet.id}
                    className={`wm-item ${isSelected ? "wm-item--selected" : ""}`}
                    onClick={() => handleWalletClick(wallet)}
                    disabled={isBusy}
                  >
                    <div className="wm-icon" style={{ background: wallet.color }}>{wallet.letter}</div>
                    <div className="wm-info">
                      <div className="wm-name">{wallet.name}</div>
                      <div className="wm-desc">
                        {isLoading
                          ? (installing === wallet.id ? "Opening install page..." : (status || "Connecting securely..."))
                          : !installed && !isMobile
                          ? "Click to install extension"
                          : !installed && isMobile
                          ? "Click to install app"
                          : wallet.subtitle}
                      </div>
                    </div>
                    <div className="wm-right">
                      {isLoading ? (
                        <div className="wm-spinner" />
                      ) : isSelected && installed ? (
                        <div className="wm-check">✓</div>
                      ) : !installed ? (
                        <span className="wm-install-badge">{isMobile ? "Install" : "Install"}</span>
                      ) : (
                        <span className="wm-available" style={{ color: "#16845B", fontSize: "1rem", fontWeight: 700 }}>Connected</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        )}

        {shownError && <div className="wm-error">{shownError}</div>}
        <button className="wm-cancel" onClick={() => !isBusy && onClose?.()} disabled={isBusy}>Cancel</button>
        <p className="wm-footer">You will be asked to sign a secure login challenge. No blockchain transaction is submitted.</p>
      </div>
    </div>
  );
}
