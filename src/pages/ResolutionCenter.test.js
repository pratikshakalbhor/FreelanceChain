import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { MemoryRouter } from "react-router-dom";

const mockResolve = jest.fn();
const mockTimeoutResolve = jest.fn();
const mockRefresh = jest.fn();
const mockGetDocs = jest.fn(async () => ({ docs: [] }));
let mockJobs = [];
let mockLoading = false;

jest.mock("../hooks/useEscrow", () => ({
  useEscrow: () => ({
    loading: mockLoading,
    jobs: mockJobs,
    handleResolveDispute: (...a) => mockResolve(...a),
    handleTimeoutResolve: (...a) => mockTimeoutResolve(...a),
    refresh: (...a) => mockRefresh(...a),
  }),
  getStatusKey: (s) => typeof s === "number" ? s : 0,
}));
jest.mock("../utils/escrowMath", () => ({ stroopsToXlmString: (v) => (Number(v)/10000000).toFixed(7) }));
jest.mock("../firebase", () => ({ db: {} }));
jest.mock("firebase/firestore", () => ({ collection: jest.fn(), getDocs: (...a)=>mockGetDocs(...a), query: jest.fn(), where: jest.fn() }));
jest.mock("framer-motion", () => { const R=require("react"); const S=(p)=>{const{initial,animate,exit,transition,whileHover,whileTap,layout,children,...r}=p||{}; return r;}; const T=(t)=>R.forwardRef(({children,...p},ref)=>R.createElement(t,{ref,...S(p)},children)); return { motion:new Proxy({},{get:(_,k)=>T(k)}), AnimatePresence:({children})=>R.createElement(R.Fragment,null,children)}; });

import ResolutionCenter from "../pages/ResolutionCenter";

const mkJob = (overrides = {}) => ({
  id: 1, title: "Job A", client: "GCLIENT", freelancer: "GFREELANCER", arbiter: "GARBITER", status: 5,
  disputed_milestone: 0, milestones:[{amount:"10000000"}], deposited_amount:"10000000", released_amount:"0", refunded_amount:"0",
  dispute_reason:"Work not delivered: bad", dispute_raised_at: Math.floor(Date.now()/1000)-100, work_url:"https://example.com/work",
  ...overrides,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockJobs = [mkJob(), mkJob({ id:2, title:"Job B", status:6, refunded_amount:"10000000", dispute_raised_at: Math.floor(Date.now()/1000)-1000, work_url:"" })];
  mockResolve.mockResolvedValue({ success:true });
  mockTimeoutResolve.mockResolvedValue({ success:true });
  mockLoading = false;
});

function renderAs(wallet) {
  return render(<MemoryRouter><ResolutionCenter walletAddress={wallet} /></MemoryRouter>);
}
async function openJobA(wallet="GARBITER") {
  renderAs(wallet);
  fireEvent.click(await screen.findByText("Job A"));
  await screen.findByText(/Arbitrator Settlement/i);
}
async function fillAndReview(freelancer, client) {
  let inputs = screen.getAllByPlaceholderText(/0.0000000/i);
  fireEvent.change(inputs[0], { target: { value: freelancer } });
  inputs = screen.getAllByPlaceholderText(/0.0000000/i);
  fireEvent.change(inputs[1], { target: { value: client } });
  fireEvent.click(screen.getByRole("button", { name: /Review Settlement/i }));
}

test("dispute dashboard renders active disputes and counts", async () => {
  renderAs("GCLIENT");
  expect(await screen.findByRole("button", { name: /Active \(1\)/i })).toBeInTheDocument();
  expect(screen.getByText(/Awaiting Arbitration \(1\)/i)).toBeInTheDocument();
  expect(screen.getByText("Job A")).toBeInTheDocument();
});

test("arbitrator sees settlement controls and can submit valid split", async () => {
  await openJobA();
  await fillAndReview("0.4000000", "0.6000000");
  expect(await screen.findByText(/Confirm settlement/i)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Confirm & Sign Settlement/i }));
  await waitFor(() => expect(mockResolve).toHaveBeenCalledWith(1, "4000000", "6000000"));
});

