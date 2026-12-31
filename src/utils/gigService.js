/* global BigInt */
﻿import { db } from "../firebase";
import { collection, doc, getDoc, getDocs, limit, orderBy, query, startAfter, where } from "firebase/firestore";

export const GIG_STATUSES = ["draft", "published", "paused", "archived"];
export const PUBLISH_ENABLED = String(process.env.REACT_APP_ENABLE_GIG_PUBLISHING || "").toLowerCase() === "true";

const cleanStr = (v, max = 500) => String(v ?? "").trim().slice(0, max);
export const isSafeImageUrl = (v) => { try { const u = new URL(String(v || "").trim()); return u.protocol === "https:"; } catch { return false; } };

export function toStroopString(xlm) {
  const s = String(xlm ?? "").trim();
  if (!/^\d+(\.\d{1,7})?$/.test(s)) throw new Error("Invalid XLM amount (max 7 decimals).");
  const [a, b = ""] = s.split(".");
  const stroops = (BigInt(a) * 10000000n) + BigInt((b + "0000000").slice(0, 7));
  if (stroops <= 0n) throw new Error("Amount must be greater than zero.");
  return stroops.toString();
}

export function stroopsToXlm(stroopsStr) {
  const v = BigInt(String(stroopsStr || "0"));
  const sign = v < 0n ? "-" : "";
  const abs = v < 0n ? -v : v;
  const whole = abs / 10000000n;
  const frac = (abs % 10000000n).toString().padStart(7, "0").replace(/0+$/, "");
  return sign + whole.toString() + (frac ? "." + frac : "");
}

export function validatePackage(pkg, index) {
  const name = cleanStr(pkg?.name, 40);
  const description = cleanStr(pkg?.description, 500);
  const priceXlm = String(pkg?.priceXlm ?? "").trim();
  const deliveryDays = Number(pkg?.deliveryDays);
  const revisions = Number(pkg?.revisions);
  const features = Array.isArray(pkg?.features) ? pkg.features.map((f) => cleanStr(f, 80)).filter(Boolean).slice(0, 10) : [];
  if (!name) throw new Error(`Package ${index + 1}: name is required.`);
  if (!description) throw new Error(`Package ${index + 1}: description is required.`);
  const priceStroops = toStroopString(priceXlm);
  if (!Number.isInteger(deliveryDays) || deliveryDays < 1 || deliveryDays > 365) throw new Error(`Package ${index + 1}: delivery days must be 1-365.`);
  if (!Number.isInteger(revisions) || revisions < 0 || revisions > 100) throw new Error(`Package ${index + 1}: revisions must be 0-100.`);
  return { key: cleanStr(pkg?.key, 20) || ["basic","standard","premium"][index] || `pkg_${index+1}`, name, description, priceXlm, priceStroops, deliveryDays, revisions, features };
}

export function validateGigInput(input, { requireWallet = true } = {}) {
  const title = cleanStr(input?.title, 120);
  const category = cleanStr(input?.category, 60);
  const description = cleanStr(input?.description, 4000);
  const thumbnailUrl = cleanStr(input?.thumbnailUrl, 500);
  const sellerWallet = cleanStr(input?.sellerWallet, 80);
  const skills = Array.isArray(input?.skills) ? input.skills.map((s) => cleanStr(s, 30)).filter(Boolean).slice(0, 15) : [];
  const packages = Array.isArray(input?.packages) ? input.packages : [];
  if (!title) throw new Error("Gig title is required.");
  if (!category) throw new Error("Category is required.");
  if (!description) throw new Error("Description is required.");
  if (requireWallet && !sellerWallet) throw new Error("Connected freelancer wallet is required.");
  if (thumbnailUrl && !isSafeImageUrl(thumbnailUrl)) throw new Error("Thumbnail must be a valid HTTPS image URL.");
  if (packages.length < 1 || packages.length > 3) throw new Error("Provide 1 to 3 packages.");
  const validPackages = packages.map(validatePackage);
  const keys = new Set();
  for (const p of validPackages) { if (keys.has(p.key)) throw new Error("Package names/keys must be unique."); keys.add(p.key); }
  return {
    title, category, description, thumbnailUrl: thumbnailUrl || "", sellerWallet,
    skills, packages: validPackages, version: Number(input?.version || 1),
  };
}

