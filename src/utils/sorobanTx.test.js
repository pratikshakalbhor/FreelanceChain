const mockFromXDR = jest.fn();
jest.mock('@stellar/stellar-sdk', () => {
  return {
    scValToNative: (v) => {
      if (v && typeof v === 'object' && Object.prototype.hasOwnProperty.call(v, '__native')) return v.__native;
      return v;
    },
    xdr: {
      TransactionMeta: { fromXDR: jest.fn() },
      TransactionEnvelope: { fromXDR: (...args) => mockFromXDR(...args) },
    },
    Address: { fromScAddress: jest.fn(() => ({ toString: () => 'CCONTRACT' })) },
  };
});

import { extractPostJobJobId } from './sorobanTx';

function makePostJobEnvelope({ contract = 'CCONTRACT', fn = 'post_job', client = 'GCLIENT' } = {}) {
  return {
    v1: () => ({ tx: () => ({ operations: () => ([{
      body: () => ({
        switch: () => ({ name: 'invokeHostFunction' }),
        invokeHostFunctionOp: () => ({
          hostFunction: () => ({
            switch: () => ({ name: 'hostFunctionTypeInvokeContract' }),
            invokeContract: () => ({
              contractAddress: () => ({}),
              functionName: () => ({ toString: () => fn }),
              args: () => [{ __native: client }],
            }),
          }),
        }),
      }),
    }]) }) }),
  };
}

