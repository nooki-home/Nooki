"use client";

import { useId } from "react";
import { inputCls, labelCls } from "@/components/appliances/fields";

export function Field({ label, wide, ...props }: { label: string; wide?: boolean } & React.InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className={wide ? "sm:col-span-2" : undefined}>
      <label htmlFor={id} className={labelCls}>{label}</label>
      <input id={id} type="text" className={props.type === "file" ? `${inputCls} py-2 text-[0.9375rem]` : inputCls} {...props} />
    </div>
  );
}

export const money = { type: "number", inputMode: "decimal", step: "0.01", min: "0" } as const;

export function Select({ label, options, wide, ...props }: { label: string; wide?: boolean; options: ReadonlyArray<{ id: string; label: string }> } & React.SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  return (
    <div className={wide ? "sm:col-span-2" : undefined}>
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
