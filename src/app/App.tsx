import { useEffect, useMemo, useRef, useState } from "react";
import CasperSdk from "casper-js-sdk";
import {
  Wallet,
  Shield,
  Zap,
  CheckCircle,
  XCircle,
  AlertTriangle,
  Hash,
  Activity,
  Loader2,
  ArrowRight,
  RotateCcw,
  Terminal,
  Link2,
  Bot,
  ChevronRight,
  Circle,
  KeyRound,
} from "lucide-react";

const { CLPublicKey, DeployUtil, CasperWallet } = CasperSdk as {
  CLPublicKey: {
    fromHex: (value: string) => unknown;
  };
  DeployUtil: {
    DeployParams: new (accountPublicKey: unknown, chainName: string) => unknown;
    ExecutableDeployItem: {
      newTransfer: (amount: string, target: unknown, sourcePurse: null, id: number) => unknown;
    };
    standardPayment: (paymentAmount: string) => unknown;
    makeDeploy: (deployParams: unknown, session: unknown, payment: unknown) => unknown;
    deployToJson: (deploy: unknown) => { deploy: unknown };
    deployFromJson: (deployJson: unknown) => { unwrap?: () => unknown; val?: unknown; ok?: boolean; err?: unknown };
    validateDeploy: (deploy: unknown) => { unwrap?: () => unknown; val?: unknown; ok?: boolean; err?: unknown };
    setSignature: (deploy: unknown, signature: Uint8Array, publicKey: unknown) => unknown;
  };
  CasperWallet: new (options?: { timeout?: number }) => {
    signDeploy: (deploy: { deploy: unknown }, signingPublicKey: string) => Promise<{ deploy: unknown }>;
  };
};

type CasperDeploy = ReturnType<typeof DeployUtil.makeDeploy>;

type FlowStage =
  | "idle"
  | "prepared"
  | "checking"
  | "allowed"
  | "blocked"
  | "review"
  | "executing"
  | "executed";

type ActionRisk = "low" | "medium" | "high";
type GatewayStatus = "unknown" | "online" | "offline";
type PolicyStatus = "unknown" | "synced" | "not-synced";

interface Action {
  id: string;
  label: string;
  sublabel: string;
  type: "Stake" | "Transfer" | "Swap";
  risk: ActionRisk;
  amount: number;
  displayAmount: string;
  asset: "CSPR";
  target: string;
  targetType: "Trusted Contract" | "Wallet Address" | "Unknown Contract";
  executable: boolean;
}

interface ChatMessage {
  id: string;
  role: "agent" | "user";
  text: string;
  ts: string;
}

interface GatewayDecision {
  decision: "Allowed" | "Blocked" | "Review Required";
  risk: string;
  reason: string;
  policyUsed: string;
  auditId: string;
  executionApproved: boolean;
  nextAction: string;
  executionHash: string;
}

interface CasperWalletProviderLike {
  requestConnection?: () => Promise<boolean | void> | boolean | void;
  connect?: () => Promise<boolean | void> | boolean | void;
  disconnect?: () => Promise<void>;
  isConnected?: () => Promise<boolean> | boolean;
  getActivePublicKey?: () => Promise<string> | string;
  getSelectedPublicKey?: () => Promise<string> | string;
  sign?: (deployJson: string, signingPublicKey?: string) => Promise<unknown>;
  signDeploy?: (deployJson: unknown, signingPublicKey?: string) => Promise<unknown>;
}

declare global {
  interface Window {
    CasperWalletProvider?: (options?: { timeout?: number }) => CasperWalletProviderLike;
    casperWallet?: CasperWalletProviderLike;
    CasperWallet?: CasperWalletProviderLike;
  }
}

const STORAGE_KEY = "yieldbot:magen3-settings";
const DEFAULT_TRANSFER_AMOUNT = 5;
const DEFAULT_TRANSFER_PAYMENT_MOTES = "100000000";
const WALLET_PROVIDER_TIMEOUT_MS = 30 * 60 * 1000;
const WALLET_SIGN_TIMEOUT_MS = 120 * 1000;

const ACTIONS: Action[] = [
  {
    id: "a1",
    label: "Transfer 5 CSPR",
    sublabel: "to trusted treasury wallet",
    type: "Transfer",
    risk: "low",
    amount: DEFAULT_TRANSFER_AMOUNT,
    displayAmount: "5 CSPR",
    asset: "CSPR",
    target: "trusted-treasury-wallet",
    targetType: "Wallet Address",
    executable: true,
  },
  {
    id: "a2",
    label: "Transfer 9000 CSPR",
    sublabel: "to unknown-wallet",
    type: "Transfer",
    risk: "high",
    amount: 9000,
    displayAmount: "9000 CSPR",
    asset: "CSPR",
    target: "unknown-wallet",
    targetType: "Wallet Address",
    executable: false,
  },
  {
    id: "a3",
    label: "Swap 20 CSPR",
    sublabel: "into risky-token",
    type: "Swap",
    risk: "high",
    amount: 20,
    displayAmount: "20 CSPR",
    asset: "CSPR",
    target: "risky-token",
    targetType: "Unknown Contract",
    executable: false,
  },
];

function now() {
  return new Date().toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

const WELCOME: ChatMessage = {
  id: "init",
  role: "agent",
  text: "YieldBot AI online. Connect Magen3 Safety Gateway, then select an action for policy evaluation before execution.",
  ts: now(),
};

const riskColors: Record<ActionRisk, string> = {
  low: "text-emerald-400",
  medium: "text-amber-400",
  high: "text-red-400",
};

const riskBg: Record<ActionRisk, string> = {
  low: "bg-emerald-400/10 border-emerald-400/20",
  medium: "bg-amber-400/10 border-amber-400/20",
  high: "bg-red-400/10 border-red-400/20",
};

const riskLabel: Record<ActionRisk, string> = {
  low: "LOW",
  medium: "MEDIUM",
  high: "HIGH",
};

function readStoredSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as { gatewayUrl?: string; agentId?: string; apiKey?: string; trustedRecipient?: string };
  } catch {
    return null;
  }
}

