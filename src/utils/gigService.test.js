/* global BigInt */
jest.mock("../firebase", () => ({ db: {} }));
jest.mock("firebase/firestore", () => ({
  addDoc: jest.fn(), collection: jest.fn(), doc: jest.fn(), getDoc: jest.fn(), getDocs: jest.fn(),
  limit: jest.fn(), orderBy: jest.fn(), query: jest.fn(), serverTimestamp: jest.fn(() => "ts"),
  startAfter: jest.fn(), updateDoc: jest.fn(), where: jest.fn(),
}));

import { validateGigInput, toStroopString, snapshotGigPackage, buildOrderSnapshot, createInMemoryOrderSnapshotStore, persistOrderSnapshot, isSafeImageUrl } from "../utils/gigService";

describe("gigService", () => {
  test("valid gig creation input normalizes packages and computes stroops", () => {
    const gig = validateGigInput({
      title: "Logo", category: "Design", description: "desc", sellerWallet: "GABC", thumbnailUrl: "https://example.com/a.png",
      skills: ["ui", "figma"], packages: [{ key: "basic", name: "Basic", description: "d", priceXlm: "10.5", deliveryDays: 3, revisions: 1, features: ["a"] }]
    });
    expect(gig.packages[0].priceStroops).toBe("105000000");
    expect(gig.title).toBe("Logo");
  });

  test("missing required fields are rejected", () => {
    expect(() => validateGigInput({ category: "Design", description: "d", sellerWallet: "G", packages: [{ name:"B", description:"d", priceXlm:"1", deliveryDays:1, revisions:0, features:[] }] })).toThrow(/title is required/i);
    expect(() => validateGigInput({ title:"T", category: "Design", description: "d", sellerWallet: "G", packages: [] })).toThrow(/1 to 3 packages/i);
  });

  test("invalid package prices and thumbnail URLs are rejected", () => {
    expect(() => toStroopString("0")).toThrow();
    expect(() => toStroopString("-1")).toThrow();
    expect(() => toStroopString("1.00000001")).toThrow();
    expect(() => validateGigInput({ title:"T", category:"C", description:"d", sellerWallet:"G", thumbnailUrl:"javascript:alert(1)", packages:[{name:"B",description:"d",priceXlm:"1",deliveryDays:1,revisions:0,features:[]}]})).toThrow(/HTTPS image URL/i);
    expect(() => validateGigInput({ title:"T", category:"C", description:"d", sellerWallet:"G", thumbnailUrl:"data:image/png;base64,abc", packages:[{name:"B",description:"d",priceXlm:"1",deliveryDays:1,revisions:0,features:[]}]})).toThrow(/HTTPS image URL/i);
    expect(isSafeImageUrl("https://ok.com/a.png")).toBe(true);
    expect(isSafeImageUrl("http://ok.com/a.png")).toBe(false);
  });

  test("package selection preserves seller identity and price snapshot", () => {
    const gig = { id:"g1", status:"published", version:2, title:"T", category:"C", ownerWallet:"GSeller", packages:[{ key:"basic", name:"Basic", description:"d", priceXlm:"5", priceStroops:"50000000", deliveryDays:2, revisions:1, features:["x"] }] };
    const snap = snapshotGigPackage(gig, "basic");
    expect(snap.sellerWallet).toBe("GSeller");
    expect(snap.priceStroops).toBe("50000000");
    expect(snap.gigVersion).toBe(2);
  });

  test("changed/archived package rejection and self-purchase prevention inputs", () => {
    const gig = { id:"g1", status:"paused", version:1, ownerWallet:"GSeller", title:"T", category:"C", packages:[{ key:"basic", name:"Basic", description:"d", priceXlm:"5", priceStroops:"50000000", deliveryDays:2, revisions:1, features:[] }] };
    expect(() => snapshotGigPackage(gig, "basic")).toThrow(/not available/i);
    expect(() => snapshotGigPackage({ ...gig, status:"published" }, "missing")).toThrow(/not found/i);
  });

  test("order snapshot is deterministic and duplicate-safe in test adapter", async () => {
    const store = createInMemoryOrderSnapshotStore();
    const snapshot = buildOrderSnapshot({
      network:"TESTNET", contractId:"CC", jobId:77, txHash:"hash", clientWallet:"GC", freelancerWallet:"GF",
      gigId:"g1", gigVersion:3, packageKey:"basic", title:"T", description:"d", priceStroops:"50000000",
      deliveryDays:2, revisions:1, includedServices:["x"], milestoneAmounts:["5"], arbitrator:"GA", acceptedDisputePolicyVersion:"v1"
    });
    expect(snapshot.id).toBe("order_TESTNET_CC_77");
    const first = await persistOrderSnapshot(snapshot, store);
    const second = await persistOrderSnapshot({ ...snapshot, title:"CHANGED" }, store);
    expect(first.created).toBe(true);
    expect(second.duplicate).toBe(true);
    expect(second.snapshot.title).toBe("T"); // immutable/original preserved
  });
});
