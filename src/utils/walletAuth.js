import { signInWithCustomToken, signOut as fbSignOut } from "firebase/auth";
import { auth } from "../firebase";

const AUTH_SERVER = (process.env.REACT_APP_AUTH_SERVER_URL || "").trim();

function ensureServer() {
  if (!AUTH_SERVER) throw new Error("Authentication server is not configured (REACT_APP_AUTH_SERVER_URL). Secure wallet auth is required.");
}

async function postJson(path, body, token) {
  ensureServer();
  const res = await fetch(`${AUTH_SERVER}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Auth request failed (${res.status})`);
  return data;
}

export async function requestWalletChallenge(account, network = "TESTNET") {
  return postJson("/auth/challenge", { account, network });
}

export async function verifyWalletChallenge({ account, nonce, challengeId, signedChallengeXdr }) {
  const data = await postJson("/auth/verify", { account, nonce, challengeId: challengeId || nonce, signedChallengeXdr });
  if (!data?.firebaseToken) throw new Error("Authentication server did not return a session token");
  const cred = await signInWithCustomToken(auth, data.firebaseToken);
  return { user: cred.user, wallet: data.user };
}

export async function logoutWalletAuth() {
  try {
    const token = auth.currentUser ? await auth.currentUser.getIdToken() : null;
    if (token) await postJson("/auth/logout", {}, token);
  } catch (_) { /* local signout still proceeds */ }
  await fbSignOut(auth);
}

export function getAuthServerUrl() { return AUTH_SERVER; }
