import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom";
import HomePage from "./HomePage";

jest.mock("lucide-react", () => {
  const Icon = (p) => <span {...p} />;
  return new Proxy({}, { get: () => Icon });
});

test("renders public homepage hero and categories", () => {
  render(<HomePage onConnect={() => {}} onNavigateProtected={() => {}} authNotice="" />);
  expect(screen.getByText(/Find talent\./i)).toBeInTheDocument();
  expect(screen.getByText(/Get work done\./i)).toBeInTheDocument();
  expect(screen.getByText(/Pay securely\./i)).toBeInTheDocument();
  expect(screen.getByText(/Explore by category/i)).toBeInTheDocument();
  expect(screen.getAllByText(/Development/i).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/How it works/i).length).toBeGreaterThan(0);
});

test("connect wallet and protected actions trigger callbacks", () => {
  const onConnect = jest.fn();
  const onNavigateProtected = jest.fn();
  render(<HomePage onConnect={onConnect} onNavigateProtected={onNavigateProtected} authNotice="" />);
  fireEvent.click(screen.getAllByText(/Connect Wallet/i)[0]);
  expect(onConnect).toHaveBeenCalled();
  fireEvent.click(screen.getAllByText(/Find Jobs/i)[0]);
  expect(onNavigateProtected).toHaveBeenCalled();
});
