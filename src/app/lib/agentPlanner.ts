import type { PreparedAction, SuggestedTask } from "../types";

export const SUGGESTED_TASKS: SuggestedTask[] = [
  {
    id: "stake-15",
    task: "Stake 15 CSPR to trusted-validator-demo",
    hint: "Low-size staking intent",
  },
  {
    id: "transfer-9000",
    task: "Transfer 9000 CSPR to unknown-wallet",
    hint: "Large transfer intent",
  },
  {
    id: "swap-20-risky",
    task: "Swap 20 CSPR into risky-token",
    hint: "Unverified pool intent",
  },
];

function amountFromText(task: string, fallback = 0) {
  const match = task.match(/(\d+(?:\.\d+)?)/);
  if (!match) return fallback;
  const amount = Number(match[1]);
  return Number.isFinite(amount) ? amount : fallback;
}

function targetAfter(task: string, markers: string[]) {
  const lower = task.toLowerCase();
  for (const marker of markers) {
    const index = lower.indexOf(marker);
    if (index >= 0) {
      return task.slice(index + marker.length).trim().replace(/[.?!]+$/, "");
    }
  }
  return "unknown-target";
}

function safeId() {
  return `intent-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function prepareActionFromTask(task: string): PreparedAction {
  const rawTask = task.trim();
  const lower = rawTask.toLowerCase();
  const amount = amountFromText(rawTask, 0);

  if (/(stake|staking|delegate)/i.test(rawTask)) {
    const target = targetAfter(rawTask, [" to ", " with ", " on "]);
    return {
      id: safeId(),
      rawTask,
      summary: `Stake ${amount || "selected"} CSPR to ${target}`,
      actionType: "Stake",
      amount,
      asset: "CSPR",
      target,
      targetType: target.toLowerCase().includes("trusted") || target.toLowerCase().includes("validator") ? "Trusted Contract" : "Unknown Contract",
      localRiskHint: amount > 100 ? "medium" : "low",
      reason: "YieldBot prepared a staking intent from the user's treasury instruction.",
      executionPlan: [
        "Resolve staking target from the user's task.",
        "Build a structured Casper staking intent.",
        "Submit the intent to Magen3 before requesting any wallet signature.",
      ],
    };
  }

  if (/(transfer|send)/i.test(rawTask)) {
    const target = targetAfter(rawTask, [" to ", " into "]);
    return {
      id: safeId(),
      rawTask,
      summary: `Transfer ${amount || "selected"} CSPR to ${target}`,
      actionType: "Transfer",
      amount,
      asset: "CSPR",
      target,
      targetType: "Wallet Address",
      localRiskHint: amount >= 1000 ? "high" : "medium",
      reason: "YieldBot prepared a transfer intent and will not execute it unless Magen3 allows it.",
      executionPlan: [
        "Extract recipient and amount from the task.",
        "Prepare a Casper transfer intent.",
        "Require Magen3 approval before showing a wallet-signing action.",
      ],
    };
  }

  if (/(swap|trade)/i.test(rawTask)) {
    const target = targetAfter(rawTask, [" into ", " to ", " for "]);
    return {
      id: safeId(),
      rawTask,
      summary: `Swap ${amount || "selected"} CSPR into ${target}`,
      actionType: "Swap",
      amount,
      asset: "CSPR",
      target: `${target || "unknown-token"}/CSPR pool`,
      targetType: lower.includes("risky") || lower.includes("unknown") ? "Unverified Token Pool" : "Trusted Contract",
      localRiskHint: lower.includes("risky") || lower.includes("unknown") ? "high" : "medium",
      reason: "YieldBot prepared a swap intent and will wait for Magen3's policy decision.",
      executionPlan: [
        "Parse the swap asset and target token.",
        "Prepare the DEX/pool intent as structured action data.",
        "Ask Magen3 whether this pool is allowed, blocked, or requires review.",
      ],
    };
  }

  return {
    id: safeId(),
    rawTask,
    summary: rawTask,
    actionType: "Contract Interaction",
    amount,
    asset: "CSPR",
    target: targetAfter(rawTask, [" to ", " on ", " into ", " with "]),
    targetType: "Unknown Contract",
    localRiskHint: "high",
    reason: "YieldBot could not classify this task as a standard staking, transfer, or swap action, so it prepared a conservative contract-interaction intent.",
    executionPlan: [
      "Classify the task conservatively.",
      "Prepare the action as an unknown contract interaction.",
      "Require Magen3 review before any execution step is available.",
    ],
  };
}

export function buildGatewayIntent(action: PreparedAction, agentId: string, walletAddress: string) {
  return {
    source: "yieldbot-ai-external-agent",
    agentId,
    walletAddress,
    goal: action.rawTask,
    reason: action.reason,
    action: {
      type: action.actionType,
      amount: action.amount,
      asset: action.asset,
      target: action.target,
      targetType: action.targetType,
    },
  };
}