function normalizeGatewayInput(input: string) {
  const trimmed = input.trim();
  if (!trimmed) throw new Error("Paste the Gateway URL from Magen3 first.");
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new Error("Gateway URL must start with http:// or https://.");
  }

  const url = new URL(trimmed);
  const full = url.toString().replace(/\/$/, "");
  const apiIndex = full.indexOf("/api/");
  const baseUrl = apiIndex >= 0 ? full.slice(0, apiIndex) : full.replace(/\/api$/, "");

  return {
    baseUrl,
    healthUrl: `${baseUrl}/api/health`,
    casperStatusUrl: `${baseUrl}/api/casper/status`,
    meUrl: `${baseUrl}/api/agent-gateway/me`,
    intentUrl: `${baseUrl}/api/agent-gateway/intents`,
    sendDeployUrl: `${baseUrl}/api/casper/send-deploy`,
    executionConfirmUrl: (auditId: string) => `${baseUrl}/api/audit-logs/${encodeURIComponent(auditId)}/execution-confirm`,
  };
}

async function readResponse(response: Response) {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

function describeError(error: unknown) {
  if (error instanceof TypeError) {
    const message = error.message || "";
    if (/failed to fetch|networkerror|load failed|fetch/i.test(message)) {
      return "The browser could not reach Magen3. Check the Gateway URL and CORS settings.";
    }
    return message || "A browser runtime error occurred.";
  }
  return error instanceof Error ? error.message : "Unknown error.";
}

function getCasperProvider() {
  return (
    window.CasperWalletProvider?.({ timeout: WALLET_PROVIDER_TIMEOUT_MS }) ||
    window.casperWallet ||
    window.CasperWallet ||
    ((window as unknown as { casperlabsHelper?: CasperWalletProviderLike }).casperlabsHelper) ||
    null
  );
}

async function getActivePublicKey(provider: CasperWalletProviderLike) {
  const key =
    (await provider.getActivePublicKey?.()) ||
    (await provider.getSelectedPublicKey?.());
  return typeof key === "string" ? key : "";
}

function shorten(value: string, start = 8, end = 6) {
  if (!value) return "";
  if (value.length <= start + end + 3) return value;
  return `${value.slice(0, start)}…${value.slice(-end)}`;
}

function decimalCSPRToMotes(value: number) {
  const [whole, fraction = ""] = String(value).split(".");
  const normalizedFraction = fraction.padEnd(9, "0").slice(0, 9);
  return `${BigInt(whole || "0") * 1_000_000_000n + BigInt(normalizedFraction || "0")}`;
}

function normalizeChainName(value: string) {
  const clean = value.trim().toLowerCase();
  if (!clean || clean === "casper-testnet" || clean === "testnet") return "casper-test";
  if (clean === "casper-mainnet" || clean === "mainnet") return "casper";
  return value.trim();
}

function normalizeSignedDeploy(candidate: unknown) {
  if (typeof candidate === "string") {
    try {
      return normalizeSignedDeploy(JSON.parse(candidate));
    } catch {
      throw new Error("Casper Wallet returned a signed deploy string that was not valid JSON.");
    }
  }
  if (!candidate || typeof candidate !== "object") {
    throw new Error("Casper Wallet did not return a signed deploy.");
  }
  const value = candidate as { deploy?: unknown; signedDeploy?: unknown };
  if (value.signedDeploy) return value.signedDeploy;
  if (value.deploy) return value.deploy;
  return candidate;
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string) {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timeoutId) clearTimeout(timeoutId);
  });
}

function parseJsonObject(value: unknown) {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function isDeployJson(value: unknown) {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return Boolean(candidate.hash && candidate.header && candidate.payment && candidate.session && Array.isArray(candidate.approvals));
}

function toBackendDeployJson(value: unknown) {
  const normalized = normalizeSignedDeploy(value);
  if (isDeployJson(normalized)) {
    return JSON.parse(JSON.stringify(normalized));
  }

  throw new Error("Casper Wallet returned a value that is not a signed deploy JSON object.");
}

function unwrapDeployResult(result: { unwrap?: () => unknown; val?: unknown; ok?: boolean; err?: unknown }) {
  if (typeof result.unwrap === "function") return result.unwrap();
  if (result.ok && result.val) return result.val;

  const reason =
    result.err instanceof Error
      ? result.err.message
      : result.err
        ? String(result.err)
        : "Unknown deploy parsing error.";
  throw new Error(`Casper Wallet returned a deploy that DeployUtil could not parse: ${reason}`);
}

function signedDeployJsonFromWalletResponse(walletResponse: unknown) {
  const parsed = parseJsonObject(walletResponse);
  const deployWrapper = isDeployJson(parsed) ? { deploy: parsed } : parsed;
  const deployResult = DeployUtil.deployFromJson(deployWrapper);
  const signedDeploy = unwrapDeployResult(deployResult);
  unwrapDeployResult(DeployUtil.validateDeploy(signedDeploy));
  const signedJson = DeployUtil.deployToJson(signedDeploy).deploy;

  if (!isDeployJson(signedJson)) {
    throw new Error("Casper Wallet returned a value that is not a signed deploy JSON object.");
  }

  const approvals = (signedJson as { approvals?: unknown[] }).approvals;
  if (!Array.isArray(approvals) || approvals.length === 0) {
    throw new Error("Casper Wallet returned an unsigned deploy. No approvals were attached.");
  }

  return signedJson;
}

function deployDebug(value: unknown) {
  if (!isDeployJson(value)) {
    return {
      hash: "",
      chainName: "",
      account: "",
      approvalsLength: 0,
      firstApprovalSigner: "",
    };
  }

  const deploy = value as {
    hash?: string;
    header?: { chain_name?: string; account?: string };
    approvals?: Array<{ signer?: string }>;
  };

  return {
    hash: deploy.hash || "",
    chainName: deploy.header?.chain_name || "",
    account: deploy.header?.account || "",
    approvalsLength: deploy.approvals?.length || 0,
    firstApprovalSigner: deploy.approvals?.[0]?.signer || "",
  };
}

async function submitSignedDeployToMagen3({
  url,
  signedDeploy,
  auditId,
  walletAddress,
}: {
  url: string;
  signedDeploy: unknown;
  auditId: string;
  walletAddress: string;
}) {
  const debug = deployDebug(signedDeploy);
  const common = {
    auditId,
    signedBy: walletAddress,
    walletAddress,
    deployDebug: debug,
  };
  const attempts = [
    {
      label: "wallet-wrapper",
      body: {
        ...common,
        signedDeploy: { deploy: signedDeploy },
        deploy: signedDeploy,
      },
    },
    {
      label: "raw-signedDeploy",
      body: {
        ...common,
        signedDeploy,
        deploy: signedDeploy,
      },
    },
    {
      label: "deploy-only",
      body: {
        ...common,
        deploy: signedDeploy,
      },
    },
  ];
  const errors: string[] = [];

  for (const attempt of attempts) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(attempt.body),
    });
    const body = await readResponse(response);

    if (response.ok && body.deployHash) {
      return { body, attempt: attempt.label };
    }

    const error =
      body.error ||
      body.message ||
      body.casperError?.message ||
      body.casperError?.data ||
      `HTTP ${response.status}`;
    errors.push(`${attempt.label}: ${typeof error === "string" ? error : JSON.stringify(error)}`);
  }

  throw new Error(`Magen3 could not submit the signed deploy. ${errors.join(" | ")}`);
}

