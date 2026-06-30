import CasperSdk from "casper-js-sdk";
import type { AgentGatewayResponse, AuditLog, CasperPayload } from "../types";
import { getCasperWalletProvider } from "./casperWallet";

type SignApprovedExecutionOptions = {
  gatewayResponse: AgentGatewayResponse;
  walletAddress: string;
};

function normalizeRpcUrl(value?: string) {
  const rpcUrl = (value || "https://node.testnet.casper.network/rpc").trim();
  return rpcUrl.endsWith("/rpc") ? rpcUrl : `${rpcUrl.replace(/\/$/, "")}/rpc`;
}

function runtimeString(runtimeArgs: Record<string, unknown> | undefined, key: string, fallback: string) {
  const value = runtimeArgs?.[key];
  return value === undefined || value === null ? fallback : String(value);
}

function runtimeNumber(runtimeArgs: Record<string, unknown> | undefined, key: string, fallback: number) {
  const value = Number(runtimeArgs?.[key] ?? fallback);
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : fallback;
}

function makeClientSideHash(value: unknown) {
  const input = JSON.stringify(value);
  let hash = 0;
  for (let i = 0; i < input.length; i += 1) {
    hash = (hash << 5) - hash + input.charCodeAt(i);
    hash |= 0;
  }
  const hex = Math.abs(hash).toString(16).padStart(8, "0");
  return `0xexecution${hex}`;
}

function contractHashFromPayload(casperPayload?: CasperPayload) {
  return casperPayload?.casper?.contractHash || import.meta.env.VITE_MAGEN3_CONTRACT_HASH || "";
}

function assertAllowedForExecution(response: AgentGatewayResponse) {
  if (!response.executionApproved || response.result.decision !== "Allowed") {
    throw new Error("Only Magen3-approved actions can request Casper Wallet signing.");
  }
}

function executionRuntimeArgs(auditLog: AuditLog, casperPayload: CasperPayload | undefined, walletAddress: string) {
  const runtimeArgs = casperPayload?.runtimeArgs;
  const executionId = `${auditLog.id}-EXEC`;
  const executionPayloadHash = makeClientSideHash({
    auditLogId: auditLog.id,
    executionId,
    signer: walletAddress,
    action: auditLog.action,
    amount: auditLog.amount,
    target: auditLog.target,
    sourcePayloadHash: casperPayload?.payloadHash,
  });

  return {
    executionId,
    executionPayloadHash,
    args: {
      decision_id: runtimeString(runtimeArgs, "decision_id", executionId),
      wallet_address: walletAddress,
      agent_id: runtimeString(runtimeArgs, "agent_id", auditLog.agentId),
      shield: runtimeString(runtimeArgs, "shield", auditLog.shield || "Agent Shield"),
      action_type: runtimeString(runtimeArgs, "action_type", auditLog.action),
      decision: runtimeString(runtimeArgs, "decision", auditLog.decision),
      risk: runtimeString(runtimeArgs, "risk", auditLog.risk),
      risk_score: runtimeNumber(runtimeArgs, "risk_score", auditLog.riskScore || 0),
      amount: runtimeString(runtimeArgs, "amount", String(auditLog.amount || 0)),
      target: runtimeString(runtimeArgs, "target", auditLog.target || "approved-execution"),
      policy_used: runtimeString(runtimeArgs, "policy_used", auditLog.policyUsed || "Magen3 Policy"),
      reason_hash: runtimeString(runtimeArgs, "reason_hash", makeClientSideHash({ reason: auditLog.reason, auditLogId: auditLog.id })),
      payload_hash: runtimeString(runtimeArgs, "payload_hash", executionPayloadHash),
    },
  };
}

export async function signApprovedExecutionProof({ gatewayResponse, walletAddress }: SignApprovedExecutionOptions) {
  assertAllowedForExecution(gatewayResponse);

  const provider = getCasperWalletProvider();
  if (typeof provider.sign !== "function") {
    throw new Error("Casper Wallet is connected, but this wallet/provider does not expose deploy signing. Update Casper Wallet or use the advanced manual fallback.");
  }

  const auditLog = gatewayResponse.auditLog;
  const casperPayload = gatewayResponse.casperPayload;
  const contractHash = contractHashFromPayload(casperPayload);

  if (!contractHash || !String(contractHash).startsWith("hash-")) {
    throw new Error("Magen3 contract hash is missing. Set MAGEN3_CONTRACT_HASH on the Magen3 backend so the gateway returns it in casperPayload.");
  }

  const rpcUrl = normalizeRpcUrl(casperPayload?.casper?.rpcUrl || import.meta.env.VITE_CASPER_RPC_URL);
  const chainName = casperPayload?.casper?.chainName || "casper-test";
  const {
    CasperClient,
    Contracts,
    RuntimeArgs,
    CLValueBuilder,
    CLPublicKey,
    DeployUtil,
  } = CasperSdk as typeof CasperSdk & Record<string, any>;

  const prepared = executionRuntimeArgs(auditLog, casperPayload, walletAddress);
  const casperClient = new CasperClient(rpcUrl);
  const contract = new Contracts.Contract(casperClient);
  contract.setContractHash(contractHash);

  const deployRuntimeArgs = RuntimeArgs.fromMap({
    decision_id: CLValueBuilder.string(prepared.args.decision_id),
    wallet_address: CLValueBuilder.string(prepared.args.wallet_address),
    agent_id: CLValueBuilder.string(prepared.args.agent_id),
    shield: CLValueBuilder.string(prepared.args.shield),
    action_type: CLValueBuilder.string(prepared.args.action_type),
    decision: CLValueBuilder.string(prepared.args.decision),
    risk: CLValueBuilder.string(prepared.args.risk),
    risk_score: CLValueBuilder.u32(prepared.args.risk_score),
    amount: CLValueBuilder.string(prepared.args.amount),
    target: CLValueBuilder.string(prepared.args.target),
    policy_used: CLValueBuilder.string(prepared.args.policy_used),
    reason_hash: CLValueBuilder.string(prepared.args.reason_hash),
    payload_hash: CLValueBuilder.string(prepared.args.payload_hash),
  });

  const deploy = contract.callEntrypoint(
    "record_decision",
    deployRuntimeArgs,
    CLPublicKey.fromHex(walletAddress),
    chainName,
    "5000000000",
  );

  const deployJson = DeployUtil.deployToJson(deploy);
  const signedDeploy = await provider.sign(JSON.stringify(deployJson), walletAddress);

  return {
    signedDeploy,
    deployJson,
    executionId: prepared.executionId,
    rpcUrl,
    chainName,
    contractHash,
  };
}
