import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCircle,
  Hash,
  Link2,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  Shield,
  Terminal,
  Wallet,
  XCircle,
  Zap,
} from "lucide-react";
import { ChatBubble } from "./components/ChatBubble";
import { Dot } from "./components/Dot";
import { FlowCard } from "./components/FlowCard";
import { IntegrationRow } from "./components/IntegrationRow";
import { StatRow } from "./components/StatRow";
import { buildGatewayIntent, prepareActionFromTask, SUGGESTED_TASKS } from "./lib/agentPlanner";
import { disconnectCasperWallet, connectCasperWallet, restoreCasperWalletConnection } from "./lib/casperWallet";
import { signApprovedExecutionProof } from "./lib/casperExecution";
import { isRealCasperDeployHash, now, shortAddress } from "./lib/format";
import { magen3Api } from "./lib/magen3Api";
import type { AgentGatewayResponse, ChatMessage, FlowStage, GatewayHealth, GatewaySpec, PreparedAction } from "./types";

const DEFAULT_API_BASE =
  import.meta.env.VITE_MAGEN3_API_BASE ||
  import.meta.env.VITE_DEFAULT_GATEWAY_URL ||
  "http://localhost:8787";

const DEFAULT_AGENT_ID = import.meta.env.VITE_DEFAULT_AGENT_ID || "MAG-AGENT-001";

const WELCOME: ChatMessage = {
  id: "init",
  role: "agent",
  text: "YieldBot AI online. I am an independent treasury agent. Connect Casper Wallet and Magen3 Safety Gateway, then give me a blockchain task.",
  ts: now(),
};

type GatewayStatus = "unchecked" | "checking" | "online" | "offline";

const riskColors: Record<string, string> = {
  low: "text-emerald-400",
  medium: "text-amber-400",
  high: "text-red-400",
  Low: "text-emerald-400",
  Medium: "text-amber-400",
  High: "text-red-400",
  Critical: "text-red-400",
};

function uid() {
  return Math.random().toString(36).slice(2);
}

function decisionStage(response: AgentGatewayResponse): FlowStage {
  if (response.result.decision === "Allowed") return "allowed";
  if (response.result.decision === "Blocked") return "blocked";
  return "review";
}

function decisionColor(decision?: string) {
  if (decision === "Allowed") return "text-emerald-400";
  if (decision === "Blocked") return "text-red-400";
  if (decision === "Review Required") return "text-amber-400";
  return "text-[#7888bb]";
}

function gatewayStatusLabel(status: GatewayStatus) {
  if (status === "online") return "Connected";
  if (status === "checking") return "Checking";
  if (status === "offline") return "Offline";
  return "Unchecked";
}

function policySyncLabel(status: GatewayStatus, spec: GatewaySpec | null, response: AgentGatewayResponse | null) {
  if (response) return `${response.result.decision} · ${response.auditLog.policyUsed}`;
  if (status === "online" && spec?.ok) return spec.authRequired ? "Spec loaded · API key mode" : "Spec loaded · open demo mode";
  if (status === "checking") return "Checking gateway";
  if (status === "offline") return "Unavailable";
  return "Not synced yet";
}

function localStorageValue(key: string, fallback: string) {
  if (typeof window === "undefined") return fallback;
  return window.localStorage.getItem(key) || fallback;
}

