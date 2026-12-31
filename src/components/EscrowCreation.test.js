import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";

jest.mock("@stellar/stellar-sdk", () => {
  const loadAccount = jest.fn();
  return {
    StrKey: { isValidEd25519PublicKey: (a) => typeof a === "string" && /^G[A-Z2-7]{55}$/.test(a) },
    rpc: { Api: { isSimulationError: () => false } },
    Horizon: { Server: function () { return { loadAccount }; } },
    __mock: { loadAccount },
  };
});
const { __mock } = require("@stellar/stellar-sdk");
const mockLoadAccount = __mock.loadAccount;


const mockHandlePostJob = jest.fn();
const mockHandleAssignFreelancer = jest.fn();
const mockHandleCancelJob = jest.fn();
const mockShowStatus = jest.fn();
const mockGetTransaction = jest.fn();

let mockEscrow = {
  loading: false,
  handlePostJob: (...args) => mockHandlePostJob(...args),
  handleAssignFreelancer: (...args) => mockHandleAssignFreelancer(...args),
  handleCancelJob: (...args) => mockHandleCancelJob(...args),
  status: "",
  statusType: "info",
  showStatus: (...args) => mockShowStatus(...args),
};

jest.mock("../hooks/useEscrow", () => ({
  useEscrow: () => mockEscrow,
  unitsToStroops: (n) => Math.round(Number(n) * 10000000),
  stroopsToUnits: (n) => Number(n) / 10000000,
}));

jest.mock("../WalletContext", () => ({
  useWallet: () => ({ walletAddress: "GC2ZFNHK5CO4ZKUBJAN5U7NBTQZIZEDTEFCYUKN4YYIWQLQISXZOPLSU" }),
}));

jest.mock("../constants", () => ({
  NETWORK: "TESTNET",
  ESCROW_CONTRACT_ID: "CCONTRACT",
  SOROBAN_SERVER: { getTransaction: (...args) => mockGetTransaction(...args) },
  SUPPORTED_TOKENS: [{ symbol: "XLM", contract: "CXLMTOKEN", decimals: 7 }],
}));

jest.mock("../components/GigPackages", () => (props) => (
  <div>
    <button onClick={() => props.onSelect({ tier: "Basic", title: "Basic Design", description: "desc", price: 150, delivery: 3, revisions: 1, features: ["A"] })}>Select Basic</button>
    <button onClick={() => props.onSelect({ tier: "Standard", title: "Standard Build", description: "desc2", price: 450, delivery: 7, revisions: 3, features: ["A","B"] })}>Select Standard</button>
    <button onClick={() => props.onSelect({ tier: "Premium", title: "Premium Suite", description: "desc3", price: 950, delivery: 14, revisions: 10, features: ["A","B","C"] })}>Select Premium</button>
  </div>
));

jest.mock("framer-motion", () => {
  const React = require("react");
  const strip = (p) => { const { initial, animate, exit, transition, whileHover, whileTap, layout, ...r } = p || {}; return r; };
  const tag = (el) => React.forwardRef(({ children, ...props }, ref) => React.createElement(el, { ref, ...strip(props) }, children));
  return { motion: new Proxy({}, { get: (_, k) => tag(k) }), AnimatePresence: ({ children }) => React.createElement(React.Fragment, null, children) };
});

jest.mock("../utils/gigService", () => ({
  getGigById: jest.fn(),
  snapshotGigPackage: jest.fn(),
}));

import { MemoryRouter } from "react-router-dom";
import EscrowPage from "../pages/EscrowPage";

const VALID_ARB = "GDDZ767ILHEQMK7TIKPOZM457IGICUQWIVQWOXAMUI3MIZCDRSJ3NPBW";
const VALID_FREELANCER = "GC3HJVVRUOJTB6GMTFGS4QPSFBUXLUCSQZRJXWGRHSDDZT3SKDB3FPFS";
const CLIENT_WALLET = "GC2ZFNHK5CO4ZKUBJAN5U7NBTQZIZEDTEFCYUKN4YYIWQLQISXZOPLSU";

beforeEach(() => {
  jest.clearAllMocks();
  mockLoadAccount.mockResolvedValue({
    subentry_count: 0, num_sponsoring: 0, num_sponsored: 0,
    balances: [{ asset_type: 'native', balance: '9999.0000000', selling_liabilities: '0.0000000', buying_liabilities: '0.0000000' }],
  });
  localStorage.clear();
  mockEscrow.loading = false;
  mockHandlePostJob.mockResolvedValue({ success: true, hash: "tx123", jobId: 42 });
  mockHandleAssignFreelancer.mockResolvedValue({ hash: "txassign" });
  mockHandleCancelJob.mockResolvedValue({ hash: "txcancel" });
  mockGetTransaction.mockResolvedValue({ status: "SUCCESS" });
});

