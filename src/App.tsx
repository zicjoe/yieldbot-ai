import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  KeyRound,
  Link2,
  Loader2,
  PlugZap,
  ShieldCheck,
  Wallet,
  XCircle,
} from "lucide-react";
import { useMemo, useState } from "react";

type GatewayStatus = "unknown" | "online" | "offline";
type PolicyStatus = "unknown" | "synced" | "not-synced";

type PreparedAction = {
  type: "Stake" | "Transfer" | "Swap";
  amount: number;
  asset: "CSPR";
  target: string;
  targetType: "Trusted Contract" | "Wallet Address" | "Unknown Contract";
};

type DecisionCard = {
  preparedAction: PreparedAction;
  goal: string;
  decision: string;
  risk: string;
  reason: string;
  policyUsed: string;
  auditId: string;
  executionApproved: boolean;
  nextAction: string;
  raw: unknown;
};

type AgentSync = {
  agentName: string;
  agentStatus: string;
  policyName: string;
};

const STORAGE_KEY = "yieldbot:magen3-settings";

const DEFAULT_GATEWAY =
  import.meta.env.VITE_DEFAULT_GATEWAY_URL ||
  import.meta.env.VITE_MAGEN3_API_BASE ||
  "";

const DEFAULT_AGENT_ID = import.meta.env.VITE_DEFAULT_AGENT_ID || "";

const suggestions = [
  "Stake 15 CSPR to trusted-validator-demo",
  "Transfer 9000 CSPR to unknown-wallet",
  "Swap 20 CSPR into risky-token",
];

function readStoredSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as { gatewayUrl?: string; agentId?: string; apiKey?: string };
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
    specUrl: `${baseUrl}/api/agent-gateway/spec`,
    meUrl: `${baseUrl}/api/agent-gateway/me`,
    intentUrl: `${baseUrl}/api/agent-gateway/intents`,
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

function describeFetchError(error: unknown) {
  if (error instanceof TypeError) {
    return "The browser could not reach Magen3. Check the Gateway URL and make sure Magen3 CORS allows this YieldBot origin.";
  }
  return error instanceof Error ? error.message : "Unknown connection error.";
}

function getCasperProvider() {
  const legacy = window as Window & {
    casperlabsHelper?: CasperWalletProviderLike;
  };
  return (
    window.CasperWalletProvider?.() ||
    window.casperWallet ||
    window.CasperWallet ||
    legacy.casperlabsHelper ||
    null
  );
}

async function getActivePublicKey(provider: CasperWalletProviderLike) {
  const key =
    (await provider.getActivePublicKey?.()) ||
    (await provider.getSelectedPublicKey?.());
  return typeof key === "string" ? key : "";
}

function shorten(value: string, start = 12, end = 8) {
  if (!value) return "";
  if (value.length <= start + end + 3) return value;
  return `${value.slice(0, start)}...${value.slice(-end)}`;
}

function parseTask(task: string): PreparedAction {
  const lower = task.toLowerCase();
  const amountMatch = task.match(/(\d+(?:\.\d+)?)/);
  const amount = amountMatch ? Number(amountMatch[1]) : 0;

  if (lower.includes("transfer") || lower.includes("send")) {
    return {
      type: "Transfer",
      amount: amount || 9000,
      asset: "CSPR",
      target: lower.includes("unknown") ? "unknown-wallet" : "external-wallet",
      targetType: "Wallet Address",
    };
  }

  if (lower.includes("swap") || lower.includes("risky")) {
    return {
      type: "Swap",
      amount: amount || 20,
      asset: "CSPR",
      target: lower.includes("risky") ? "risky-token" : "yield-token",
      targetType: "Unknown Contract",
    };
  }

  return {
    type: "Stake",
    amount: amount || 15,
    asset: "CSPR",
    target: lower.includes("trusted") ? "trusted-validator-demo" : "validator-demo",
    targetType: "Trusted Contract",
  };
}

function statusClass(status: string) {
  if (status === "online" || status === "synced" || status === "Allowed") return "good";
  if (status === "offline" || status === "Blocked") return "bad";
  if (status === "Review Required") return "warn";
  return "muted";
}