test("non-arbitrator cannot see settlement controls", async () => {
  renderAs("GCLIENT");
  fireEvent.click(await screen.findByText("Job A"));
  expect(await screen.findByText(/Only the designated arbitrator can submit/i)).toBeInTheDocument();
  expect(screen.queryByText(/Arbitrator Settlement/i)).not.toBeInTheDocument();
});

test("invalid settlement total is rejected", async () => {
  await openJobA();
  await fillAndReview("0.4000000", "0.4000000");
  expect(await screen.findByText(/No locked funds remaining to settle|must equal remaining locked funds/i)).toBeInTheDocument();
  expect(screen.queryByText(/Confirm settlement/i)).not.toBeInTheDocument();
  expect(mockResolve).not.toHaveBeenCalled();
});

test("valid 40/60 split on 70 XLM remaining calls contract with correct stroops", async () => {
  mockJobs = [mkJob({ deposited_amount: "700000000", released_amount: "0", refunded_amount: "0", milestones:[{amount:"700000000"}] })];
  await openJobA();
  await fillAndReview("40", "30");
  expect(await screen.findByText(/Confirm settlement/i)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Confirm & Sign Settlement/i }));
  await waitFor(() => expect(mockResolve).toHaveBeenCalledWith(1, "400000000", "300000000"));
});

test("full freelancer award is allowed when total matches remaining", async () => {
  await openJobA();
  await fillAndReview("1.0000000", "0");
  expect(await screen.findByText(/Confirm settlement/i)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Confirm & Sign Settlement/i }));
  await waitFor(() => expect(mockResolve).toHaveBeenCalledWith(1, "10000000", "0"));
});

test("full client refund is allowed when total matches remaining", async () => {
  await openJobA();
  await fillAndReview("0", "1.0000000");
  expect(await screen.findByText(/Confirm settlement/i)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Confirm & Sign Settlement/i }));
  await waitFor(() => expect(mockResolve).toHaveBeenCalledWith(1, "0", "10000000"));
});

test("negative amount is rejected", async () => {
  await openJobA();
  await fillAndReview("-1", "2.0000000");
  expect(await screen.findByText(/valid XLM amounts|cannot be negative/i)).toBeInTheDocument();
  expect(mockResolve).not.toHaveBeenCalled();
});

test("more than seven decimal places is rejected", async () => {
  await openJobA();
  await fillAndReview("0.50000001", "0.49999999");
  expect(await screen.findByText(/valid XLM amounts/i)).toBeInTheDocument();
  expect(mockResolve).not.toHaveBeenCalled();
});

test("wallet rejection surfaces error and does not refresh success state", async () => {
  mockResolve.mockRejectedValueOnce(new Error("Transaction was cancelled in wallet."));
  await openJobA();
  await fillAndReview("0.4000000", "0.6000000");
  fireEvent.click(await screen.findByRole("button", { name: /Confirm & Sign Settlement/i }));
  expect(await screen.findByText(/cancelled in wallet/i)).toBeInTheDocument();
  expect(mockResolve).toHaveBeenCalledTimes(1);
});

test("duplicate settlement clicks are prevented while submitting", async () => {
  let resolveTx;
  mockResolve.mockImplementation(() => new Promise((r) => { resolveTx = r; }));
  await openJobA();
  await fillAndReview("0.4000000", "0.6000000");
  const btn = await screen.findByRole("button", { name: /Confirm & Sign Settlement/i });
  fireEvent.click(btn);
  fireEvent.click(btn);
  await waitFor(() => expect(mockResolve).toHaveBeenCalledTimes(1));
  resolveTx({ success: true });
  await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
});

