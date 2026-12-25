import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';

jest.mock('../firebase', () => ({ db: {} }));
const mockOnSnapshot = jest.fn();
jest.mock('firebase/firestore', () => ({
  collection: jest.fn(() => ({})), doc: jest.fn(() => ({})), query: jest.fn((...a) => a), where: jest.fn(),
  onSnapshot: (...args) => mockOnSnapshot(...args),
}));

jest.mock('../constants', () => ({
  SUPPORTED_TOKENS: [{ symbol: 'XLM', contract: 'CXLMTOKEN', decimals: 7 }],
}));

jest.mock('framer-motion', () => {
  const React = require('react');
  const strip = (p) => { const { initial, animate, exit, transition, whileHover, whileTap, layout, ...r } = p || {}; return r; };
  const tag = (el) => React.forwardRef(({ children, ...props }, ref) => React.createElement(el, { ref, ...strip(props) }, children));
  return { motion: new Proxy({}, { get: (_, k) => tag(k) }), AnimatePresence: ({ children }) => React.createElement(React.Fragment, null, children) };
});
jest.mock('../context/ThemeContext', () => ({ useTheme: () => ({ isDark: true }) }));
jest.mock('../WalletContext', () => ({ useWallet: () => ({ userRole: 'client', walletAddress: 'GCLIENT' }) }));
jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn() }), { virtual: true });

import MyJobs from '../pages/MyJobs';
import { getJobFinancials, stroopsToXlmString } from '../utils/escrowMath';

beforeEach(() => {
  jest.clearAllMocks();
  window.alert = jest.fn();
  window.confirm = jest.fn(() => true);
  mockOnSnapshot.mockImplementation((_q, cb) => { cb({ docs: [], forEach: (fn) => [].forEach(fn), empty: true, size: 0 }); return jest.fn(); });
});

const baseJob = {
  id: 1,
  title: 'Design Job',
  description: 'desc',
  client: 'GCLIENT',
  freelancer: 'GFREELANCER',
  arbiter: 'GARBITER',
  token: 'CXLMTOKEN',
  total_amount: 1000000000n?.toString?.() || '1000000000',
  amount: 1000000000,
  released_amount: 300000000,
  refunded_amount: 0,
  status: { InProgress: {} },
  current_milestone: 1,
  work_url: 'https://example.com/work2',
  milestones: [
    { amount: 300000000, submitted: true, released: true },
    { amount: 400000000, submitted: true, released: false },
    { amount: 300000000, submitted: false, released: false },
  ],
};

function renderClient(jobs = [baseJob]) {
  return render(<MyJobs jobs={jobs} loading={false} initialLoading={false} walletAddress="GCLIENT" onApprove={jest.fn()} onRaiseDispute={jest.fn()} />);
}
function renderFreelancer(jobs = [baseJob], props = {}) {
  return render(<MyJobs jobs={jobs} loading={false} initialLoading={false} walletAddress="GFREELANCER" onSubmitWork={jest.fn()} onRaiseDispute={jest.fn()} {...props} />);
}

