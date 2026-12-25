const AUTH_SERVER = (process.env.REACT_APP_AUTH_SERVER_URL || "").trim();

async function getAuthToken() {
  const { auth } = await import("../firebase");
  const user = auth?.currentUser;
  if (!user) throw new Error("Authenticated Firebase session required.");
  return user.getIdToken();
}

async function authedPost(path, body) {
  if (!AUTH_SERVER) throw new Error("Authentication server is not configured.");
  const token = await getAuthToken();
  const res = await fetch(`${AUTH_SERVER}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data;
}

export async function createPurchaseIntent(payload) {
  return authedPost("/orders/intents", payload);
}

export async function createVerifiedOrderSnapshot(snapshot) {
  return authedPost("/orders/snapshots", snapshot);
}
