import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

jest.mock('../firebase', () => ({ db: {} }));
const mockGetDocs = jest.fn();
jest.mock('firebase/firestore', () => ({
  collection: jest.fn(() => ({})),
  query: jest.fn((...a) => a),
  where: jest.fn((...a) => a),
  orderBy: jest.fn((...a) => a),
  limit: jest.fn((...a) => a),
  getDocs: (...args) => mockGetDocs(...args),
}));
jest.mock('framer-motion', () => {
  const React = require('react');
  const strip = (p) => { const o={...p}; ['initial','animate','exit','transition'].forEach(k=>delete o[k]); return o; };
  const tag = (t) => React.forwardRef((props, ref) => React.createElement(t, { ...strip(props), ref }, props.children));
  return { motion: new Proxy({}, { get: (_,k)=>tag(k) }), AnimatePresence: ({children}) => React.createElement(React.Fragment,null,children) };
});

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({ useNavigate: () => mockNavigate }), { virtual: true });

let mockRole = 'client';
jest.mock('../WalletContext', () => ({ useWallet: () => ({ role: mockRole }) }));

import DashboardPage from './DashboardPage';

beforeEach(() => {
  jest.clearAllMocks();
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ stats: { totalReviews: 0, avgRating: 0, distribution: {1:0,2:0,3:0,4:0,5:0} } }) });
  mockGetDocs.mockResolvedValue({ size: 0, empty: true, docs: [], forEach: () => {} });
});

test('client dashboard shows role-specific actions and no fabricated rating', async () => {
  mockRole = 'client';
  render(<DashboardPage walletAddress="GCLIENT" balance="10" />);
  expect(await screen.findByText(/Smart Dashboard/i)).toBeInTheDocument();
  expect(screen.getByText('Post a Job')).toBeInTheDocument();
  expect(screen.getByText('View Proposals')).toBeInTheDocument();
  expect(screen.getByText('My Jobs')).toBeInTheDocument();
  expect(screen.getByText('Payments')).toBeInTheDocument();
  expect(screen.queryByText('Find Jobs')).toBeNull();
  expect(screen.queryByText(/4\.8/)).toBeNull();
  expect(screen.getAllByText(/No reviews yet/i).length).toBeGreaterThan(0);
});

test('freelancer dashboard shows role-specific actions and no fabricated rating', async () => {
  mockRole = 'freelancer';
  render(<DashboardPage walletAddress="GFREELANCER" balance="10" />);
  expect(await screen.findByText(/Smart Dashboard/i)).toBeInTheDocument();
  expect(screen.getByText('Find Jobs')).toBeInTheDocument();
  expect(screen.getByText('My Gigs')).toBeInTheDocument();
  expect(screen.getByText('My Applications')).toBeInTheDocument();
  expect(screen.getByText('Earnings')).toBeInTheDocument();
  expect(screen.queryByText('Post a Job')).toBeNull();
  expect(screen.queryByText(/4\.8/)).toBeNull();
  expect(screen.getByText(/No reviews yet/i)).toBeInTheDocument();
});