function renderPage(ui) {
  return render(<MemoryRouter>{ui}</MemoryRouter>);
}

async function openCustom() {
  renderPage(<EscrowPage walletAddress={CLIENT_WALLET} />);
  fireEvent.click(screen.getByText(/Post a Custom Job/i));
}

function fillValidCustom({ freelancer = "", budget = "10", milestone = "10", arbiter = VALID_ARB } = {}) {
  fireEvent.change(screen.getByPlaceholderText(/FullStack DApp/i), { target: { value: "My Job" } });
  fireEvent.change(screen.getByPlaceholderText(/detailed list/i), { target: { value: "Need work done" } });
  fireEvent.change(screen.getByPlaceholderText("500"), { target: { value: budget } });
  fireEvent.change(screen.getAllByPlaceholderText(/amount \(XLM\)/i)[0], { target: { value: milestone } });
  fireEvent.change(screen.getByPlaceholderText(/arbitrator wallet/i), { target: { value: arbiter } });
  if (freelancer) fireEvent.change(screen.getByPlaceholderText(/freelancer wallet/i), { target: { value: freelancer } });
}

function acceptAndConfirm() {
  fireEvent.click(screen.getByLabelText(/accept the escrow milestone/i));
  fireEvent.click(screen.getByLabelText(/authorize the on-chain escrow deposit/i));
}

