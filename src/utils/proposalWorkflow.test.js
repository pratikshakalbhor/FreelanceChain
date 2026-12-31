import { buildProposalId, createProposalIfNotExists } from './proposalUtils';

jest.mock('../constants', () => ({
  NETWORK: 'TESTNET',
  ESCROW_CONTRACT_ID: 'CCONTRACT',
}));
jest.mock('../firebase', () => ({ auth: { currentUser: { getIdToken: jest.fn().mockResolvedValue('tok') } } }));

describe('proposalUtils (trusted backend)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = jest.fn();
    process.env.REACT_APP_AUTH_SERVER_URL = 'http://localhost:8787';
  });

  test('buildProposalId is deterministic', () => {
    const a = buildProposalId({ jobId: 7, freelancerAddress: 'GAF', network: 'TESTNET', contractId: 'CCON' });
    const b = buildProposalId({ jobId: 7, freelancerAddress: 'GAF', network: 'TESTNET', contractId: 'CCON' });
    expect(a).toBe(b);
    expect(a).toContain('proposal_testnet_ccon_7_GAF');
  });

  test('rejects self-application locally', async () => {
    await expect(createProposalIfNotExists({
      jobId: 1, jobTitle: 'J', clientAddress: 'GAAA', freelancerAddress: 'GAAA',
      coverLetter: 'long enough cover letter text', bidAmount: 10, originalBudget: 10, deliveryDays: 5,
    })).rejects.toThrow(/own job/i);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('rejects invalid bid amount locally', async () => {
    await expect(createProposalIfNotExists({
      jobId: 1, jobTitle: 'J', clientAddress: 'GCLIENT', freelancerAddress: 'GFREEL',
      coverLetter: 'long enough cover letter text', bidAmount: 0, originalBudget: 10, deliveryDays: 5,
    })).rejects.toThrow(/bid amount/i);
  });

  test('rejects short cover letter locally', async () => {
    await expect(createProposalIfNotExists({
      jobId: 1, jobTitle: 'J', clientAddress: 'GCLIENT', freelancerAddress: 'GFREEL',
      coverLetter: 'short', bidAmount: 10, originalBudget: 10, deliveryDays: 5,
    })).rejects.toThrow(/cover letter/i);
  });

  test('creates proposal via trusted backend', async () => {
    global.fetch.mockResolvedValue({ ok: true, json: async () => ({ ok: true, created: true, proposalId: 'proposal_x' }) });
    const res = await createProposalIfNotExists({
      jobId: 2, jobTitle: 'Job', clientAddress: 'GCLIENT', freelancerAddress: 'GFREEL',
      coverLetter: 'This is a valid cover letter with enough detail.', bidAmount: 50, originalBudget: 60, deliveryDays: 7,
    });
    expect(res.created).toBe(true);
    expect(res.proposalId).toBe('proposal_x');
    expect(global.fetch).toHaveBeenCalledWith('http://localhost:8787/proposals', expect.objectContaining({ method: 'POST' }));
  });

  test('surfaces backend rejection (duplicate/closed/unauthorized)', async () => {
    global.fetch.mockResolvedValue({ ok: false, status: 400, json: async () => ({ error: 'Job is not open for proposals.' }) });
    await expect(createProposalIfNotExists({
      jobId: 2, jobTitle: 'Job', clientAddress: 'GCLIENT', freelancerAddress: 'GFREEL',
      coverLetter: 'This is a valid cover letter with enough detail.', bidAmount: 50, originalBudget: 60, deliveryDays: 7,
    })).rejects.toThrow(/not open/i);
  });
});
