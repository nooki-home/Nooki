"use client";

import { useEffect, useState } from "react";
import { useAppData } from "@/components/data/StoreProvider";

/** A saved photo (shown) or PDF (linked), read from the store on demand. */
export function StoredFile({ path, mimeType, label }: { path: string; mimeType: string; label: string }) {
  const { store, mode } = useAppData();
  const [url, setUrl] = useState<string>();
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    if (!store || mode === "sample") return;
    let cancelled = false;
    let made: string | undefined;
    store.file(path).then(
      (blob) => {
        if (cancelled) return;
        made = URL.createObjectURL(blob);
        setUrl(made);
      },
      () => { if (!cancelled) setMissing(true); },
    );
    return () => {
      cancelled = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [store, mode, path]);

  if (mode === "sample") return <p className="text-[0.8125rem] text-muted">Sample files have no preview.</p>;
  if (missing) return <p className="text-[0.8125rem] text-muted">The file is not on this device yet.</p>;
  if (!url) return null;
  if (mimeType === "application/pdf") return <a href={url} download={`${label}.pdf`} className="hit-24 text-[0.875rem] underline underline-offset-2">Download PDF</a>;
  // A blob: URL made here; next/image has nothing to add to it in a static export.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt={label} className="mt-2 max-h-48 w-auto rounded-control border border-hairline" />;
}
