import React, { createContext, useState, useContext, useEffect, useRef } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from './firebase';
import { connectFreighter, connectAlbedo, connectXBull, WALLET_TYPES } from './walletService';
import { requestWalletChallenge, verifyWalletChallenge, logoutWalletAuth, getAuthServerUrl } from './utils/walletAuth';

const WalletContext = createContext();
export const useWallet = () => useContext(WalletContext);

export const WalletProvider = ({ children }) => {
  const [connectedWallets, setConnectedWallets] = useState([]);
  const [walletAddress, setWalletAddress] = useState('');
  const [walletType, setWalletType] = useState('');
  const [userRole, setUserRole] = useState('client'); // 'client' or 'freelancer'
  const [isModalOpen, setModalOpen] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authStatus, setAuthStatus] = useState('initializing');
  const [lastWalletType, setLastWalletType] = useState(() => { try { return sessionStorage.getItem('lastWalletType') || ''; } catch { return ''; } });
  const authAttemptRef = useRef(0);
  const authInFlightRef = useRef(false); // initializing|disconnected|connecting|signing|authenticating|authenticated|failed

  useEffect(() => {
    let unsub = () => {};
    try {
      const maybeUnsub = onAuthStateChanged(auth, async (user) => {
        if (!user) {
          setFirebaseUser(null);
          setAuthReady(true);
          setAuthStatus((prev) => {
            const midFlow = prev === 'connecting' || prev === 'awaiting_signature' || prev === 'verifying';
            if (!midFlow) {
              // No authenticated session and no in-flight login: clear stale local wallet state.
              setWalletAddress('');
              setWalletType('');
              setConnectedWallets([]);
            }
            return midFlow ? prev : 'disconnected';
          });
          return;
        }
        try {
          const tokenResult = await user.getIdTokenResult();
          const claims = tokenResult?.claims || {};
          const verifiedWallet = claims.walletAddress || user.walletAddress || '';
          const verifiedNetwork = claims.network || user.network || (process.env.REACT_APP_STELLAR_NETWORK || 'TESTNET');
          const enriched = Object.assign(user, { walletAddress: verifiedWallet, network: verifiedNetwork });
          setFirebaseUser(enriched);
          if (verifiedWallet) {
            setWalletAddress((prev) => prev || verifiedWallet);
            let restoredType = '';
            try { restoredType = sessionStorage.getItem('lastWalletType') || ''; } catch {}
            if (restoredType) {
              setWalletType((prev) => prev || restoredType);
              setLastWalletType((prev) => prev || restoredType);
            }
            setConnectedWallets((prev) => {
              if (prev.some((w) => w.address === verifiedWallet)) return prev.map((w) => w.address === verifiedWallet ? { ...w, type: w.type || restoredType } : w);
              return [...prev, { address: verifiedWallet, type: restoredType, name: restoredType ? (restoredType.charAt(0) + restoredType.slice(1).toLowerCase()) : 'Wallet' }];
            });
          }
          setAuthStatus('authenticated');
        } catch (_) {
          setFirebaseUser(user);
          setAuthStatus('error');
        } finally {
          setAuthReady(true);
        }
      });
      if (typeof maybeUnsub === 'function') unsub = maybeUnsub;
    } catch (_) {
      setAuthReady(true);
      setAuthStatus('disconnected');
    }
    return () => { try { unsub(); } catch (_) {} };
  }, []);

  // Restore role only (identity must come from Firebase auth).
  useEffect(() => {
    const savedRole = sessionStorage.getItem('userRole');
    if (savedRole) setUserRole(savedRole);
    localStorage.removeItem('connectedWallets');
    localStorage.removeItem('walletAddress');
    localStorage.removeItem('walletType');
  }, []);

  // Persist role only. Do not persist wallet identity as auth source.
  useEffect(() => {
    sessionStorage.setItem('userRole', userRole);
  }, [userRole]);

  const authenticateWallet = async (address, type) => {
    const server = getAuthServerUrl();
    if (!server) {
      throw new Error('Secure authentication server is not configured. Set REACT_APP_AUTH_SERVER_URL.');
    }
    setAuthStatus('connecting');
    const challenge = await requestWalletChallenge(address, process.env.REACT_APP_STELLAR_NETWORK || 'TESTNET');
    // Wallet signs challenge XDR (SEP-10). We never submit to blockchain.
    setAuthStatus('awaiting_signature');
    let signedXdr;
    if (type === WALLET_TYPES.FREIGHTER) {
      const freighterApi = await import('@stellar/freighter-api');
      const sign = freighterApi.signTransaction || freighterApi.default?.signTransaction;
      const res = await sign(challenge.challengeXdr, { networkPassphrase: process.env.REACT_APP_STELLAR_NETWORK_PASSPHRASE || 'Test SDF Network ; September 2015', address });
      signedXdr = res?.signedTxXdr || res?.signedTransaction || res;
    } else if (type === WALLET_TYPES.XBULL) {
      const xbull = window.xBullSDK || window.xBull || window.xbull;
      if (!xbull || typeof xbull.signXDR !== 'function') throw new Error('xBull SDK not available for challenge signing');
      const res = await xbull.signXDR(challenge.challengeXdr, { publicKey: address, network: process.env.REACT_APP_STELLAR_NETWORK_PASSPHRASE || 'Test SDF Network ; September 2015' });
      signedXdr = typeof res === 'string' ? res : res?.signedXdr || res?.xdr;
    } else if (type === WALLET_TYPES.ALBEDO) {
      // Albedo tx signing exists, but SEP-10 challenge signing support varies; fail explicitly.
      throw new Error('Albedo SEP-10 challenge signing is not supported in this secure flow. Use Freighter or xBull.');
    } else {
      throw new Error('Unsupported wallet type for secure authentication');
    }
    if (!signedXdr || typeof signedXdr !== 'string') throw new Error('Wallet did not return a signed challenge');
    setAuthStatus('verifying');
    await verifyWalletChallenge({ account: address, nonce: challenge.nonce || challenge.challengeId, challengeId: challenge.challengeId || challenge.nonce, signedChallengeXdr: signedXdr });
  };

  const handleConnect = async (type) => {
    if (authInFlightRef.current) {
      const err = new Error('Authentication already in progress. Please wait.');
      setAuthError(err.message);
      throw err;
    }
    authInFlightRef.current = true;
    const attemptId = ++authAttemptRef.current;
    const isStale = () => attemptId !== authAttemptRef.current;
    setAuthError('');
    setAuthStatus('connecting');
    setLastWalletType(type);
    try { sessionStorage.setItem('lastWalletType', type); } catch (_) {}
    try {
      let result;
      switch (type) {
        case WALLET_TYPES.FREIGHTER:
          result = await connectFreighter();
          break;
        case WALLET_TYPES.ALBEDO:
          result = await connectAlbedo();
          break;
        case WALLET_TYPES.XBULL:
          result = await connectXBull();
          break;
        default:
          throw new Error('Invalid wallet type');
      }

      if (result && result.address) {
        // Secure flow: request challenge -> wallet signature popup -> backend verify -> Firebase custom token.
        await authenticateWallet(result.address, result.type);
        if (isStale()) throw new Error('Authentication attempt was superseded. Please try again.');
        // Read verified claims after Firebase sign-in to avoid redirect race.
        const current = auth.currentUser;
        let verifiedWallet = result.address;
        let verifiedNetwork = process.env.REACT_APP_STELLAR_NETWORK || 'TESTNET';
        if (current) {
          try {
            const tokenResult = await current.getIdTokenResult();
            const claims = tokenResult?.claims || {};
            verifiedWallet = claims.walletAddress || result.address;
            verifiedNetwork = claims.network || verifiedNetwork;
            setFirebaseUser(Object.assign(current, { walletAddress: verifiedWallet, network: verifiedNetwork }));
          } catch (_) {
            setFirebaseUser(current);
          }
        }
        if (String(verifiedWallet) !== String(result.address)) {
          throw new Error('Verified wallet does not match connected wallet.');
        }
        const newWallet = { address: result.address, type: result.type, name: type.charAt(0) + type.slice(1).toLowerCase() };
        setConnectedWallets(prev => {
          if (prev.some(w => w.address === newWallet.address)) return prev;
          return [...prev, newWallet];
        });
        setWalletAddress(result.address);
        setWalletType(result.type);
        setAuthStatus('authenticated');
        setAuthReady(true);
        setModalOpen(false);
      } else {
        if (!isStale()) setAuthStatus('disconnected');
      }
    } catch (error) {
      if (isStale()) {
        // Stale attempt: do not overwrite newer auth state.
        throw error;
      }
      console.error("Connection/authentication failed", error);
      const message = error?.message || 'Authentication failed';
      setAuthError(message);
      setAuthStatus('error');
      // Ensure no partial insecure session (no Firebase auth). Keep last wallet type for retry.
      try { await logoutWalletAuth(); } catch (_) {}
      setFirebaseUser(null);
      // Preserve nothing that implies auth; keep lastWalletType for retry.
      setWalletAddress('');
      setWalletType('');
      setConnectedWallets([]);
      throw error;
    } finally {
      if (attemptId === authAttemptRef.current) {
        authInFlightRef.current = false;
      }
    }
  };

  // Full logout - clears everything
  const disconnectWallet = async (addressToDisconnect) => {
    const activeAddress = typeof walletAddress === 'string' ? walletAddress : walletAddress?.address;
    const targetAddress = addressToDisconnect || activeAddress;
    if (!targetAddress && !firebaseUser) return;
    authAttemptRef.current += 1; // invalidate any in-flight auth
    authInFlightRef.current = false;
    try { await logoutWalletAuth(); } catch (_) {}
    setFirebaseUser(null);
    setConnectedWallets([]);
    setWalletAddress('');
    setWalletType('');
    setAuthError('');
    setAuthStatus('disconnected');
    try { sessionStorage.clear(); } catch (_) {}
  };

  const switchWallet = async (address) => {
    // Switching requires re-authentication.
    const wallet = connectedWallets.find(w => w.address === address);
    if (!wallet) return;
    try {
      await authenticateWallet(wallet.address, wallet.type);
      setWalletAddress(wallet.address);
      setWalletType(wallet.type);
    } catch (e) {
      await disconnectWallet(address);
    }
  };

  const isAuthenticated = !!(firebaseUser && walletAddress && (firebaseUser.walletAddress || firebaseUser?.claims?.walletAddress) && String(walletAddress) === String(firebaseUser.walletAddress || firebaseUser?.claims?.walletAddress));
  return (
    <WalletContext.Provider value={{
      walletAddress, walletType, connectedWallets, userRole, setUserRole,
      connectWallet: handleConnect, disconnectWallet, switchWallet,
      isModalOpen, setModalOpen,
      setWalletAddress, setWalletType, setConnectedWallets,
      firebaseUser, authReady, authError, authStatus, isAuthenticated, lastWalletType,
    }}>
      {children}
    </WalletContext.Provider>
  );
};
