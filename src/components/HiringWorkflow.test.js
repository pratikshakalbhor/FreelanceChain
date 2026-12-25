import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';

jest.mock('../firebase', () => ({ db: {} }));

const mockGetDoc = jest.fn();
const mockSetDoc = jest.fn();
const mockUpdateDoc = jest.fn();
const mockAddDoc = jest.fn();
const mockOnSnapshot = jest.fn();
const mockGetDocs = jest.fn();
const mockRunTransaction = jest.fn();

jest.mock('firebase/firestore', () => ({
  collection: jest.fn(() => ({})),
  addDoc: (...args) => mockAddDoc(...args),
  setDoc: (...args) => mockSetDoc(...args),
  getDoc: (...args) => mockGetDoc(...args),
  getDocs: (...args) => mockGetDocs(...args),
  updateDoc: (...args) => mockUpdateDoc(...args),
  doc: jest.fn((...args) => ({ __ref: args.join('/') })),
  query: jest.fn((...args) => args),
  where: jest.fn(),
  onSnapshot: (...args) => mockOnSnapshot(...args),
  serverTimestamp: jest.fn(() => 'ts'),
  arrayUnion: jest.fn((v) => v),
  runTransaction: (...args) => mockRunTransaction(...args),
}));

jest.mock('../constants', () => ({
  ESCROW_CONTRACT_ID: 'CCONTRACT',
  NETWORK: 'TESTNET',
  SUPPORTED_TOKENS: [{ symbol: 'XLM', contract: 'CXLMTOKEN', decimals: 7 }],
}));

jest.mock('framer-motion', () => {
  const React = require('react');
  const strip = (props) => {
    const { initial, animate, exit, transition, whileHover, whileTap, layout, ...rest } = props || {};
    return rest;
  };
  const tag = (el) => React.forwardRef(({ children, ...props }, ref) => React.createElement(el, { ref, ...strip(props) }, children));
  return {
    motion: new Proxy({}, { get: (_, k) => tag(k) }),
    AnimatePresence: ({ children }) => React.createElement(React.Fragment, null, children),
  };
});

jest.mock('../context/ThemeContext', () => ({ useTheme: () => ({ isDark: true }) }));
jest.mock('../WalletContext', () => ({ useWallet: () => ({ userRole: 'freelancer', walletAddress: 'GFREELANCER' }) }));
jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn() }), { virtual: true });

import ProposalModal from './ProposalModal';
import ViewApplicantsModal from './ViewApplicantsModal';
import MyJobs from '../pages/MyJobs';

beforeEach(() => {
  jest.clearAllMocks();
  window.alert = jest.fn();
  window.confirm = jest.fn(() => true);
  mockGetDocs.mockResolvedValue({ docs: [], empty: true, forEach: () => {} });
  mockGetDoc.mockResolvedValue({ exists: () => false, data: () => ({}) });
  mockSetDoc.mockResolvedValue({});
  mockUpdateDoc.mockResolvedValue({});
  mockAddDoc.mockResolvedValue({});
  mockOnSnapshot.mockImplementation((_q, cb) => { cb({ docs: [] }); return jest.fn(); });
  mockRunTransaction.mockImplementation(async (_db, fn) => {
    const tx = { get: async () => ({ exists: () => false, data: () => ({}) }), set: jest.fn(), update: jest.fn() };
    return fn(tx);
  });
});

const proposal = { jobId: '1', jobTitle: 'Job', clientAddress: 'GCLIENT', freelancerAddress: 'GFREELANCER', coverLetter: 'hi', bidAmount: 10, status: 'pending' };