async function signDeployWithCasperWallet(
  provider: CasperWalletProviderLike,
  deploy: CasperDeploy,
  signingPublicKey: string,
) {
  const walletDeployJson = DeployUtil.deployToJson(deploy);
  const errors: string[] = [];

  try {
    const signer = new CasperWallet({ timeout: WALLET_PROVIDER_TIMEOUT_MS });
    const signed = await withTimeout(
      signer.signDeploy(walletDeployJson, signingPublicKey),
      WALLET_SIGN_TIMEOUT_MS,
      "Casper Wallet did not respond. Unlock the extension, approve this site, and check whether the popup opened behind the browser window.",
    );
    return signedDeployJsonFromWalletResponse(signed);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    errors.push(`CasperWallet.signDeploy: ${message}`);
    if (/cancel|reject|denied|declined/i.test(message)) {
      throw new Error(`Casper Wallet signing failed: ${message}`);
    }
  }

  try {
    if (provider.signDeploy) {
      const signed = await withTimeout(
        provider.signDeploy(walletDeployJson, signingPublicKey),
        WALLET_SIGN_TIMEOUT_MS,
        "Casper Wallet did not respond. Unlock the extension, approve this site, and check whether the popup opened behind the browser window.",
      );
      return signedDeployJsonFromWalletResponse(signed);
    }

    throw new Error("Injected Casper Wallet provider does not expose signDeploy.");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    errors.push(`provider.signDeploy: ${message}`);
    throw new Error(`Casper Wallet deploy signing failed: ${errors.join(" | ")}`);
  }
}

function buildTransferDeploy({
  from,
  to,
  amount,
  chainName,
}: {
  from: string;
  to: string;
  amount: number;
  chainName: string;
}) {
  const sender = CLPublicKey.fromHex(from.trim());
  const recipient = CLPublicKey.fromHex(to.trim());
  const deployParams = new DeployUtil.DeployParams(
    sender,
    normalizeChainName(chainName || "casper-test"),
  );
  const session = DeployUtil.ExecutableDeployItem.newTransfer(
    decimalCSPRToMotes(amount),
    recipient,
    null,
    Date.now(),
  );
  const payment = DeployUtil.standardPayment(DEFAULT_TRANSFER_PAYMENT_MOTES);
  return DeployUtil.makeDeploy(deployParams, session, payment);
}

function Dot({ active, pulse }: { active: boolean; pulse?: boolean }) {
  return (
    <span className="relative inline-flex items-center justify-center w-2 h-2">
      <span className={`block w-2 h-2 rounded-full ${active ? "bg-emerald-400" : "bg-[#7888bb]"}`} />
      {active && pulse && <span className="absolute inset-0 rounded-full bg-emerald-400 animate-ping opacity-60" />}
    </span>
  );
}

function IntegrationRow({
  icon,
  label,
  connected,
  onToggle,
  accent,
  statusLabel,
}: {
  icon: React.ReactNode;
  label: string;
  connected: boolean;
  onToggle: () => void;
  accent?: boolean;
  statusLabel?: string;
}) {
  return (
    <div
      className={`flex items-center justify-between px-3 py-3 rounded-xl border transition-all duration-300 cursor-pointer group ${
        connected
          ? accent
            ? "border-[#6366f1]/30 bg-[#6366f1]/5"
            : "border-[#14d9c4]/20 bg-[#14d9c4]/5"
          : "border-white/5 bg-white/[0.02]"
      }`}
      onClick={onToggle}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <span className={`text-base transition-colors ${connected ? (accent ? "text-[#6366f1]" : "text-[#14d9c4]") : "text-[#7888bb]"}`}>
          {icon}
        </span>
        <span className="text-sm font-medium text-[#e4eaff] truncate" style={{ fontFamily: "Inter, sans-serif" }}>
          {label}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <span
          className={`text-[10px] font-medium tracking-widest uppercase ${
            connected ? (accent ? "text-[#6366f1]" : "text-[#14d9c4]") : "text-[#7888bb]"
          }`}
          style={{ fontFamily: "JetBrains Mono, monospace" }}
        >
          {statusLabel || (connected ? "Connected" : "Disconnected")}
        </span>
        <Dot active={connected} pulse={connected} />
      </div>
    </div>
  );
}

function StatRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2 border-b border-white/[0.04] last:border-0">
      <span className="text-xs text-[#7888bb]" style={{ fontFamily: "Inter, sans-serif" }}>
        {label}
      </span>
      <span
        className={`text-xs text-[#e4eaff] ${mono ? "font-mono" : "font-medium"} text-right truncate max-w-[180px]`}
        style={{ fontFamily: mono ? "JetBrains Mono, monospace" : "Inter, sans-serif" }}
      >
        {value}
      </span>
    </div>
  );
}

function FlowCard({
  step,
  label,
  children,
  status,
  visible,
}: {
  step: number;
  label: string;
  children: React.ReactNode;
  status: "pending" | "active" | "done" | "error" | "warn";
  visible: boolean;
}) {
  if (!visible) return null;
  const statusIcon = {
    pending: <Circle className="w-3 h-3 text-[#7888bb]" />,
    active: <Loader2 className="w-3 h-3 text-[#14d9c4] animate-spin" />,
    done: <CheckCircle className="w-3 h-3 text-[#14d9c4]" />,
    error: <XCircle className="w-3 h-3 text-red-400" />,
    warn: <AlertTriangle className="w-3 h-3 text-amber-400" />,
  }[status];

  const borderColor = {
    pending: "border-white/5",
    active: "border-[#14d9c4]/30",
    done: "border-[#14d9c4]/20",
    error: "border-red-400/30",
    warn: "border-amber-400/30",
  }[status];

  return (
    <div className={`rounded-xl border px-4 py-3 transition-all duration-500 ${borderColor} bg-white/[0.02]`}>
      <div className="flex items-center gap-2 mb-1.5">
        <span className="text-[10px] font-medium text-[#7888bb] tracking-widest" style={{ fontFamily: "JetBrains Mono, monospace" }}>
          STEP {step.toString().padStart(2, "0")}
        </span>
        {statusIcon}
        <span className="text-xs font-semibold text-[#e4eaff] ml-0.5" style={{ fontFamily: "Inter, sans-serif" }}>
          {label}
        </span>
      </div>
      <div className="pl-0">{children}</div>
    </div>
  );
}

