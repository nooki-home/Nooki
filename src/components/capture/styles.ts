// Control classes shared by the capture and review screens (DESIGN.md: Controls). 44 px targets.
export const primaryBtn =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-control bg-accent px-4 text-[0.9375rem] font-medium text-accent-contrast hover:bg-[var(--chart-peri-2)] disabled:cursor-not-allowed disabled:opacity-50";
export const secondaryBtn =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-control border border-border bg-surface px-4 text-[0.9375rem] font-medium text-text hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50";
export const textBtn =
  "inline-flex min-h-11 items-center gap-2 text-[0.9375rem] font-medium text-accent-text underline underline-offset-[0.2em] disabled:cursor-not-allowed disabled:opacity-50";
export const inputCls =
  "min-h-11 w-full rounded-control border border-border bg-surface px-3 text-[1rem] text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus)] disabled:opacity-60 aria-[invalid=true]:border-negative";
export const labelCls = "mb-1 block text-[0.875rem] font-medium text-text";
export const smallLabelCls = "mb-1 block text-[0.8125rem] text-muted";
export const linkCls = "hit-24 font-medium text-text underline decoration-accent decoration-2 underline-offset-[0.2em] hover:decoration-accent-text";
/** Shown wherever a write control is disabled because sample data is on. */
export const SAMPLE_READ_ONLY = "Sample data is read-only. Turn off sample data to add or change receipts.";