describe('Hiring workflow (component tests, mocked blockchain/Firebase)', () => {
  test('successful application writes deterministic proposal doc (atomic transaction)', async () => {
    let txSet;
    mockRunTransaction.mockImplementation(async (_db, fn) => {
      txSet = jest.fn();
      const tx = { get: async () => ({ exists: () => false, data: () => ({}) }), set: txSet, update: jest.fn() };
      return fn(tx);
    });
    render(<ProposalModal isOpen={true} onClose={() => {}} walletAddress="GFREELANCER" job={{ id: 7, title: 'Job', client: 'GCLIENT', _xlm: 100 }} />);
    fireEvent.change(await screen.findByPlaceholderText(/tell the client why/i), { target: { value: 'I can do this job well and deliver fast.' } });
    const submit = (await screen.findByText(/send proposal/i)).closest('button');
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    await waitFor(() => expect(mockRunTransaction).toHaveBeenCalled());
    expect(txSet).toHaveBeenCalled();
    const [ref, payload] = txSet.mock.calls[0];
    expect(payload.jobId).toBe('7');
    expect(payload.freelancerAddress).toBe('GFREELANCER');
    if (ref && ref.__ref) expect(ref.__ref).toContain('proposal_testnet_ccontract_7_GFREELANCER');
    expect(payload.status).toBe('pending');
  });

  test('duplicate application prevention shows error and does not write (atomic transaction)', async () => {
    let txSet = jest.fn();
    mockRunTransaction.mockImplementation(async (_db, fn) => {
      const tx = { get: async () => ({ exists: () => true, data: () => ({}) }), set: txSet, update: jest.fn() };
      return fn(tx);
    });
    render(<ProposalModal isOpen={true} onClose={() => {}} walletAddress="GFREELANCER" job={{ id: 7, title: 'Job', client: 'GCLIENT', _xlm: 100 }} />);
    fireEvent.change(await screen.findByPlaceholderText(/tell the client why/i), { target: { value: 'I can do this job well and deliver fast.' } });
    const submit = (await screen.findByText(/send proposal/i)).closest('button');
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    expect(await screen.findByText(/already applied|already submitted a proposal|Application Already Submitted/i)).toBeInTheDocument();
    expect(txSet).not.toHaveBeenCalled();
  });

  test('concurrent duplicate applications: only one transaction creates the proposal', async () => {
    let call = 0;
    let createdSets = 0;
    mockRunTransaction.mockImplementation(async (_db, fn) => {
      call += 1;
      const exists = call > 1;
      const tx = { get: async () => ({ exists: () => exists, data: () => ({}) }), set: jest.fn(() => { createdSets += 1; }) };
      return fn(tx);
    });

    const { createProposalIfNotExists } = require('../utils/proposalUtils');
    const args = {
      jobId: 7, jobTitle: 'Job', clientAddress: 'GCLIENT', freelancerAddress: 'GFREELANCER',
      coverLetter: 'hello world cover letter long enough', bidAmount: 10, originalBudget: 10, deliveryDays: 5,
    };
    const [r1, r2] = await Promise.all([createProposalIfNotExists(args), createProposalIfNotExists(args)]);
    expect([r1.created, r2.created].sort()).toEqual([false, true]);
    expect(createdSets).toBe(1);
  });

  test('client assignment calls on-chain assign and shows pending state', async () => {
    mockOnSnapshot.mockImplementation((_q, cb) => { cb({ docs: [{ id: 'p1', data: () => proposal }] }); return jest.fn(); });
    let resolveAssign;
    const onHire = jest.fn(() => new Promise((res) => { resolveAssign = res; }));
    render(<ViewApplicantsModal isOpen={true} onClose={() => {}} job={{ id: 1, title: 'Job', client: 'GCLIENT', status: 'Open' }} walletAddress="GCLIENT" onHire={onHire} />);
    fireEvent.click(await screen.findByRole('button', { name: /expand proposal/i }));
    fireEvent.click(await screen.findByRole('button', { name: /assign freelancer/i }));
    expect(onHire).toHaveBeenCalledWith(1, 'GFREELANCER', expect.any(Object));
    expect(screen.getByRole('button', { name: /assigning on-chain/i })).toBeDisabled();
    resolveAssign({ hash: 'tx' });
    await waitFor(() => expect(window.alert).toHaveBeenCalled());
  });

  test('self-hiring is rejected before on-chain call', async () => {
    mockOnSnapshot.mockImplementation((_q, cb) => { cb({ docs: [{ id: 'p1', data: () => ({ ...proposal, freelancerAddress: 'GCLIENT' }) }] }); return jest.fn(); });
    const onHire = jest.fn();
    render(<ViewApplicantsModal isOpen={true} onClose={() => {}} job={{ id: 1, title: 'Job', client: 'GCLIENT', arbiter: 'GARBITER', status: 'Open' }} walletAddress="GCLIENT" onHire={onHire} />);
    fireEvent.click(await screen.findByRole('button', { name: /expand proposal/i }));
    fireEvent.click(await screen.findByRole('button', { name: /assign freelancer/i }));
    expect(onHire).not.toHaveBeenCalled();
    expect(window.alert).toHaveBeenCalledWith(expect.stringMatching(/cannot assign yourself/i));
  });

  test('arbitrator assignment is rejected before on-chain call', async () => {
    mockOnSnapshot.mockImplementation((_q, cb) => { cb({ docs: [{ id: 'p1', data: () => ({ ...proposal, freelancerAddress: 'GARBITER' }) }] }); return jest.fn(); });
    const onHire = jest.fn();
    render(<ViewApplicantsModal isOpen={true} onClose={() => {}} job={{ id: 1, title: 'Job', client: 'GCLIENT', arbiter: 'GARBITER', status: 'Open' }} walletAddress="GCLIENT" onHire={onHire} />);
    fireEvent.click(await screen.findByRole('button', { name: /expand proposal/i }));
    fireEvent.click(await screen.findByRole('button', { name: /assign freelancer/i }));
    expect(onHire).not.toHaveBeenCalled();
    expect(window.alert).toHaveBeenCalledWith(expect.stringMatching(/cannot be the arbitrator/i));
  });

  test('selected freelancer acceptance requires policy checkbox and calls accept_assignment', async () => {
    const onAcceptAssignment = jest.fn().mockResolvedValue({ hash: 'ok' });
    const jobs = [{ id: 9, title: 'Design', description: 'desc', client: 'GCLIENT', freelancer: 'GFREELANCER', arbiter: 'GARBITER', amount: 50000000, total_amount: 50000000, token: 'CXLMTOKEN', status: { Assigned: {} }, milestones: [{ amount: 50000000, released: false, submitted: false }] }];
    render(<MyJobs jobs={jobs} loading={false} initialLoading={false} walletAddress="GFREELANCER" onAcceptAssignment={onAcceptAssignment} />);
    fireEvent.click(screen.getByRole('button', { name: /working jobs/i }));
    expect(await screen.findByText(/you have been selected/i)).toBeInTheDocument();
    const acceptBtn = screen.getByRole('button', { name: /accept assignment/i });
    expect(acceptBtn).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox'));
    await waitFor(() => expect(screen.getByRole('button', { name: /accept assignment/i })).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: /accept assignment/i }));
    await waitFor(() => expect(onAcceptAssignment).toHaveBeenCalledWith(9));
  });

  test('other wallet cannot accept assignment (no accept button)', async () => {
    const onAcceptAssignment = jest.fn();
    const jobs = [{ id: 9, title: 'Design', description: 'desc', client: 'GCLIENT', freelancer: 'GFREELANCER', arbiter: 'GARBITER', amount: 50000000, total_amount: 50000000, token: 'CXLMTOKEN', status: { Assigned: {} }, milestones: [{ amount: 50000000, released: false, submitted: false }] }];
    render(<MyJobs jobs={jobs} loading={false} initialLoading={false} walletAddress="GOTHER" onAcceptAssignment={onAcceptAssignment} />);
    fireEvent.click(screen.getByRole('button', { name: /working jobs/i }));
    expect(screen.queryByRole('button', { name: /accept assignment/i })).not.toBeInTheDocument();
  });

  test('wallet rejection / failed tx is surfaced', async () => {
    const onAcceptAssignment = jest.fn().mockRejectedValue(new Error('Wallet rejected the transaction.'));
    const jobs = [{ id: 9, title: 'Design', description: 'desc', client: 'GCLIENT', freelancer: 'GFREELANCER', arbiter: 'GARBITER', amount: 50000000, total_amount: 50000000, token: 'CXLMTOKEN', status: { Assigned: {} }, milestones: [{ amount: 50000000, released: false, submitted: false }] }];
    render(<MyJobs jobs={jobs} loading={false} initialLoading={false} walletAddress="GFREELANCER" onAcceptAssignment={onAcceptAssignment} />);
    fireEvent.click(screen.getByRole('button', { name: /working jobs/i }));
    fireEvent.click(await screen.findByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /accept assignment/i }));
    await waitFor(() => expect(window.alert).toHaveBeenCalledWith('Wallet rejected the transaction.'));
  });

  test('confirmed status refresh shows In Progress after assignment acceptance', async () => {
    const onAcceptAssignment = jest.fn().mockResolvedValue({ hash: 'ok' });
    const assignedJob = { id: 9, title: 'Design', description: 'desc', client: 'GCLIENT', freelancer: 'GFREELANCER', arbiter: 'GARBITER', amount: 50000000, total_amount: 50000000, token: 'CXLMTOKEN', status: { Assigned: {} }, milestones: [{ amount: 50000000, released: false, submitted: false }] };
    const { rerender } = render(<MyJobs jobs={[assignedJob]} loading={false} initialLoading={false} walletAddress="GFREELANCER" onAcceptAssignment={onAcceptAssignment} />);
    fireEvent.click(screen.getByRole('button', { name: /working jobs/i }));
    fireEvent.click(await screen.findByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /accept assignment/i }));
    await waitFor(() => expect(onAcceptAssignment).toHaveBeenCalled());
    const inProgressJob = { ...assignedJob, status: { InProgress: {} } };
    rerender(<MyJobs jobs={[inProgressJob]} loading={false} initialLoading={false} walletAddress="GFREELANCER" onAcceptAssignment={onAcceptAssignment} />);
    expect(screen.queryByRole('button', { name: /accept assignment/i })).not.toBeInTheDocument();
    expect(screen.getAllByText(/in progress/i).length).toBeGreaterThan(0);
  });
});
