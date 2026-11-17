import clsx from "clsx";

export function Card({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div className={clsx("rounded-card border border-border bg-surface p-4 shadow-card", className)} {...props} />
  );
}
