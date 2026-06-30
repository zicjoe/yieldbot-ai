import type {
  AgentGatewayResponse,
  ExecutionProofResult,
  GatewayHealth,
  GatewaySpec,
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
  const url = `${cleanBaseUrl(baseUrl)}${path}`;
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type") && init.body) headers.set("Content-Type", "application/json");

  const response = await fetch(url, { ...init, headers });
  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    const message = typeof payload?.error === "string" ? payload.error : `Magen3 API request failed with HTTP ${response.status}`;
    throw new Magen3ApiError(message, response.status, payload?.details);
  }

  return payload as T;
}

function authHeaders(apiKey: string) {
  return apiKey.trim() ? { "x-magen3-agent-key": apiKey.trim() } : undefined;
}

export const magen3Api = {
  health(baseUrl: string) {
    return request<GatewayHealth>(baseUrl, "/api/health");
  },

  spec(baseUrl: string) {
    return request<GatewaySpec>(baseUrl, "/api/agent-gateway/spec");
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