test("confirmed settlement refreshes authoritative state", async () => {
  await openJobA();
  await fillAndReview("0.4000000", "0.6000000");
  fireEvent.click(await screen.findByRole("button", { name: /Confirm & Sign Settlement/i }));
  await waitFor(() => expect(mockResolve).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
});

test("unauthorized wallet does not see unrelated dispute cases or settlement controls", async () => {
  renderAs("GNOTARBITER");
  expect(await screen.findByText(/No cases in this section/i)).toBeInTheDocument();
  expect(screen.queryByText("Job A")).not.toBeInTheDocument();
  expect(screen.queryByText(/Arbitrator Settlement/i)).not.toBeInTheDocument();
});

test("already resolved dispute does not show settlement controls", async () => {
  mockJobs = [mkJob({ status: 6, refunded_amount:"10000000" })];
  renderAs("GARBITER");
  // resolved tab
  fireEvent.click(await screen.findByRole("button", { name: /Resolved/i }));
  fireEvent.click(await screen.findByText("Job A"));
  expect(await screen.findByText(/Job #1/i)).toBeInTheDocument();
  expect(screen.queryByText(/Arbitrator Settlement/i)).not.toBeInTheDocument();
});

test("stale dispute state is rejected when job is no longer disputed", async () => {
  const { rerender } = renderAs("GARBITER");
  fireEvent.click(await screen.findByText("Job A"));
  await screen.findByText(/Arbitrator Settlement/i);
  // make state stale (resolved on-chain)
  mockJobs = [mkJob({ status: 6, refunded_amount:"10000000" })];
  rerender(<MemoryRouter><ResolutionCenter walletAddress="GARBITER" /></MemoryRouter>);
  expect(screen.queryByText(/Arbitrator Settlement/i)).not.toBeInTheDocument();
  expect(mockResolve).not.toHaveBeenCalled();
});

test("zero locked balance is rejected", async () => {
  mockJobs = [mkJob({ deposited_amount: "10000000", released_amount: "10000000", refunded_amount: "0" })];
  await openJobA();
  await fillAndReview("0", "0");
  expect(await screen.findByText(/No locked funds remaining to settle|must equal remaining locked funds/i)).toBeInTheDocument();
  expect(mockResolve).not.toHaveBeenCalled();
});

test("timeout countdown shows eligibility and client can trigger timeout resolve", async () => {
  mockJobs = [mkJob({ dispute_raised_at: Math.floor(Date.now()/1000) - (8 * 24 * 60 * 60) })];
  renderAs("GCLIENT");
  fireEvent.click(await screen.findByText("Job A"));
  expect(await screen.findByText(/7-Day Timeout Countdown/i)).toBeInTheDocument();
  expect(screen.getByText(/Timeout eligible:/i)).toBeInTheDocument();
  const btn = screen.getByRole("button", { name: /Resolve After Timeout/i });
  expect(btn).not.toBeDisabled();
  fireEvent.click(btn);
  fireEvent.click(await screen.findByRole("button", { name: /Confirm & Sign Timeout Settlement/i }));
  await waitFor(() => expect(mockTimeoutResolve).toHaveBeenCalledWith(1));
});

test("wallet switching before confirmation hides arbitrator controls", async () => {
  const { rerender } = renderAs("GARBITER");
  fireEvent.click(await screen.findByText("Job A"));
  await screen.findByText(/Arbitrator Settlement/i);
  let inputs = screen.getAllByPlaceholderText(/0.0000000/i);
  fireEvent.change(inputs[0], { target: { value: "0.4000000" } });
  inputs = screen.getAllByPlaceholderText(/0.0000000/i);
  fireEvent.change(inputs[1], { target: { value: "0.6000000" } });
  rerender(<MemoryRouter><ResolutionCenter walletAddress="GNOTARBITER" /></MemoryRouter>);
  expect(screen.queryByRole("button", { name: /Confirm & Sign Settlement/i })).not.toBeInTheDocument();
  expect(screen.queryByText(/Arbitrator Settlement/i)).not.toBeInTheDocument();
  expect(mockResolve).not.toHaveBeenCalled();
});
