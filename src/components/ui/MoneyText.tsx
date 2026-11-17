import clsx from "clsx";
import { formatSGD } from "@/lib/format";

export function MoneyText({ amount, className }: { amount: number; className?: string }) {
  return <span className={clsx("tabular-nums", className)}>{formatSGD(amount)}</span>;
}
