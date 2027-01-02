"use client";

import { useId } from "react";
import clsx from "clsx";

/** Native-control classes from DESIGN.md (44 px, 1px muted border, 3px radius, periwinkle focus ring). */
export const inputClass =
  "mt-1 min-h-11 w-full rounded-control border border-muted bg-surface px-3 text-[1rem] text-text placeholder:text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-60 aria-[invalid=true]:border-negative";
export const primaryButton =
  "inline-flex min-h-11 items-center justify-center rounded-control bg-accent px-4 text-[0.9375rem] font-medium text-accent-contrast hover:bg-[var(--chart-peri-2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus active:opacity-90 disabled:opacity-60";
export const secondaryButton =
  "inline-flex min-h-11 items-center justify-center rounded-control border border-text bg-transparent px-4 text-[0.9375rem] font-medium text-text hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus active:opacity-90 disabled:opacity-60";
/** A link on its own line: cobalt, underlined on hover. */
export const textLink = "hit-24 font-medium text-accent-text underline-offset-[0.2em] hover:underline";
/** A link inside a sentence: cobalt and underlined, so it stands out from the words around it. */
export const inlineLink = "hit-24 font-medium text-accent-text underline underline-offset-[0.2em]";

/** An on/off switch row: label, one line of description, and the state in words. */
export function Switch({
  label,
  description,
  checked,
  disabled,
  onChange,
  children,
}: {
  label: string;
  description?: React.ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
  children?: React.ReactNode;
}) {
  const labelId = useId();
  const descId = useId();
  return (
    <div className="px-4 py-3">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p id={labelId} className="text-[1rem] font-semibold leading-snug text-text">
            {label}
          </p>
          {description && (
            <div id={descId} className="text-[0.875rem] text-muted">
              {description}
            </div>
          )}
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          aria-labelledby={labelId}
          aria-describedby={description ? descId : undefined}
          disabled={disabled}
          onClick={() => onChange(!checked)}
          className="flex min-h-11 shrink-0 items-center gap-2.5 rounded-control px-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-60"
        >
          <span className="text-[0.9375rem] text-text">{checked ? "On" : "Off"}</span>
          <span
            aria-hidden="true"
            className={clsx(
              "relative inline-flex h-6 w-11 items-center rounded-control border transition-colors duration-[var(--dur-micro)]",
              checked ? "border-accent bg-accent" : "border-muted bg-shelf",
            )}
          >
            <span
              className={clsx(
                "absolute left-0.5 top-0.5 h-5 w-5 rounded-control bg-surface transition-transform duration-[var(--dur-micro)]",
                checked ? "translate-x-5" : "translate-x-0",
              )}
            />
          </span>
        </button>
      </div>
      {children}
    </div>
  );
}

/** Outcome of a save: an error (role=alert) or a quiet confirmation (role=status). */
export function SaveNote({ error, saved, className }: { error?: string | null; saved?: string | null; className?: string }) {
  if (error) {
    return (
      <p role="alert" className={clsx("border-l-2 border-negative pl-2 text-[0.875rem] text-text", className)}>
        {error}
      </p>
    );
  }
  if (saved) {
    return (
      <p role="status" className={clsx("text-[0.875rem] text-muted", className)}>
        {saved}
      </p>
    );
  }
  return null;
}

/** Shown on a section whose controls write, while sample data is on. */
export function ReadOnlyNote({ className }: { className?: string }) {
  return <p className={clsx("text-[0.875rem] text-muted", className)}>Sample data is read-only. Turn off sample data to change this.</p>;
}
