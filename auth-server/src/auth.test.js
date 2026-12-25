import test from "node:test";
import assert from "node:assert/strict";
import { Keypair, Networks, WebAuth } from "@stellar/stellar-sdk";

const server = Keypair.random();
const client = Keypair.random();
const homeDomain = "localhost";
const webAuthDomain = "localhost";
const passphrase = Networks.TESTNET;

test("valid signed challenge verifies with real Stellar SDK", () => {
  const challengeXdr = WebAuth.buildChallengeTx(server, client.publicKey(), homeDomain, 300, passphrase, webAuthDomain);
  const read = WebAuth.readChallengeTx(challengeXdr, server.publicKey(), passphrase, homeDomain, webAuthDomain);
  const transaction = read.transaction || read.tx;
  const clientAccountID = read.clientAccountID;
  assert.equal(clientAccountID, client.publicKey());
  transaction.sign(client);
  const signed = transaction.toXDR();
  const signers = WebAuth.verifyChallengeTxSigners(signed, server.publicKey(), passphrase, [client.publicKey()], homeDomain, webAuthDomain);
  assert.deepEqual(signers, [client.publicKey()]);
});

test("invalid signature is rejected", () => {
  const challengeXdr = WebAuth.buildChallengeTx(server, client.publicKey(), homeDomain, 300, passphrase, homeDomain === webAuthDomain ? webAuthDomain : webAuthDomain);
  const read2 = WebAuth.readChallengeTx(challengeXdr, server.publicKey(), passphrase, homeDomain, webAuthDomain);
  const transaction = read2.transaction || read2.tx;
  const wrong = Keypair.random();
  transaction.sign(wrong);
  assert.throws(() => WebAuth.verifyChallengeTxSigners(transaction.toXDR(), server.publicKey(), passphrase, [client.publicKey()], homeDomain, webAuthDomain));
});

test("expired challenge is detectable (timebounds) and signature still verifies cryptographically", () => {
  const challengeXdr = WebAuth.buildChallengeTx(server, client.publicKey(), homeDomain, -1, passphrase, webAuthDomain);
  const read = WebAuth.readChallengeTx(challengeXdr, server.publicKey(), passphrase, homeDomain, webAuthDomain);
  const tx = read.tx || read.transaction;
  tx.sign(client);
  // Signature verification itself is valid (real SDK)...
  const signers = WebAuth.verifyChallengeTxSigners(tx.toXDR(), server.publicKey(), passphrase, [client.publicKey()], homeDomain, webAuthDomain);
  assert.deepEqual(signers, [client.publicKey()]);
  // ...but server must reject based on timebounds.
  const now = Math.floor(Date.now() / 1000);
  const maxTime = Number(tx.timeBounds?.maxTime || 0);
  assert.ok(maxTime > 0 && now > maxTime);
});