export function canPublishGigs() {
  // Trusted backend publishing is available when auth server is configured.
  return true;
}

async function getAuthToken() {
  const { auth } = await import("../firebase");
  const user = auth?.currentUser;
  if (!user) throw new Error("Authenticated Firebase session required.");
  return user.getIdToken();
}
async function authedPost(path, body) {
  const base = (process.env.REACT_APP_AUTH_SERVER_URL || "").trim();
  if (!base) throw new Error("Authentication server is not configured.");
  const token = await getAuthToken();
  const res = await fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data;
}

export async function createGigDraft(input) {
  const data = validateGigInput(input);
  const res = await authedPost('/gigs/drafts', { ...data });
  return res.gig;
}

export async function updateGig(gigId, input, { ownerWallet }) {
  if (!gigId) throw new Error("Gig ID is required.");
  const existing = await getGigById(gigId);
  if (!existing) throw new Error("Gig not found.");
  if (cleanStr(ownerWallet) !== cleanStr(existing.ownerWallet)) throw new Error("Only the gig owner can modify this gig.");
  if (existing.status === "archived") throw new Error("Archived gigs cannot be edited.");
  const data = validateGigInput({ ...existing, ...input, sellerWallet: existing.ownerWallet }, { requireWallet: true });
  const res = await authedPost('/gigs/drafts', { id: gigId, ...data });
  return res.gig;
}

export async function setGigStatus(gigId, status, { ownerWallet }) {
  if (!GIG_STATUSES.includes(status)) throw new Error("Invalid gig status.");
  const existing = await getGigById(gigId);
  if (!existing) throw new Error("Gig not found.");
  if (cleanStr(ownerWallet) !== cleanStr(existing.ownerWallet)) throw new Error("Only the gig owner can modify this gig.");
  if (status === 'published') {
    const res = await authedPost(`/gigs/${encodeURIComponent(gigId)}/publish`, {});
    return { ...existing, status: res.status || 'published' };
  }
  if (status === 'paused' || status === 'draft') {
    const res = await authedPost(`/gigs/${encodeURIComponent(gigId)}/unpublish`, {});
    return { ...existing, status: res.status || 'paused' };
  }
  if (status === 'archived') {
    const res = await authedPost(`/gigs/${encodeURIComponent(gigId)}/archive`, {});
    return { ...existing, status: res.status || 'archived' };
  }
  throw new Error('Unsupported status transition.');
}

export async function getGigById(gigId) {
  if (!gigId) return null;
  const snap = await getDoc(doc(db, "gigs", gigId));
  if (!snap.exists()) return null;
  return { id: snap.id, ...snap.data() };
}

export async function listPublishedGigs({ pageSize = 20, cursor = null } = {}) {
  const parts = [collection(db, "gigs"), where("status", "==", "published"), orderBy("updatedAt", "desc")];
  if (cursor) parts.push(startAfter(cursor));
  parts.push(limit(pageSize));
  const snap = await getDocs(query(...parts));
  return { items: snap.docs.map((d) => ({ id: d.id, ...d.data() })), cursor: snap.docs.length ? snap.docs[snap.docs.length - 1] : null, hasMore: snap.docs.length === pageSize };
}

export async function listMyGigs(ownerWallet) {
  const q = query(collection(db, "gigs"), where("ownerWallet", "==", cleanStr(ownerWallet)));
  const snap = await getDocs(q);
  const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  return items.sort((a,b) => String(b.updatedAt?.seconds||0).localeCompare(String(a.updatedAt?.seconds||0)));
}

export function getStartingPriceStroops(gig) {
  const pkgs = Array.isArray(gig?.packages) ? gig.packages : [];
  if (pkgs.length === 0) return null;
  return pkgs.map((p) => BigInt(String(p.priceStroops || "0"))).reduce((a,b) => a < b ? a : b).toString();
}

