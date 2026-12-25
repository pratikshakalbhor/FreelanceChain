// Pure logic tests (no blockchain calls)

const unitsToStroops = (units) => Math.round(Number(units) * 10_000_000);
const stroopsToUnits = (stroops) => Number(stroops) / 10_000_000;

const ESCROW_ERROR_MESSAGES = {
  3: "Unauthorized wallet for this action.",
  17: "Dispute timeout has not been reached yet.",
};

function mapEscrowError(error) {
  const msg = String(error?.message || error || "Unknown error");
  const contractMatch = msg.match(/Error\(Contract,\s*#(\d+)\)/) || msg.match(/#(\d+)/);
  if (contractMatch) {
    const code = Number(contractMatch[1]);
    if (ESCROW_ERROR_MESSAGES[code]) return `${ESCROW_ERROR_MESSAGES[code]} (Contract error #${code})`;
  }
  if (msg.toLowerCase().includes("insufficient")) return "Insufficient balance for this transaction.";
  return msg;
}

describe("escrow math and error mapping (pure)", () => {
  test("unitsToStroops converts XLM decimals to integer stroops", () => {
    expect(unitsToStroops(1)).toBe(10000000);
    expect(unitsToStroops(0.0000001)).toBe(1);
    expect(unitsToStroops(2.5)).toBe(25000000);
  });

  test("stroopsToUnits converts integer stroops to XLM units", () => {
    expect(stroopsToUnits(10000000)).toBe(1);
    expect(stroopsToUnits(1)).toBe(0.0000001);
  });

  test("milestone sum validation uses integer stroops", () => {
    const milestones = [0.1, 0.2, 0.3];
    const total = 0.6;
    const sumStroops = milestones.map(unitsToStroops).reduce((a, b) => a + b, 0);
    expect(sumStroops).toBe(unitsToStroops(total));
  });

  test("odd-unit timeout split gives remainder to client", () => {
    const disputed = 3; // stroops
    const freelancer = Math.floor(disputed / 2);
    const client = disputed - freelancer;
    expect(freelancer).toBe(1);
    expect(client).toBe(2);
    expect(freelancer + client).toBe(disputed);
  });

  test("timeout settlement Case B preview math", () => {
    // total 100, m1 30 released, m2 40 submitted disputed, m3 30 future
    const releasedBefore = 30;
    const disputed = 40;
    const future = 30;
    const freelancerShare = Math.floor(disputed / 2);
    const clientDisputedShare = disputed - freelancerShare;
    expect(releasedBefore + freelancerShare).toBe(50);
    expect(clientDisputedShare + future).toBe(50);
  });

  test("mapEscrowError maps known contract error codes", () => {
    expect(mapEscrowError(new Error("HostError: Error(Contract, #3)"))).toMatch(/Unauthorized/);
    expect(mapEscrowError(new Error("Error(Contract, #17)"))).toMatch(/timeout/i);
    expect(mapEscrowError(new Error("insufficient balance"))).toMatch(/Insufficient/);
  });
});
