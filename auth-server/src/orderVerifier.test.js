import test from "node:test";
import assert from "node:assert/strict";
import { Keypair, Networks, Contract, TransactionBuilder, BASE_FEE, nativeToScVal, Address, rpc, xdr, StrKey } from "@stellar/stellar-sdk";
import { createSorobanOrderVerifier } from "./orderVerifier.js";

const passphrase = Networks.TESTNET;
const client = Keypair.random();
const freelancer = Keypair.random();
const arbiter = Keypair.random();
const token = Keypair.random();
const contractId = StrKey.encodeContract(Buffer.alloc(32, 7));

function buildPostJobTx() {
  const acct = new (class { constructor(){this._a=client.publicKey();this._n="0";} accountId(){return this._a;} sequenceNumber(){return this._n;} incrementSequenceNumber(){this._n=String(Number(this._n)+1);} })();
  const c = new Contract(contractId);
  // Actual ABI: post_job(client, arbiter, token, title, description, milestone_amounts)
  const op = c.call("post_job",
    nativeToScVal(Address.fromString(client.publicKey()), {type:"address"}),
    nativeToScVal(Address.fromString(arbiter.publicKey()), {type:"address"}),
    nativeToScVal(Address.fromString(token.publicKey()), {type:"address"}),
    nativeToScVal("Logo design", {type:"string"}),
    nativeToScVal("Make a logo", {type:"string"}),
    xdr.ScVal.scvVec([nativeToScVal(5000000n,{type:"i128"}), nativeToScVal(5000000n,{type:"i128"})])
  );
  return new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: passphrase }).addOperation(op).setTimeout(30).build();
}

function fakeRpcServer(status="SUCCESS", overrides={}) {
  const tx = buildPostJobTx();
  return {
    async getTransaction(hash) {
      if (overrides.throw) throw new Error("network down");
      if (overrides.status) status = overrides.status;
      return {
        status: status === "SUCCESS" ? rpc.Api.GetTransactionStatus.SUCCESS : status === "FAILED" ? rpc.Api.GetTransactionStatus.FAILED : status === "NOT_FOUND" ? rpc.Api.GetTransactionStatus.NOT_FOUND : "PENDING",
        // Contract returns u32 job ID
        returnValue: overrides.returnValue || nativeToScVal(42, {type:"u32"}),
        envelope: tx.toEnvelope(),
      };
    }
  };
}

test("verifier: successful post_job tx verifies", async () => {
  const verify = createSorobanOrderVerifier({ rpcServer: fakeRpcServer("SUCCESS"), networkPassphrase: passphrase, expectedContractId: contractId, expectedNetwork: "TESTNET", expectedToken: token.publicKey() });
  const res = await verify({ network:"TESTNET", contractId, jobId:"42", txHash:"hash1", clientWallet: client.publicKey(), freelancerWallet: freelancer.publicKey(), priceStroops:"10000000", milestoneAmounts:["5000000","5000000"], arbitrator: arbiter.publicKey(), token: token.publicKey() });
  assert.equal(res.ok, true);
  assert.equal(res.verified.jobId, "42");
});

test("verifier: wrong amount fails", async () => {
  const verify = createSorobanOrderVerifier({ rpcServer: fakeRpcServer("SUCCESS"), networkPassphrase: passphrase, expectedContractId: contractId, expectedNetwork: "TESTNET", expectedToken: token.publicKey() });
  const res = await verify({ network:"TESTNET", contractId, jobId:"42", txHash:"hash1", clientWallet: client.publicKey(), freelancerWallet: freelancer.publicKey(), priceStroops:"9000000", milestoneAmounts:["5000000","4000000"], arbitrator: arbiter.publicKey(), token: token.publicKey() });
  assert.equal(res.ok, false);
});

test("verifier: contract mismatch fails", async () => {
  const verify = createSorobanOrderVerifier({ rpcServer: fakeRpcServer("SUCCESS"), networkPassphrase: passphrase, expectedContractId: "COTHER", expectedNetwork: "TESTNET", expectedToken: token.publicKey() });
  const res = await verify({ network:"TESTNET", contractId, jobId:"42", txHash:"hash1", clientWallet: client.publicKey(), freelancerWallet: freelancer.publicKey(), priceStroops:"10000000", milestoneAmounts:["5000000","5000000"], arbitrator: arbiter.publicKey(), token: token.publicKey() });
  assert.equal(res.ok, false);
});

test("verifier: failed/pending/not found/rpc unavailable", async () => {
  const base = { network:"TESTNET", contractId, jobId:"42", txHash:"hash1", clientWallet: client.publicKey(), freelancerWallet: freelancer.publicKey(), priceStroops:"10000000", milestoneAmounts:["5000000","5000000"], arbitrator: arbiter.publicKey(), token: token.publicKey() };
  for (const status of ["FAILED","NOT_FOUND","PENDING"]) {
    const verify = createSorobanOrderVerifier({ rpcServer: fakeRpcServer(status), networkPassphrase: passphrase, expectedContractId: contractId, expectedNetwork: "TESTNET", expectedToken: token.publicKey() });
    const res = await verify(base);
    assert.equal(res.ok, false);
  }
  const verifyDown = createSorobanOrderVerifier({ rpcServer: fakeRpcServer("SUCCESS", {throw:true}), networkPassphrase: passphrase, expectedContractId: contractId, expectedNetwork: "TESTNET", expectedToken: token.publicKey() });
  const resDown = await verifyDown(base);
  assert.equal(resDown.ok, false);
});

test("verifier: rejects wrong return type / malformed job id", async () => {
  const base = { network:"TESTNET", contractId, jobId:"42", txHash:"hash1", clientWallet: client.publicKey(), freelancerWallet: freelancer.publicKey(), priceStroops:"10000000", milestoneAmounts:["5000000","5000000"], arbitrator: arbiter.publicKey(), token: token.publicKey() };
  const verify = createSorobanOrderVerifier({ rpcServer: fakeRpcServer("SUCCESS", { returnValue: nativeToScVal("oops", {type:"string"}) }), networkPassphrase: passphrase, expectedContractId: contractId, expectedNetwork: "TESTNET", expectedToken: token.publicKey() });
  const res = await verify(base);
  assert.equal(res.ok, false);
});
