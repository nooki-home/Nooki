import clsx from "clsx";
import { Card } from "./Card";

export function Stat({
  label,
  value,
  delta,
  deltaTone = "neutral",
  className,
}: {
  label: string;
  value: React.ReactNode;
  delta?: React.ReactNode;
  deltaTone?: "positive" | "negative" | "neutral";
  className?: string;
}) {
  return (
    <Card className={className}>
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-text">{value}</p>
      {delta != null && (
        <p
          className={clsx(
            "mt-1 text-xs font-medium",
            deltaTone === "positive" && "text-positive",
            deltaTone === "negative" && "text-negative",
            deltaTone === "neutral" && "text-muted",
          )}
        >
          {delta}
        </p>
      )}
    </Card>
  );
}
