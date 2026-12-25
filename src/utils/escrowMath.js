/* global BigInt */
export const STROOPS_PER_XLM = 10_000_000n;

export function toBigIntAmount(value) {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || !Number.isInteger(value)) return 0n;
    return BigInt(value);
  }
  if (typeof value === 'string' && value.trim() !== '') {
    try { return BigInt(value); } catch { return 0n; }
  }
  if (value && typeof value.toString === 'function') {
    try { return BigInt(value.toString()); } catch { return 0n; }
  }
  return 0n;
}

export function stroopsToXlmString(stroops, maxDecimals = 7) {
  const v = toBigIntAmount(stroops);
  const sign = v < 0n ? '-' : '';
  const abs = v < 0n ? -v : v;
  const whole = abs / STROOPS_PER_XLM;
  const frac = (abs % STROOPS_PER_XLM).toString().padStart(7, '0').slice(0, maxDecimals);
  const trimmed = frac.replace(/0+$/, '');
  return trimmed ? `${sign}${whole.toString()}.${trimmed}` : `${sign}${whole.toString()}`;
}

export function formatXlm(stroops) {
  return `${stroopsToXlmString(stroops)} XLM`;
}

export function percent(numerator, denominator) {
  const den = toBigIntAmount(denominator);
  if (den <= 0n) return 0;
  const num = toBigIntAmount(numerator);
  // integer math with 2 decimal precision
  const bps = (num * 10000n) / den; // basis points
  return Number(bps) / 100;
}

export function sumStroops(values) {
  return (values || []).reduce((acc, v) => acc + toBigIntAmount(v), 0n);
}

export function splitStroopsEqual(totalStroops, parts) {
  const total = toBigIntAmount(totalStroops);
  const n = Number(parts);
  if (!Number.isInteger(n) || n <= 0) return [];
  const base = total / BigInt(n);
  const rem = total % BigInt(n);
  return Array.from({ length: n }, (_, i) => base + (i < Number(rem) ? 1n : 0n));
}

export function isValidStellarAddress(addr) {
  // Lightweight check; UI should also use SDK StrKey.isValidEd25519PublicKey when available.
  return typeof addr === 'string' && /^G[A-Z2-7]{55}$/.test(addr);
}

export function getMilestoneStatus(milestone, job) {
  if (!milestone) return 'Pending';
  if (job?.statusKey === 'Disputed' && Number(job?.disputed_milestone) === Number(milestone.index)) {
    return 'Disputed';
  }
  if (milestone.released) return 'Released';
  if (milestone.submitted) return 'Submitted';
  if (Number(job?.current_milestone ?? 0) === Number(milestone.index)) {
    // current milestone is active when job is in progress/assigned context
    const sk = job?.statusKey;
    if (sk === 'InProgress' || sk === 'Assigned' || sk === 'Submitted' || sk === 'Disputed') return 'Active';
  }
  // if previous milestones released, next unreleased may be active
  if (Number(job?.current_milestone ?? 0) === Number(milestone.index)) return 'Active';
  return 'Pending';
}

export function getJobFinancials(job) {
  const milestones = Array.isArray(job?.milestones) ? job.milestones : [];
  const milestoneSum = sumStroops(milestones.map(m => m.amount));
  const total = toBigIntAmount(job?.total_amount ?? job?.amount ?? milestoneSum);
  const released = toBigIntAmount(job?.released_amount ?? 0);
  const refunded = toBigIntAmount(job?.refunded_amount ?? 0);
  const locked = total - released - refunded;
  const totalMilestones = milestones.length;
  const approvedMilestones = milestones.filter(m => !!m.released).length;
  const milestoneCompletionPct = totalMilestones > 0 ? (approvedMilestones / totalMilestones) * 100 : 0;
  const paymentProgressPct = percent(released, total);
  const releasedFromMilestones = sumStroops(milestones.filter(m => m.released).map(m => m.amount));
  const accountingOk =
    released >= 0n &&
    refunded >= 0n &&
    locked >= 0n &&
    (released + refunded + locked === total) &&
    (totalMilestones === 0 || milestoneSum === total) &&
    (releasedFromMilestones <= released + 0n) &&
    (released <= total);
  return {
    total, released, refunded, locked, totalMilestones, approvedMilestones,
    milestoneCompletionPct, paymentProgressPct, accountingOk, milestoneSum,
  };
}
