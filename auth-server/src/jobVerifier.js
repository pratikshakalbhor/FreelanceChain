import { rpc, xdr, scValToNative, Address, Contract, TransactionBuilder, Account } from "@stellar/stellar-sdk";

export async function readJobOnChain({ rpcUrl, networkPassphrase, contractId, jobId }) {
  if (!rpcUrl || !networkPassphrase || !contractId) {
    throw new Error("Trusted on-chain job verification is not configured.");
  }
  const server = new rpc.Server(rpcUrl);
  // simulate get_job(job_id) from a dummy source account
  const source = new Account("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF", "0");
  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(source, { fee: "100", networkPassphrase })
    .addOperation(contract.call("get_job", xdr.ScVal.scvU32(Number(jobId))))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    const err = JSON.stringify(sim.error || sim);
    if (err.includes("NotFound") || err.includes("#1") || err.includes("Error(Contract, #1)")) return null;
    throw new Error("On-chain job lookup failed");
  }
  const retval = sim.result?.retval;
  if (!retval) return null;
  const native = scValToNative(retval);
  // native is a map/object with job fields
  const status = native?.status;
  const statusKey = typeof status === "string" ? status : (status && typeof status === "object" ? Object.keys(status)[0] : String(status));
  const toStr = (v) => v === null || v === undefined ? "" : String(v);
  const toNum = (v) => Number(v);
  const milestones = Array.isArray(native?.milestones) ? native.milestones.map((m) => ({
    amount: toStr(m.amount),
    released: !!m.released,
    submitted: !!m.submitted,
    work_url: toStr(m.work_url ?? m.workUrl ?? ""),
  })) : [];
  const prev = native?.previous_status ?? native?.previousStatus;
  const prevKey = typeof prev === "string" ? prev : (prev && typeof prev === "object" ? Object.keys(prev)[0] : String(prev || ""));
  return {
    id: toNum(native?.id),
    client: toStr(native?.client),
    freelancer: toStr(native?.freelancer),
    arbiter: toStr(native?.arbiter),
    token: toStr(native?.token),
    total_amount: toStr(native?.total_amount ?? native?.totalAmount),
    released_amount: toStr(native?.released_amount ?? native?.releasedAmount),
    refunded_amount: toStr(native?.refunded_amount ?? native?.refundedAmount),
    status: statusKey,
    previous_status: prevKey,
    dispute_raised_at: Number(native?.dispute_raised_at ?? native?.disputeRaisedAt ?? 0),
    title: toStr(native?.title),
    description: toStr(native?.description),
    disputed_milestone: Number(native?.disputed_milestone ?? native?.disputedMilestone ?? 0),
    milestones,
  };
}
