import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
jest.mock("../constants", () => ({ SUPPORTED_TOKENS: [] }));
jest.mock("framer-motion", () => { const R=require("react"); const S=(p)=>{const{initial,animate,exit,transition,whileHover,whileTap,layout,children,...r}=p||{}; return r;}; const T=(t)=>R.forwardRef(({children,...p},ref)=>R.createElement(t,{ref,...S(p)},children)); return { motion:new Proxy({},{get:(_,k)=>T(k)}), AnimatePresence:({children})=>R.createElement(R.Fragment,null,children)}; });
import { MemoryRouter } from "react-router-dom";

jest.mock("../hooks/useEscrow", () => ({ useEscrow: () => ({ jobs: [], loading: false }) }));
const mockListPublishedGigs = jest.fn();
jest.mock("../utils/gigService", () => ({
  listPublishedGigs: (...a) => mockListPublishedGigs(...a),
  getStartingPriceStroops: (g) => g.packages?.[0]?.priceStroops || "0",
  stroopsToXlm: (s) => (Number(s)/10000000).toString(),
  isSafeImageUrl: (u) => typeof u === "string" && u.startsWith("https://"),
}));

jest.mock("../WalletContext", () => ({ useWallet: () => ({ isAuthenticated: true, authReady: true, walletAddress: "GTEST" }) }));

import CategoriesPage from "../pages/CategoriesPage";

const gigs = [
  { id:"g1", title:"Cheap Logo", description:"logo", category:"Graphics & Design", updatedAt:{seconds:2}, packages:[{ priceStroops:"10000000", deliveryDays:2 }] },
  { id:"g2", title:"Expensive App", description:"app", category:"Programming & Tech", updatedAt:{seconds:1}, packages:[{ priceStroops:"100000000", deliveryDays:10 }] },
];

test("marketplace filters by search/category/price/delivery and clears filters", async () => {
  mockListPublishedGigs.mockResolvedValue({ items: gigs, cursor: null, hasMore: false });
  render(<MemoryRouter><CategoriesPage /></MemoryRouter>);
  expect(await screen.findByText("Cheap Logo")).toBeInTheDocument();
  expect(screen.getByText("Expensive App")).toBeInTheDocument();

  fireEvent.change(screen.getByPlaceholderText(/Search gigs/i), { target: { value: "logo" } });
  expect(screen.getByText("Cheap Logo")).toBeInTheDocument();
  expect(screen.queryByText("Expensive App")).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: /Clear filters/i }));
  fireEvent.change(screen.getByPlaceholderText(/Max XLM/i), { target: { value: "2" } });
  expect(screen.getByText("Cheap Logo")).toBeInTheDocument();
  expect(screen.queryByText("Expensive App")).not.toBeInTheDocument();

  fireEvent.change(screen.getByPlaceholderText(/Max XLM/i), { target: { value: "" } });
  fireEvent.change(screen.getByPlaceholderText(/Max days/i), { target: { value: "3" } });
  expect(screen.getByText("Cheap Logo")).toBeInTheDocument();
  expect(screen.queryByText("Expensive App")).not.toBeInTheDocument();
});
