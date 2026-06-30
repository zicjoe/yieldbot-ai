import { Bot } from "lucide-react";
import type { ChatMessage } from "../types";

export function ChatBubble({ msg }: { msg: ChatMessage }) {
  const isAgent = msg.role === "agent";
  return (
    <div className={`flex items-start gap-2.5 ${isAgent ? "" : "flex-row-reverse"}`}>
      {isAgent ? (
        <div className="mt-0.5 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg border border-[#14d9c4]/20 bg-[#14d9c4]/10">
          <Bot className="h-3.5 w-3.5 text-[#14d9c4]" />
        </div>
      ) : null}
      <div className={`max-w-[85%] ${isAgent ? "" : "flex flex-col items-end"}`}>
        <div
          className={`rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
            isAgent
              ? "rounded-tl-sm border border-white/[0.06] bg-[#0d1228] text-[#e4eaff]"
              : "rounded-tr-sm border border-[#6366f1]/30 bg-[#6366f1]/20 text-[#e4eaff]"
          }`}
          style={{ fontFamily: "Inter, sans-serif" }}
        >
          {msg.text}
        </div>
        <span className="mt-1 px-1 text-[10px] text-[#7888bb]" style={{ fontFamily: "JetBrains Mono, monospace" }}>
          {msg.ts}
        </span>
      </div>
    </div>
  );
}
