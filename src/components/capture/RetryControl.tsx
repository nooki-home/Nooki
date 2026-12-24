"use client";

import { useId, useState } from "react";
import { Loader2 } from "lucide-react";
import { secondaryBtn } from "./styles";

/** "Read it again", with the option to ask the stronger model (writes retry-<n>.json). */
export function RetryControl({ onRetry, disabled, note }: { onRetry(opus: boolean): Promise<void>; disabled?: boolean; note?: string }) {
  const id = useId();
  const [opus, setOpus] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button
          type="button"
          disabled={disabled || busy}
          onClick={() => {
            setBusy(true);
            setError(null);
            onRetry(opus).catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not ask for another read.")).finally(() => setBusy(false));
          }}
          className={secondaryBtn}
        >
          {busy && <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />}
          Read it again
        </button>
        <label htmlFor={`${id}-opus`} className="flex min-h-11 items-center gap-2 text-[0.9375rem] text-text">
          <input id={`${id}-opus`} type="checkbox" checked={opus} disabled={disabled || busy} onChange={(e) => setOpus(e.target.checked)} className="size-5 accent-[var(--color-accent-2)]" />
          Use Opus (slower, for hard-to-read receipts)
        </label>
      </div>
      {note && <p className="mt-1 text-[0.8125rem] text-muted">{note}</p>}
      {error && <p role="alert" className="mt-1 text-[0.875rem] text-negative">{error}</p>}
    </div>
  );
}