function App() {
  const [walletAddress, setWalletAddress] = useState("");
  const [walletError, setWalletError] = useState("");
  const [walletConnecting, setWalletConnecting] = useState(false);

  const [apiBase, setApiBase] = useState(() => localStorageValue("yieldbot.magen3ApiBase", DEFAULT_API_BASE));
  const [apiKey, setApiKey] = useState(() => localStorageValue("yieldbot.magen3ApiKey", ""));
  const [agentId, setAgentId] = useState(() => localStorageValue("yieldbot.agentId", DEFAULT_AGENT_ID));
  const [gatewayStatus, setGatewayStatus] = useState<GatewayStatus>("unchecked");
  const [gatewayHealth, setGatewayHealth] = useState<GatewayHealth | null>(null);
  const [gatewaySpec, setGatewaySpec] = useState<GatewaySpec | null>(null);
  const [gatewayError, setGatewayError] = useState("");

  const [taskInput, setTaskInput] = useState("Stake 15 CSPR to trusted-validator-demo");
  const [messages, setMessages] = useState<ChatMessage[]>([WELCOME]);
  const [preparedAction, setPreparedAction] = useState<PreparedAction | null>(null);
  const [flowStage, setFlowStage] = useState<FlowStage>("idle");
  const [gatewayResponse, setGatewayResponse] = useState<AgentGatewayResponse | null>(null);
  const [executionHash, setExecutionHash] = useState("");
  const [executionError, setExecutionError] = useState("");
  const [manualHash, setManualHash] = useState("");
  const [manualError, setManualError] = useState("");
  const [isRunning, setIsRunning] = useState(false);
  const [isExecuting, setIsExecuting] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const gatewayConnected = gatewayStatus === "online";
  const walletConnected = Boolean(walletAddress);
  const isFlowActive = flowStage !== "idle";
  const decision = gatewayResponse?.result.decision;
  const risk = gatewayResponse?.result.risk;
  const auditLog = gatewayResponse?.auditLog;
  const canSign = decision === "Allowed" && gatewayResponse?.executionApproved === true && walletConnected && gatewayConnected;

  const addMessage = useCallback((text: string, role: "agent" | "user" = "agent") => {
    setMessages((prev) => [...prev, { id: uid(), role, text, ts: now() }]);
  }, []);

  const resetFlow = useCallback(() => {
    setPreparedAction(null);
    setGatewayResponse(null);
    setExecutionHash("");
    setExecutionError("");
    setManualHash("");
    setManualError("");
    setFlowStage("idle");
    setIsRunning(false);
    setIsExecuting(false);
  }, []);

  const checkGateway = useCallback(async () => {
    setGatewayStatus("checking");
    setGatewayError("");
    try {
      const [health, spec] = await Promise.all([magen3Api.health(apiBase), magen3Api.spec(apiBase)]);
      setGatewayHealth(health);
      setGatewaySpec(spec);
      setGatewayStatus("online");
      return true;
    } catch (error) {
      setGatewayHealth(null);
      setGatewaySpec(null);
      setGatewayStatus("offline");
      setGatewayError(error instanceof Error ? error.message : "Magen3 gateway is unavailable.");
      return false;
    }
  }, [apiBase]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, flowStage]);

  useEffect(() => {
    window.localStorage.setItem("yieldbot.magen3ApiBase", apiBase);
  }, [apiBase]);

  useEffect(() => {
    window.localStorage.setItem("yieldbot.magen3ApiKey", apiKey);
  }, [apiKey]);

  useEffect(() => {
    window.localStorage.setItem("yieldbot.agentId", agentId);
  }, [agentId]);

  useEffect(() => {
    restoreCasperWalletConnection()
      .then((connection) => {
        if (connection?.publicKey) setWalletAddress(connection.publicKey);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    void checkGateway();
  }, [checkGateway]);

  const handleConnectWallet = useCallback(async () => {
    setWalletConnecting(true);
    setWalletError("");
    try {
      const connection = await connectCasperWallet();
      setWalletAddress(connection.publicKey);
      addMessage(`Casper Wallet connected: ${shortAddress(connection.publicKey)}.`);
    } catch (error) {
      setWalletError(error instanceof Error ? error.message : "Unable to connect Casper Wallet.");
    } finally {
      setWalletConnecting(false);
    }
  }, [addMessage]);

  const handleWalletToggle = useCallback(async () => {
    if (walletAddress) {
      try {
        await disconnectCasperWallet();
      } catch {
        // Some Casper Wallet versions do not expose disconnect. Clear local UI state either way.
      }
      setWalletAddress("");
      addMessage("Casper Wallet disconnected.");
      return;
    }
    await handleConnectWallet();
  }, [addMessage, handleConnectWallet, walletAddress]);

  const runTask = useCallback(async (task: string) => {
    const cleanTask = task.trim();
    if (!cleanTask || isRunning) return;

    setIsRunning(true);
    setExecutionError("");
    setManualError("");
    setExecutionHash("");
    setGatewayResponse(null);
    addMessage(cleanTask, "user");

    const action = prepareActionFromTask(cleanTask);
    setPreparedAction(action);
    setFlowStage("prepared");
    addMessage(`Action prepared: ${action.summary}. I have not asked the wallet to sign anything yet.`);

    if (!walletAddress) {
      addMessage("Connect Casper Wallet first. Magen3 evaluates actions against the connected wallet's registered agent and policy.");
      setIsRunning(false);
      return;
    }

    const online = gatewayConnected || (await checkGateway());
    if (!online) {
      addMessage("Magen3 Safety Gateway is not connected, so YieldBot will prepare the action but will not continue to wallet signing in this demo.");
      setIsRunning(false);
      return;
    }

    setFlowStage("checking");
    addMessage("Checking this action with Magen3 Safety Gateway…");

    try {
      const intent = buildGatewayIntent(action, agentId, walletAddress);
      const response = await magen3Api.submitIntent(apiBase, intent, apiKey);
      setGatewayResponse(response);
      setFlowStage(decisionStage(response));

      if (response.result.decision === "Allowed") {
        addMessage("Magen3 returned Allowed. YieldBot can continue only after the connected Casper Wallet signs the approved execution proof.");
      } else if (response.result.decision === "Blocked") {
        addMessage("Magen3 blocked this action. YieldBot will not continue.");
      } else {
        addMessage("This action requires human review before execution.");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Magen3 gateway request failed.";
      setGatewayError(message);
      setFlowStage("error");
      addMessage(`Gateway check failed: ${message}`);
    } finally {
      setIsRunning(false);
    }
  }, [addMessage, agentId, apiBase, apiKey, checkGateway, gatewayConnected, isRunning, walletAddress]);

  const handleSubmitTask = useCallback(() => {
    void runTask(taskInput);
  }, [runTask, taskInput]);

  const handleSignAndSubmit = useCallback(async () => {
    if (!gatewayResponse || !walletAddress || isExecuting) return;
    if (gatewayResponse.result.decision !== "Allowed") return;

    setIsExecuting(true);
    setExecutionError("");
    setFlowStage("executing");
    addMessage("Requesting Casper Wallet signature for the Magen3-approved execution proof…");

    try {
      const signed = await signApprovedExecutionProof({ gatewayResponse, walletAddress });
      addMessage(`Wallet signature received for ${signed.executionId}. Submitting signed deploy to Casper through Magen3 backend…`);
      const submitted = await magen3Api.sendSignedCasperDeploy(apiBase, signed.signedDeploy);
      const updated = await magen3Api.confirmExecutionDeploy(
        apiBase,
        gatewayResponse.auditLog.id,
        submitted.deployHash,
        walletAddress,
        `YieldBot AI captured signed deploy for ${signed.executionId} after Magen3 approval.`,
      );
      setGatewayResponse((prev) => (prev ? { ...prev, auditLog: updated.auditLog } : prev));
      setExecutionHash(updated.executionTxHash || submitted.deployHash);
      setFlowStage("executed");
      addMessage(`Execution hash captured automatically and sent back to Magen3 audit: ${updated.executionTxHash || submitted.deployHash}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Execution failed.";
      setExecutionError(message);
      setFlowStage("allowed");
      addMessage(`Execution did not complete: ${message}`);
    } finally {
      setIsExecuting(false);
    }
  }, [addMessage, apiBase, gatewayResponse, isExecuting, walletAddress]);

  const handleManualExecutionConfirm = useCallback(async () => {
    if (!gatewayResponse || gatewayResponse.result.decision !== "Allowed") return;
    const normalized = manualHash.trim().replace(/^hash-/i, "");
    setManualError("");

    if (!isRealCasperDeployHash(normalized)) {
      setManualError("Enter a real 64-character Casper deploy hash returned by the network.");
      return;
    }

    try {
      const updated = await magen3Api.confirmExecutionDeploy(
        apiBase,
        gatewayResponse.auditLog.id,
        normalized,
        walletAddress,
        "Advanced fallback: real deploy hash attached after manual Casper execution.",
      );
      setGatewayResponse((prev) => (prev ? { ...prev, auditLog: updated.auditLog } : prev));
      setExecutionHash(updated.executionTxHash);
      setFlowStage("executed");
      addMessage(`Advanced fallback confirmed a real Casper execution hash with Magen3 audit: ${updated.executionTxHash}`);
    } catch (error) {
      setManualError(error instanceof Error ? error.message : "Unable to confirm execution hash with Magen3.");
    }
  }, [apiBase, addMessage, gatewayResponse, manualHash, walletAddress]);

  const networkLabel = gatewayHealth?.casper?.network || gatewayHealth?.network || "Casper";
  const policyStatus = policySyncLabel(gatewayStatus, gatewaySpec, gatewayResponse);

  const stageStatus = useMemo(() => {
    if (flowStage === "executed") return "executed";
    if (flowStage === "executing") return "submitting";
    if (flowStage === "allowed") return "approved_pending_signature";
    if (flowStage === "blocked") return "blocked_not_submitted";
    if (flowStage === "review") return "review_required_not_submitted";
    if (flowStage === "checking") return "checking_gateway";
    if (flowStage === "prepared") return "prepared";
    if (flowStage === "error") return "failed";
    return "not_started";
  }, [flowStage]);

  return (
    <div className="min-h-screen bg-background text-foreground" style={{ fontFamily: "Outfit, sans-serif" }}>
      <div
        className="pointer-events-none fixed inset-0"
        style={{
          backgroundImage: `linear-gradient(rgba(99,102,241,0.04) 1px, transparent 1px), linear-gradient(90deg, rgba(99,102,241,0.04) 1px, transparent 1px)`,
          backgroundSize: "48px 48px",
        }}
      />
      <div
        className="pointer-events-none fixed inset-0"
        style={{ background: "radial-gradient(ellipse 80% 50% at 50% -10%, rgba(20,217,196,0.07) 0%, transparent 70%)" }}
      />

      <header className="sticky top-0 z-10 border-b border-border bg-background/80 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#14d9c4]/30 bg-[#14d9c4]/10">
              <Zap className="h-4 w-4 text-[#14d9c4]" />
            </div>
            <div>
              <span className="text-base font-semibold tracking-tight text-[#e4eaff]">YieldBot AI</span>
              <span className="ml-2 text-xs text-[#7888bb]" style={{ fontFamily: "Inter, sans-serif" }}>
                Autonomous Treasury Agent
              </span>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <button
              type="button"
              className="flex items-center gap-1.5 rounded-full border border-[#7888bb]/20 px-3 py-1.5 text-xs"
              style={{ fontFamily: "JetBrains Mono, monospace" }}
              onClick={handleWalletToggle}
              disabled={walletConnecting}
            >
              {walletConnecting ? <Loader2 className="h-3 w-3 animate-spin text-[#14d9c4]" /> : <Dot active={walletConnected} pulse={walletConnected} />}
              <span className={walletConnected ? "text-emerald-400" : "text-[#7888bb]"}>
                {walletConnected ? shortAddress(walletAddress) : "Connect Casper Wallet"}
              </span>
            </button>
            <button
              type="button"
              className="flex items-center gap-1.5 rounded-full border border-[#7888bb]/20 px-3 py-1.5 text-xs"
              style={{ fontFamily: "JetBrains Mono, monospace" }}
              onClick={() => void checkGateway()}
            >
              {gatewayStatus === "checking" ? <Loader2 className="h-3 w-3 animate-spin text-[#14d9c4]" /> : <Activity className="h-3 w-3 text-[#14d9c4]" />}
              <span className={gatewayConnected ? "text-[#14d9c4]" : "text-[#7888bb]"}>{gatewayStatusLabel(gatewayStatus)}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-7xl px-6 py-6">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_340px]">
          <section className="flex min-h-0 flex-col gap-4">
            <div className="flex h-[440px] flex-col rounded-2xl border border-border bg-card">
              <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
                <div className="flex items-center gap-2">
                  <Terminal className="h-4 w-4 text-[#6366f1]" />
                  <span className="text-sm font-medium text-[#e4eaff]" style={{ fontFamily: "Inter, sans-serif" }}>
                    Agent Console
                  </span>
                </div>
                {isFlowActive ? (
                  <button
                    type="button"
                    onClick={resetFlow}
                    className="flex items-center gap-1.5 text-xs text-[#7888bb] transition-colors hover:text-[#e4eaff]"
                    style={{ fontFamily: "Inter, sans-serif" }}
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset
                  </button>
                ) : null}
              </div>

              <div className="scrollbar-hide flex-1 space-y-4 overflow-y-auto px-5 py-4">
                {messages.map((message) => (
                  <ChatBubble key={message.id} msg={message} />
                ))}
                <div ref={chatEndRef} />
              </div>

              <div className="border-t border-border p-4">
                <div className="flex flex-col gap-3 sm:flex-row">
                  <input
                    value={taskInput}
                    onChange={(event) => setTaskInput(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.shiftKey) handleSubmitTask();
                    }}
                    placeholder="Tell YieldBot what blockchain action to prepare…"
                    className="min-h-11 flex-1 rounded-xl border border-white/10 bg-[#07091c] px-4 py-2 text-sm text-[#e4eaff] outline-none transition focus:border-[#14d9c4]/50"
                    style={{ fontFamily: "Inter, sans-serif" }}
                    disabled={isRunning || isExecuting}
                  />
                  <button
                    type="button"
                    onClick={handleSubmitTask}
                    disabled={isRunning || isExecuting || !taskInput.trim()}
                    className="flex min-h-11 items-center justify-center gap-2 rounded-xl px-5 text-sm font-semibold transition-all duration-200 disabled:cursor-not-allowed disabled:opacity-50"
                    style={{
                      fontFamily: "Outfit, sans-serif",
                      background: "linear-gradient(135deg, #14d9c4 0%, #10b0a0 100%)",
                      color: "#07091c",
                      boxShadow: "0 0 24px rgba(20,217,196,0.18)",
                    }}
                  >
                    {isRunning ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bot className="h-4 w-4" />}
                    Run Task
                  </button>
                </div>
                {(walletError || gatewayError) ? (
                  <div className="mt-2 flex flex-col gap-1 text-[11px] text-amber-400" style={{ fontFamily: "Inter, sans-serif" }}>
                    {walletError ? <span>{walletError}</span> : null}
                    {gatewayError ? <span>{gatewayError}</span> : null}
                  </div>
                ) : null}
              </div>
            </div>

            <div>
              <p className="mb-3 text-xs uppercase tracking-widest text-[#7888bb]" style={{ fontFamily: "JetBrains Mono, monospace" }}>
                Suggested Agent Tasks
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {SUGGESTED_TASKS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setTaskInput(item.task);
                      void runTask(item.task);
                    }}
                    disabled={isRunning || isExecuting}
                    className="group relative flex flex-col items-start gap-1.5 rounded-xl border border-border bg-card px-4 py-3.5 text-left transition-all duration-200 hover:scale-[1.01] hover:border-white/10 hover:bg-white/[0.03] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span className="rounded-md border border-[#6366f1]/20 bg-[#6366f1]/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-widest text-[#6366f1]" style={{ fontFamily: "JetBrains Mono, monospace" }}>
                      Intent
                    </span>
                    <span className="text-sm font-semibold text-[#e4eaff]">{item.task}</span>
                    <span className="text-xs text-[#7888bb]" style={{ fontFamily: "Inter, sans-serif" }}>{item.hint}</span>
                  </button>
                ))}
              </div>
            </div>

            {isFlowActive && preparedAction ? (
              <div className="space-y-2.5">
                <p className="mt-2 text-xs uppercase tracking-widest text-[#7888bb]" style={{ fontFamily: "JetBrains Mono, monospace" }}>
                  Agent Response Cards
                </p>

                <FlowCard step={1} label="Prepared Action" status="done" visible={Boolean(preparedAction)}>
                  <div className="mt-1 grid grid-cols-1 gap-3 md:grid-cols-3">
                    <div>
                      <p className="mb-0.5 text-[10px] text-[#7888bb]" style={{ fontFamily: "JetBrains Mono, monospace" }}>ACTION</p>
                      <p className="text-xs font-medium text-[#e4eaff]" style={{ fontFamily: "Inter, sans-serif" }}>{preparedAction.actionType}</p>
                    </div>
                    <div>
                      <p className="mb-0.5 text-[10px] text-[#7888bb]" style={{ fontFamily: "JetBrains Mono, monospace" }}>AMOUNT</p>
                      <p className="text-xs font-medium text-[#e4eaff]" style={{ fontFamily: "JetBrains Mono, monospace" }}>{preparedAction.amount} {preparedAction.asset}</p>
                    </div>
                    <div>
                      <p className="mb-0.5 text-[10px] text-[#7888bb]" style={{ fontFamily: "JetBrains Mono, monospace" }}>TARGET</p>
                      <p className="truncate text-xs font-medium text-[#e4eaff]" style={{ fontFamily: "JetBrains Mono, monospace" }}>{preparedAction.target}</p>
                    </div>
                  </div>
                  <div className="mt-3 rounded-lg border border-white/[0.04] bg-[#07091c]/60 p-3">
                    <p className="mb-2 text-[10px] uppercase tracking-widest text-[#7888bb]" style={{ fontFamily: "JetBrains Mono, monospace" }}>YieldBot plan</p>
                    <ul className="space-y-1 text-xs text-[#94A3B8]" style={{ fontFamily: "Inter, sans-serif" }}>
                      {preparedAction.executionPlan.map((step) => <li key={step}>• {step}</li>)}
                    </ul>
                  </div>
                </FlowCard>

                <FlowCard
                  step={2}
                  label="Magen3 Safety Gateway Check"
                  status={flowStage === "checking" ? "active" : gatewayResponse ? "done" : flowStage === "error" ? "error" : "pending"}
                  visible={["checking", "allowed", "blocked", "review", "executing", "executed", "error"].includes(flowStage)}
                >
                  {flowStage === "checking" ? (
                    <div className="mt-1 flex items-center gap-2">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#6366f1]" />
                      <span className="text-xs text-[#7888bb]" style={{ fontFamily: "Inter, sans-serif" }}>Submitting structured intent to the real /api/agent-gateway/intents endpoint…</span>
                    </div>
                  ) : (
                    <div className="mt-1 grid grid-cols-1 gap-3 md:grid-cols-3">
                      <div>
                        <p className="mb-0.5 text-[10px] text-[#7888bb]" style={{ fontFamily: "JetBrains Mono, monospace" }}>POLICY USED</p>
                        <p className="truncate text-xs font-medium text-[#6366f1]" style={{ fontFamily: "JetBrains Mono, monospace" }}>{auditLog?.policyUsed || "Pending Magen3"}</p>
                      </div>
                      <div>
                        <p className="mb-0.5 text-[10px] text-[#7888bb]" style={{ fontFamily: "JetBrains Mono, monospace" }}>AUDIT ID</p>
                        <p className="text-xs font-medium text-[#e4eaff]" style={{ fontFamily: "JetBrains Mono, monospace" }}>{auditLog?.id || "Not created"}</p>
                      </div>
                      <div>
                        <p className="mb-0.5 text-[10px] text-[#7888bb]" style={{ fontFamily: "JetBrains Mono, monospace" }}>GATEWAY REQUEST</p>
                        <p className="text-xs font-medium text-[#e4eaff]" style={{ fontFamily: "JetBrains Mono, monospace" }}>{gatewayResponse?.gatewayRequest?.id || "Not submitted"}</p>
                      </div>
                    </div>
                  )}
                </FlowCard>

                {gatewayResponse ? (
                  <FlowCard
                    step={3}
                    label="Magen3 Decision"
                    status={decision === "Allowed" ? "done" : decision === "Blocked" ? "error" : "warn"}
                    visible
                  >
                    <div className="mt-1 space-y-3">
                      <div className="flex flex-wrap items-center gap-3">
                        {decision === "Allowed" ? <CheckCircle className="h-4 w-4 text-emerald-400" /> : decision === "Blocked" ? <XCircle className="h-4 w-4 text-red-400" /> : <AlertTriangle className="h-4 w-4 text-amber-400" />}
                        <span className={`text-sm font-semibold ${decisionColor(decision)}`} style={{ fontFamily: "Inter, sans-serif" }}>{decision}</span>
                        <span className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-widest ${riskColors[risk || "Medium"] || "text-[#7888bb]"}`} style={{ fontFamily: "JetBrains Mono, monospace" }}>
                          Risk: {risk || "—"} · {gatewayResponse.result.riskScore}
                        </span>
                      </div>
                      <div className="rounded-lg border border-white/[0.04] bg-[#07091c]/60 p-3">
                        <p className="mb-1 text-[10px] uppercase tracking-widest text-[#7888bb]" style={{ fontFamily: "JetBrains Mono, monospace" }}>Reason</p>
                        <p className="text-xs leading-relaxed text-[#94A3B8]" style={{ fontFamily: "Inter, sans-serif" }}>{gatewayResponse.result.reason}</p>
                        <p className="mt-2 text-xs leading-relaxed text-[#7888bb]" style={{ fontFamily: "Inter, sans-serif" }}>{gatewayResponse.nextAction}</p>
                      </div>
                    </div>
                  </FlowCard>
                ) : null}

                {gatewayResponse ? (
                  <FlowCard
                    step={4}
                    label="Execution Status"
                    status={flowStage === "executing" ? "active" : flowStage === "executed" ? "done" : decision === "Blocked" ? "error" : decision === "Review Required" ? "warn" : "pending"}
                    visible
                  >
                    <div className="mt-1 grid grid-cols-1 gap-3 md:grid-cols-3">
                      <div>
                        <p className="mb-0.5 text-[10px] text-[#7888bb]" style={{ fontFamily: "JetBrains Mono, monospace" }}>STATUS</p>
                        <p className="text-xs font-semibold text-[#e4eaff]" style={{ fontFamily: "JetBrains Mono, monospace" }}>{stageStatus}</p>
                      </div>
                      <div>
                        <p className="mb-0.5 text-[10px] text-[#7888bb]" style={{ fontFamily: "JetBrains Mono, monospace" }}>SIGNED BY</p>
                        <p className="truncate text-xs font-medium text-[#e4eaff]" style={{ fontFamily: "JetBrains Mono, monospace" }}>{auditLog?.executionSignedBy ? shortAddress(auditLog.executionSignedBy) : walletConnected ? shortAddress(walletAddress) : "—"}</p>
                      </div>
                      <div>
                        <p className="mb-0.5 text-[10px] text-[#7888bb]" style={{ fontFamily: "JetBrains Mono, monospace" }}>EXECUTION HASH</p>
                        <div className="flex items-center gap-1.5">
                          <Hash className="h-3 w-3 flex-shrink-0 text-[#7888bb]" />
                          <span className="truncate text-xs text-[#e4eaff]" style={{ fontFamily: "JetBrains Mono, monospace" }}>{executionHash || auditLog?.executionTxHash || "Not submitted"}</span>
                        </div>
                      </div>
                    </div>
                  </FlowCard>
                ) : null}

                {flowStage === "allowed" && gatewayResponse ? (
                  <div className="space-y-3">
                    <button
                      type="button"
                      onClick={handleSignAndSubmit}
                      disabled={!canSign || isExecuting}
                      className="flex w-full items-center justify-center gap-2.5 rounded-xl px-5 py-3.5 text-sm font-semibold transition-all duration-200 hover:scale-[1.01] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
                      style={{
                        fontFamily: "Outfit, sans-serif",
                        background: "linear-gradient(135deg, #14d9c4 0%, #10b0a0 100%)",
                        color: "#07091c",
                        boxShadow: "0 0 24px rgba(20,217,196,0.25)",
                      }}
                    >
                      {isExecuting ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
                      Sign & Submit Approved Action
                      <ArrowRight className="h-4 w-4" />
                    </button>
                    {!walletConnected ? <p className="text-xs text-amber-400">Connect Casper Wallet before signing.</p> : null}
                    {executionError ? <p className="rounded-xl border border-red-400/30 bg-red-400/5 px-4 py-3 text-xs text-red-300">{executionError}</p> : null}
                    <details className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-4">
                      <summary className="cursor-pointer text-xs font-semibold text-[#7888bb]" style={{ fontFamily: "Inter, sans-serif" }}>
                        Advanced fallback: attach a real Casper deploy hash
                      </summary>
                      <div className="mt-3 space-y-2">
                        <p className="text-xs leading-relaxed text-[#7888bb]" style={{ fontFamily: "Inter, sans-serif" }}>
                          Use this only if you executed the approved action manually outside the normal wallet flow. The backend will reject fake or non-64-character hashes.
                        </p>
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <input
                            value={manualHash}
                            onChange={(event) => setManualHash(event.target.value)}
                            placeholder="64-character Casper deploy hash"
                            className="min-h-10 flex-1 rounded-lg border border-white/10 bg-[#07091c] px-3 py-2 text-xs text-[#e4eaff] outline-none focus:border-[#14d9c4]/50"
                            style={{ fontFamily: "JetBrains Mono, monospace" }}
                          />
                          <button
                            type="button"
                            onClick={() => void handleManualExecutionConfirm()}
                            className="rounded-lg border border-[#6366f1]/30 bg-[#6366f1]/10 px-4 text-xs font-semibold text-[#e4eaff]"
                          >
                            Confirm Real Hash
                          </button>
                        </div>
                        {manualError ? <p className="text-xs text-red-300">{manualError}</p> : null}
                      </div>
                    </details>
                  </div>
                ) : null}

                {flowStage === "blocked" ? (
                  <div className="flex w-full items-start gap-3 rounded-xl border border-red-400/30 bg-red-400/5 px-5 py-4">
                    <XCircle className="mt-0.5 h-5 w-5 flex-shrink-0 text-red-400" />
                    <div>
                      <p className="text-sm font-semibold text-red-400">Magen3 blocked this action. YieldBot will not continue.</p>
                      <p className="mt-0.5 text-xs text-[#7888bb]" style={{ fontFamily: "Inter, sans-serif" }}>No signing button is shown because Magen3 did not approve execution.</p>
                    </div>
                  </div>
                ) : null}

                {flowStage === "review" ? (
                  <div className="flex w-full items-start gap-3 rounded-xl border border-amber-400/30 bg-amber-400/5 px-5 py-4">
                    <AlertTriangle className="mt-0.5 h-5 w-5 flex-shrink-0 text-amber-400" />
                    <div>
                      <p className="text-sm font-semibold text-amber-400">This action requires human review before execution.</p>
                      <p className="mt-0.5 text-xs text-[#7888bb]" style={{ fontFamily: "Inter, sans-serif" }}>YieldBot is paused. No wallet signing is available until Magen3 returns an Allowed decision.</p>
                    </div>
                  </div>
                ) : null}

                {flowStage === "executed" ? (
                  <div className="flex w-full items-start gap-3 rounded-xl border border-[#14d9c4]/30 bg-[#14d9c4]/5 px-5 py-4">
                    <CheckCircle className="mt-0.5 h-5 w-5 flex-shrink-0 text-[#14d9c4]" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#14d9c4]">Execution proof recorded.</p>
                      <p className="mt-0.5 truncate text-xs text-[#e4eaff]" style={{ fontFamily: "JetBrains Mono, monospace" }}>{executionHash || auditLog?.executionTxHash}</p>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>

          <aside className="flex flex-col gap-4">
            <div className="rounded-2xl border border-border bg-card p-5">
              <p className="mb-4 text-[10px] uppercase tracking-widest text-[#7888bb]" style={{ fontFamily: "JetBrains Mono, monospace" }}>
                Integrations
              </p>
              <div className="space-y-2.5">
                <IntegrationRow
                  icon={<Wallet className="h-4 w-4" />}
                  label="Casper Wallet"
                  connected={walletConnected}
                  status={walletConnecting ? "Connecting" : walletConnected ? "Connected" : "Disconnected"}
                  onClick={handleWalletToggle}
                />
                <IntegrationRow
                  icon={<Shield className="h-4 w-4" />}
                  label="Magen3 Safety Gateway"
                  connected={gatewayConnected}
                  status={gatewayStatusLabel(gatewayStatus)}
                  accent
                  onClick={() => void checkGateway()}
                />
              </div>
              <p className={`mt-3 text-[10px] leading-relaxed ${gatewayConnected ? "text-[#7888bb]" : "text-amber-400/80"}`} style={{ fontFamily: "Inter, sans-serif" }}>
                {gatewayConnected
                  ? "Every prepared blockchain action is checked by Magen3 before YieldBot shows wallet signing."
                  : "Gateway not connected. YieldBot can prepare actions, but this demo will not sign or submit them without Magen3 approval."}
              </p>
            </div>

            <div className="rounded-2xl border border-border bg-card p-5">
              <div className="mb-4 flex items-center justify-between">
                <p className="text-[10px] uppercase tracking-widest text-[#7888bb]" style={{ fontFamily: "JetBrains Mono, monospace" }}>
                  Magen3 Connection Settings
                </p>
                <button type="button" onClick={() => void checkGateway()} className="text-[#7888bb] hover:text-[#e4eaff]">
                  <RefreshCw className={`h-3.5 w-3.5 ${gatewayStatus === "checking" ? "animate-spin" : ""}`} />
                </button>
              </div>
              <div className="space-y-3">
                <label className="block">
                  <span className="mb-1 block text-[10px] uppercase tracking-widest text-[#7888bb]" style={{ fontFamily: "JetBrains Mono, monospace" }}>API Base URL</span>
                  <input
                    value={apiBase}
                    onChange={(event) => setApiBase(event.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-[#07091c] px-3 py-2 text-xs text-[#e4eaff] outline-none focus:border-[#14d9c4]/50"
                    style={{ fontFamily: "JetBrains Mono, monospace" }}
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[10px] uppercase tracking-widest text-[#7888bb]" style={{ fontFamily: "JetBrains Mono, monospace" }}>Agent ID</span>
                  <input
                    value={agentId}
                    onChange={(event) => setAgentId(event.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-[#07091c] px-3 py-2 text-xs text-[#e4eaff] outline-none focus:border-[#14d9c4]/50"
                    style={{ fontFamily: "JetBrains Mono, monospace" }}
                  />
                </label>
                <label className="block">
                  <span className="mb-1 flex items-center gap-1 text-[10px] uppercase tracking-widest text-[#7888bb]" style={{ fontFamily: "JetBrains Mono, monospace" }}><Lock className="h-3 w-3" /> API Key if required</span>
                  <input
                    type="password"
                    value={apiKey}
                    onChange={(event) => setApiKey(event.target.value)}
                    placeholder="Optional x-magen3-agent-key"
                    className="w-full rounded-lg border border-white/10 bg-[#07091c] px-3 py-2 text-xs text-[#e4eaff] outline-none focus:border-[#14d9c4]/50"
                    style={{ fontFamily: "JetBrains Mono, monospace" }}
                  />
                </label>
              </div>
              <div className="mt-4 space-y-0">
                <StatRow label="Gateway status" value={gatewayStatusLabel(gatewayStatus)} />
                <StatRow label="Policy sync status" value={policyStatus} />
                <StatRow label="Endpoint" value="/api/agent-gateway/intents" mono />
              </div>
            </div>

            <div className="rounded-2xl border border-border bg-card p-5">
              <p className="mb-4 text-[10px] uppercase tracking-widest text-[#7888bb]" style={{ fontFamily: "JetBrains Mono, monospace" }}>
                Agent Info
              </p>
              <div className="space-y-0">
                <StatRow label="Agent ID" value={agentId || "Not set"} mono />
                <StatRow label="Wallet" value={walletConnected ? shortAddress(walletAddress) : "Disconnected"} mono />
                <StatRow label="API Status" value={gatewayConnected ? gatewayHealth?.service || "magen3-api" : "Not connected"} />
                <StatRow label="Network" value={networkLabel} />
                <StatRow label="Version" value={gatewayHealth?.version || "External app v0.1.0"} mono />
              </div>
            </div>

            {gatewayConnected ? (
              <div className="rounded-2xl border border-[#6366f1]/20 bg-[#6366f1]/5 p-5">
                <div className="mb-4 flex items-center gap-2">
                  <Shield className="h-4 w-4 text-[#6366f1]" />
                  <p className="text-xs font-semibold text-[#e4eaff]">Magen3 Safety Gateway</p>
                </div>
                <div className="space-y-0">
                  <StatRow label="Base URL" value={apiBase} mono />
                  <StatRow label="Auth mode" value={gatewaySpec?.authRequired ? "API key required" : "Open/demo"} />
                  <StatRow label="Storage" value={gatewayHealth?.storage || "Unknown"} />
                  <StatRow label="Contract" value={gatewayHealth?.casper?.contractConfigured ? "Configured" : "Missing"} />
                </div>
                <div className="mt-3 flex items-center gap-1.5 text-[10px] text-[#6366f1]" style={{ fontFamily: "Inter, sans-serif" }}>
                  <Link2 className="h-3 w-3" />
                  External integration only — YieldBot keeps its own product identity
                </div>
              </div>
            ) : null}

            {gatewayResponse ? (
              <div className="rounded-2xl border border-border bg-card p-5">
                <p className="mb-4 text-[10px] uppercase tracking-widest text-[#7888bb]" style={{ fontFamily: "JetBrains Mono, monospace" }}>
                  Latest Audit Record
                </p>
                <div className="space-y-0">
                  <StatRow label="Audit ID" value={gatewayResponse.auditLog.id} mono />
                  <StatRow label="Action" value={gatewayResponse.auditLog.action} />
                  <StatRow label="Decision" value={gatewayResponse.result.decision} />
                  <StatRow label="Risk Level" value={`${gatewayResponse.result.risk} (${gatewayResponse.result.riskScore})`} />
                  <StatRow label="Execution" value={stageStatus} mono />
                  {(executionHash || gatewayResponse.auditLog.executionTxHash) ? (
                    <StatRow label="Tx Hash" value={shortAddress(executionHash || gatewayResponse.auditLog.executionTxHash || "", 10, 8)} mono />
                  ) : null}
                </div>
              </div>
            ) : null}
          </aside>
        </div>
      </main>

      <style>{`
        .scrollbar-hide::-webkit-scrollbar { display: none; }
        .scrollbar-hide { -ms-overflow-style: none; scrollbar-width: none; }
      `}</style>
    </div>
  );
}

export default App;
