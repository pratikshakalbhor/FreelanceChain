import * as StellarSdk from "@stellar/stellar-sdk";

const { scValToNative, xdr } = StellarSdk;

function readReturnValue(getTxResponse) {
  if (!getTxResponse) return null;
  if (getTxResponse.returnValue) return getTxResponse.returnValue;
  // Some SDK shapes expose retval nested differently.
  if (getTxResponse.result?.retval) return getTxResponse.result?.retval;
  try {
    const meta = getTxResponse.resultMetaXdr || getTxResponse.resultMeta;
    if (!meta) return null;
    const metaObj = typeof meta === "string" ? xdr.TransactionMeta.fromXDR(meta, "base64") : meta;
    // Soroban tx meta v3/v4 shape: sorobanMeta().returnValue()
    if (typeof metaObj?.sorobanMeta === "function") {
      const sm = metaObj.sorobanMeta();
      if (sm && typeof sm.returnValue === "function") return sm.returnValue();
    }
    // Fallback: v3 direct
    if (typeof metaObj?.v3 === "function") {
      const v3 = metaObj.v3();
      const sm = v3?.sorobanMeta?.();
      if (sm && typeof sm.returnValue === "function") return sm.returnValue();
    }
  } catch {
    return null;
  }
  return null;
}

function extractInvokeContractCalls(getTxResponse) {
  const calls = [];
  try {
    const envelope = getTxResponse.envelopeXdr || getTxResponse.envelope;
    if (!envelope) return calls;
    const tx = typeof envelope === "string" ? xdr.TransactionEnvelope.fromXDR(envelope, "base64") : envelope;
    const ops = tx?.v1?.()?.tx?.()?.operations?.() || [];
    for (const op of ops) {
      const body = op?.body?.();
      if (body?.switch?.().name !== "invokeHostFunction") continue;
      const ihf = body.invokeHostFunctionOp?.();
      const hostFn = ihf?.hostFunction?.();
      if (hostFn?.switch?.().name !== "hostFunctionTypeInvokeContract") continue;
      const invoke = hostFn.invokeContract?.();
      const contract = StellarSdk.Address.fromScAddress(invoke.contractAddress()).toString();
      const fn = invoke.functionName().toString();
      const args = (invoke.args() || []).map((a) => {
        try { return scValToNative(a); } catch { return null; }
      });
      calls.push({ contract, fn, args });
    }
  } catch {
    // no envelope available - caller may still rely on validated return value + pending record binding
  }
  return calls;
}

/**
 * Reliably extract post_job job ID from a confirmed Soroban getTransaction response.
 * Returns integer jobId or null when it cannot be proven.
 * Never guesses.
 */
export function extractPostJobJobId(getTxResponse, { expectedContractId, expectedWallet, expectedNetwork, network, expectedNetworkPassphrase, networkPassphrase } = {}) {
  if (!getTxResponse || getTxResponse.status !== "SUCCESS") return null;

  // Fail closed: require verified evidence of expected post_job invocation and network context.
  if (!expectedContractId || !expectedWallet || !expectedNetwork) return null;
  if (network && network !== expectedNetwork) return null;
  if (!expectedNetworkPassphrase || !networkPassphrase) return null;
  if (networkPassphrase !== expectedNetworkPassphrase) return null;
  const calls = extractInvokeContractCalls(getTxResponse);
  if (!calls.length) {
    // Missing/unparseable envelope means we cannot prove contract/function/client. Do not guess.
    return null;
  }
  const match = calls.find((c) => {
    if (c.fn !== "post_job") return false;
    if (c.contract !== expectedContractId) return false;
    if (String(c.args?.[0]) !== String(expectedWallet)) return false;
    return true;
  });
  if (!match) return null;

  const rv = readReturnValue(getTxResponse);
  if (!rv) return null;
  try {
    const native = scValToNative(rv);
    if (native === null || native === undefined || native === "") return null;
    const n = Number(native);
    if (!Number.isInteger(n) || n < 0) return null;
    return n;
  } catch {
    return null;
  }
}