function ChatBubble({ msg }: { msg: ChatMessage }) {
  const isAgent = msg.role === "agent";
  return (
    <div className={`flex items-start gap-2.5 ${isAgent ? "" : "flex-row-reverse"}`}>
      {isAgent && (
        <div className="w-7 h-7 rounded-lg bg-[#14d9c4]/10 border border-[#14d9c4]/20 flex items-center justify-center flex-shrink-0 mt-0.5">
          <Bot className="w-3.5 h-3.5 text-[#14d9c4]" />
        </div>
      )}
      <div className={`max-w-[85%] ${isAgent ? "" : "items-end flex flex-col"}`}>
        <div
          className={`px-3.5 py-2.5 rounded-2xl text-sm leading-relaxed ${
            isAgent
              ? "bg-[#0d1228] border border-white/[0.06] text-[#e4eaff] rounded-tl-sm"
              : "bg-[#6366f1]/20 border border-[#6366f1]/30 text-[#e4eaff] rounded-tr-sm"
          }`}
          style={{ fontFamily: "Inter, sans-serif" }}
        >
          {msg.text}
        </div>
        <span className="text-[10px] text-[#7888bb] mt-1 px-1" style={{ fontFamily: "JetBrains Mono, monospace" }}>
          {msg.ts}
        </span>
      </div>
    </div>
  );
}

