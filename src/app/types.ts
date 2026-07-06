export type FlowStage =
  | "idle"
  | "prepared"
  | "checking"
  | "allowed"
  | "blocked"
  | "review"
  | "executing"
  | "executed"
  | "error";

export type Decision = "Allowed" | "Blocked" | "Review Required";
export type Risk = "Low" | "Medium" | "High" | "Critical";
export type ExecutionStatus =
  | "not_started"
  | "prepared"
  | "checking_gateway"
  | "approved_pending_signature"
  | "blocked_not_submitted"
  | "review_required_not_submitted"
  | "signing"
  | "submitting"
  | "executed"
  | "failed";

export type PreparedAction = {
  id: string;
  rawTask: string;
  summary: string;
  actionType: string;
  amount: number;
  asset: string;
  target: string;
  targetType: string;
  localRiskHint: "low" | "medium" | "high";
  executionPlan: string[];
  reason: string;
};

export type SuggestedTask = {
  id: string;
  task: string;
  hint: string;
};

export type ChatMessage = {
  id: string;
  role: "agent" | "user";
  text: string;
  ts: string;
};

export type GatewayHealth = {
  ok?: boolean;
  service?: string;
  network?: string;
  version?: string;
  storage?: string;
  timestamp?: string;
  casper?: {
    network?: string;
    chainName?: string;
    rpcUrl?: string;
    contractHash?: string;
    recordingMode?: string;
    contractConfigured?: boolean;
  };
};

export type GatewaySpec = {
  ok?: boolean;
  name?: string;
  authRequired?: boolean;
  endpoint?: string;
  requestShape?: Record<string, unknown>;
  responseShape?: Record<string, unknown>;
};

export type DecisionResult = {
  decision: Decision;
  risk: Risk;
  riskScore: number;
  policyChecksPassed: string[];
  policyChecksFailed: string[];
  reason: string;
  recommendedAction: string;
};

export type AuditLog = {
  id: string;
  timestamp: string;
  shield?: string;
  agentId: string;
  agentName?: string;
  action: string;
  amount: number;
  target: string;
  targetType: string;
  decision: Decision;
  risk: Risk;
  reason: string;
  policyUsed: string;
  walletAddress: string;
  txHash?: string;
  executionStatus?: string;
  executionTxHash?: string;
  executionSignedBy?: string;
  executionNote?: string;
  executionUpdatedAt?: string;
  riskScore: number;
};

export type CasperPayload = {
  payload?: Record<string, unknown>;
  payloadHash?: string;
  casper?: {
    network?: string;
    rpcUrl?: string;
    chainName?: string;
    contractHash?: string;
    contractConfigured?: boolean;
  };
  contractEntrypoint?: string;
  runtimeArgs?: Record<string, unknown>;
};

export type AgentGatewayResponse = {
  ok: boolean;
  gatewayRequest?: {
    id: string;
    source: string;
    agentId: string;
    walletAddress: string;
    actionType: string;
    amount: number;
    asset: string;
    target: string;
    targetType: string;
    decision: Decision;
    risk: Risk;
    riskScore: number;
    status: string;
    auditLogId: string;
  };
  result: DecisionResult;
  auditLog: AuditLog;
  casperPayload?: CasperPayload;
  executionApproved: boolean;
  nextAction: string;
};

export type ExecutionProofResult = {
  auditLog: AuditLog;
  executionTxHash: string;
  confirmed: boolean;
};


export type Magen3Agent = {
  id: string;
  name: string;
  type?: string;
  purpose?: string;
  permissionLevel?: string;
  status?: string;
  ownerWalletAddress?: string;
  createdAt?: string;
};

export type Magen3Policy = {
  id: string;
  name: string;
  agentId: string;
  status?: string;
  maxTransaction?: number;
  dailyLimit?: number;
  approvalThreshold?: number;
  trustedContracts?: string[];
  blockedActions?: string[];
  riskMode?: string;
  ownerWalletAddress?: string;
};

export type Magen3Bootstrap = {
  agents?: Magen3Agent[];
  policies?: Magen3Policy[];
  auditLogs?: AuditLog[];
  dashboardStats?: Record<string, unknown>;
};

export type WalletConnection = {
  publicKey: string;
  providerName: "Casper Wallet";
};
