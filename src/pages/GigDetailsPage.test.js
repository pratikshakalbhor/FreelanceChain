import React from "react";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom";
import { MemoryRouter, Route, Routes } from "react-router-dom";

jest.mock("../WalletContext", () => ({ useWallet: () => ({ walletAddress: "GCLIENT" }) }));
const mockGetGigById = jest.fn();
const mockSnapshotGigPackage = jest.fn((g, key) => ({ gigId: g.id, gigVersion: g.version, packageKey: key, title: g.title, sellerWallet: g.ownerWallet, priceXlm: "5", priceStroops: "50000000", deliveryDays: 2, revisions: 1, features: [] }));
jest.mock("../utils/gigService", () => ({
  getGigById: (...args) => mockGetGigById(...args),
  snapshotGigPackage: (...args) => mockSnapshotGigPackage(...args),
}));

import GigDetailsPage from "../pages/GigDetailsPage";

const gig = { id:"g1", status:"published", version:1, title:"My Gig", description:"Desc", category:"Design", ownerWallet:"GSELLER", skills:["a"], packages:[{ key:"basic", name:"Basic", description:"d", priceXlm:"5", deliveryDays:2, revisions:1, features:["x"] }] };

test("gig details shows package and continues to escrow with snapshot", async () => {
  mockGetGigById.mockResolvedValue(gig);
  render(<MemoryRouter initialEntries={["/gigs/g1"]}><Routes><Route path="/gigs/:gigId" element={<GigDetailsPage />} /><Route path="/payment" element={<div>PAYMENT</div>} /></Routes></MemoryRouter>);
  expect(await screen.findByText("My Gig")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Continue to Escrow/i }));
  await waitFor(() => expect(screen.getByText("PAYMENT")).toBeInTheDocument());
});

test("owner cannot purchase own gig and draft is hidden from others", async () => {
  mockGetGigById.mockResolvedValue({ ...gig, ownerWallet:"GCLIENT" });
  render(<MemoryRouter initialEntries={["/gigs/g1"]}><Routes><Route path="/gigs/:gigId" element={<GigDetailsPage />} /></Routes></MemoryRouter>);
  expect(await screen.findByText(/You own this gig/i)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Continue to Escrow/i })).toBeDisabled();

  mockGetGigById.mockResolvedValue({ ...gig, status:"draft" });
  render(<MemoryRouter initialEntries={["/gigs/g1"]}><Routes><Route path="/gigs/:gigId" element={<GigDetailsPage />} /></Routes></MemoryRouter>);
  expect(await screen.findByText(/This gig is not available/i)).toBeInTheDocument();
});