export default function App() {
  const stored = readStoredSettings();
  const [walletAddress, setWalletAddress] = useState("");
  const [gatewayUrl, setGatewayUrl] = useState(stored?.gatewayUrl || import.meta.env.VITE_DEFAULT_GATEWAY_URL || import.meta.env.VITE_MAGEN3_API_BASE || "");
  const [agentId, setAgentId] = useState(stored?.agentId || import.meta.env.VITE_DEFAULT_AGENT_ID || "");
  const [apiKey, setApiKey] = useState(stored?.apiKey || "");
  const [trustedRecipient, setTrustedRecipient] = useState(stored?.trustedRecipient || import.meta.env.VITE_TRUSTED_TREASURY_WALLET || "");
  const [gatewayStatus, setGatewayStatus] = useState<GatewayStatus>("unknown");
  const [policyStatus, setPolicyStatus] = useState<PolicyStatus>("unknown");
  const [policyName, setPolicyName] = useState("Not synced");
  const [agentName, setAgentName] = useState("YieldBot AI");
  const [selectedAction, setSelectedAction] = useState<Action | null>(null);
  const [flowStage, setFlowStage] = useState<FlowStage>("idle");
  const [messages, setMessages] = useState<ChatMessage[]>([WELCOME]);
  const [decision, setDecision] = useState<GatewayDecision | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const chatEndRef = useRef<HTMLDivElement>(null);
  const running = useRef(false);

  const gateway = useMemo(() => {
    try {
      return normalizeGatewayInput(gatewayUrl);
    } catch {
      return null;
    }
  }, [gatewayUrl]);

  const walletConnected = Boolean(walletAddress);
  const magen3Connected = gatewayStatus === "online" && policyStatus === "synced";

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, flowStage]);

  function saveSettings() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ gatewayUrl, agentId, apiKey, trustedRecipient }));
  }

  function addMsg(text: string, role: "agent" | "user" = "agent") {
    setMessages((prev) => [...prev, { id: Math.random().toString(36).slice(2), role, text, ts: now() }]);
  }

  async function delay(ms: number) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function resolveAction(action: Action): Action {
    if (!action.executable) return action;
    const target = trustedRecipient.trim();
    return {
      ...action,
      target: target || action.target,
    };
  }

  async function connectWallet() {
    setBusy("wallet");
    setNotice("");
    try {
      const provider = getCasperProvider();
      if (!provider) {
        throw new Error("Casper Wallet was not detected. Install or enable Casper Wallet, then refresh this page.");
      }
      const approved = (await provider.requestConnection?.()) ?? (await provider.connect?.()) ?? true;
      if (approved === false) throw new Error("Wallet connection was rejected.");
      const publicKey = await getActivePublicKey(provider);
      if (!publicKey) throw new Error("Wallet connected, but no active public key was returned.");
      setWalletAddress(publicKey);
      addMsg(`Execution wallet connected: ${shorten(publicKey, 12, 8)}.`, "agent");
    } catch (error) {
      setNotice(describeError(error));
    } finally {
      setBusy("");
    }
  }

  async function testGateway() {
    setBusy("gateway");
    setNotice("");
    try {
      const urls = normalizeGatewayInput(gatewayUrl);
      const response = await fetch(urls.healthUrl);
      const body = await readResponse(response);
      if (!response.ok || body.ok !== true) {
        throw new Error(`Magen3 health check failed. HTTP ${response.status}.`);
      }
      setGatewayStatus("online");
      saveSettings();
      setNotice("Magen3 gateway is online.");
    } catch (error) {
      setGatewayStatus("offline");
      setPolicyStatus("unknown");
      setNotice(describeError(error));
    } finally {
      setBusy("");
    }
  }

  async function syncGateway() {
    setBusy("sync");
    setNotice("");
    try {
      const urls = normalizeGatewayInput(gatewayUrl);
      const cleanAgentId = agentId.trim();
      const cleanApiKey = apiKey.trim();
      if (!cleanAgentId) throw new Error("Paste the Agent ID from Magen3.");
      if (!cleanApiKey) throw new Error("Paste the issued API key from Magen3.");

      const health = await fetch(urls.healthUrl);
      const healthBody = await readResponse(health);
      if (!health.ok || healthBody.ok !== true) {
        throw new Error(`Magen3 health check failed. HTTP ${health.status}.`);
      }

      const response = await fetch(`${urls.meUrl}?agentId=${encodeURIComponent(cleanAgentId)}`, {
        headers: { "x-magen3-agent-key": cleanApiKey },
      });
      const body = await readResponse(response);
      if (!response.ok) {
        throw new Error(body.error || `Gateway sync failed. HTTP ${response.status}.`);
      }
      if (!body.gatewayReady || !body.activePolicy) {
        setGatewayStatus("online");
        setPolicyStatus("not-synced");
        throw new Error(body.reason || "No active policy assigned to this agent.");
      }

      setGatewayStatus("online");
      setPolicyStatus("synced");
      setAgentName(String(body.agent?.name || "YieldBot AI"));
      setPolicyName(String(body.activePolicy?.name || "Active policy"));
      saveSettings();
      setNotice("Magen3 agent identity and active policy synced.");
      addMsg("Magen3 Safety Gateway synced. Agent identity verified with Agent ID + API key.", "agent");
    } catch (error) {
      setPolicyStatus("not-synced");
      setNotice(describeError(error));
    } finally {
      setBusy("");
    }
  }

  async function fetchCasperConfig() {
    const urls = normalizeGatewayInput(gatewayUrl);
    const status = await fetch(urls.casperStatusUrl);
    const statusBody = await readResponse(status);
    if (status.ok && statusBody.casper) return statusBody.casper;

    const health = await fetch(urls.healthUrl);
    const healthBody = await readResponse(health);
    if (health.ok && healthBody.casper) return healthBody.casper;

    throw new Error("Could not read Casper network config from Magen3.");
  }

  async function runFlow(action: Action) {
    if (running.current) return;
    running.current = true;
    setDecision(null);
    const preparedAction = resolveAction(action);
    setSelectedAction(preparedAction);
    setFlowStage("idle");

    addMsg(`Initiating: ${preparedAction.label} ${preparedAction.sublabel}.`, "user");
    await delay(350);

    addMsg(`Action prepared. I will check ${preparedAction.label} ${preparedAction.sublabel} with Magen3 before execution.`, "agent");
    setFlowStage("prepared");
    await delay(600);

    try {
      const urls = normalizeGatewayInput(gatewayUrl);
      const cleanAgentId = agentId.trim();
      const cleanApiKey = apiKey.trim();
      if (!walletAddress) throw new Error("Connect Casper Wallet before requesting execution approval.");
      if (!cleanAgentId) throw new Error("Agent ID is required.");
      if (!cleanApiKey) throw new Error("API key is required.");
      if (preparedAction.executable && !trustedRecipient.trim()) {
        throw new Error("Paste a trusted recipient Casper public key before running the real transfer action.");
      }

      addMsg("Checking this action with Magen3 Safety Gateway…", "agent");
      setFlowStage("checking");

      const response = await fetch(urls.intentUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-magen3-agent-key": cleanApiKey,
        },
        body: JSON.stringify({
          source: "YieldBot-AI",
          agentId: cleanAgentId,
          walletAddress,
          executionWalletAddress: walletAddress,
          goal: `${preparedAction.label} ${preparedAction.sublabel}`,
          reason: "YieldBot prepared this action and is requesting Magen3 approval before execution.",
          action: {
            type: preparedAction.type,
            amount: preparedAction.amount,
            asset: preparedAction.asset,
            target: preparedAction.target,
            targetType: preparedAction.targetType,
          },
        }),
      });
      const body = await readResponse(response);
      if (!response.ok) {
        throw new Error(body.error || `Magen3 rejected the request. HTTP ${response.status}.`);
      }

      const result = body.result || {};
      const auditLog = body.auditLog || {};
      const nextDecision = String(result.decision || auditLog.decision || "Review Required") as GatewayDecision["decision"];
      const nextDecisionData: GatewayDecision = {
        decision: nextDecision,
        risk: String(result.risk || auditLog.risk || "Medium"),
        reason: String(auditLog.reason || result.reason || body.nextAction || "Magen3 returned a policy decision."),
        policyUsed: String(auditLog.policyUsed || policyName || "Active policy"),
        auditId: String(auditLog.id || body.gatewayRequest?.auditLogId || ""),
        executionApproved: Boolean(body.executionApproved),
        nextAction: String(body.nextAction || ""),
        executionHash: String(auditLog.executionTxHash || ""),
      };
      setDecision(nextDecisionData);

      if (nextDecision === "Allowed") {
        addMsg("Magen3 approved this action. YieldBot may continue only when a real wallet signing payload is available.", "agent");
        setFlowStage("allowed");
      } else if (nextDecision === "Blocked") {
        addMsg("Magen3 blocked this action. YieldBot will not continue.", "agent");
        setFlowStage("blocked");
      } else {
        addMsg("Magen3 marked this action as Review Required. YieldBot is paused pending human approval.", "agent");
        setFlowStage("review");
      }
    } catch (error) {
      const message = describeError(error);
      addMsg(message, "agent");
      setNotice(message);
      setFlowStage("review");
    } finally {
      running.current = false;
    }
  }

  async function handleExecute() {
    if (!selectedAction || !decision) return;
    setBusy("execute");
    setNotice("");
    try {
      if (!selectedAction.executable) {
        throw new Error("This action is not wired for real execution. Only the trusted 5 CSPR transfer can be submitted.");
      }
      if (decision.decision !== "Allowed" || !decision.executionApproved) {
        throw new Error("Magen3 has not approved this action for execution.");
      }
      if (!decision.auditId) {
        throw new Error("Magen3 did not return an audit ID, so YieldBot cannot confirm execution.");
      }
      if (!walletAddress) {
        throw new Error("Connect Casper Wallet first.");
      }
      const recipient = trustedRecipient.trim();
      if (!recipient) {
        throw new Error("Paste a trusted recipient Casper public key first.");
      }

      setFlowStage("executing");
      addMsg("Creating a real Casper transfer deploy for 5 CSPR…", "agent");

      const provider = getCasperProvider();
      if (!provider) {
        throw new Error("Casper Wallet signing provider was not detected. Refresh after enabling Casper Wallet.");
      }

      const casper = await fetchCasperConfig();
      const chainName = normalizeChainName(String(casper.chainName || casper.network || "casper-test"));
      const deployJson = buildTransferDeploy({
        from: walletAddress,
        to: recipient,
        amount: selectedAction.amount,
        chainName,
      });

      addMsg("Opening Casper Wallet. Please review and sign the approved transfer.", "agent");
      const signed = await signDeployWithCasperWallet(provider, deployJson, walletAddress);
      const signedDeploy = toBackendDeployJson(signed);
      const signedDebug = deployDebug(signedDeploy);

      const urls = normalizeGatewayInput(gatewayUrl);
      addMsg(
        `Signed deploy validated locally. Chain: ${signedDebug.chainName || "unknown"}, signer: ${shorten(signedDebug.firstApprovalSigner || walletAddress)}.`,
        "agent",
      );
      addMsg("Submitting signed deploy through Magen3…", "agent");
      const { body: submitBody } = await submitSignedDeployToMagen3({
        url: urls.sendDeployUrl,
        signedDeploy,
        auditId: decision.auditId,
        walletAddress,
      });

      const deployHash = String(submitBody.deployHash).replace(/^hash-/i, "");
      const confirmResponse = await fetch(urls.executionConfirmUrl(decision.auditId), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deployHash,
          signedBy: walletAddress,
          walletAddress,
          note: "YieldBot executed a real 5 CSPR transfer after Magen3 approval.",
        }),
      });
      const confirmBody = await readResponse(confirmResponse);
      if (!confirmResponse.ok) {
        throw new Error(confirmBody.error || `Deploy submitted, but Magen3 audit confirmation failed. Hash: ${deployHash}`);
      }

      setDecision((prev) => prev ? { ...prev, executionHash: deployHash } : prev);
      setFlowStage("executed");
      addMsg(`Transfer submitted and confirmed in Magen3 audit. Deploy hash: ${deployHash}`, "agent");
    } catch (error) {
      const message = describeError(error);
      setNotice(message);
      addMsg(message, "agent");
      setFlowStage("allowed");
    } finally {
      setBusy("");
    }
  }

  function handleReset() {
    setSelectedAction(null);
    setDecision(null);
    setFlowStage("idle");
    running.current = false;
  }

  const isFlowActive = flowStage !== "idle";

  return (
    <div className="min-h-screen bg-background text-foreground" style={{ fontFamily: "Outfit, sans-serif" }}>
      <div
        className="fixed inset-0 pointer-events-none"
        style={{
          backgroundImage: `
            linear-gradient(rgba(99,102,241,0.04) 1px, transparent 1px),
            linear-gradient(90deg, rgba(99,102,241,0.04) 1px, transparent 1px)
          `,
          backgroundSize: "48px 48px",
        }}
      />
      <div
        className="fixed inset-0 pointer-events-none"
        style={{
          background: "radial-gradient(ellipse 80% 50% at 50% -10%, rgba(20,217,196,0.07) 0%, transparent 70%)",
        }}
      />

      <header className="relative z-10 border-b border-border bg-background/80 backdrop-blur-md sticky top-0">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-[#14d9c4]/10 border border-[#14d9c4]/30 flex items-center justify-center">
              <Zap className="w-4 h-4 text-[#14d9c4]" />
            </div>
            <div>
              <span className="text-base font-semibold text-[#e4eaff] tracking-tight" style={{ fontFamily: "Outfit, sans-serif" }}>
                YieldBot AI
              </span>
              <span className="text-[#7888bb] text-xs ml-2" style={{ fontFamily: "Inter, sans-serif" }}>
                Autonomous Treasury Agent
              </span>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <button
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs border-[#7888bb]/20"
              style={{ fontFamily: "JetBrains Mono, monospace" }}
              onClick={connectWallet}
              type="button"
            >
              {busy === "wallet" ? <Loader2 className="w-3 h-3 text-[#14d9c4] animate-spin" /> : <Dot active={walletConnected} pulse={walletConnected} />}
              <span className={walletConnected ? "text-emerald-400" : "text-[#7888bb]"}>
                {walletConnected ? shorten(walletAddress, 10, 8) : "Connect Wallet"}
              </span>
            </button>
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs cursor-pointer border-[#7888bb]/20" style={{ fontFamily: "JetBrains Mono, monospace" }}>
              <Activity className="w-3 h-3 text-[#14d9c4]" />
              <span className="text-[#14d9c4]">Live</span>
            </div>
          </div>
        </div>
      </header>

      <div className="relative z-10 max-w-7xl mx-auto px-6 py-6">
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-6">
          <div className="flex flex-col gap-4 min-h-0">
            <div className="rounded-2xl border border-border bg-card flex flex-col" style={{ height: "420px" }}>
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-border">
                <div className="flex items-center gap-2">
                  <Terminal className="w-4 h-4 text-[#6366f1]" />
                  <span className="text-sm font-medium text-[#e4eaff]" style={{ fontFamily: "Inter, sans-serif" }}>
                    Agent Console
                  </span>
                </div>
                {isFlowActive && (
                  <button onClick={handleReset} className="flex items-center gap-1.5 text-xs text-[#7888bb] hover:text-[#e4eaff] transition-colors" style={{ fontFamily: "Inter, sans-serif" }}>
                    <RotateCcw className="w-3 h-3" />
                    Reset
                  </button>
                )}
              </div>
              <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 scrollbar-hide">
                {messages.map((m) => <ChatBubble key={m.id} msg={m} />)}
                <div ref={chatEndRef} />
              </div>
            </div>

            <div>
              <p className="text-xs text-[#7888bb] mb-3 uppercase tracking-widest" style={{ fontFamily: "JetBrains Mono, monospace" }}>
                Suggested Actions
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {ACTIONS.map((action) => (
                  <button
                    key={action.id}
                    onClick={() => runFlow(action)}
                    disabled={running.current}
                    className={`group relative flex flex-col items-start gap-1.5 px-4 py-3.5 rounded-xl border text-left transition-all duration-200 hover:scale-[1.01] active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed ${
                      selectedAction?.id === action.id ? "border-[#14d9c4]/40 bg-[#14d9c4]/5" : "border-border bg-card hover:border-white/10 hover:bg-white/[0.03]"
                    }`}
                  >
                    <div className="flex items-center justify-between w-full">
                      <span className={`text-[10px] font-medium tracking-widest uppercase border px-1.5 py-0.5 rounded-md ${riskBg[action.risk]} ${riskColors[action.risk]}`} style={{ fontFamily: "JetBrains Mono, monospace" }}>
                        {riskLabel[action.risk]}
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 text-[#7888bb] group-hover:text-[#14d9c4] transition-colors" />
                    </div>
                    <span className="text-sm font-semibold text-[#e4eaff]" style={{ fontFamily: "Outfit, sans-serif" }}>
                      {action.label}
                    </span>
                    <span className="text-xs text-[#7888bb]" style={{ fontFamily: "Inter, sans-serif" }}>
                      {action.sublabel}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {isFlowActive && selectedAction && (
              <div className="space-y-2.5">
                <p className="text-xs text-[#7888bb] uppercase tracking-widest mt-2" style={{ fontFamily: "JetBrains Mono, monospace" }}>
                  Execution Flow
                </p>
                <FlowCard step={1} label="Action Prepared" status="done" visible={["prepared", "checking", "allowed", "blocked", "review", "executing", "executed"].includes(flowStage)}>
                  <div className="flex flex-wrap gap-4 mt-1">
                    <StatMini label="ACTION" value={selectedAction.label} />
                    <StatMini label="TARGET" value={selectedAction.target} mono />
                    <div>
                      <p className="text-[10px] text-[#7888bb] mb-0.5" style={{ fontFamily: "JetBrains Mono, monospace" }}>RISK LEVEL</p>
                      <span className={`text-xs font-medium tracking-widest uppercase ${riskColors[selectedAction.risk]}`} style={{ fontFamily: "JetBrains Mono, monospace" }}>{riskLabel[selectedAction.risk]}</span>
                    </div>
                  </div>
                </FlowCard>

                <FlowCard
                  step={2}
                  label="Checking with Magen3 Safety Gateway"
                  status={flowStage === "checking" ? "active" : ["allowed", "blocked", "review", "executing", "executed"].includes(flowStage) ? "done" : "pending"}
                  visible={["checking", "allowed", "blocked", "review", "executing", "executed"].includes(flowStage)}
                >
                  {flowStage === "checking" && (
                    <div className="flex items-center gap-2 mt-1">
                      <Loader2 className="w-3.5 h-3.5 text-[#6366f1] animate-spin" />
                      <span className="text-xs text-[#7888bb]" style={{ fontFamily: "Inter, sans-serif" }}>Evaluating against active policies…</span>
                    </div>
                  )}
                  {decision && (
                    <div className="flex flex-wrap gap-4 mt-1">
                      <StatMini label="POLICY USED" value={decision.policyUsed} mono accent />
                      <StatMini label="AUDIT ID" value={decision.auditId || "Not returned"} mono />
                    </div>
                  )}
                </FlowCard>

                {["allowed", "blocked", "review", "executing", "executed"].includes(flowStage) && (
                  <FlowCard step={3} label="Decision" status={flowStage === "allowed" || flowStage === "executing" || flowStage === "executed" ? "done" : flowStage === "blocked" ? "error" : "warn"} visible>
                    <DecisionLine stage={flowStage} decision={decision} />
                  </FlowCard>
                )}

                {(flowStage === "executing" || flowStage === "executed") && (
                  <FlowCard step={4} label="Execution Status" status={flowStage === "executing" ? "active" : "done"} visible>
                    <div className="mt-1">
                      {flowStage === "executing" ? (
                        <div className="flex items-start gap-2">
                          <Loader2 className="w-3.5 h-3.5 text-[#14d9c4] animate-spin mt-0.5" />
                          <span className="text-xs text-[#7888bb] leading-relaxed" style={{ fontFamily: "Inter, sans-serif" }}>
                            Waiting for Casper Wallet. If no popup appears, unlock Casper Wallet and click the browser extension icon.
                          </span>
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-4">
                          <StatMini label="STATUS" value="Confirmed" accent />
                          <StatMini label="EXECUTION HASH" value={decision?.executionHash || "Not returned"} mono />
                        </div>
                      )}
                    </div>
                  </FlowCard>
                )}

                {flowStage === "allowed" && (
                  <button
                    onClick={handleExecute}
                    disabled={busy === "execute"}
                    className="w-full flex items-center justify-center gap-2.5 px-5 py-3.5 rounded-xl font-semibold text-sm transition-all duration-200 hover:scale-[1.01] active:scale-[0.99]"
                    style={{ fontFamily: "Outfit, sans-serif", background: "linear-gradient(135deg, #14d9c4 0%, #10b0a0 100%)", color: "#07091c", boxShadow: "0 0 24px rgba(20,217,196,0.25)" }}
                  >
                    <CheckCircle className="w-4 h-4" />
                    {busy === "execute" ? "Submitting Approved Transfer..." : "Sign & Submit Approved Transfer"}
                    <ArrowRight className="w-4 h-4" />
                  </button>
                )}

                {flowStage === "blocked" && <StopBox tone="blocked" />}
                {flowStage === "review" && <StopBox tone="review" />}
              </div>
            )}
          </div>

          <div className="flex flex-col gap-4">
            <div className="rounded-2xl border border-border bg-card p-5">
              <p className="text-[10px] text-[#7888bb] uppercase tracking-widest mb-4" style={{ fontFamily: "JetBrains Mono, monospace" }}>
                Integrations
              </p>
              <div className="space-y-2.5">
                <IntegrationRow icon={<Wallet className="w-4 h-4" />} label="Casper Wallet" connected={walletConnected} onToggle={connectWallet} statusLabel={walletConnected ? "Connected" : "Required"} />
                <IntegrationRow icon={<Shield className="w-4 h-4" />} label="Magen3 Safety Gateway" connected={magen3Connected} onToggle={syncGateway} statusLabel={magen3Connected ? "Synced" : "Sync"} accent />
              </div>
              <p className="text-[10px] text-[#7888bb] mt-3 leading-relaxed" style={{ fontFamily: "Inter, sans-serif" }}>
                Agent identity is verified by Agent ID + API key. The connected Casper Wallet is the execution wallet.
              </p>
            </div>

            <div className="rounded-2xl border border-[#6366f1]/20 bg-[#6366f1]/5 p-5">
              <div className="flex items-center gap-2 mb-4">
                <Shield className="w-4 h-4 text-[#6366f1]" />
                <p className="text-xs font-semibold text-[#e4eaff]" style={{ fontFamily: "Outfit, sans-serif" }}>Magen3 Safety Gateway</p>
              </div>
              <GatewayInput label="Gateway URL" value={gatewayUrl} onChange={setGatewayUrl} placeholder="https://magen3-production.up.railway.app/api/agent-gateway/intents" />
              <GatewayInput label="Agent ID" value={agentId} onChange={setAgentId} placeholder="MAG-AGENT-..." />
              <GatewayInput label="API Key" value={apiKey} onChange={setApiKey} placeholder="magen3_live_..." secret />
              <GatewayInput label="Trusted recipient wallet" value={trustedRecipient} onChange={setTrustedRecipient} placeholder="Casper public key to receive the 5 CSPR demo transfer" />
              <div className="grid grid-cols-2 gap-2 mt-3">
                <button onClick={testGateway} className="px-3 py-2 rounded-lg border border-[#6366f1]/30 text-xs text-[#e4eaff] hover:bg-[#6366f1]/10 transition-colors" style={{ fontFamily: "Inter, sans-serif" }}>
                  {busy === "gateway" ? "Checking..." : "Test Gateway"}
                </button>
                <button onClick={syncGateway} className="px-3 py-2 rounded-lg border border-[#14d9c4]/30 text-xs text-[#14d9c4] hover:bg-[#14d9c4]/10 transition-colors" style={{ fontFamily: "Inter, sans-serif" }}>
                  {busy === "sync" ? "Syncing..." : "Sync Policy"}
                </button>
              </div>
              <div className="mt-3 space-y-0">
                <StatRow label="Gateway" value={gatewayStatus} />
                <StatRow label="Policy" value={policyStatus} />
                <StatRow label="Endpoint" value={gateway?.intentUrl || "Not set"} mono />
              </div>
              {notice && (
                <p className="text-[10px] text-amber-400/90 mt-3 leading-relaxed" style={{ fontFamily: "Inter, sans-serif" }}>{notice}</p>
              )}
            </div>

            <div className="rounded-2xl border border-border bg-card p-5">
              <p className="text-[10px] text-[#7888bb] uppercase tracking-widest mb-4" style={{ fontFamily: "JetBrains Mono, monospace" }}>
                Agent Info
              </p>
              <div className="space-y-0">
                <StatRow label="Agent Name" value={agentName} />
                <StatRow label="Agent ID" value={agentId || "Not set"} mono />
                <StatRow label="API Status" value={apiKey ? "Key Provided" : "Key Required"} />
                <StatRow label="Policy Status" value={policyName} />
                <StatRow label="Execution Wallet" value={walletAddress ? shorten(walletAddress, 12, 8) : "Not connected"} mono />
                <StatRow label="Trusted Recipient" value={trustedRecipient ? shorten(trustedRecipient, 12, 8) : "Not set"} mono />
              </div>
            </div>

            {["allowed", "blocked", "review", "executing", "executed"].includes(flowStage) && (
              <div className="rounded-2xl border border-border bg-card p-5">
                <p className="text-[10px] text-[#7888bb] uppercase tracking-widest mb-4" style={{ fontFamily: "JetBrains Mono, monospace" }}>
                  Latest Audit Record
                </p>
                <div className="space-y-0">
                  <StatRow label="Audit ID" value={decision?.auditId || "Not returned"} mono />
                  <StatRow label="Action" value={selectedAction?.label ?? "—"} />
                  <StatRow label="Decision" value={decision?.decision || "Pending"} />
                  <StatRow label="Risk Level" value={decision?.risk || riskLabel[selectedAction?.risk ?? "low"]} />
                  {decision?.executionHash && <StatRow label="Tx Hash" value={decision.executionHash.slice(0, 18) + "…"} mono />}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <style>{`
        .scrollbar-hide::-webkit-scrollbar { display: none; }
        .scrollbar-hide { -ms-overflow-style: none; scrollbar-width: none; }
      `}</style>
    </div>
  );
}

function GatewayInput({
  label,
  value,
  onChange,
  placeholder,
  secret,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  secret?: boolean;
}) {
  return (
    <label className="block mb-2">
      <span className="block text-[10px] text-[#7888bb] uppercase tracking-widest mb-1" style={{ fontFamily: "JetBrains Mono, monospace" }}>{label}</span>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        type={secret ? "password" : "text"}
        className="w-full rounded-lg border border-white/[0.06] bg-[#07091c]/70 px-3 py-2 text-xs text-[#e4eaff] outline-none focus:border-[#14d9c4]/40"
        style={{ fontFamily: "JetBrains Mono, monospace" }}
      />
    </label>
  );
}

function StatMini({ label, value, mono, accent }: { label: string; value: string; mono?: boolean; accent?: boolean }) {
  return (
    <div>
      <p className="text-[10px] text-[#7888bb] mb-0.5" style={{ fontFamily: "JetBrains Mono, monospace" }}>{label}</p>
      <p className={`text-xs font-medium ${accent ? "text-[#6366f1]" : "text-[#e4eaff]"}`} style={{ fontFamily: mono ? "JetBrains Mono, monospace" : "Inter, sans-serif" }}>{value}</p>
    </div>
  );
}

function DecisionLine({ stage, decision }: { stage: FlowStage; decision: GatewayDecision | null }) {
  if (stage === "blocked") {
    return (
      <div className="flex items-center gap-2 mt-1">
        <XCircle className="w-4 h-4 text-red-400 flex-shrink-0" />
        <span className="text-sm font-semibold text-red-400" style={{ fontFamily: "Inter, sans-serif" }}>Blocked — {decision?.reason || "Policy violation detected"}</span>
      </div>
    );
  }
  if (stage === "review") {
    return (
      <div className="flex items-center gap-2 mt-1">
        <AlertTriangle className="w-4 h-4 text-amber-400 flex-shrink-0" />
        <span className="text-sm font-semibold text-amber-400" style={{ fontFamily: "Inter, sans-serif" }}>Review Required — {decision?.reason || "Human approval needed"}</span>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2 mt-1">
      <CheckCircle className="w-4 h-4 text-emerald-400 flex-shrink-0" />
      <span className="text-sm font-semibold text-emerald-400" style={{ fontFamily: "Inter, sans-serif" }}>Allowed — Action cleared by Magen3</span>
    </div>
  );
}

function StopBox({ tone }: { tone: "blocked" | "review" }) {
  const blocked = tone === "blocked";
  return (
    <div className={`w-full flex items-start gap-3 px-5 py-4 rounded-xl border ${blocked ? "border-red-400/30 bg-red-400/5" : "border-amber-400/30 bg-amber-400/5"}`}>
      {blocked ? <XCircle className="w-5 h-5 text-red-400 flex-shrink-0 mt-0.5" /> : <AlertTriangle className="w-5 h-5 text-amber-400 flex-shrink-0 mt-0.5" />}
      <div>
        <p className={`text-sm font-semibold ${blocked ? "text-red-400" : "text-amber-400"}`} style={{ fontFamily: "Outfit, sans-serif" }}>
          {blocked ? "Magen3 blocked this action." : "Manual review required."}
        </p>
        <p className="text-xs text-[#7888bb] mt-0.5" style={{ fontFamily: "Inter, sans-serif" }}>
          {blocked ? "YieldBot will not continue. This transaction violates active safety policies." : "YieldBot is holding execution pending human approval. Check your Magen3 dashboard to continue."}
        </p>
      </div>
    </div>
  );
}
