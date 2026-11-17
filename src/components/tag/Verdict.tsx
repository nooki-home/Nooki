import clsx from "clsx";

export type VerdictKind = "buy_now" | "wait" | "buy_if_needed" | "insufficient_data";

const MAP: Record<VerdictKind, { label: string; cls: string }> = {
  buy_now: { label: "Good time to buy", cls: "text-accent-text" },
  wait: { label: "Wait for a better price", cls: "text-text" },
  buy_if_needed: { label: "Buy if you need it", cls: "text-muted" },
  insufficient_data: { label: "Not enough price history", cls: "text-muted" },
};

export function verdictLabel(v: VerdictKind) {
  return MAP[v].label;
}

/**
 * The rules engine's verdict, set as a statement rather than a button: the
 * whole row is the link. Only "good time to buy" takes the accent.
 */
export function Verdict({ verdict, className }: { verdict: VerdictKind; className?: string }) {
  const { label, cls } = MAP[verdict];
  return <span className={clsx("text-[0.875rem] font-semibold", cls, className)}>{label}</span>;
}
