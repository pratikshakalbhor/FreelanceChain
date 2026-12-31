import React, { useState, useEffect } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useWallet } from '../WalletContext';
import { ref, onValue } from 'firebase/database';
import { rtdb } from '../firebase';
import './navBar.css';

const Gem = ({ className }) => (
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M6 3h12l4 6-10 13L2 9Z" /><path d="M11 3 8 9l4 13 4-13-3-6" />
  </svg>
);

const LogOut = ({ className }) => (
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" x2="9" y1="12" y2="12" />
  </svg>
);

const NavBar = () => {
  const { walletAddress, disconnectWallet, setModalOpen } = useWallet();
  const [isScrolled, setIsScrolled] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [lastSeen, setLastSeen] = useState(Date.now());
  const navigate = useNavigate();

  useEffect(() => {
    const handleScroll = () => setIsScrolled(window.scrollY > 20);
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  // Unread messages count
  useEffect(() => {
    if (!walletAddress) return;
    const chatsRef = ref(rtdb, 'chats');
    const unsubscribe = onValue(chatsRef, (snapshot) => {
      const data = snapshot.val();
      if (!data) return;
      let count = 0;
      Object.values(data).forEach((chat) => {
        if (chat.messages) {
          Object.values(chat.messages).forEach((msg) => {
            if (
              msg.senderAddress !== walletAddress &&
              msg.timestamp > lastSeen
            ) {
              count++;
            }
          });
        }
      });
      setUnreadCount(count);
    });
    return () => unsubscribe();
  }, [walletAddress, lastSeen]);

  const handleChatClick = () => {
    setLastSeen(Date.now());
    setUnreadCount(0);
    navigate('/chat');
  };

  const shortenAddress = (addr) => {
    if (!addr || typeof addr !== 'string') return '';
    return `${addr.slice(0, 5)}...${addr.slice(-5)}`;
  };

  const NavLinks = ({ mobile = false }) => (
    <>
      <NavLink to="/" className={({ isActive }) => `${mobile ? 'mobile-link' : 'nav-link'} ${isActive ? 'active' : ''}`} onClick={() => setIsMobileMenuOpen(false)}>Dashboard</NavLink>
      <NavLink to="/escrow" className={({ isActive }) => `${mobile ? 'mobile-link' : 'nav-link'} ${isActive ? 'active' : ''}`} onClick={() => setIsMobileMenuOpen(false)}>Jobs</NavLink>
      <NavLink to="/payment" className={({ isActive }) => `${mobile ? 'mobile-link' : 'nav-link'} ${isActive ? 'active' : ''}`} onClick={() => setIsMobileMenuOpen(false)}>Payment</NavLink>
      <NavLink to="/activity" className={({ isActive }) => `${mobile ? 'mobile-link' : 'nav-link'} ${isActive ? 'active' : ''}`} onClick={() => setIsMobileMenuOpen(false)}>Activity</NavLink>
      <NavLink to="/profile" className={({ isActive }) => `${mobile ? 'mobile-link' : 'nav-link'} ${isActive ? 'active' : ''}`} onClick={() => setIsMobileMenuOpen(false)}>Profile</NavLink>
    </>
  );

  return (
    <>
      <style>{`
        .wallet-widget-container {
          display: flex;
          align-items: center;
          gap: 12px;
        }
        .wallet-badge {
          display: flex;
          align-items: center;
          gap: 10px;
          background: #FFFFFF;
          border: 1px solid #DCE7E6;
          border-radius: 12px;
          padding: 6px 12px 6px 10px;
          cursor: pointer;
          transition: all 0.2s ease-in-out;
          backdrop-filter: blur(10px);
        }
        .wallet-badge:hover {
          background: #F6FAFA;
          border-color: #BFD8D3;
          transform: translateY(-1px);
        }
        .chat-icon-btn {
          position: relative;
          display: flex;
          align-items: center;
          justify-content: center;
          width: 40px;
          height: 40px;
          background: #DDF7EE;
          border: 1px solid #BFE3D5;
          border-radius: 12px;
          cursor: pointer;
          transition: all 0.2s ease;
          font-size: 18px;
          text-decoration: none;
          color: white;
        }
        .chat-icon-btn:hover {
          background: #CFEFE3;
          transform: translateY(-2px);
        }
        .unread-badge {
          position: absolute;
          top: -6px;
          right: -6px;
          background: #ef4444;
          color: white;
          font-size: 0.65rem;
          font-weight: 700;
          min-width: 18px;
          height: 18px;
          border-radius: 9px;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 0 4px;
          border: 2px solid #FFFFFF;
        }
        .logout-button {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 38px;
          height: 38px;
          background: #FFFFFF;
          border: 1px solid #DCE7E6;
          border-radius: 10px;
          color: #587176;
          cursor: pointer;
          transition: all 0.2s ease-in-out;
        }
        .logout-button:hover {
          background: #FBE9EB;
          border-color: #E8B9BE;
          color: #C93C48;
        }
      `}</style>

      <nav className={`navbar ${isScrolled ? 'scrolled' : ''}`}>
        <Link to="/" className="flex items-center gap-2 text-lg font-semibold hover:opacity-80 transition-opacity" style={{color:'#102F37'}}>
          <Gem className="w-5 h-5" />
          FreelanceChain
        </Link>

        <div className="nav-links">
          <NavLinks />
        </div>

        <div className="nav-wallet">
          {walletAddress && typeof walletAddress === 'string' ? (
            <div className="wallet-widget-container">

              {/* Chat Icon with unread badge */}
              <button
                className="chat-icon-btn"
                onClick={handleChatClick}
                title="Chat"
              >

                {unreadCount > 0 && (
                  <span className="unread-badge">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>

              {/* Wallet Address */}
              <span
                className="px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition-colors" style={{background:'#ECF8F4', color:'#00866A', border:'1px solid #CFE7DE'}}
                onClick={() => setModalOpen(true)}
              >
                {shortenAddress(walletAddress)}
              </span>

              {/* Logout */}
              <button
                className="flex items-center gap-2 px-4 py-2 rounded-lg transition-all duration-300 text-sm font-medium" style={{background:'#FFF5F6', color:'#C93C48', border:'1px solid #F0D5D8'}}
                onClick={() => {
                  disconnectWallet();
                  navigate('/login');
                }}
              >
                <LogOut className="w-4 h-4" />
                Logout
              </button>
            </div>
          ) : (
            <button onClick={() => setModalOpen(true)} className="connect-btn">
              Connect Wallet
            </button>
          )}

          <button className="mobile-toggle" onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}>
            {isMobileMenuOpen ? '✕' : '☰'}
          </button>
        </div>

        <div className={`mobile-menu ${isMobileMenuOpen ? 'open' : ''}`}>
          <NavLinks mobile />
          {!walletAddress && (
            <button onClick={() => { setModalOpen(true); setIsMobileMenuOpen(false); }} className="connect-btn">
              Connect Wallet
            </button>
          )}
        </div>
      </nav>
    </>
  );
};

export default NavBar;