export function App() {
  const stored = readStoredSettings();
  const [gatewayUrl, setGatewayUrl] = useState(stored?.gatewayUrl || DEFAULT_GATEWAY);
  const [agentId, setAgentId] = useState(stored?.agentId || DEFAULT_AGENT_ID);
  const [apiKey, setApiKey] = useState(stored?.apiKey || "");
  const [walletAddress, setWalletAddress] = useState("");
  const [walletError, setWalletError] = useState("");
  const [gatewayStatus, setGatewayStatus] = useState<GatewayStatus>("unknown");
  const [policyStatus, setPolicyStatus] = useState<PolicyStatus>("unknown");
  const [sync, setSync] = useState<AgentSync | null>(null);
  const [message, setMessage] = useState("");
  const [task, setTask] = useState(suggestions[0]);
  const [decision, setDecision] = useState<DecisionCard | null>(null);
  const [busy, setBusy] = useState("");

  const gateway = useMemo(() => {
    try {
      return normalizeGatewayInput(gatewayUrl);
    } catch {
      return null;
    }
  }, [gatewayUrl]);

  function saveSettings(next = { gatewayUrl, agentId, apiKey }) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  }

  async function connectWallet() {
    setWalletError("");
    setBusy("wallet");
    try {
      const provider = getCasperProvider();
      if (!provider) {
        throw new Error("Casper Wallet was not detected. Install or enable Casper Wallet, then refresh this page.");
      }

      const approved =
        (await provider.requestConnection?.()) ??
        (await provider.connect?.()) ??
        true;

      if (approved === false) {
        throw new Error("Wallet connection was rejected.");
      }

      const publicKey = await getActivePublicKey(provider);
      if (!publicKey) {
        throw new Error("Wallet connected, but no active public key was returned.");
      }

      setWalletAddress(publicKey);
      setMessage("Execution wallet connected. YieldBot will use Agent ID + API key to identify itself to Magen3.");
    } catch (error) {
      setWalletError(error instanceof Error ? error.message : "Wallet connection failed.");
    } finally {
      setBusy("");
    }
  }

  async function testGateway() {
    setBusy("gateway");
    setMessage("");
    try {
      const urls = normalizeGatewayInput(gatewayUrl);
      const response = await fetch(urls.healthUrl);
      const body = await readResponse(response);
      if (!response.ok || body.ok !== true) {
        throw new Error(`Magen3 health check failed at ${urls.healthUrl}. HTTP ${response.status}.`);
      }
      setGatewayStatus("online");
      saveSettings();
      setMessage(`Gateway online: ${urls.healthUrl}`);
    } catch (error) {
      setGatewayStatus("offline");
      setPolicyStatus("unknown");
      setMessage(describeFetchError(error));
    } finally {
      setBusy("");
    }
  }

  async function syncPolicy() {
    setBusy("sync");
    setMessage("");
    setDecision(null);
    try {
      const urls = normalizeGatewayInput(gatewayUrl);
      const cleanAgentId = agentId.trim();
      const cleanApiKey = apiKey.trim();
      if (!cleanAgentId) throw new Error("Paste the Agent ID from Magen3.");
      if (!cleanApiKey) throw new Error("Paste the issued API key from Magen3.");

      const health = await fetch(urls.healthUrl);
      const healthBody = await readResponse(health);
      if (!health.ok || healthBody.ok !== true) {
        throw new Error(`Magen3 health check failed at ${urls.healthUrl}. HTTP ${health.status}.`);
      }
      setGatewayStatus("online");

      const meUrl = `${urls.meUrl}?agentId=${encodeURIComponent(cleanAgentId)}`;
      const response = await fetch(meUrl, {
        headers: {
          "x-magen3-agent-key": cleanApiKey,
        },
      });
      const body = await readResponse(response);
      if (!response.ok) {
        throw new Error(body.error || `Gateway sync failed. HTTP ${response.status}.`);
      }

      const agent = body.agent || {};
      const policy = body.activePolicy || null;

      if (!body.gatewayReady || !policy) {
        setPolicyStatus("not-synced");
        throw new Error(body.reason || "The agent exists, but no active policy is assigned to it in Magen3.");
      }

      setPolicyStatus("synced");
      setSync({
        agentName: String(agent.name || "YieldBot AI"),
        agentStatus: String(agent.status || "Active"),
        policyName: String(policy.name || "Active policy"),
      });
      saveSettings();
      setMessage("Magen3 agent identity and active policy synced with Agent ID + API key.");
    } catch (error) {
      setPolicyStatus("not-synced");
      setMessage(describeFetchError(error));
    } finally {
      setBusy("");
    }
  }

  async function submitIntent(nextTask = task) {
    setBusy("intent");
    setMessage("Checking this action with Magen3 Safety Gateway...");
    setDecision(null);
    try {
      const urls = normalizeGatewayInput(gatewayUrl);
      const cleanAgentId = agentId.trim();
      const cleanApiKey = apiKey.trim();
      if (!cleanAgentId) throw new Error("Agent ID is required.");
      if (!walletAddress) throw new Error("Connect the execution Casper Wallet first.");
      if (!cleanApiKey) throw new Error("API key is required because Magen3 issued a key for this agent.");

      const preparedAction = parseTask(nextTask);
      const headers = {
        "Content-Type": "application/json",
        "x-magen3-agent-key": cleanApiKey,
      };
      const payload = {
        source: "YieldBot-AI",
        agentId: cleanAgentId,
        walletAddress,
        executionWalletAddress: walletAddress,
        goal: nextTask,
        reason: `YieldBot prepared this blockchain action for execution wallet ${walletAddress} and is requesting Magen3 approval before execution.`,
        action: preparedAction,
      };

      const response = await fetch(urls.intentUrl, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });

      const body = await readResponse(response);
      if (!response.ok) {
        throw new Error(body.error || `Magen3 rejected the request. HTTP ${response.status}.`);
      }

      const result = body.result || {};
      const auditLog = body.auditLog || {};
      setDecision({
        preparedAction,
        goal: nextTask,
        decision: String(result.decision || auditLog.decision || "Review Required"),
        risk: String(result.risk || auditLog.risk || "Medium"),
        reason: String(auditLog.reason || result.reason || body.nextAction || "Magen3 returned a decision."),
        policyUsed: String(auditLog.policyUsed || "No active policy"),
        auditId: String(auditLog.id || body.gatewayRequest?.auditLogId || ""),
        executionApproved: Boolean(body.executionApproved),
        nextAction: String(body.nextAction || ""),
        raw: body,
      });
      setMessage("Magen3 returned a real policy decision using Agent ID + API key identity and the connected execution wallet.");
    } catch (error) {
      setMessage(describeFetchError(error));
    } finally {
      setBusy("");
    }
  }

  async function copyEndpoint() {
    const endpoint = gateway?.intentUrl || "";
    if (!endpoint) return;
    await navigator.clipboard.writeText(endpoint);
    setMessage("Gateway endpoint copied.");
  }

  return (
    <main className="app-shell">
      <section className="hero">
        <div>
          <p className="eyebrow">Autonomous Treasury Agent</p>
          <h1>YieldBot AI</h1>
          <p className="hero-copy">
            YieldBot stays independent. Magen3 identifies the agent by Agent ID + API key, while the connected Casper wallet is only the execution wallet.
          </p>
        </div>
        <div className="status-strip">
          <StatusPill label="Execution Wallet" value={walletAddress ? "Connected" : "Disconnected"} tone={walletAddress ? "good" : "muted"} />
          <StatusPill label="Gateway" value={gatewayStatus} tone={statusClass(gatewayStatus)} />
          <StatusPill label="Policy" value={policyStatus} tone={statusClass(policyStatus)} />
        </div>
      </section>

      <section className="grid">
        <div className="panel agent-panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Agent Task</p>
              <h2>Prepare an action</h2>
            </div>
            <PlugZap size={22} />
          </div>

          <textarea
            value={task}
            onChange={(event) => setTask(event.target.value)}
            placeholder="Ask YieldBot to prepare a treasury action..."
          />

          <div className="suggestions">
            {suggestions.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => {
                  setTask(item);
                  void submitIntent(item);
                }}
              >
                {item}
              </button>
            ))}
          </div>

          <button className="primary" type="button" onClick={() => void submitIntent()} disabled={busy === "intent"}>
            {busy === "intent" ? <Loader2 className="spin" size={18} /> : <ShieldCheck size={18} />}
            Check with Magen3
          </button>

          {decision && (
            <div className="decision-card">
              <div className="decision-top">
                <span className={`decision ${statusClass(decision.decision)}`}>{decision.decision}</span>
                <span>{decision.risk} risk</span>
              </div>
              <h3>{decision.preparedAction.type} {decision.preparedAction.amount} {decision.preparedAction.asset}</h3>
              <p>{decision.reason}</p>
              <div className="facts">
                <Fact label="Target" value={decision.preparedAction.target} />
                <Fact label="Target type" value={decision.preparedAction.targetType} />
                <Fact label="Policy" value={decision.policyUsed} />
                <Fact label="Audit ID" value={decision.auditId || "Not returned"} />
              </div>
              {decision.executionApproved ? (
                <div className="execution-note good-note">
                  Magen3 approved this action. YieldBot will not fake execution; show wallet signing only when a real Casper deploy payload is available.
                </div>
              ) : (
                <div className="execution-note bad-note">
                  {decision.decision === "Blocked"
                    ? "Magen3 blocked this action. YieldBot will not continue."
                    : "This action requires human review before execution."}
                </div>
              )}
            </div>
          )}
        </div>

        <aside className="panel integration-panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">External Integration</p>
              <h2>Magen3 Safety Gateway</h2>
            </div>
            <ShieldCheck size={22} />
          </div>

          <label>
            Gateway URL
            <input
              value={gatewayUrl}
              onChange={(event) => setGatewayUrl(event.target.value)}
              placeholder="https://magen3-production.up.railway.app/api/agent-gateway/intents"
            />
          </label>

          <label>
            Agent ID
            <input
              value={agentId}
              onChange={(event) => setAgentId(event.target.value)}
              placeholder="MAG-AGENT-..."
            />
          </label>

          <label>
            API Key
            <input
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder="magen3_live_..."
              type="password"
            />
          </label>

          <div className="endpoint-row">
            <div>
              <span>Resolved intent endpoint</span>
              <strong>{gateway?.intentUrl || "Waiting for Gateway URL"}</strong>
            </div>
            <button type="button" onClick={() => void copyEndpoint()} title="Copy resolved endpoint">
              <Copy size={16} />
            </button>
          </div>

          <div className="button-row">
            <button type="button" onClick={() => void testGateway()} disabled={busy === "gateway"}>
              {busy === "gateway" ? <Loader2 className="spin" size={16} /> : <Link2 size={16} />}
              Test Gateway
            </button>
            <button type="button" onClick={() => void syncPolicy()} disabled={busy === "sync"}>
              {busy === "sync" ? <Loader2 className="spin" size={16} /> : <ShieldCheck size={16} />}
              Sync Policy
            </button>
          </div>

          <div className="integration-list">
            <IntegrationRow icon={<Wallet size={18} />} label="Execution wallet" value={walletAddress ? shorten(walletAddress) : "Not connected"} tone={walletAddress ? "good" : "muted"} />
            <IntegrationRow icon={<PlugZap size={18} />} label="Gateway status" value={gatewayStatus} tone={statusClass(gatewayStatus)} />
            <IntegrationRow icon={<ShieldCheck size={18} />} label="Policy sync status" value={policyStatus} tone={statusClass(policyStatus)} />
            <IntegrationRow icon={<KeyRound size={18} />} label="API key" value={apiKey ? "Provided" : "Required"} tone={apiKey ? "good" : "warn"} />
          </div>

          {sync && (
            <div className="sync-box">
              <CheckCircle2 size={18} />
              <div>
                <strong>{sync.agentName}</strong>
                <span>{sync.agentStatus} agent using {sync.policyName}</span>
              </div>
            </div>
          )}

          <button className="wallet-button" type="button" onClick={() => void connectWallet()} disabled={busy === "wallet"}>
            {busy === "wallet" ? <Loader2 className="spin" size={18} /> : <Wallet size={18} />}
            {walletAddress ? "Reconnect Execution Wallet" : "Connect Execution Wallet"}
          </button>

          {walletError && <div className="error-line"><XCircle size={16} /> {walletError}</div>}
          {message && <div className="message-line"><AlertTriangle size={16} /> {message}</div>}
        </aside>
      </section>
    </main>
  );
}

function StatusPill({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div className={`pill ${tone}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function IntegrationRow({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: string; tone: string }) {
  return (
    <div className="integration-row">
      <div className="integration-icon">{icon}</div>
      <span>{label}</span>
      <strong className={tone}>{value}</strong>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}
