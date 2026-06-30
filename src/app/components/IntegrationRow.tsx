import type { ReactNode } from "react";
import { Dot } from "./Dot";

export function IntegrationRow({
  icon,
  label,
  connected,
  status,
  accent,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  connected: boolean;
  status: string;
  accent?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      className={`group flex w-full items-center justify-between rounded-xl border px-3 py-3 text-left transition-all duration-300 ${
        connected
          ? accent
            ? "border-[#6366f1]/30 bg-[#6366f1]/5"
            : "border-[#14d9c4]/20 bg-[#14d9c4]/5"
          : "border-white/5 bg-white/[0.02]"
      } ${onClick ? "cursor-pointer" : "cursor-default"}`}
      onClick={onClick}
    >
      <div className="flex items-center gap-2.5">
        <span className={`text-base transition-colors ${connected ? (accent ? "text-[#6366f1]" : "text-[#14d9c4]") : "text-[#7888bb]"}`}>
          {icon}
        </span>
        <span className="text-sm font-medium text-[#e4eaff]" style={{ fontFamily: "Inter, sans-serif" }}>
          {label}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <span
          className={`text-[10px] font-medium uppercase tracking-widest ${
            connected ? (accent ? "text-[#6366f1]" : "text-[#14d9c4]") : "text-[#7888bb]"
          }`}
          style={{ fontFamily: "JetBrains Mono, monospace" }}
        >
          {status}
        </span>
        <Dot active={connected} pulse={connected} />
      </div>
    </button>
  );
}
