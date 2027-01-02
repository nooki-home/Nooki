"use client";

import { useState } from "react";
import { useAppData } from "@/components/data/StoreProvider";
import { showSampleNotice } from "@/components/ui/SampleNotice";
import type { NookiStore } from "@/lib/sampleStore";
import type { Dataset } from "@/core/domain/dataset";
import { newId } from "@/core/ids";
import type { RecordData, RecordKind as Kind } from "@/core/schema/index";
import { buildPath } from "@/core/paths";
import type { DocumentKind } from "@/core/domain/types";
import { memberId, newDocument } from "./model";
import { prepareUpload } from "./photo";

type Store = NookiStore<Dataset>;

/** Save a record under its own id. The domain types are looser than the schema (`householdId`); put() checks it. */
export function save<K extends Kind, T extends { id: string }>(store: Store, kind: K, data: T): Promise<void> {
  return store.put(kind, { id: data.id, data: data as unknown as RecordData<K> });
}

/**
 * Every write on these screens: errors shown, one at a time. In sample mode the controls stay enabled and a write
 * shows the shared "Sample data is read-only." notice instead. `readOnly` only when this browser has no storage.
 */
export function useWrite() {
  const { mode, store } = useAppData();
  const sample = mode === "sample";
  const readOnly = !sample && !store;
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function run(fn: (s: Store) => Promise<string | void>): Promise<boolean> {
    if (sample) {
      showSampleNotice();
      return false;
    }
    if (readOnly || busy || !store) return false;
    setBusy(true);
    setError(undefined);
    setSaved(undefined);
    try {
      setSaved((await fn(store)) || undefined);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  return { readOnly, busy, error, saved, run };
}

export type Write = ReturnType<typeof useWrite>;

/** Save a picked photo or PDF: the bytes and their record, which travel to GitHub together. */
export async function saveDocument(store: Store, file: File, kind: DocumentKind): Promise<string> {
  const up = await prepareUpload(file);
  const now = Date.now();
  const id = newId("dc", now);
  const storagePath = buildPath("document.file", { id, ext: up.ext });
  await store.putFile(storagePath, up.bytes, up.mimeType);
  await save(store, "document", newDocument({ id, storagePath, kind, mimeType: up.mimeType, byteSize: up.bytes.length, sha256: up.sha256, by: memberId(store.dataset().members) }, now));
  return id;
}

/** The form's status lines. */
export function WriteStatus({ w }: { w: Write }) {
  return (
    <>
      {w.error && <p role="alert" className="text-[0.9375rem] font-medium text-text">{w.error}</p>}
      {w.saved && <p role="status" className="text-[0.9375rem] text-text">{w.saved}</p>}
    </>
  );
}
