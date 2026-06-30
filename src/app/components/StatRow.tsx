export function StatRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-white/[0.04] py-2 last:border-0">
      <span className="text-xs text-[#7888bb]" style={{ fontFamily: "Inter, sans-serif" }}>
        {label}
      </span>
      <span
        className={`truncate text-right text-xs text-[#e4eaff] ${mono ? "font-mono" : "font-medium"}`}
        style={{ fontFamily: mono ? "JetBrains Mono, monospace" : "Inter, sans-serif" }}
        title={value}
      >
        {value}
      </span>
    </div>
  );
}
