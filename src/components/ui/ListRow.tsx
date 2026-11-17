import Link from "next/link";
import clsx from "clsx";
import { ChevronRight } from "lucide-react";

export function ListRow({
  title,
  subtitle,
  leading,
  trailing,
  href,
  className,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  href?: string;
  className?: string;
}) {
  const cls = clsx(
    "flex items-center gap-3 border-b border-border px-1 py-3 last:border-b-0",
    href && "hover:bg-surface-2",
    className,
  );
  const body = (
    <>
      {leading && <div className="shrink-0 text-muted">{leading}</div>}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-text">{title}</p>
        {subtitle && <p className="truncate text-xs text-muted">{subtitle}</p>}
      </div>
      {trailing && <div className="shrink-0 text-sm text-text">{trailing}</div>}
      {href && <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />}
    </>
  );
  return href ? (
    <Link href={href} className={cls}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}
