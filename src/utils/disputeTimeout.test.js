/* global BigInt */
import { getCountdownParts, computeTimeoutSettlement, DISPUTE_TIMEOUT_SECS } from "../utils/disputeTimeout";

describe("disputeTimeout", () => {
  test("countdown before, at, and after deadline", () => {
    const raised = 1000;
    const before = getCountdownParts(raised, raised + DISPUTE_TIMEOUT_SECS - 5);
    expect(before.expired).toBe(false);
    expect(before.totalSeconds).toBe(5);
    expect(before.hours).toBe(0);

    const exact = getCountdownParts(raised, raised + DISPUTE_TIMEOUT_SECS);
    expect(exact.expired).toBe(true);
    expect(exact.totalSeconds).toBe(0);

    const after = getCountdownParts(raised, raised + DISPUTE_TIMEOUT_SECS + 10);
    expect(after.expired).toBe(true);
  });

  test("missing timestamp is unavailable", () => {
    expect(getCountdownParts(0, 100).available).toBe(false);
  });

  test("Case A unsubmitted refunds entire remaining to client", () => {
    const job = {
      deposited_amount: "1000000000", released_amount: "300000000", refunded_amount: "0", disputed_milestone: 1,
      milestones: [{ amount: "300000000", released: true, submitted: true }, { amount: "400000000", released: false, submitted: false }, { amount: "300000000", released: false, submitted: false }]
    };
    const r = computeTimeoutSettlement(job);
    expect(r.caseType).toBe("A_UNSUBMITTED");
    expect(r.freelancerAward).toBe(0n);
    expect(r.clientRefund).toBe(700000000n);
  });

  test("Case B submitted splits only disputed milestone and refunds future unsubmitted; odd stroop to client", () => {
    const job = {
      deposited_amount: "1000000000", released_amount: "300000000", refunded_amount: "0", disputed_milestone: 1,
      milestones: [{ amount: "300000000", released: true, submitted: true }, { amount: "400000001", released: false, submitted: true }, { amount: "299999999", released: false, submitted: false }]
    };
    const r = computeTimeoutSettlement(job);
    expect(r.caseType).toBe("B_SUBMITTED");
    expect(r.freelancerAward).toBe(200000000n); // floor(400000001/2)
    expect(r.clientRefund).toBe(500000000n); // 200000001 + 299999999
    expect(r.freelancerAward + r.clientRefund).toBe(700000000n);
  });

  test("invalid accounting is rejected", () => {
    const job = { deposited_amount: "100", released_amount: "200", refunded_amount: "0", disputed_milestone: 0, milestones: [{ amount: "100", released:false, submitted:false }] };
    expect(() => computeTimeoutSettlement(job)).toThrow(/negative remaining/i);
  });
});
