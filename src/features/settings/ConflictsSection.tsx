"use client";

// Settings, Sync, "Changes that lost" (sync-design section 5) and Data health (data-contract section 7).
import { useState } from "react";
import { useAppData } from "@/components/data/StoreProvider";
import { EmptyNote, Panel, Section } from "@/components/layout/Screen";
import { ReadOnlyNote, SaveNote, secondaryButton } from "@/components/settings/controls";
import { conflictRow, healthRows } from "@/lib/view/settings";
import { writeError } from "./useSettingsWrite";

export function ConflictsSection() {
  const { mode, store, statusAt } = useAppData();
  const [, setTick] = useState(0);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ error?: string; saved?: string }>({});
  const readOnly = mode === "sample" || !store;
  const now = statusAt;
  const rows = store && mode !== "sample" ? store.sync.conflicts().map((c) => conflictRow(c, now)) : [];

  async function act(id: string, what: "restore" | "dismiss") {
    if (!store || readOnly) return;
    setBusy(true);
    setNote({});
    try {
      if (what === "restore") await store.sync.restoreConflict(id);
      else await store.sync.dismissConflict(id);
      setNote({ saved: what === "restore" ? "Restored. It goes to GitHub with the next sync." : "Copy removed." });
    } catch (e) {
      setNote({ error: writeError(e) });
    } finally {
      setBusy(false);
      setConfirming(null);
      setTick((t) => t + 1);
    }
  }

  return (
    <Section id="conflicts" title="Changes that lost">
      <Panel flush>
        <p className="px-4 pb-3 pt-4 text-[0.9375rem] text-muted">
          When two devices change the same thing, the newer change wins. The version that lost is kept here, on this device only, so you can bring it back.
        </p>
        {mode === "sample" && <ReadOnlyNote className="px-4 pb-3" />}
        <SaveNote error={note.error} saved={note.saved} className="mx-4 mb-3" />
        {rows.length === 0 ? (
          <div className="border-t border-hairline">
            <EmptyNote title="Nothing lost" body="No change on this device has been replaced by another device's change." />
          </div>
        ) : (
          <ul className="divide-y divide-hairline border-t border-hairline">
            {rows.map((r) => (
              <li key={r.id} className="px-4 py-3">
                <p className="text-[1rem] font-semibold leading-snug text-text">{r.title}</p>
                <p className="text-[0.9375rem] text-text">{r.what}</p>
                <p className="text-[0.875rem] text-muted">
                  {r.whose} {r.when}.
                </p>
                {confirming === r.id ? (
                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    <span className="text-[0.9375rem] text-text">Remove this copy for good?</span>
                    <button type="button" disabled={busy} onClick={() => act(r.id, "dismiss")} className={secondaryButton}>
                      Remove
                    </button>
                    <button type="button" disabled={busy} onClick={() => setConfirming(null)} className={secondaryButton}>
                      Keep
                    </button>
                  </div>
                ) : (
                  <div className="mt-2 flex flex-wrap gap-3">
                    {r.canRestore && (
                      <button type="button" disabled={busy || readOnly} onClick={() => act(r.id, "restore")} className={secondaryButton}>
                        {r.isDelete ? "Delete it again" : "Restore this version"}
                      </button>
                    )}
                    <button type="button" disabled={busy || readOnly} onClick={() => setConfirming(r.id)} className={secondaryButton}>
                      Dismiss
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </Section>
  );
}

export function HealthSection() {
  const { mode, store } = useAppData();
  const rows = store && mode !== "sample" ? healthRows(store.dataHealth()) : [];
  return (
    <Section id="health" title="Data health">
      <Panel flush>
        <p className="px-4 pb-3 pt-4 text-[0.9375rem] text-muted">
          Files Nooki will not read because they fail its checks, and changes on this device held back for the same reason. Nothing here is fixed silently.
        </p>
        {rows.length === 0 ? (
          <div className="border-t border-hairline">
            <EmptyNote title="All files read" body="Every file passed the checks." />
          </div>
        ) : (
          <ul className="divide-y divide-hairline border-t border-hairline">
            {rows.map((r) => (
              <li key={`${r.where}:${r.path}`} className="px-4 py-3">
                <p className="text-[1rem] font-semibold leading-snug text-text">{r.title}</p>
                <p className="break-all text-[0.875rem] text-muted">{r.path}</p>
                <p className="text-[0.875rem] text-muted">{r.detail}</p>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </Section>
  );
}
