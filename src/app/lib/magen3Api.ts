import type {
  AgentGatewayResponse,
  ExecutionProofResult,
  GatewayHealth,
  GatewaySpec,
  Magen3Agent,
  Magen3Bootstrap,
  Magen3Policy,
} from "../types";
import { cleanBaseUrl } from "./format";

export class Magen3ApiError extends Error {
  status: number;
  details: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = "Magen3ApiError";
    this.status = status;
    this.details = details;
  }
}

async function request<T>(baseUrl: string, path: string, init: RequestInit = {}): Promise<T> {
  const cleanedBase = cleanBaseUrl(baseUrl);
  if (!cleanedBase) {
    throw new Magen3ApiError("Enter a Magen3 backend API base URL first.", 0);
  }

  const url = `${cleanedBase}${path}`;
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type") && init.body) headers.set("Content-Type", "application/json");

  let response: Response;
  try {
    response = await fetch(url, { ...init, headers });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "network request failed";
    throw new Magen3ApiError(
      `Cannot reach Magen3 backend at ${cleanedBase}. Check the URL, Railway status, and CORS settings. Details: ${reason}`,
      0,
    );
  }

  const text = await response.text();
  const payload = text ? safeJson(text) : {};

  if (!response.ok) {
    const message = typeof payload?.error === "string" ? payload.error : `Magen3 API request failed with HTTP ${response.status}`;
    throw new Magen3ApiError(message, response.status, payload?.details ?? payload);
  }

  return payload as T;
}

function safeJson(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

function authHeaders(apiKey: string) {
  const key = apiKey.trim();
  if (!key) return undefined;
  return {
    "x-magen3-agent-key": key,
    Authorization: `Bearer ${key}`,
  };
}

export const magen3Api = {
  cleanBaseUrl,

  health(baseUrl: string) {
    return request<GatewayHealth>(baseUrl, "/api/health");
  },

  spec(baseUrl: string) {
    return request<GatewaySpec>(baseUrl, "/api/agent-gateway/spec");
  },

  bootstrap(baseUrl: string, walletAddress: string) {
    const query = walletAddress ? `?walletAddress=${encodeURIComponent(walletAddress)}` : "";
    return request<Magen3Bootstrap>(baseUrl, `/api/bootstrap${query}`);
  },

  connectWalletSession(baseUrl: string, walletAddress: string) {
    return request<{ connected: boolean; network: string }>(baseUrl, "/api/wallet/session", {
      method: "POST",
      body: JSON.stringify({ walletAddress }),
    });
  },

  createAgent(baseUrl: string, walletAddress: string) {
    return request<Magen3Agent>(baseUrl, "/api/agents", {
      method: "POST",
      body: JSON.stringify({
        name: "YieldBot AI",
        type: "Autonomous Treasury Agent",
        purpose: "Independent treasury/yield agent connected to Magen3 as an external Safety Gateway integration.",
        permissionLevel: "Limited Execution",
        ownerWalletAddress: walletAddress,
        walletAddress,
      }),
    });
  },

  createYieldBotPolicy(baseUrl: string, agentId: string, walletAddress: string) {
    return request<{ policy: Magen3Policy; auditLog?: unknown; agents?: Magen3Agent[] }>(baseUrl, "/api/policies", {
      method: "POST",
      body: JSON.stringify({
        name: "YieldBot Demo Treasury Policy",
        agentId,
        walletAddress,
        maxTransaction: 50,
        dailyLimit: 200,
        approvalThreshold: 100,
        trustedContracts: ["trusted-validator-demo"],
        blockedActions: ["Swap"],
        riskMode: "Balanced",
      }),
    });
  },

  submitIntent(baseUrl: string, intent: Record<string, unknown>, apiKey: string) {
    return request<AgentGatewayResponse>(baseUrl, "/api/agent-gateway/intents", {
      method: "POST",
      headers: authHeaders(apiKey),
      body: JSON.stringify(intent),
    });
  },

  sendSignedCasperDeploy(baseUrl: string, signedDeploy: unknown) {
    return request<{ ok: boolean; deployHash: string; casper: Record<string, unknown>; raw?: unknown }>(
      baseUrl,
      "/api/casper/send-deploy",
      {
        method: "POST",
        body: JSON.stringify({ signedDeploy }),
      },
    );
  },

  confirmExecutionDeploy(baseUrl: string, auditLogId: string, deployHash: string, signedBy: string, note: string) {
    return request<ExecutionProofResult>(baseUrl, `/api/audit-logs/${encodeURIComponent(auditLogId)}/execution-confirm`, {
      method: "POST",
      body: JSON.stringify({ deployHash, signedBy, note }),
    });
  },
};
