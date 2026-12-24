"use client";

import { useEffect, useState } from "react";
import { FileText } from "lucide-react";
import type { Dataset } from "@/core/domain/dataset";
import type { ReceiptPage } from "@/core/domain/types";
import type { NookiStore } from "@/storage/store";

type Shown = { path: string; url?: string; pdf: boolean; failed?: boolean };

/** The stored pages, from this device's cache or fetched by blob SHA (shown from blob: URLs, CSP img-src). */
export function ReceiptPhotos({ pages, store }: { pages: ReceiptPage[]; store: NookiStore<Dataset> | null }) {
  const [shown, setShown] = useState<Shown[]>([]);
  const key = pages.map((p) => p.path).join("|");
  useEffect(() => {
    if (!store || pages.length === 0) return;
    let cancelled = false;
    const urls: string[] = [];
    void Promise.all(
      pages.map(async (p): Promise<Shown> => {
        try {
          const blob = await store.file(p.path);
          const url = URL.createObjectURL(blob);
          urls.push(url);
          return { path: p.path, url, pdf: p.mimeType === "application/pdf" };
        } catch {
          return { path: p.path, pdf: p.mimeType === "application/pdf", failed: true };
        }
      }),
    ).then((s) => {
      if (!cancelled) setShown(s);
    });
    return () => {
      cancelled = true;
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, store]);
  if (pages.length === 0) return null;
  return (
    <ul className="mt-3 flex gap-3 overflow-x-auto" aria-label="Receipt pages">
      {pages.map((p, i) => {
        const s = shown.find((x) => x.path === p.path);
        return (
          <li key={p.path} className="w-28 shrink-0">
            {s?.url && !s.pdf ? (
              <a href={s.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-control border border-hairline">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={s.url} alt={`Page ${i + 1} of the receipt`} className="aspect-[3/4] w-full object-cover" />
              </a>
            ) : s?.url && s.pdf ? (
              <a href={s.url} target="_blank" rel="noreferrer" className="flex aspect-[3/4] w-full flex-col items-center justify-center gap-1 rounded-control border border-hairline bg-surface-2 text-[0.8125rem] text-text">
                <FileText aria-hidden className="size-6" /> Open PDF
              </a>
            ) : (
              <div className="flex aspect-[3/4] w-full items-center justify-center rounded-control border border-hairline bg-surface-2 px-2 text-center text-[0.75rem] text-muted">
                {s?.failed ? "Not on this device yet" : "Loading…"}
              </div>
            )}
            <p className="mt-1 text-[0.75rem] text-muted">Page {i + 1}</p>
          </li>
        );
      })}
    </ul>
  );
}
