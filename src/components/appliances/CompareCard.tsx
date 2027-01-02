"use client";

// The way into Compare: a card on Appliances and a link on each model's page, and the list of tracked models
// that Compare offers when no shortlist is open (so its empty state never sends you round in a circle).
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { Dataset } from "@/core/domain/dataset";
import { applianceTitle } from "@/lib/appliances";
import { plural } from "@/lib/format";
import { applianceHref } from "@/lib/view/routes";

export const COMPARE_HREF = "/appliances/compare";

/** Open shortlists with something on them, biggest first. */
export function openShortlists(ds: Dataset) {
  return ds.shortlists.filter((s) => s.status === "open" && s.items.length > 0).sort((a, b) => b.items.length - a.items.length);
}

/** "Shopping for a new one? Compare the 3 models on Replace kitchen fridge", or a way to start one. */
export function CompareCard({ ds, className = "" }: { ds: Dataset; className?: string }) {
  const lists = openShortlists(ds);
  if (lists.length === 0 && ds.appliances.length === 0) return null;
  const top = lists[0];
  const line = top
    ? lists.length === 1
      ? `Compare the ${plural(top.items.length, "model")} on \u201c${top.name}\u201d`
      : `Compare your ${plural(lists.length, "shortlist")}`
    : `Compare ${plural(ds.appliances.length, "model")} Nooki tracks`;
  return (
    <Link href={COMPARE_HREF} className={`sheet group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-surface-2 ${className}`}>
      <span className="min-w-0 flex-1">
        <span className="block text-[0.875rem] text-muted">Shopping for a new one?</span>
        <span className="block text-[1rem] font-semibold text-accent-text">{line}</span>
      </span>
      <ChevronRight className="size-5 shrink-0 text-muted transition-transform group-hover:translate-x-0.5" aria-hidden />
    </Link>
  );
}

/** The models Nooki tracks, each linking to its page, where it can be added to a shortlist. */
export function TrackedModels({ ds }: { ds: Dataset }) {
  if (ds.appliances.length === 0) return null;
  return (
    <ul className="divide-y divide-hairline border-t border-hairline">
      {ds.appliances.map((a) => (
        <li key={a.id}>
          <Link href={applianceHref(a.id)} className="group flex min-h-12 items-center gap-3 px-4 py-2.5 hover:bg-surface-2">
            <span className="min-w-0 flex-1">
              <span className="block text-[0.9375rem] font-semibold text-text">{applianceTitle(a)}</span>
              <span className="block text-[0.8125rem] text-muted">{a.modelNumber}</span>
            </span>
            <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}
