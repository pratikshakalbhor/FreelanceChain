import React from "react";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { MemoryRouter } from "react-router-dom";

jest.mock("./firebase", () => ({ db: {} }));
jest.mock("./constants", () => ({ STELLAR_NETWORK: "TESTNET", NETWORK_PASSPHRASE: "Test SDF Network ; September 2015", HORIZON_URL: "https://horizon-testnet.stellar.org" }));
jest.mock("@stellar/stellar-sdk", () => ({}), { virtual: true });

jest.mock("firebase/firestore", () => ({
  collection: jest.fn(() => ({})), query: jest.fn((...a)=>a), where: jest.fn((...a)=>a), getDocs: jest.fn(async ()=>({ docs: [], forEach: ()=>{} })),
}));
jest.mock("framer-motion", () => {
  const React=require("react");
  const strip=(p)=>{const o={...p};["initial","animate","exit","transition","variants","whileHover","whileTap"].forEach(k=>delete o[k]); return o;};
  const tag=(t)=>React.forwardRef((props,ref)=>React.createElement(t,{...strip(props),ref},props.children));
  return { motion:new Proxy({},{get:(_,k)=>tag(k)}), AnimatePresence:({children})=>React.createElement(React.Fragment,null,children), useReducedMotion:()=>true };
});

jest.mock("./hooks/useEscrow", () => ({
  useEscrow: () => ({ jobs: [], loading: false, refresh: jest.fn(), handleResolveDispute: jest.fn(), handleTimeoutResolve: jest.fn() }),
  getStatusKey: (s) => s,
}));
jest.mock("./utils/disputeTimeout", () => ({ computeTimeoutSettlement: ()=>null, getCountdownParts: ()=>({}), DISPUTE_TIMEOUT_SECS: 604800 }));
jest.mock("./utils/escrowMath", () => ({ stroopsToXlmString: (v)=>String(v) }));
jest.mock("./WalletContext", () => ({ useWallet: () => ({ userRole: "client", setUserRole: jest.fn() }) }));

import Sidebar from "./components/Sidebar";
import CategoriesPage from "./pages/CategoriesPage";
import ResolutionCenter from "./pages/ResolutionCenter";

const REGISTERED_ROUTES = new Set(["/","/post-job","/find-jobs","/my-jobs","/categories","/my-gigs","/profile","/escrow","/payment","/activity","/resolution-center","/monitoring","/chat","/dashboard","/login","/gigs/:gigId"]);

test("sidebar destinations map to registered routes", () => {
  render(<MemoryRouter><Sidebar walletAddress="GTEST" isAuthenticated={true} onDisconnect={()=>{}} isOpen={true} setIsOpen={()=>{}} /></MemoryRouter>);
  for (const label of ["Dashboard","Post a Job","My Jobs","Explore Gigs","Profile","Escrow","Payment","Activity","Resolution"]) {
    expect(screen.getAllByText(label).length).toBeGreaterThan(0);
  }
  const hrefs = Array.from(document.querySelectorAll("a")).map(a=>a.getAttribute("href"));
  const expected = ["/","/post-job","/my-jobs","/categories","/escrow","/payment","/activity","/resolution-center","/profile"];
  for (const href of expected) expect(hrefs).toContain(href);
  for (const href of hrefs) expect(REGISTERED_ROUTES.has(href) || href === "/").toBe(true);
});

test("Explore Gigs (CategoriesPage) renders content", () => {
  render(<MemoryRouter><CategoriesPage /></MemoryRouter>);
  expect(screen.getByText(/Explore/i)).toBeInTheDocument();
});

test("Resolution Center renders a visible heading and empty state", () => {
  render(<MemoryRouter><ResolutionCenter walletAddress="GTEST" /></MemoryRouter>);
  expect(screen.getByText(/Resolution Center/i)).toBeInTheDocument();
  expect(screen.getByText(/No cases in this section/i)).toBeInTheDocument();
});

test("App.js contains compatibility aliases for legacy routes", () => {
  const fs = require("fs");
  const app = fs.readFileSync(require("path").join(__dirname, "App.js"), "utf8");
  expect(app).toContain('path="/gigs"');
  expect(app).toContain('path="/create-job"');
  expect(app).toContain('path="/resolution"');
  expect(app).toContain('Navigate to="/categories"');
  expect(app).toContain('Navigate to="/post-job"');
  expect(app).toContain('Navigate to="/resolution-center"');
});
