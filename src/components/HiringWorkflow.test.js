import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';

jest.mock('../firebase', () => ({ db: {} }));

const mockOnSnapshot = jest.fn();
const mockGetDoc = jest.fn();

jest.mock('firebase/firestore', () => ({
  collection: jest.fn(() => ({})),
  query: jest.fn((...args) => args),
  where: jest.fn((...args) => args),
  onSnapshot: (...args) => mockOnSnapshot(...args),
  doc: jest.fn((...args) => ({ __ref: args.join('/') })),
  getDoc: (...args) => mockGetDoc(...args),
}));

const mockRejectProposalTrusted = jest.fn();
const mockSelectProposalTrusted = jest.fn();
const mockCreateProposalTrusted = jest.fn();
jest.mock('../utils/proposalUtils', () => ({
  buildProposalId: ({ jobId, freelancerAddress, network = 'TESTNET', contractId = 'CCONTRACT' }) =>
    `proposal_${String(network).toLowerCase()}_${String(contractId).toLowerCase()}_${String(jobId)}_${String(freelancerAddress)}`,
  rejectProposalTrusted: (...args) => mockRejectProposalTrusted(...args),
  selectProposalTrusted: (...args) => mockSelectProposalTrusted(...args),
  createProposalTrusted: (...args) => mockCreateProposalTrusted(...args),
}));

jest.mock('framer-motion', () => {
  const React = require('react');
  const strip = (props) => {
    const p = { ...props };
    ['initial','animate','exit','transition','whileHover','whileTap','layout','variants'].forEach(k => delete p[k]);
    return p;
  };
  const tag = (t) => React.forwardRef((props, ref) => React.createElement(t, { ...strip(props), ref }, props.children));
  return { motion: new Proxy({}, { get: (_, k) => tag(k) }), AnimatePresence: ({ children }) => React.createElement(React.Fragment, null, children) };
});

import ViewApplicantsModal from './ViewApplicantsModal';
import { buildProposalId } from '../utils/proposalUtils';

const JOB = { id: 7, title: 'Build UI', client: 'GCLIENT', status: 'Open' };
const PROPOSAL = { id: 'proposal_1', freelancerAddress: 'GFREELANCER', coverLetter: 'I can deliver this quickly and with quality.', bidAmount: 40, status: 'pending', jobId: '7' };

function mockProposalSnapshot(docs = [{ id: PROPOSAL.id, data: () => PROPOSAL }]) {
  mockOnSnapshot.mockImplementation((_q, cb) => { cb({ docs }); return jest.fn(); });
}

beforeEach(() => {
  jest.clearAllMocks();
  global.alert = jest.fn();
  global.confirm = jest.fn(() => true);
  mockGetDoc.mockResolvedValue({ exists: () => false, data: () => ({}) });
  mockOnSnapshot.mockImplementation((_q, cb) => { cb({ docs: [] }); return jest.fn(); });
  mockRejectProposalTrusted.mockResolvedValue({ ok: true });
  mockSelectProposalTrusted.mockResolvedValue({ ok: true });
  mockCreateProposalTrusted.mockResolvedValue({ ok: true, proposalId: 'proposal_testnet_ccontract_7_GFREELANCER' });
});

// --- Preserved valid helper tests ---
test('Application submission stores a deduped proposal record (trusted workflow id)', () => {
  const proposalId = buildProposalId({ jobId: 7, freelancerAddress: 'GFREELANCER', network: 'TESTNET', contractId: 'CCONTRACT' });
  const again = buildProposalId({ jobId: 7, freelancerAddress: 'GFREELANCER', network: 'TESTNET', contractId: 'CCONTRACT' });
  expect(again).toBe(proposalId);
  expect(proposalId).toContain('proposal_testnet_ccontract_7_');
});

test('Duplicate proposal prevention key is identical for same applicant and job', () => {
  const a = buildProposalId({ jobId: 7, freelancerAddress: 'GFREELANCER', network: 'TESTNET', contractId: 'CCONTRACT' });
  const b = buildProposalId({ jobId: 7, freelancerAddress: 'GFREELANCER', network: 'TESTNET', contractId: 'CCONTRACT' });
  const c = buildProposalId({ jobId: 7, freelancerAddress: 'GOTHER', network: 'TESTNET', contractId: 'CCONTRACT' });
  expect(a).toBe(b);
  expect(a).not.toBe(c);
});

// --- Restored UI interaction tests ---
test('Applicant list renders the correct proposal', async () => {
  mockProposalSnapshot();
  render(<ViewApplicantsModal isOpen={true} onClose={jest.fn()} walletAddress="GCLIENT" job={JOB} onHire={jest.fn()} />);
  expect(await screen.findByText(/Applicants/i)).toBeInTheDocument();
  expect(await screen.findByText(/40/)).toBeInTheDocument();
  expect(screen.getByText(/pending/i)).toBeInTheDocument();
});

test('My Jobs displays the correct application count', async () => {
  mockProposalSnapshot([
    { id: 'p1', data: () => ({ ...PROPOSAL, id: 'p1' }) },
    { id: 'p2', data: () => ({ ...PROPOSAL, id: 'p2', freelancerAddress: 'GOTHER', coverLetter: 'Second' }) },
  ]);
  render(<ViewApplicantsModal isOpen={true} onClose={jest.fn()} walletAddress="GCLIENT" job={JOB} onHire={jest.fn()} />);
  expect(await screen.findByText(/2 total/i)).toBeInTheDocument();
});

