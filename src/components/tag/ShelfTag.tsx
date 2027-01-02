import Link from "next/link";
import clsx from "clsx";
import { ChevronRight } from "lucide-react";
import { Verdict, type VerdictKind } from "./Verdict";
import { formatSGD } from "@/lib/format";

export type ShelfTagProps = {
  /** Left out on the product's own page: the tag is then not a link and leads with the store. */
  href?: string;
  name: string;
  pack: string;
  /** What you would pay for one pack today, after the store's offer. */
  price: number;
  /** Shelf price before the offer, shown struck through when higher. */
  wasPrice?: number;
  /** Price per basis, e.g. 0.315 for "per 100 g". */
  unitPrice: number;
  unitBasis: string;
  /** Household average unit price paid, same basis. */
  usualUnitPrice?: number;
  retailer: string;
  seen: string;
  verdict?: VerdictKind;
  promo?: string;
  className?: string;
  style?: React.CSSProperties;
};

const money = formatSGD;

/**
 * Nooki's signature: a price tag set on the sheet. The shelf price large in
 * mono, the unit price it rests on, and what this household usually pays.
 */
export function ShelfTag({
  href,
  name,
  pack,
  price,
  wasPrice,
  unitPrice,
  unitBasis,
  usualUnitPrice,
  retailer,
  seen,
  verdict,
  promo,
  className,
  style,
}: ShelfTagProps) {
  const below = usualUnitPrice !== undefined && unitPrice < usualUnitPrice;
  const pct = below && usualUnitPrice ? Math.round(((usualUnitPrice - unitPrice) / usualUnitPrice) * 100) : 0;
  const [dollars, cents] = price.toFixed(2).split(".");

  const inner = (
    <>
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-[1.0625rem] font-semibold leading-snug text-text">{href ? name : retailer}</p>
          <p className="mt-0.5 text-[0.875rem] text-muted">
            {href ? `${pack}, ${retailer}` : pack}, seen {seen}
          </p>
          {promo && <p className="mt-0.5 text-[0.875rem] text-muted">Store offer: {promo}</p>}
        </div>
        <div className="flex items-start">
          <div className="text-right">
            <p className="flex items-start justify-end text-text" aria-label={money(price)}>
              <span className="mr-0.5 mt-1 text-[0.8125rem] font-medium">S$</span>
              <span className="font-display text-[2.25rem] leading-none tracking-[-0.02em]">{dollars}</span>
              <span className="font-display mt-0.5 text-[1.125rem] leading-none">{cents}</span>
            </p>
            {wasPrice !== undefined && wasPrice - price >= 0.01 && (
              <p className="font-num mt-1 text-[0.8125rem] text-muted">
                <span className="sr-only">was </span>
                <s>{money(wasPrice)}</s>
              </p>
            )}
            {below && (
              <p className="mt-1.5 text-[0.9375rem] font-semibold text-positive">
                <span className="font-num">−{pct}%</span> vs usual
              </p>
            )}
          </div>
          {href && <ChevronRight className="ml-1 mt-1 size-4 shrink-0 text-muted transition-transform duration-[var(--dur-micro)] group-hover:translate-x-0.5" aria-hidden />}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t border-hairline pt-2.5 text-[0.875rem]">
        <span className="text-muted">
          <span className="font-num text-text">{money(unitPrice)}</span> per {unitBasis}
          {usualUnitPrice !== undefined && (
            <>
              , you usually pay <span className="font-num text-text">{money(usualUnitPrice)}</span>
            </>
          )}
        </span>
        {verdict && <Verdict verdict={verdict} />}
      </div>
    </>
  );
  if (!href) return <div style={style} className={clsx("px-4 py-4", className)}>{inner}</div>;
  return (
    <Link href={href} style={style} className={clsx("group block px-4 py-4 transition-colors duration-[var(--dur-micro)] hover:bg-surface-2", className)}>
      {inner}
    </Link>
  );
}
