import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";

let authCb = null;
jest.mock("./firebase", () => ({ auth: { currentUser: null } }));
jest.mock("firebase/auth", () => ({
  onAuthStateChanged: jest.fn((_auth, cb) => { authCb = cb; return () => {}; }),
}));
jest.mock("./walletService", () => ({
  connectFreighter: jest.fn(), connectAlbedo: jest.fn(), connectXBull: jest.fn(),
  WALLET_TYPES: { FREIGHTER: "FREIGHTER", ALBEDO: "ALBEDO", XBULL: "XBULL" },
}));
jest.mock("./utils/walletAuth", () => ({
  requestWalletChallenge: jest.fn(), verifyWalletChallenge: jest.fn(), logoutWalletAuth: jest.fn(), getAuthServerUrl: jest.fn(() => "http://localhost:8787"),
}));

import { WalletProvider, useWallet } from "./WalletContext";
import { onAuthStateChanged } from "firebase/auth";

function Probe() {
  const { walletType, walletAddress, authStatus } = useWallet();
  return <div data-testid="probe">{walletType}|{walletAddress}|{authStatus}</div>;
}

test("restores wallet signing type from lastWalletType for verified session", async () => {
  sessionStorage.setItem("lastWalletType", "FREIGHTER");
  render(<WalletProvider><Probe /></WalletProvider>);
  const user = { getIdTokenResult: async () => ({ claims: { walletAddress: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF", network: "TESTNET" } }) };
  await waitFor(() => expect(onAuthStateChanged).toHaveBeenCalled());
  const cb = onAuthStateChanged.mock.calls[0][1];
  await cb(user);
  await waitFor(() => expect(screen.getByTestId("probe").textContent).toContain("FREIGHTER|GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF|authenticated"));
});
