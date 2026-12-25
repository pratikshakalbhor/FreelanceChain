import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { MemoryRouter } from "react-router-dom";

jest.mock("../firebase", () => ({ db: {} }));
jest.mock("firebase/firestore", () => ({
  collection: jest.fn(), addDoc: jest.fn(async ()=>({id:"d1"})), serverTimestamp: jest.fn(),
  Timestamp: { fromMillis: (ms)=>ms }, doc: jest.fn(), updateDoc: jest.fn(async ()=>{}),
}));
jest.mock("framer-motion", () => { const R=require("react"); const S=(p)=>{const{initial,animate,exit,transition,whileHover,whileTap,layout,children,...r}=p||{}; return r;}; const T=(t)=>R.forwardRef(({children,...p},ref)=>R.createElement(t,{ref,...S(p)},children)); return { motion:new Proxy({},{get:(_,k)=>T(k)}), AnimatePresence:({children})=>R.createElement(R.Fragment,null,children)}; });

import DisputeModal from "../components/DisputeModal";

test("dispute modal validates reason and shows confirmation before on-chain submit", async () => {
  const onRaise = jest.fn(async () => ({ hash: "tx1" }));
  render(<MemoryRouter><DisputeModal isOpen onClose={()=>{}} jobId={1} jobTitle="Job" walletAddress="GCLIENT" counterParty="GFREEL" onRaiseDispute={onRaise} milestoneIndex={0} /></MemoryRouter>);

  // invalid: missing reason / too short keeps submit disabled
  const reviewBtn = screen.getByRole("button", { name: /Review & Raise Dispute/i });
  expect(reviewBtn).toBeDisabled();

  fireEvent.click(screen.getByText("Work not delivered"));
  fireEvent.change(screen.getByPlaceholderText(/describe the issue/i), { target: { value: "short" } });
  expect(screen.getByRole("button", { name: /Review & Raise Dispute/i })).toBeDisabled();

  // valid input enables review and requires confirmation before on-chain call
  fireEvent.change(screen.getByPlaceholderText(/describe the issue/i), { target: { value: "This is a valid dispute reason description." } });
  const enabled = screen.getByRole("button", { name: /Review & Raise Dispute/i });
  expect(enabled).not.toBeDisabled();
  fireEvent.click(enabled);
  expect(await screen.findByRole("button", { name: /Sign & Submit On-Chain Dispute/i })).toBeInTheDocument();
  expect(onRaise).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /Sign & Submit On-Chain Dispute/i }));
  await waitFor(() => expect(onRaise).toHaveBeenCalled());
});
