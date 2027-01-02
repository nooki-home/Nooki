"use client";

import { useId } from "react";
import { CircleAlert } from "lucide-react";
import { inputCls, labelCls } from "@/components/appliances/fields";

const spanCls = (wide?: boolean, full?: boolean) => (full ? "col-span-full" : wide ? "sm:col-span-2" : undefined);

export function Field({
  label,
  wide,
  full,
  hint,
  error,
  ...props
}: {
  label: string;
  wide?: boolean;
  full?: boolean;
  hint?: string;
  /** What is wrong with the value: shown under the field, tied to it, and the field marked invalid. */
  error?: string;
} & React.InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <div className={spanCls(wide, full)}>
      <label htmlFor={id} className={labelCls}>{label}</label>
      <input
        id={id}
        type="text"
        aria-describedby={describedBy}
        aria-invalid={error ? true : undefined}
        className={props.type === "file" ? `${inputCls} py-2 text-[0.9375rem]` : inputCls}
        {...props}
      />
      {hint && <p id={`${id}-hint`} className="mt-1 text-[0.8125rem] text-muted">{hint}</p>}
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </div>
  );
}

/** The inline error under a field: red words with an icon, so colour is never the only cue. */
export function FieldError({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <p id={id} className="mt-1.5 flex items-start gap-1.5 text-[0.875rem] font-medium text-negative">
      <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden strokeWidth={2.25} />
      <span>{children}</span>
    </p>
  );
}

export const money = { type: "number", inputMode: "decimal", step: "0.01", min: "0" } as const;

export function Select({ label, options, wide, full, ...props }: { label: string; wide?: boolean; full?: boolean; options: ReadonlyArray<{ id: string; label: string }> } & React.SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  return (
    <div className={spanCls(wide, full)}>
      <label htmlFor={id} className={labelCls}>{label}</label>
      <select id={id} className={inputCls} {...props}>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    </div>
  );
}

export const text = (fd: FormData, k: string): string => String(fd.get(k) ?? "");

export const picked = (fd: FormData, k: string): File | undefined => {
  const f = fd.get(k);
  return f instanceof File && f.size > 0 ? f : undefined;
};

/** A group of fields under a small heading, with a hairline between groups. */
export function FieldGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="min-w-0 border-t border-hairline pt-5 first:border-t-0 first:pt-0">
      <legend className="sr-only">{title}</legend>
      <p aria-hidden className="mb-3 text-[1rem] font-semibold text-text">{title}</p>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{children}</div>
    </fieldset>
  );
}

/** A checkbox with its label on the right, a full 44px row to tap. */
export function Check({ label, ...props }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[1rem] text-text">
      <input type="checkbox" className="size-5 shrink-0 accent-[var(--color-accent)]" {...props} />
      {label}
    </label>
  );
}