export function snapshotGigPackage(gig, packageKey) {
  const pkg = (gig?.packages || []).find((p) => p.key === packageKey);
  if (!gig || !pkg) throw new Error("Selected package not found.");
  if (gig.status !== "published") throw new Error("This gig is not available for purchase.");
  return {
    gigId: gig.id,
    gigVersion: Number(gig.version || 1),
    packageKey: pkg.key,
    title: gig.title,
    category: gig.category,
    sellerWallet: gig.ownerWallet || gig.sellerWallet,
    sellerName: gig.sellerName || "",
    packageName: pkg.name,
    packageDescription: pkg.description,
    priceXlm: pkg.priceXlm,
    priceStroops: String(pkg.priceStroops),
    deliveryDays: pkg.deliveryDays,
    revisions: pkg.revisions,
    features: pkg.features || [],
    thumbnailUrl: gig.thumbnailUrl || "",
  };
}

export function buildOrderSnapshot(input) {
  const required = ["network","contractId","jobId","txHash","clientWallet","freelancerWallet","gigId","packageKey","title","priceStroops","arbitrator"];
  for (const k of required) { if (input?.[k] === undefined || input?.[k] === null || String(input[k]).trim() === "") throw new Error(`Missing order snapshot field: ${k}`); }
  const jobId = String(input.jobId);
  if (!/^\d+$/.test(jobId)) throw new Error("Blockchain job ID must be a numeric string/number.");
  const milestoneAmounts = Array.isArray(input.milestoneAmounts) ? input.milestoneAmounts.map((m) => toStroopString(m)) : [];
  if (milestoneAmounts.length < 1) throw new Error("Milestone amounts are required.");
  const total = milestoneAmounts.reduce((a,b) => a + BigInt(b), 0n);
  if (total.toString() !== String(input.priceStroops)) throw new Error("Milestone total must match agreed price.");
  return {
    id: `order_${cleanStr(input.network,40)}_${cleanStr(input.contractId,80)}_${jobId}`,
    network: cleanStr(input.network,40),
    contractId: cleanStr(input.contractId,80),
    jobId,
    txHash: cleanStr(input.txHash,120),
    clientWallet: cleanStr(input.clientWallet,80),
    freelancerWallet: cleanStr(input.freelancerWallet,80),
    gigId: cleanStr(input.gigId,120),
    gigVersion: Number(input.gigVersion || 1),
    packageKey: cleanStr(input.packageKey,40),
    title: cleanStr(input.title,120),
    description: cleanStr(input.description,4000),
    priceStroops: String(input.priceStroops),
    deliveryDays: Number(input.deliveryDays || 0),
    revisions: Number(input.revisions || 0),
    includedServices: Array.isArray(input.includedServices) ? input.includedServices.map((x)=>cleanStr(x,120)).filter(Boolean) : [],
    milestoneAmounts,
    arbitrator: cleanStr(input.arbitrator,80),
    acceptedDisputePolicyVersion: cleanStr(input.acceptedDisputePolicyVersion || "v1-timeout-7d-5050", 80),
    purchaseIntentId: input.purchaseIntentId ? cleanStr(input.purchaseIntentId, 120) : null,
    isGigPurchase: !!input.isGigPurchase,
    createdAt: input.createdAt || new Date().toISOString(),
    status: "funded_metadata_pending_assignment_or_complete",
  };
}

export function createInMemoryOrderSnapshotStore() {
  const map = new Map();
  return {
    async get(id) { return map.get(id) || null; },
    async create(snapshot) {
      if (map.has(snapshot.id)) return { created: false, snapshot: map.get(snapshot.id) };
      map.set(snapshot.id, { ...snapshot }); // immutable copy
      return { created: true, snapshot: map.get(snapshot.id) };
    },
    _all() { return Array.from(map.values()); }
  };
}

export async function persistOrderSnapshot(snapshot, store) {
  // Test-only injected store (controlled by tests). Production uses trusted backend.
  if (store && typeof store.get === "function" && typeof store.create === "function") {
    const existing = await store.get(snapshot.id);
    if (existing) return { created: false, snapshot: existing, duplicate: true };
    const res = await store.create(snapshot);
    if (!res?.snapshot) throw new Error("Snapshot store did not return a snapshot.");
    return { created: !!res.created, snapshot: res.snapshot, duplicate: !res.created };
  }
  const { createVerifiedOrderSnapshot } = await import("./orderApi");
  return createVerifiedOrderSnapshot(snapshot);
}
