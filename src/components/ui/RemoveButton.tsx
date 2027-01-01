"use client";

import { useState } from "react";
import clsx from "clsx";
import { Trash2 } from "lucide-react";

const link = "min-h-11 text-[0.875rem] font-medium underline underline-offset-2 disabled:text-muted";

/**
 * A trash button that asks once before it acts: there is no undo behind it.
 * "corner" sits in the top-right of its row (the row needs `relative` and right padding, `ROW_WITH_REMOVE`);
 * "inline" sits in a row of other buttons. The question ("Yes, remove" / "Keep") always opens in the flow.
 */
export function RemoveButton({ what, disabled, onRemove, placement = "corner" }: { what: string; disabled?: boolean; onRemove: () => void; placement?: "corner" | "inline" }) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button
        type="button"
        disabled={disabled}
        title={`Remove ${what}`}
        aria-label={`Remove ${what}`}
        onClick={() => setAsking(true)}
        className={clsx(
          "inline-flex size-11 shrink-0 items-center justify-center rounded-control text-muted transition-colors hover:bg-surface-2 hover:text-negative disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted",
          placement === "corner" && "absolute right-1.5 top-1.5",
        )}
      >
        <Trash2 className="size-[1.125rem]" aria-hidden strokeWidth={1.75} />
      </button>
    );
  }
  return (
    <span role="group" aria-label={`Remove ${what}?`} className={clsx("flex items-center gap-4", placement === "corner" && "mt-1")}>
      <span className="text-[0.875rem] text-muted">Remove this?</span>
      <button type="button" autoFocus disabled={disabled} className={`${link} text-negative`} onClick={() => { setAsking(false); onRemove(); }}>Yes, remove</button>
      <button type="button" className={link} onClick={() => setAsking(false)}>Keep</button>
    </span>
  );
}

/** Classes for a list row that carries a corner RemoveButton. */
export const ROW_WITH_REMOVE = "relative py-3 pl-4 pr-14";