describe("Escrow creation / gig workflow", () => {
  test("Basic package selection prefills form and preserves package info", async () => {
    renderPage(<EscrowPage walletAddress={CLIENT_WALLET} />);
    fireEvent.click(screen.getByText(/Order a Gig Package/i));
    fireEvent.click(screen.getByText("Select Basic"));
    expect(await screen.findByDisplayValue("Basic Design")).toBeInTheDocument();
    expect(screen.getAllByDisplayValue("150").length).toBeGreaterThan(0);
    expect(screen.getByText(/Gig Package: Basic/i)).toBeInTheDocument();
  });

  test("Standard package selection prefills correct package details", async () => {
    renderPage(<EscrowPage walletAddress={CLIENT_WALLET} />);
    fireEvent.click(screen.getByText(/Order a Gig Package/i));
    fireEvent.click(screen.getByText("Select Standard"));
    expect(await screen.findByDisplayValue("Standard Build")).toBeInTheDocument();
    expect(screen.getAllByDisplayValue("450").length).toBeGreaterThan(0);
    expect(screen.getByText(/Gig Package: Standard/i)).toBeInTheDocument();
  });

  test("Premium package selection prefills correct package details", async () => {
    renderPage(<EscrowPage walletAddress={CLIENT_WALLET} />);
    fireEvent.click(screen.getByText(/Order a Gig Package/i));
    fireEvent.click(screen.getByText("Select Premium"));
    expect(await screen.findByDisplayValue("Premium Suite")).toBeInTheDocument();
    expect(screen.getAllByDisplayValue("950").length).toBeGreaterThan(0);
    expect(screen.getByText(/Gig Package: Premium/i)).toBeInTheDocument();
  });

  test("invalid arbitrator rejection blocks funding", async () => {
    await openCustom();
    fillValidCustom({ arbiter: "BAD" });
    acceptAndConfirm();
    fireEvent.click(screen.getByRole("button", { name: /Create & Fund Escrow/i }));
    expect(await screen.findByText(/valid arbitrator/i)).toBeInTheDocument();
    expect(mockHandlePostJob).not.toHaveBeenCalled();
  });

  test("self-purchase prevention blocks client as selected freelancer", async () => {
    await openCustom();
    fillValidCustom({ freelancer: CLIENT_WALLET });
    acceptAndConfirm();
    fireEvent.click(screen.getByRole("button", { name: /Create & Fund Escrow/i }));
    expect(await screen.findByText(/cannot purchase\/assign their own gig/i)).toBeInTheDocument();
    expect(mockHandlePostJob).not.toHaveBeenCalled();
  });

  test("milestone sum validation blocks mismatched totals", async () => {
    await openCustom();
    fillValidCustom({ budget: "10", milestone: "9" });
    acceptAndConfirm();
    fireEvent.click(screen.getByRole("button", { name: /Create & Fund Escrow/i }));
    expect(await screen.findByText(/Milestone total must exactly equal the budget/i)).toBeInTheDocument();
    expect(mockHandlePostJob).not.toHaveBeenCalled();
  });

  test("equal split with remainder uses exact 7-decimal XLM amounts", async () => {
    await openCustom();
    fireEvent.change(screen.getByPlaceholderText(/FullStack DApp/i), { target: { value: "My Job" } });
    fireEvent.change(screen.getByPlaceholderText(/detailed list/i), { target: { value: "Need work done" } });
    fireEvent.change(screen.getByPlaceholderText("500"), { target: { value: "100" } });
    fireEvent.click(screen.getByText(/Add milestone/i));
    fireEvent.click(screen.getByText(/Add milestone/i));
    fireEvent.click(screen.getByText(/Split equally/i));
    const inputs = screen.getAllByPlaceholderText(/amount \(XLM\)/i);
    const values = inputs.map((i) => i.value);
    const sum = values.reduce((a, v) => a + Math.round(Number(v) * 10000000), 0);
    expect(sum).toBe(1000000000);
    expect(values).toContain("33.3333334");
    expect(values.filter((v) => v === "33.3333333")).toHaveLength(2);
  });

  test("seven-decimal precision is accepted for valid amounts", async () => {
    await openCustom();
    fillValidCustom({ budget: "1.0000001", milestone: "1.0000001" });
    acceptAndConfirm();
    fireEvent.click(screen.getByRole("button", { name: /Create & Fund Escrow/i }));
    await waitFor(() => expect(mockHandlePostJob).toHaveBeenCalled());
  });

  test("more than seven-decimal precision is rejected", async () => {
    await openCustom();
    fillValidCustom({ budget: "1.00000001", milestone: "1.00000001" });
    acceptAndConfirm();
    fireEvent.click(screen.getByRole("button", { name: /Create & Fund Escrow/i }));
    expect(await screen.findByText(/at most 7 decimal places/i)).toBeInTheDocument();
    expect(mockHandlePostJob).not.toHaveBeenCalled();
  });

  test("mandatory policy acceptance blocks funding", async () => {
    await openCustom();
    fillValidCustom({});
    fireEvent.click(screen.getByLabelText(/authorize the on-chain escrow deposit/i));
    fireEvent.click(screen.getByRole("button", { name: /Create & Fund Escrow/i }));
    expect(await screen.findByText(/accept the 7-day dispute timeout policy/i)).toBeInTheDocument();
    expect(mockHandlePostJob).not.toHaveBeenCalled();
  });

  test("mandatory funding confirmation blocks funding", async () => {
    await openCustom();
    fillValidCustom({});
    fireEvent.click(screen.getByLabelText(/accept the escrow milestone/i));
    fireEvent.click(screen.getByRole("button", { name: /Create & Fund Escrow/i }));
    expect(await screen.findByText(/confirm the escrow funding details/i)).toBeInTheDocument();
    expect(mockHandlePostJob).not.toHaveBeenCalled();
  });

  test("successful custom job funding calls post_job and does not assign", async () => {
    await openCustom();
    fillValidCustom({});
    acceptAndConfirm();
    fireEvent.click(screen.getByRole("button", { name: /Create & Fund Escrow/i }));
    await waitFor(() => expect(mockHandlePostJob).toHaveBeenCalledTimes(1));
    expect(mockHandlePostJob).toHaveBeenCalledWith("My Job", "Need work done", [10], "XLM", expect.objectContaining({ arbiter: VALID_ARB, onSubmitted: expect.any(Function) }));
    expect(mockHandleAssignFreelancer).not.toHaveBeenCalled();
  });

  test("successful gig funding then assignment uses separate txs", async () => {
    mockHandlePostJob.mockResolvedValue({ success: true, hash: "txfund", jobId: 77 });
    mockHandleAssignFreelancer.mockResolvedValue({ hash: "txassign" });
    await openCustom();
    fillValidCustom({ freelancer: VALID_FREELANCER });
    acceptAndConfirm();
    fireEvent.click(screen.getByRole("button", { name: /Create & Fund Escrow/i }));
    await waitFor(() => expect(mockHandleAssignFreelancer).toHaveBeenCalledWith(77, VALID_FREELANCER));
    expect(mockHandlePostJob).toHaveBeenCalledTimes(1);
  });

  test("wallet rejection surfaces error and does not create pending funded record", async () => {
    mockHandlePostJob.mockRejectedValueOnce(Object.assign(new Error("Transaction was cancelled in wallet."), { code: "WALLET_REJECTED" }));
    await openCustom();
    fillValidCustom({});
    acceptAndConfirm();
    fireEvent.click(screen.getByRole("button", { name: /Create & Fund Escrow/i }));
    expect(await screen.findByText(/cancelled in wallet/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Create & Fund Escrow/i })).toBeEnabled();
  });

  test("duplicate funding clicks are prevented while request is in flight", async () => {
    let resolvePost;
    mockHandlePostJob.mockImplementation(() => new Promise((resolve) => { resolvePost = resolve; }));
    await openCustom();
    fillValidCustom({});
    acceptAndConfirm();
    const btn = screen.getByRole("button", { name: /Create & Fund Escrow/i });
    fireEvent.click(btn);
    fireEvent.click(btn);
    await waitFor(() => expect(mockHandlePostJob).toHaveBeenCalledTimes(1));
    resolvePost({ success: true, hash: "tx", jobId: 1 });
    await waitFor(() => expect(mockHandlePostJob).toHaveBeenCalledTimes(1));
  });

  test("funding success followed by assignment failure preserves funded job and retries assignment without redeposit", async () => {
    mockHandlePostJob.mockResolvedValue({ success: true, hash: "tx123", jobId: 77 });
    mockHandleAssignFreelancer.mockRejectedValueOnce(new Error("Wallet rejected assignment"));
    mockHandleAssignFreelancer.mockResolvedValueOnce({ hash: "assign-ok" });

    await openCustom();
    fillValidCustom({ freelancer: VALID_FREELANCER });
    acceptAndConfirm();
    fireEvent.click(screen.getByRole("button", { name: /Create & Fund Escrow/i }));

    expect(await screen.findByText(/Pending escrow recovery/i)).toBeInTheDocument();
    expect(screen.getByText(/Funded job ID: 77/i)).toBeInTheDocument();
    expect(screen.getByText(/Escrow funded \(Job #77\) but assignment failed/i)).toBeInTheDocument();
    expect(mockHandlePostJob).toHaveBeenCalledTimes(1);
    expect(mockHandleAssignFreelancer).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Retry Assignment \(No Redeposit\)/i }));
    await waitFor(() => expect(mockHandleAssignFreelancer).toHaveBeenCalledTimes(2));
    expect(mockHandlePostJob).toHaveBeenCalledTimes(1);
  });

  test("browser refresh after funding keeps recovery state and retry does not redeposit", async () => {
    mockHandlePostJob.mockResolvedValue({ success: true, hash: "tx123", jobId: 77 });
    mockHandleAssignFreelancer.mockRejectedValueOnce(new Error("Network failure"));
    mockHandleAssignFreelancer.mockResolvedValueOnce({ hash: "assign-ok" });

    const first = renderPage(<EscrowPage walletAddress={CLIENT_WALLET} />);
    fireEvent.click(screen.getByText(/Post a Custom Job/i));
    fillValidCustom({ freelancer: VALID_FREELANCER });
    acceptAndConfirm();
    fireEvent.click(screen.getByRole("button", { name: /Create & Fund Escrow/i }));
    expect(await screen.findByText(/Pending escrow recovery/i)).toBeInTheDocument();
    expect(screen.getByText(/Funded job ID: 77/i)).toBeInTheDocument();
    expect(screen.getByText(/Escrow funded \(Job #77\) but assignment failed/i)).toBeInTheDocument();
    first.unmount();

    renderPage(<EscrowPage walletAddress={CLIENT_WALLET} />);
    expect(await screen.findByText(/Pending escrow recovery/i)).toBeInTheDocument();
    expect(screen.getByText(/Funded job ID: 77/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Retry Assignment \(No Redeposit\)/i }));
    await waitFor(() => expect(mockHandleAssignFreelancer).toHaveBeenCalledTimes(2));
    expect(mockHandlePostJob).toHaveBeenCalledTimes(1);
  });

  test("unknown transaction confirmation blocks redeposit and offers read-only status check", async () => {
    mockHandlePostJob.mockImplementation(async (_t, _d, _m, _x, opts) => {
      opts?.onSubmitted?.({ hash: "tx-timeout-hash" });
      const err = new Error("post_job timed out. Hash: tx-timeout-hash");
      err.code = "TX_CONFIRMATION_TIMEOUT";
      err.hash = "tx-timeout-hash";
      throw err;
    });
    mockGetTransaction.mockResolvedValue({ status: "NOT_FOUND" });

    await openCustom();
    fillValidCustom({});
    acceptAndConfirm();
    fireEvent.click(screen.getByRole("button", { name: /Create & Fund Escrow/i }));
    expect(await screen.findByText(/confirmation is unknown/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Funding blocked/i })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: /Check Status/i }));
    await waitFor(() => expect(mockGetTransaction).toHaveBeenCalledWith("tx-timeout-hash"));
    expect(await screen.findByText(/Do not redeposit/i)).toBeInTheDocument();
    expect(mockHandlePostJob).toHaveBeenCalledTimes(1);
  });

  test("missing confirmed job ID blocks assignment and prevents redeposit guesswork", async () => {
    mockHandlePostJob.mockResolvedValue({ success: true, hash: "tx123", jobId: null });
    await openCustom();
    fillValidCustom({ freelancer: VALID_FREELANCER });
    acceptAndConfirm();
    fireEvent.click(screen.getByRole("button", { name: /Create & Fund Escrow/i }));
    expect(await screen.findByText(/confirmed job ID could not be read/i)).toBeInTheDocument();
    expect(mockHandleAssignFreelancer).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /Funding blocked/i })).toBeDisabled();
  });

  test("wallet switch recovery isolation does not show another wallet's pending record", async () => {
    localStorage.setItem(
      "fc_pending_escrow_v1:TESTNET:CCONTRACT:GC2ZFNHK5CO4ZKUBJAN5U7NBTQZIZEDTEFCYUKN4YYIWQLQISXZOPLSU",
      JSON.stringify({ network: "TESTNET", contractId: "CCONTRACT", wallet: CLIENT_WALLET, stage: "funded_but_unassigned", fundedJobId: 77, selectedFreelancer: VALID_FREELANCER, title: "T", description: "D", budget: "10", arbiter: VALID_ARB, milestones: ["10"] })
    );
    renderPage(<EscrowPage walletAddress="GDIFFERENTWALLETAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" />);
    fireEvent.click(screen.getByText(/Post a Custom Job/i));
    expect(screen.queryByText(/Pending escrow recovery/i)).not.toBeInTheDocument();
  });

  test("insufficient spendable XLM balance blocks funding (reserve/liabilities/fees considered)", async () => {
    mockLoadAccount.mockResolvedValueOnce({
      subentry_count: 0, num_sponsoring: 0, num_sponsored: 0,
      balances: [{ asset_type: "native", balance: "1.0000000", selling_liabilities: "0.0000000", buying_liabilities: "0.0000000" }],
    });
    await openCustom();
    fillValidCustom({ budget: "5", milestone: "5" });
    acceptAndConfirm();
    fireEvent.click(screen.getByRole("button", { name: /Create & Fund Escrow/i }));
    expect(await screen.findByText(/Insufficient spendable XLM balance/i)).toBeInTheDocument();
    expect(mockHandlePostJob).not.toHaveBeenCalled();
  });

  test("unfunded Stellar account blocks funding preflight", async () => {
    const err = new Error("Not Found");
    err.response = { status: 404 };
    mockLoadAccount.mockRejectedValueOnce(err);
    await openCustom();
    fillValidCustom({});
    acceptAndConfirm();
    fireEvent.click(screen.getByRole("button", { name: /Create & Fund Escrow/i }));
    expect(await screen.findByText(/not activated on Stellar Testnet/i)).toBeInTheDocument();
    expect(mockHandlePostJob).not.toHaveBeenCalled();
  });

  test("Horizon unavailable fails closed and does not fabricate balance or submit funding", async () => {
    mockLoadAccount.mockRejectedValueOnce(new Error("Network down"));
    await openCustom();
    fillValidCustom({});
    acceptAndConfirm();
    fireEvent.click(screen.getByRole("button", { name: /Create & Fund Escrow/i }));
    expect(await screen.findByText(/Could not verify your XLM balance/i)).toBeInTheDocument();
    expect(mockHandlePostJob).not.toHaveBeenCalled();
  });

  test("missing contract configuration surfaces config error and does not fund", async () => {
    mockHandlePostJob.mockRejectedValueOnce(new Error("Escrow contract is not configured. Set REACT_APP_ESCROW_CONTRACT_ID to the deployed Phase 2.2 contract address."));
    await openCustom();
    fillValidCustom({});
    acceptAndConfirm();
    fireEvent.click(screen.getByRole("button", { name: /Create & Fund Escrow/i }));
    expect(await screen.findByText(/Escrow contract is not configured/i)).toBeInTheDocument();
    expect(mockHandlePostJob).toHaveBeenCalledTimes(1);
  });
});
