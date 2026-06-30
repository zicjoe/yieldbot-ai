import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle, Circle, Loader2, XCircle } from "lucide-react";

type FlowCardStatus = "pending" | "active" | "done" | "error" | "warn";

export function FlowCard({
  step,
  label,
  children,
  status,
  visible,
}: {
  step: number;
  label: string;
  children: ReactNode;
  status: FlowCardStatus;
  visible: boolean;
}) {
  if (!visible) return null;

  const statusIcon = {
    pending: <Circle className="h-3 w-3 text-[#7888bb]" />,
    active: <Loader2 className="h-3 w-3 animate-spin text-[#14d9c4]" />,
    done: <CheckCircle className="h-3 w-3 text-[#14d9c4]" />,
    error: <XCircle className="h-3 w-3 text-red-400" />,
    warn: <AlertTriangle className="h-3 w-3 text-amber-400" />,
  }[status];

  const borderColor = {
    pending: "border-white/5",
    active: "border-[#14d9c4]/30",
    done: "border-[#14d9c4]/20",
    error: "border-red-400/30",
    warn: "border-amber-400/30",
  }[status];

  return (
    <div className={`rounded-xl border bg-white/[0.02] px-4 py-3 transition-all duration-500 ${borderColor}`}>
      <div className="mb-1.5 flex items-center gap-2">
        <span className="text-[10px] font-medium tracking-widest text-[#7888bb]" style={{ fontFamily: "JetBrains Mono, monospace" }}>
          STEP {step.toString().padStart(2, "0")}
        </span>
        {statusIcon}
        <span className="ml-0.5 text-xs font-semibold text-[#e4eaff]" style={{ fontFamily: "Inter, sans-serif" }}>
          {label}
        </span>
      </div>
      {children}
    </div>
  );
}
