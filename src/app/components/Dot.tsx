export function Dot({ active, pulse }: { active: boolean; pulse?: boolean }) {
  return (
    <span className="relative inline-flex h-2 w-2 items-center justify-center">
      <span className={`block h-2 w-2 rounded-full ${active ? "bg-emerald-400" : "bg-[#7888bb]"}`} />
      {active && pulse ? <span className="absolute inset-0 rounded-full bg-emerald-400 opacity-60 animate-ping" /> : null}
    </span>
  );
}
