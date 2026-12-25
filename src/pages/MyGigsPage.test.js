import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { MemoryRouter } from "react-router-dom";

jest.mock("../WalletContext", () => ({ useWallet: () => ({ userRole: "freelancer" }) }));
jest.mock("../context/ThemeContext", () => ({ useTheme: () => ({ isDark: true }) }));
const mockListMyGigs = jest.fn();
const mockCreateGigDraft = jest.fn();
const mockUpdateGig = jest.fn();
const mockSetGigStatus = jest.fn();
jest.mock("../utils/gigService", () => ({
  listMyGigs: (...a) => mockListMyGigs(...a),
  createGigDraft: (...a) => mockCreateGigDraft(...a),
  updateGig: (...a) => mockUpdateGig(...a),
  setGigStatus: (...a) => mockSetGigStatus(...a),
  canPublishGigs: () => false,
  validateGigInput: jest.fn(() => ({})),
}));

import MyGigsPage from "../pages/MyGigsPage";

test("MyGigs shows draft and publish is disabled when secure auth gate is off", async () => {
  mockListMyGigs.mockResolvedValue([{ id:"g1", title:"Draft Gig", status:"draft", category:"Design", version:1, packages:[{key:"basic"}] }]);
  render(<MemoryRouter><MyGigsPage walletAddress="GOWNER" /></MemoryRouter>);
  expect(await screen.findByText("Draft Gig")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Publish/i })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: /Preview/i }));
});

test("save draft calls createGigDraft for owner wallet", async () => {
  mockListMyGigs.mockResolvedValue([]);
  mockCreateGigDraft.mockResolvedValue({ id:"g1" });
  render(<MemoryRouter><MyGigsPage walletAddress="GOWNER" /></MemoryRouter>);
  await screen.findByText(/No gigs yet/i);
  fireEvent.change(screen.getByPlaceholderText(/Gig title/i), { target: { value: "New Gig" } });
  fireEvent.change(screen.getAllByPlaceholderText(/Description/i)[0], { target: { value: "Desc" } });
  fireEvent.change(screen.getByPlaceholderText(/Package name/i), { target: { value: "Basic" } });
  fireEvent.change(screen.getByPlaceholderText(/Price \(XLM\)/i), { target: { value: "10" } });
  fireEvent.change(screen.getByPlaceholderText(/Package description/i), { target: { value: "Pkg" } });
  fireEvent.click(screen.getByRole("button", { name: /Save draft/i }));
  await waitFor(() => expect(mockCreateGigDraft).toHaveBeenCalled());
});
