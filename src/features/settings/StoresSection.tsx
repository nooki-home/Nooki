"use client";

// Settings, Stores: one switch per store (settings/scrapers.json, D34) and the price checker's last outcome
// per store from state/scrapers.json, including "blocked by site" and robots.txt.
import { useState } from "react";
import { useDataset } from "@/components/data/StoreProvider";
import { Panel, Section } from "@/components/layout/Screen";
import { ReadOnlyNote, SaveNote, Switch, primaryButton, secondaryButton } from "@/components/settings/controls";
import { toSgtIso } from "@/core/dates";
import { settingsFilesOf } from "@/lib/sampleStore";
import { DEFAULT_SCRAPERS, storeRows, withStoreEnabled, type ScrapersData } from "@/lib/view/settings";
import { useSettingsWrite } from "./useSettingsWrite";

/** The owner confirms the terms now: the write's own timestamp. */
const writeTime = () => toSgtIso(Date.now());

export function StoresSection() {
  const ds = useDataset();
  const files = settingsFilesOf(ds);
  const rows = storeRows(ds, files);
  const w = useSettingsWrite();
  const [askTerms, setAskTerms] = useState<string | null>(null);
  const unsaved = files !== undefined && files.scrapers === undefined;
  const base: ScrapersData = files?.scrapers ?? DEFAULT_SCRAPERS;

  const save = (data: ScrapersData, text: string) => w.run(() => w.store!.put("settings.scrapers", { id: "scrapers", data }), text);

  async function toggle(retailerId: string, name: string, on: boolean, termsConfirmed = false) {
    const r = withStoreEnabled(base, retailerId, on, termsConfirmed ? { termsConfirmedAt: writeTime() } : {});
    if (!r.ok) {
      setAskTerms(retailerId);
      return;
    }
    setAskTerms(null);
    await save(r.data, `${name} ${on ? "on" : "off"}.`);
  }

  return (
    <Section id="stores" title="Stores Nooki checks">
      <Panel flush>
        <p className="px-4 pb-3 pt-4 text-[0.9375rem] text-muted">
          Every night Nooki looks up prices for the products you star. If a store blocks it, Nooki stops and says so here.
        </p>
        {w.readOnly && <ReadOnlyNote className="px-4 pb-3" />}
        {unsaved && !w.readOnly && (
          <div className="mx-4 mb-3 border-l-2 border-accent-text pl-2">
            <p className="text-[0.9375rem] text-text">These are the starting settings and are not saved yet; the price checker does nothing until they are.</p>
            <button type="button" disabled={w.busy} onClick={() => save(DEFAULT_SCRAPERS, "Store settings.")} className={`${primaryButton} mt-2`}>
              Save store settings
            </button>
          </div>
        )}
        <SaveNote error={w.error} saved={w.saved} className="mx-4 mb-3" />
        {rows.length === 0 ? (
          <p className="border-t border-hairline px-4 py-4 text-[0.9375rem] text-muted">No stores set up.</p>
        ) : (
          <ul className="divide-y divide-hairline border-t border-hairline">
            {rows.map((s) => (
              <li key={s.retailerId}>
                <Switch
                  label={s.name}
                  checked={s.enabled}
                  disabled={w.readOnly || w.busy || !base.stores.some((b) => b.retailerId === s.retailerId)}
                  onChange={(on) => toggle(s.retailerId, s.name, on)}
                  description={
                    <>
                      {s.outcome && <p className={s.outcomeCode && s.outcomeCode !== "ok" ? "font-medium text-text" : undefined}>Last night: {s.outcome}.</p>}
                      {s.robots && <p>{s.robots}</p>}
                      {s.failures && <p>{s.failures}</p>}
                      {s.disabledReason && <p>{s.disabledReason}</p>}
                      {!s.termsReviewed && <p>Terms not reviewed yet.</p>}
                    </>
                  }
                >
                  {(s.termsReviewed || s.termsNotes) && (
                    <details className="text-[0.875rem] text-muted">
                      <summary className="flex min-h-11 cursor-pointer items-center underline underline-offset-2 sm:min-h-8">Terms and limits</summary>
                      {s.termsReviewed && <p>{s.termsReviewed}</p>}
                      {s.termsNotes && <p>{s.termsNotes}</p>}
                    </details>
                  )}
                  {askTerms === s.retailerId && (
                    <div role="group" aria-label={`Confirm ${s.name} terms`} className="mt-2 border-l-2 border-accent-text pl-2">
                      <p className="text-[0.9375rem] text-text">
                        Nooki only checks a store after you have read its terms of use and robots.txt and are content for it to read public product pages, one every few seconds.
                      </p>
                      <div className="mt-2 flex flex-wrap gap-3">
                        <button type="button" disabled={w.busy} onClick={() => toggle(s.retailerId, s.name, true, true)} className={primaryButton}>
                          I have read them, turn on
                        </button>
                        <button type="button" disabled={w.busy} onClick={() => setAskTerms(null)} className={secondaryButton}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </Switch>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </Section>
  );
}
