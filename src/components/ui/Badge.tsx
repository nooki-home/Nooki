import clsx from "clsx";

export type BadgeTone = "neutral" | "positive" | "warning" | "negative" | "accent";

const tones: Record<BadgeTone, string> = {
  neutral: "bg-surface-2 text-muted",
  positive: "bg-positive/15 text-positive",
  warning: "bg-warning/15 text-warning",
  negative: "bg-negative/15 text-negative",
  accent: "bg-accent/20 text-accent-text",
};

export function Badge({
  tone = "neutral",
  className,
  ...props
}: React.ComponentProps<"span"> & { tone?: BadgeTone }) {
  return (
    <span
      className={clsx("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium", tones[tone], className)}
      {...props}
    />
  );
}
