import { acquireEscrowSubmitLock, releaseEscrowSubmitLock, readEscrowSubmitLock, savePendingEscrow, loadPendingEscrow } from './pendingTx';

describe('pendingTx cross-tab guards', () => {
  const ctx = { network: 'TESTNET', contractId: 'CCTEST', wallet: 'GABC' };
  beforeEach(() => { localStorage.clear(); });

  test('acquireEscrowSubmitLock blocks second concurrent lock', () => {
    const a = acquireEscrowSubmitLock(ctx, 90000);
    expect(a.ok).toBe(true);
    const b = acquireEscrowSubmitLock(ctx, 90000);
    expect(b.ok).toBe(false);
  });

  test('releaseEscrowSubmitLock frees lock for next attempt', () => {
    const a = acquireEscrowSubmitLock(ctx, 90000);
    releaseEscrowSubmitLock(ctx, a.ts);
    const b = acquireEscrowSubmitLock(ctx, 90000);
    expect(b.ok).toBe(true);
  });

  test('expired lock can be acquired again', () => {
    const k = 'fc_pending_escrow_v1:lock:TESTNET:CCTEST:GABC';
    localStorage.setItem(k, JSON.stringify({ ts: Date.now() - 120000 }));
    const a = acquireEscrowSubmitLock(ctx, 90000);
    expect(a.ok).toBe(true);
  });

  test('pending escrow record round-trips by wallet/contract/network', () => {
    savePendingEscrow({ ...ctx, stage: 'submitted', fundingHash: 'abc' });
    expect(loadPendingEscrow(ctx).stage).toBe('submitted');
    expect(loadPendingEscrow({ ...ctx, wallet: 'GOTHER' })).toBeNull();
  });
});