describe('Milestone dashboard', () => {
  test('renders all milestone statuses and amounts', async () => {
    renderClient();
    expect(await screen.findByTestId('milestone-card-0')).toBeInTheDocument();
    expect(screen.getByTestId('milestone-card-1')).toBeInTheDocument();
    expect(screen.getByTestId('milestone-card-2')).toBeInTheDocument();
    expect(screen.getAllByText(/30 XLM/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/40 XLM/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Released/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Submitted/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Pending|Active/).length).toBeGreaterThan(0);
  });

  test('financial summary shows released/refunded/locked and percentages', async () => {
    renderClient();
    const summary = await screen.findByTestId('financial-summary');
    expect(summary).toHaveTextContent('Total budget:');
    expect(summary).toHaveTextContent('Released:');
    expect(summary).toHaveTextContent('30 XLM');
    expect(summary).toHaveTextContent('Refunded:');
    expect(summary).toHaveTextContent('0 XLM');
    expect(summary).toHaveTextContent('Remaining locked:');
    expect(summary).toHaveTextContent('70 XLM');
    expect(summary).toHaveTextContent('Milestones:');
    expect(summary).toHaveTextContent('1/3');
    expect(summary).toHaveTextContent('Milestone completion:');
    expect(summary).toHaveTextContent('33.33%');
    expect(summary).toHaveTextContent('Payment progress:');
    expect(summary).toHaveTextContent('30.00%');
  });

  test('freelancer can submit current active milestone with valid https URL', async () => {
    const onSubmitWork = jest.fn();
    const job = { ...baseJob, current_milestone: 2, milestones: [
      { amount: 300000000, submitted: true, released: true },
      { amount: 400000000, submitted: true, released: true },
      { amount: 300000000, submitted: false, released: false },
    ], released_amount: 700000000, total_amount: 1000000000, work_url: '' };
    renderFreelancer([job], { onSubmitWork });
    fireEvent.click(screen.getByRole('button', { name: /working jobs/i }));
    const input = await screen.findByPlaceholderText('https://...');
    fireEvent.change(input, { target: { value: 'https://example.com/delivery' } });
    fireEvent.click(screen.getByTestId('submit-milestone-2'));
    expect(onSubmitWork).toHaveBeenCalledWith(1, 'https://example.com/delivery');
  });

  test('invalid work URL is rejected', async () => {
    const onSubmitWork = jest.fn();
    const job = { ...baseJob, current_milestone: 2, milestones: [
      { amount: 300000000, submitted: true, released: true },
      { amount: 400000000, submitted: true, released: true },
      { amount: 300000000, submitted: false, released: false },
    ], released_amount: 700000000, total_amount: 1000000000, work_url: '' };
    renderFreelancer([job], { onSubmitWork });
    fireEvent.click(screen.getByRole('button', { name: /working jobs/i }));
    const input = await screen.findByPlaceholderText('https://...');
    fireEvent.change(input, { target: { value: 'http://bad.com' } });
    fireEvent.click(screen.getByTestId('submit-milestone-2'));
    expect(onSubmitWork).not.toHaveBeenCalled();
    expect(window.alert).toHaveBeenCalledWith(expect.stringMatching(/valid https/i));
  });

  test('client approval shows confirmation and calls approve_milestone', async () => {
    const onApprove = jest.fn();
    render(<MyJobs jobs={[baseJob]} loading={false} initialLoading={false} walletAddress="GCLIENT" onApprove={onApprove} />);
    const btn = await screen.findByTestId('approve-milestone-1');
    fireEvent.click(btn);
    expect(window.confirm).toHaveBeenCalled();
    const msg = window.confirm.mock.calls[0][0];
    expect(msg).toMatch(/Milestone: #2/);
    expect(msg).toMatch(/40 XLM/);
    expect(msg).toMatch(/GFREELANCER/);
    expect(msg).toMatch(/Remaining escrow after payment/);
    expect(onApprove).toHaveBeenCalledWith(1, 1);
  });

  test('unauthorized approval does not show approve button for freelancer', async () => {
    renderFreelancer([baseJob]);
    fireEvent.click(screen.getByRole('button', { name: /working jobs/i }));
    expect(screen.queryByTestId('approve-milestone-1')).not.toBeInTheDocument();
  });

  test('future milestone submission is prevented (no submit button on pending future milestone)', async () => {
    renderFreelancer([baseJob]);
    fireEvent.click(screen.getByRole('button', { name: /working jobs/i }));
    expect(screen.queryByTestId('submit-milestone-2')).not.toBeInTheDocument();
  });

  test('released milestone cannot be resubmitted/reapproved', async () => {
    renderClient();
    expect(await screen.findByTestId('milestone-card-0')).toBeInTheDocument();
    expect(screen.queryByTestId('approve-milestone-0')).not.toBeInTheDocument();
    expect(screen.queryByTestId('submit-milestone-0')).not.toBeInTheDocument();
  });

  test('disputed job blocks milestone actions', async () => {
    const disputed = { ...baseJob, status: { Disputed: {} }, disputed_milestone: 1 };
    renderClient([disputed]);
    expect(await screen.findByTestId('milestone-card-1')).toHaveTextContent(/Disputed/i);
    expect(screen.queryByTestId('approve-milestone-1')).not.toBeInTheDocument();
  });

  test('missing historical work URL is shown safely', async () => {
    renderClient();
    expect(await screen.findByTestId('milestone-card-0')).toHaveTextContent(/Submission history unavailable/i);
  });

  test('incorrect accounting data shows error and blocks approval', async () => {
    const bad = { ...baseJob, total_amount: 1000000000, released_amount: 300000000, refunded_amount: 0, milestones: [
      { amount: 300000000, submitted: true, released: true },
      { amount: 400000000, submitted: true, released: false },
      { amount: 200000000, submitted: false, released: false }, // sum 900 != 1000
    ] };
    render(<MyJobs jobs={[bad]} loading={false} initialLoading={false} walletAddress="GCLIENT" onApprove={jest.fn()} />);
    expect(await screen.findByTestId('financial-summary-error')).toBeInTheDocument();
  });

  test('cancelled job shows no milestone actions', async () => {
    const cancelled = { ...baseJob, status: { Cancelled: {} } };
    renderClient([cancelled]);
    await screen.findByTestId('milestone-card-0');
    expect(screen.queryByTestId('approve-milestone-1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dispute-milestone-1')).not.toBeInTheDocument();
  });
});

describe('escrow math', () => {
  test('calculates financial summary correctly (BigInt-safe)', () => {
    const f = getJobFinancials(baseJob);
    expect(stroopsToXlmString(f.total)).toBe('100');
    expect(stroopsToXlmString(f.released)).toBe('30');
    expect(stroopsToXlmString(f.refunded)).toBe('0');
    expect(stroopsToXlmString(f.locked)).toBe('70');
    expect(f.milestoneCompletionPct).toBeCloseTo(33.333, 2);
    expect(f.paymentProgressPct).toBeCloseTo(30, 2);
    expect(f.accountingOk).toBe(true);
  });
});
