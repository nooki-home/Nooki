"use client";

import { useId, useState } from "react";
import type { AlertRow } from "@/lib/settings";

function Switch({ label, description, initial }: { label: string; description: string; initial: boolean }) {
  const [on, setOn] = useState(initial);
  const labelId = useId();
  const descId = useId();
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <div className="min-w-0">
        <p id={labelId} className="text-[1rem] font-semibold leading-snug text-text">
          {label}
        </p>
        <p id={descId} className="text-[0.875rem] text-muted">
          {description}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-labelledby={labelId}
        aria-describedby={descId}
        onClick={() => setOn((v) => !v)}
        className="flex min-h-11 shrink-0 items-center gap-2.5 rounded-control px-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        <span className="text-[0.9375rem] text-text">{on ? "On" : "Off"}</span>
        <span
          aria-hidden="true"
          className={`relative inline-flex h-6 w-11 items-center rounded-control border transition-colors duration-[var(--dur-micro)] ${
            on ? "border-accent bg-accent" : "border-muted bg-shelf"
          }`}
        >
          <span
            className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-control bg-surface transition-transform duration-[var(--dur-micro)] ${
              on ? "translate-x-5" : "translate-x-0"
            }`}
          />
        </span>
      </button>
    </div>
  );
}

/** Alert on/off switches. Prototype-local state only; nothing is saved. */
export function AlertSwitches({ rows }: { rows: AlertRow[] }) {
  return (
    <ul className="divide-y divide-hairline">
      {rows.map((r) => (
        <li key={r.eventType}>
          <Switch label={r.title} description={r.threshold} initial={r.enabled} />
        </li>
      ))}
    </ul>
  );
}
