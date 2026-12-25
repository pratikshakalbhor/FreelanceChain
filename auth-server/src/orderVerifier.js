import { rpc, xdr, scValToNative, Address, StrKey } from "@stellar/stellar-sdk";

export function createSorobanOrderVerifier(config = {}) {
  const { rpcUrl, networkPassphrase, expectedContractId, rpcServer, expectedNetwork, expectedToken } = config;
  if (!rpcServer && (!rpcUrl || !networkPassphrase || !expectedContractId || !expectedToken)) {
    return async () => { throw new Error("Blockchain verification not configured"); };
  }
  if (rpcServer && !expectedToken && !config.allowAnyTokenForTest) {
    return async () => { throw new Error("Blockchain verification not configured"); };
  }
  const server = rpcServer || new rpc.Server(rpcUrl, { allowHttp: rpcUrl.startsWith("http://") });
  const expected = String(expectedContractId);

  function isAddress(v) { try { return typeof v === "string" && (StrKey.isValidEd25519PublicKey(v) || StrKey.isValidContract(v)); } catch { return false; } }
  function normAddr(v) {
    if (typeof v === "string") return v;
    if (v && typeof v === "object" && typeof v.toString === "function") {
      try { if (v.address) return v.address().toString(); } catch (_) {}
      return v.toString();
    }
    return String(v);
  }

  async function getTx(txHash) {
    try { return await server.getTransaction(txHash); } catch (e) { return { _rpcError: e }; }
  }
  function txStatus(tx) {
    const status = tx?.status;
    if (tx?._rpcError) return { ok:false, error:"RPC unavailable" };
    if (status === rpc.Api.GetTransactionStatus.NOT_FOUND) return { ok:false, error:"Unknown transaction" };
    if (status === rpc.Api.GetTransactionStatus.FAILED) return { ok:false, error:"Failed transaction" };
    if (status !== rpc.Api.GetTransactionStatus.SUCCESS) return { ok:false, error:"Pending transaction" };
    return { ok:true };
  }
  function parseInvoke(tx) {
    const env = tx.envelope || (tx.envelopeXdr ? xdr.TransactionEnvelope.fromXDR(tx.envelopeXdr, 'base64') : null);
    const op = env?.v1?.().tx?.().operations?.()?.[0] || env?.operations?.()?.[0];
    const hostFn = op?.body?.().invokeHostFunctionOp?.().hostFunction?.();
    const invoke = hostFn?.invokeContract?.();
    const fnName = invoke?.functionName?.().toString();
    const invokedContract = Address.fromScAddress(invoke.contractAddress()).toString();
    const invokeArgs = invoke?.args?.() || [];
    return { fnName, invokedContract, invokeArgs };
  }

  return async function verifyOrderOnChain(input) {
    const { network, contractId, jobId, txHash, clientWallet, freelancerWallet, priceStroops, milestoneAmounts, arbitrator, token, assignmentTxHash } = input || {};
    if (!txHash) return { ok:false, error:"Missing txHash" };
    if (!isAddress(clientWallet) || !isAddress(arbitrator)) return { ok:false, error:"Invalid wallet address" };
    if (freelancerWallet && !isAddress(freelancerWallet)) return { ok:false, error:"Invalid wallet address" };
    if (String(contractId) !== expected) return { ok:false, error:"Contract mismatch" };
    if (expectedNetwork && network && String(network) !== String(expectedNetwork)) return { ok:false, error:"Network mismatch" };

    const tx = await getTx(txHash);
    const st = txStatus(tx); if (!st.ok) return st;

    let ret;
    try { ret = scValToNative(tx.returnValue); } catch { return { ok:false, error:"Could not decode transaction result" }; }
    if (String(ret) !== String(jobId)) return { ok:false, error:"Job ID mismatch" };

    let parsed;
    try { parsed = parseInvoke(tx); } catch { return { ok:false, error:"Could not parse funding transaction" }; }
    if (parsed.invokedContract !== expected) return { ok:false, error:"Contract mismatch" };
    if (parsed.fnName !== "post_job") return { ok:false, error:"Funding transaction is not a post_job call" };

    // Actual ABI: post_job(client, arbiter, token, title, description, milestone_amounts) -> u32
    const [clientArg, arbiterArg, tokenArg, , , milestonesArg] = parsed.invokeArgs;
    const client = normAddr(scValToNative(clientArg));
    const arb = normAddr(scValToNative(arbiterArg));
    const tokenAddr = normAddr(scValToNative(tokenArg));
    const milestones = scValToNative(milestonesArg).map(v => BigInt(v).toString());
    const amount = milestones.reduce((a,b)=>a+BigInt(b),0n).toString();

    if (client !== String(clientWallet)) return { ok:false, error:"Client wallet mismatch" };
    if (arb !== String(arbitrator)) return { ok:false, error:"Arbitrator mismatch" };
    const expectedTok = expectedToken || token;
    if (!expectedTok) return { ok:false, error:"Token configuration missing" };
    if (tokenAddr !== String(expectedTok)) return { ok:false, error:"Token mismatch" };
    if (JSON.stringify(milestones) !== JSON.stringify((milestoneAmounts||[]).map(String))) return { ok:false, error:"Milestone amounts mismatch" };
    if (String(amount) !== String(priceStroops)) return { ok:false, error:"Incorrect escrow amount" };

    let assignment = { verified: false, status: "unassigned_or_not_verified" };
    if (assignmentTxHash) {
      if (!freelancerWallet) return { ok:false, error:"Freelancer wallet required for assignment verification" };
      const atx = await getTx(assignmentTxHash);
      const ast = txStatus(atx); if (!ast.ok) return { ok:false, error:`Assignment ${ast.error.toLowerCase()}` };
      let aparsed;
      try { aparsed = parseInvoke(atx); } catch { return { ok:false, error:"Could not parse assignment transaction" }; }
      if (aparsed.invokedContract !== expected) return { ok:false, error:"Contract mismatch" };
      if (aparsed.fnName !== "assign_freelancer") return { ok:false, error:"Assignment transaction is not assign_freelancer" };
      // assign_freelancer(client, job_id, freelancer)
      const [aClientArg, aJobIdArg, aFreelancerArg] = aparsed.invokeArgs;
      const aClient = normAddr(scValToNative(aClientArg));
      const aJobId = String(scValToNative(aJobIdArg));
      const aFreelancer = normAddr(scValToNative(aFreelancerArg));
      if (aClient !== String(clientWallet)) return { ok:false, error:"Assignment client mismatch" };
      if (aJobId !== String(jobId)) return { ok:false, error:"Assignment job ID mismatch" };
      if (aFreelancer !== String(freelancerWallet)) return { ok:false, error:"Wrong freelancer assignment" };
      assignment = { verified: true, status: "assigned", txHash: String(assignmentTxHash), freelancer: aFreelancer };
    } else {
      // funded-but-unassigned is legitimate
      assignment = { verified: false, status: "funded_unassigned" };
    }

    return { ok:true, verified:{ jobId:String(ret), txHash:String(txHash), client, freelancer: freelancerWallet ? String(freelancerWallet) : null, arbitrator:arb, token:tokenAddr, amount, milestones, contractId:parsed.invokedContract, network: expectedNetwork || network || null, status:"SUCCESS", assignment } };
  };
}
