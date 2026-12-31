import { auth } from "../firebase";

const API = (process.env.REACT_APP_AUTH_SERVER_URL || "").trim();
async function authed(path, options = {}) {
  const user = auth?.currentUser;
  if (!user) throw new Error("Authenticated session required.");
  const token = await user.getIdToken();
  const res = await fetch(`${API}${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...(options.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data;
}

// Legacy client-side creation is disabled. Privileged notifications must be backend-generated.
export const storeNotification = async () => {
  console.warn("storeNotification ignored: privileged notifications are backend-generated.");
};

export const getNotifications = (walletAddress, callback) => {
  let stopped = false;
  const load = async () => {
    if (!walletAddress || !API) { callback([]); return; }
    try {
      const data = await authed('/notifications');
      if (!stopped) callback(Array.isArray(data.items) ? data.items : []);
    } catch (e) {
      if (!stopped) callback([]);
    }
  };
  load();
  const t = setInterval(load, 10000);
  return () => { stopped = true; clearInterval(t); };
};

export const markAsRead = async (_walletAddress, notifId) => {
  if (!notifId) return;
  await authed(`/notifications/${encodeURIComponent(notifId)}/read`, { method: 'POST', body: '{}' });
};

export const markAllAsRead = async () => {
  await authed('/notifications/read-all', { method: 'POST', body: '{}' });
};
