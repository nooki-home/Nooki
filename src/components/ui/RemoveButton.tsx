"use client";

import { useState } from "react";

const link = "min-h-11 text-[0.8125rem] font-medium underline underline-offset-2 disabled:text-muted";

/** A small Remove link that asks once before it acts: there is no undo behind it. */
export function RemoveButton({ what, disabled, onRemove }: { what: string; disabled?: boolean; onRemove: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return <button type="button" disabled={disabled} className={link} aria-label={`Remove ${what}`} onClick={() => setAsking(true)}>Remove</button>;
  }
  return (
    <span role="group" aria-label={`Remove ${what}?`} className="inline-flex items-center gap-4">
      <button type="button" autoFocus disabled={disabled} className={`${link} text-negative`} onClick={() => { setAsking(false); onRemove(); }}>Yes, remove</button>
      <button type="button" className={link} onClick={() => setAsking(false)}>Keep</button>
    </span>
  );
}