describe('extractPostJobJobId (Phase 3.1 gap closure / Phase 5 fail-closed)', () => {
  beforeEach(() => { mockFromXDR.mockReset(); });

  test('returns null when tx is not SUCCESS', () => {
    mockFromXDR.mockReturnValue(makePostJobEnvelope());
    const { Address } = require('@stellar/stellar-sdk');
    Address.fromScAddress.mockReturnValue({ toString: () => 'CCONTRACT' });
    expect(extractPostJobJobId({ status: 'FAILED', returnValue: { __native: 7 }, envelopeXdr: 'AAAA' }, { expectedContractId: 'CCONTRACT', expectedWallet: 'GCLIENT', expectedNetwork: 'TESTNET', network: 'TESTNET', expectedNetworkPassphrase: 'Test SDF Network ; September 2015', networkPassphrase: 'Test SDF Network ; September 2015' })).toBeNull();
  });

  test('fails closed when envelope is missing or unparseable (no ID guessing)', () => {
    mockFromXDR.mockImplementation(() => { throw new Error('bad xdr'); });
    const tx = { status: 'SUCCESS', returnValue: { __native: 42 }, envelopeXdr: 'AAAA' };
    expect(extractPostJobJobId(tx, { expectedContractId: 'CCONTRACT', expectedWallet: 'GCLIENT', expectedNetwork: 'TESTNET', network: 'TESTNET', expectedNetworkPassphrase: 'Test SDF Network ; September 2015', networkPassphrase: 'Test SDF Network ; September 2015' })).toBeNull();
    expect(extractPostJobJobId({ status: 'SUCCESS', returnValue: { __native: 42 } }, { expectedContractId: 'CCONTRACT', expectedWallet: 'GCLIENT', expectedNetwork: 'TESTNET', network: 'TESTNET', expectedNetworkPassphrase: 'Test SDF Network ; September 2015', networkPassphrase: 'Test SDF Network ; September 2015' })).toBeNull();
  });

  test('recovers integer job ID only when envelope proves contract+function+client and return value is valid', () => {
    mockFromXDR.mockReturnValue(makePostJobEnvelope());
    const { Address } = require('@stellar/stellar-sdk');
    Address.fromScAddress.mockReturnValue({ toString: () => 'CCONTRACT' });
    const tx = { status: 'SUCCESS', returnValue: { __native: 42 }, envelopeXdr: 'AAAA' };
    expect(extractPostJobJobId(tx, { expectedContractId: 'CCONTRACT', expectedWallet: 'GCLIENT', expectedNetwork: 'TESTNET', network: 'TESTNET', expectedNetworkPassphrase: 'Test SDF Network ; September 2015', networkPassphrase: 'Test SDF Network ; September 2015' })).toBe(42);
  });

  test('returns null for missing/invalid job ID return value even with valid envelope evidence', () => {
    mockFromXDR.mockReturnValue(makePostJobEnvelope());
    const { Address } = require('@stellar/stellar-sdk');
    Address.fromScAddress.mockReturnValue({ toString: () => 'CCONTRACT' });
    expect(extractPostJobJobId({ status: 'SUCCESS', returnValue: { __native: -1 }, envelopeXdr: 'AAAA' }, { expectedContractId: 'CCONTRACT', expectedWallet: 'GCLIENT', expectedNetwork: 'TESTNET', network: 'TESTNET', expectedNetworkPassphrase: 'Test SDF Network ; September 2015', networkPassphrase: 'Test SDF Network ; September 2015' })).toBeNull();
    expect(extractPostJobJobId({ status: 'SUCCESS', returnValue: { __native: 'abc' }, envelopeXdr: 'AAAA' }, { expectedContractId: 'CCONTRACT', expectedWallet: 'GCLIENT', expectedNetwork: 'TESTNET', network: 'TESTNET', expectedNetworkPassphrase: 'Test SDF Network ; September 2015', networkPassphrase: 'Test SDF Network ; September 2015' })).toBeNull();
    expect(extractPostJobJobId({ status: 'SUCCESS', envelopeXdr: 'AAAA' }, { expectedContractId: 'CCONTRACT', expectedWallet: 'GCLIENT', expectedNetwork: 'TESTNET', network: 'TESTNET', expectedNetworkPassphrase: 'Test SDF Network ; September 2015', networkPassphrase: 'Test SDF Network ; September 2015' })).toBeNull();
    expect(extractPostJobJobId({ status: 'SUCCESS', returnValue: { __native: 1.2 }, envelopeXdr: 'AAAA' }, { expectedContractId: 'CCONTRACT', expectedWallet: 'GCLIENT', expectedNetwork: 'TESTNET', network: 'TESTNET', expectedNetworkPassphrase: 'Test SDF Network ; September 2015', networkPassphrase: 'Test SDF Network ; September 2015' })).toBeNull();
  });

  test('fails closed when envelope proves wrong contract', () => {
    mockFromXDR.mockReturnValue(makePostJobEnvelope());
    const { Address } = require('@stellar/stellar-sdk');
    Address.fromScAddress.mockReturnValue({ toString: () => 'CWRONG' });
    const tx = { status: 'SUCCESS', returnValue: { __native: 7 }, envelopeXdr: 'AAAA' };
    expect(extractPostJobJobId(tx, { expectedContractId: 'CCONTRACT', expectedWallet: 'GCLIENT', expectedNetwork: 'TESTNET', network: 'TESTNET', expectedNetworkPassphrase: 'Test SDF Network ; September 2015', networkPassphrase: 'Test SDF Network ; September 2015' })).toBeNull();
  });

  test('fails closed when envelope proves wrong wallet/client', () => {
    mockFromXDR.mockReturnValue(makePostJobEnvelope({ client: 'GOTHER' }));
    const { Address } = require('@stellar/stellar-sdk');
    Address.fromScAddress.mockReturnValue({ toString: () => 'CCONTRACT' });
    const tx = { status: 'SUCCESS', returnValue: { __native: 7 }, envelopeXdr: 'AAAA' };
    expect(extractPostJobJobId(tx, { expectedContractId: 'CCONTRACT', expectedWallet: 'GCLIENT', expectedNetwork: 'TESTNET', network: 'TESTNET', expectedNetworkPassphrase: 'Test SDF Network ; September 2015', networkPassphrase: 'Test SDF Network ; September 2015' })).toBeNull();
  });

  test('fails closed when envelope proves incorrect Soroban function invocation', () => {
    mockFromXDR.mockReturnValue(makePostJobEnvelope({ fn: 'approve_milestone' }));
    const { Address } = require('@stellar/stellar-sdk');
    Address.fromScAddress.mockReturnValue({ toString: () => 'CCONTRACT' });
    const tx = { status: 'SUCCESS', returnValue: { __native: 7 }, envelopeXdr: 'AAAA' };
    expect(extractPostJobJobId(tx, { expectedContractId: 'CCONTRACT', expectedWallet: 'GCLIENT', expectedNetwork: 'TESTNET', network: 'TESTNET', expectedNetworkPassphrase: 'Test SDF Network ; September 2015', networkPassphrase: 'Test SDF Network ; September 2015' })).toBeNull();
  });

  test('fails closed when expected context is missing (contract/wallet/network)', () => {
    mockFromXDR.mockReturnValue(makePostJobEnvelope());
    const { Address } = require('@stellar/stellar-sdk');
    Address.fromScAddress.mockReturnValue({ toString: () => 'CCONTRACT' });
    const tx = { status: 'SUCCESS', returnValue: { __native: 7 }, envelopeXdr: 'AAAA' };
    expect(extractPostJobJobId(tx, { expectedContractId: 'CCONTRACT', expectedWallet: 'GCLIENT' })).toBeNull();
    expect(extractPostJobJobId(tx, { expectedContractId: 'CCONTRACT', expectedNetwork: 'TESTNET' })).toBeNull();
    expect(extractPostJobJobId(tx, { expectedWallet: 'GCLIENT', expectedNetwork: 'TESTNET' })).toBeNull();
  });

  test('fails closed for incorrect network binding', () => {
    mockFromXDR.mockReturnValue(makePostJobEnvelope());
    const { Address } = require('@stellar/stellar-sdk');
    Address.fromScAddress.mockReturnValue({ toString: () => 'CCONTRACT' });
    const tx = { status: 'SUCCESS', returnValue: { __native: 7 }, envelopeXdr: 'AAAA' };
    expect(extractPostJobJobId(tx, { expectedContractId: 'CCONTRACT', expectedWallet: 'GCLIENT', expectedNetwork: 'TESTNET', network: 'PUBLIC', expectedNetworkPassphrase: 'Test SDF Network ; September 2015', networkPassphrase: 'Test SDF Network ; September 2015' })).toBeNull();
    expect(extractPostJobJobId(tx, { expectedContractId: 'CCONTRACT', expectedWallet: 'GCLIENT', expectedNetwork: 'TESTNET', network: 'TESTNET', expectedNetworkPassphrase: 'Test SDF Network ; September 2015', networkPassphrase: 'Test SDF Network ; September 2015' })).toBe(7);
  });

  test('fails closed for incorrect or unavailable network passphrase evidence', () => {
    mockFromXDR.mockReturnValue(makePostJobEnvelope());
    const { Address } = require('@stellar/stellar-sdk');
    Address.fromScAddress.mockReturnValue({ toString: () => 'CCONTRACT' });
    const tx = { status: 'SUCCESS', returnValue: { __native: 7 }, envelopeXdr: 'AAAA' };
    expect(extractPostJobJobId(tx, { expectedContractId: 'CCONTRACT', expectedWallet: 'GCLIENT', expectedNetwork: 'TESTNET', network: 'TESTNET', expectedNetworkPassphrase: 'Test SDF Network ; September 2015', networkPassphrase: 'Public Global Stellar Network ; September 2015' })).toBeNull();
    expect(extractPostJobJobId(tx, { expectedContractId: 'CCONTRACT', expectedWallet: 'GCLIENT', expectedNetwork: 'TESTNET', network: 'TESTNET', expectedNetworkPassphrase: 'Test SDF Network ; September 2015', networkPassphrase: null })).toBeNull();
  });
});
