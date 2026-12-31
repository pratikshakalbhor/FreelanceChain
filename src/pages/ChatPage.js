import React, { useState, useEffect, useRef } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { ref, push, onValue, serverTimestamp, set } from "firebase/database";
import { rtdb, auth } from "../firebase";
import { useWallet } from "../WalletContext";
import "./ChatPage.css";

const API = (process.env.REACT_APP_AUTH_SERVER_URL || "").trim();
async function authedPost(path, body) {
  const user = auth?.currentUser;
  if (!user) throw new Error("Authenticated session required.");
  const token = await user.getIdToken();
  const res = await fetch(`${API}${path}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data;
}

const shortAddr = (a) => a ? `${String(a).slice(0, 6)}...${String(a).slice(-4)}` : "User";

const ChatPage = () => {
  const { walletAddress } = useWallet();
  const location = useLocation();
  const navigate = useNavigate();
  const [messages, setMessages] = useState([]);
  const [newMessage, setNewMessage] = useState("");
  const [recipientAddress, setRecipientAddress] = useState(location.state?.recipientAddress || location.state?.senderAddress || "");
  const [conversations, setConversations] = useState([]);
  const [readStates, setReadStates] = useState({});
  const [chatStarted, setChatStarted] = useState(false);
  const [conversationId, setConversationId] = useState("");
  const [error, setError] = useState("");
  const [loadingList, setLoadingList] = useState(false);
  const [sending, setSending] = useState(false);
  const messagesEndRef = useRef(null);
  const activeConvRef = useRef("");

  useEffect(() => { messagesEndRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);

  // Conversation list
  useEffect(() => {
    if (!walletAddress) { setConversations([]); return; }
    setLoadingList(true);
    const listRef = ref(rtdb, `userConversations/${walletAddress}`);
    const unsub = onValue(listRef, (snap) => {
      const data = snap.val() || {};
      const list = Object.values(data).sort((a,b) => Number(b.updatedAt||0) - Number(a.updatedAt||0));
      setConversations(list);
      setLoadingList(false);
    }, () => { setLoadingList(false); setError("Could not load conversations."); });
    return () => unsub();
  }, [walletAddress]);

  // Open conversation from navigation state
  useEffect(() => {
    const addr = location.state?.recipientAddress || location.state?.senderAddress;
    if (addr && walletAddress) {
      setRecipientAddress(addr);
      // best-effort open if already known conversation exists
      const id = [walletAddress, addr].sort().join('__');
      activeConvRef.current = id;
      setConversationId(id);
      setChatStarted(true);
    }
  }, [location.state, walletAddress]);

  // Messages listener
  useEffect(() => {
    if (!conversationId || !walletAddress) return;
    const messagesRef = ref(rtdb, `conversations/${conversationId}/messages`);
    const unsub = onValue(messagesRef, (snapshot) => {
      const data = snapshot.val();
      const list = data ? Object.values(data) : [];
      list.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
      setMessages(list);
      // mark read
      set(ref(rtdb, `conversations/${conversationId}/readState/${walletAddress}`), { lastReadAt: Date.now() }).catch(() => {});
    }, () => setError("Could not load messages. You may not have access to this conversation."));
    return () => unsub();
  }, [conversationId, walletAddress]);

  const ensureConversation = async (otherWallet) => {
    if (!API) throw new Error("Auth server not configured.");
    if (!otherWallet || otherWallet === walletAddress) throw new Error("Valid recipient wallet required.");
    // Default to gig inquiry context if provided, else reject guesswork.
    const state = location.state || {};
    const body = { otherWallet };
    if (state.jobId) { body.type = 'job'; body.jobId = String(state.jobId); }
    else if (state.proposalId) { body.type = 'proposal'; body.proposalId = String(state.proposalId); }
    else if (state.gigId) { body.type = 'gig'; body.gigId = String(state.gigId); }
    else {
      throw new Error("Cannot start a secure conversation without a verified job/proposal/gig context.");
    }
    const res = await authedPost('/conversations', body);
    return res.conversationId;
  };

  const handleStartChat = async () => {
    setError("");
    try {
      if (!recipientAddress.startsWith("G") || recipientAddress.length < 10) {
        setError("Valid Stellar wallet address ghala (G...) ");
        return;
      }
      const id = await ensureConversation(recipientAddress);
      activeConvRef.current = id;
      setConversationId(id);
      setChatStarted(true);
    } catch (e) {
      setError(e?.message || "Failed to start conversation.");
    }
  };

  // Read states for unread indicators (real-time). Excludes own messages because send/open updates own lastReadAt.
  useEffect(() => {
    if (!walletAddress || conversations.length === 0) { setReadStates({}); return; }
    const unsubs = conversations.map((c) => {
      const rsRef = ref(rtdb, `conversations/${c.conversationId}/readState/${walletAddress}`);
      return onValue(rsRef, (snap) => {
        setReadStates((prev) => ({ ...prev, [c.conversationId]: snap.val() || {} }));
      }, () => {});
    });
    return () => { unsubs.forEach((u) => { try { u(); } catch {} }); };
  }, [walletAddress, conversations]);

  const openConversation = (conv) => {
    setError("");
    setRecipientAddress(conv.otherWallet || "");
    activeConvRef.current = conv.conversationId;
    setConversationId(conv.conversationId);
    setChatStarted(true);
  };

  const handleSend = async () => {
    const text = newMessage.trim();
    if (!text || !conversationId || !walletAddress) return;
    if (text.length > 2000) { setError("Message too long (max 2000 chars)."); return; }
    setSending(true);
    setError("");
    try {
      const messagesRef = ref(rtdb, `conversations/${conversationId}/messages`);
      await push(messagesRef, {
        content: text,
        senderAddress: walletAddress,
        senderShort: shortAddr(walletAddress),
        timestamp: serverTimestamp(),
      });
      await set(ref(rtdb, `conversations/${conversationId}/readState/${walletAddress}`), { lastReadAt: Date.now() });
      setNewMessage("");
    } catch (err) {
      setError("Message send failed: " + (err?.message || "unknown error"));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="chat-container">
      <h2>FreelanceChain Chat</h2>
      <button onClick={() => navigate(-1)} style={{ display: "flex", alignItems: "center", gap: "6px", background: "transparent", border: "1px solid #DCE6E2", borderRadius: "10px", color: "#52676D", padding: "8px 14px", cursor: "pointer", fontSize: "0.85rem", marginBottom: "16px" }}>← Back</button>

      {!chatStarted ? (
        <div className="chat-connect">
          <p>Secure chat between verified job/proposal/gig participants.</p>
          <p style={{ fontSize: "0.85rem", opacity: 0.6, marginBottom: "16px" }}>Your address: {walletAddress?.slice(0, 8)}...{walletAddress?.slice(-4)}</p>
          <input type="text" placeholder="Recipient Wallet Address (G...)" value={recipientAddress} onChange={(e) => setRecipientAddress(e.target.value)}
            style={{ width: "100%", maxWidth: "460px", padding: "14px 18px", borderRadius: "12px", border: "1px solid rgba(99,102,241,0.4)", background: "rgba(99,102,241,0.1)", color: "#071F29", fontSize: "14px", outline: "none", textAlign: "center", marginBottom: "8px" }} />
          <button onClick={handleStartChat}>Start Secure Chat</button>
          {error && <p className="chat-error">{error}</p>}

          <div style={{ marginTop: 20, width: '100%', maxWidth: 520 }}>
            <h4 style={{ marginBottom: 8 }}>Conversations</h4>
            {loadingList ? <p style={{ opacity: 0.7 }}>Loading conversations...</p> : conversations.length === 0 ? <p style={{ opacity: 0.7 }}>No conversations yet.</p> : (
              <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
                {conversations.map((c) => {
                  const lastReadAt = Number(readStates?.[c.conversationId]?.lastReadAt || 0);
                  const unread = Number(c.updatedAt || 0) > lastReadAt && String(activeConvRef.current) !== String(c.conversationId);
                  return (
                  <button key={c.conversationId} onClick={() => openConversation(c)} style={{ textAlign:'left', padding:'10px 12px', borderRadius:10, border:'1px solid rgba(255,255,255,0.1)', background:'rgba(255,255,255,0.04)', color:'white', cursor:'pointer' }}>
                    <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', gap:8 }}>
                      <div style={{ fontWeight:600 }}>{shortAddr(c.otherWallet)}</div>
                      {unread && <span style={{ fontSize:11, background:'#ef4444', color:'#fff', borderRadius:999, padding:'2px 8px' }}>New</span>}
                    </div>
                    <div style={{ fontSize:12, opacity:0.7 }}>{c.type || 'conversation'} {c.context?.jobId ? `- job #${c.context.jobId}` : ''}</div>
                  </button>
                ); })}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="chat-window">
          <div className="chat-header">
            <p>{recipientAddress.slice(0, 8)}...{recipientAddress.slice(-4)}</p>
            <button onClick={() => { setChatStarted(false); setMessages([]); setConversationId(""); }} style={{ background: "transparent", border: "1px solid rgba(255,255,255,0.3)", color: "#071F29", padding: "4px 10px", borderRadius: "6px", cursor: "pointer", fontSize: "12px" }}>← Back</button>
          </div>
          <div className="chat-messages">
            {messages.length === 0 ? <p style={{opacity:0.6}}>No messages yet. Say hello!</p> : messages.map((m, i) => (
              <div key={m.id || i} className={`chat-message ${m.senderAddress === walletAddress ? 'mine' : 'theirs'}`}>
                <div className="chat-meta">{m.senderShort || shortAddr(m.senderAddress)} • {m.timestamp ? new Date(m.timestamp).toLocaleString() : ''}</div>
                <div className="chat-content">{m.content}</div>
              </div>
            ))}
            <div ref={messagesEndRef} />
          </div>
          {error && <p className="chat-error">{error}</p>}
          <div className="chat-input-row">
            <input value={newMessage} onChange={(e) => setNewMessage(e.target.value)} placeholder="Type a message..." onKeyDown={(e) => { if (e.key === 'Enter') handleSend(); }} />
            <button onClick={handleSend} disabled={sending || !newMessage.trim()}>{sending ? 'Sending...' : 'Send'}</button>
          </div>
        </div>
      )}
    </div>
  );
};

export default ChatPage;