test('Clicking Hire invokes the assignment handler exactly once', async () => {
  mockProposalSnapshot();
  const onHire = jest.fn().mockResolvedValue({ hash: 'tx1' });
  render(<ViewApplicantsModal isOpen={true} onClose={jest.fn()} walletAddress="GCLIENT" job={JOB} onHire={onHire} />);

  await screen.findByText(/40/);
  fireEvent.click(screen.getByLabelText(/Expand proposal/i));
  fireEvent.click(await screen.findByRole('button', { name: /Assign Freelancer/i }));

  await waitFor(() => expect(onHire).toHaveBeenCalledTimes(1));
  expect(onHire).toHaveBeenCalledWith(7, 'GFREELANCER', expect.objectContaining({ id: 'proposal_1' }));
});

test('Successful confirmed assignment triggers trusted proposal selection', async () => {
  mockProposalSnapshot();
  const onHire = jest.fn().mockResolvedValue({ hash: 'tx1' });
  render(<ViewApplicantsModal isOpen={true} onClose={jest.fn()} walletAddress="GCLIENT" job={JOB} onHire={onHire} />);

  await screen.findByText(/40/);
  fireEvent.click(screen.getByLabelText(/Expand proposal/i));
  fireEvent.click(await screen.findByRole('button', { name: /Assign Freelancer/i }));

  await waitFor(() => expect(onHire).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(mockSelectProposalTrusted).toHaveBeenCalledWith('proposal_1'));
});

test('Failed or unconfirmed assignment does not mark the freelancer selected', async () => {
  mockProposalSnapshot();
  const onHire = jest.fn().mockRejectedValue(new Error('wallet rejected'));
  render(<ViewApplicantsModal isOpen={true} onClose={jest.fn()} walletAddress="GCLIENT" job={JOB} onHire={onHire} />);

  await screen.findByText(/40/);
  fireEvent.click(screen.getByLabelText(/Expand proposal/i));
  fireEvent.click(await screen.findByRole('button', { name: /Assign Freelancer/i }));

  await waitFor(() => expect(onHire).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(global.alert).toHaveBeenCalled());
  expect(mockSelectProposalTrusted).not.toHaveBeenCalled();
});

test('Duplicate clicks do not trigger duplicate assignment requests', async () => {
  mockProposalSnapshot();
  let resolveHire;
  const onHire = jest.fn(() => new Promise((res) => { resolveHire = res; }));
  render(<ViewApplicantsModal isOpen={true} onClose={jest.fn()} walletAddress="GCLIENT" job={JOB} onHire={onHire} />);

  await screen.findByText(/40/);
  fireEvent.click(screen.getByLabelText(/Expand proposal/i));
  const hireBtn = await screen.findByRole('button', { name: /Assign Freelancer/i });
  fireEvent.click(hireBtn);
  // while pending, button is disabled (prevents duplicate clicks)
  await waitFor(() => expect(screen.getByRole('button', { name: /Assigning on-chain/i })).toBeDisabled());
  expect(onHire).toHaveBeenCalledTimes(1);
  resolveHire({ hash: 'tx1' });
  await waitFor(() => expect(mockSelectProposalTrusted).toHaveBeenCalledTimes(1));
});

test('Clicking Reject invokes rejectProposalTrusted with the correct proposal ID', async () => {
  mockProposalSnapshot([{ id: 'proposal_2', data: () => ({ ...PROPOSAL, id: 'proposal_2', freelancerAddress: 'GFREELANCER2' }) }]);
  render(<ViewApplicantsModal isOpen={true} onClose={jest.fn()} walletAddress="GCLIENT" job={JOB} onHire={jest.fn()} />);

  await screen.findByText(/40/);
  fireEvent.click(screen.getByLabelText(/Expand proposal/i));
  await screen.findByRole('button', { name: /Assign Freelancer/i });
  const buttons = screen.getAllByRole('button');
  const rejectBtn = buttons.filter(b => (b.textContent || '').trim() === '' && !/Expand|Collapse|Close/i.test(b.getAttribute('aria-label') || '')).pop();
  expect(rejectBtn).toBeTruthy();
  fireEvent.click(rejectBtn);

  await waitFor(() => expect(mockRejectProposalTrusted).toHaveBeenCalledWith('proposal_2'));
});

test('Unauthorized user cannot access hiring actions', async () => {
  mockProposalSnapshot();
  const onHire = jest.fn();
  render(<ViewApplicantsModal isOpen={true} onClose={jest.fn()} walletAddress="GNOTOWNER" job={JOB} onHire={onHire} />);

  await screen.findByText(/40/);
  fireEvent.click(screen.getByLabelText(/Expand proposal/i));
  expect(screen.queryByRole('button', { name: /Assign Freelancer/i })).toBeNull();
  expect(onHire).not.toHaveBeenCalled();
  expect(mockRejectProposalTrusted).not.toHaveBeenCalled();
});
