"use client";

// Settings, Stores: one switch per store (settings/scrapers.json, D34) and the price checker's last outcome
// per store from state/scrapers.json, including "blocked by site" and robots.txt. D43: the Johor Bahru stores
// have their own heading: Jaya Grocer (checked nightly, ringgit) and the stores whose receipts only are read.
import { useState } from "react";
import { useDataset } from "@/components/data/StoreProvider";
import { Panel, Section } from "@/components/layout/Screen";
import { SaveNote, Switch, primaryButton, secondaryButton } from "@/components/settings/controls";
import { toSgtIso } from "@/core/dates";
import { settingsFilesOf } from "@/lib/sampleStore";
import { DEFAULT_SCRAPERS, JB_RECEIPTS_ONLY, storeRows, withStoreEnabled, type ScrapersData, type StoreRow } from "@/lib/view/settings";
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

  const storeItem = (s: StoreRow) => (
    <li key={s.retailerId}>
      <Switch
        label={s.name}
        checked={s.enabled}
        disabled={w.readOnly || w.busy}
        onChange={(on) => toggle(s.retailerId, s.name, on)}
        description={
          <>
            {/* A store that ran fine says nothing; only a problem gets a line. */}
            {s.outcome && s.outcomeCode && s.outcomeCode !== "ok" && <p className="font-medium text-warning">Last night: {s.outcome}.</p>}
            {s.robots && <p>{s.robots}</p>}
            {s.failures && <p>{s.failures}</p>}
            {s.disabledReason && <p>{s.disabledReason}</p>}
            {!s.termsReviewed && <p>Terms not reviewed yet.</p>}
            {s.retailerId === "jaya-grocer" && <p>Prices from Jaya&apos;s online store (KL); JB branches may differ.</p>}
          </>
        }
      >
        {askTerms === s.retailerId && (
          <div role="group" aria-label={`Confirm ${s.name} terms`} className="mt-2 rounded-control bg-surface-2 p-3">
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
  );

  return (
    <Section id="stores" title="Stores Nooki checks">
      <Panel flush>
        <p className="px-4 pb-3 pt-4 text-[0.9375rem] text-muted">
          Every night Nooki looks up prices for the products you star. If a store blocks it, Nooki stops and says so here.
        </p>
        {unsaved && !w.readOnly && !w.sample && (
          <div className="mx-4 mb-3 rounded-control bg-surface-2 p-3">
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
            {rows.filter((s) => s.region === "SG").map(storeItem)}
          </ul>
        )}
        <h3 className="border-t border-hairline px-4 pb-1 pt-4 text-[0.9375rem] font-semibold text-text">JB stores</h3>
        <p className="px-4 pb-3 text-[0.875rem] text-muted">
          Prices in ringgit, shown in S$ at your rate (About you). They never count towards Buy now, your usual price or Where to shop.
        </p>
        <ul className="divide-y divide-hairline border-t border-hairline" aria-label="JB stores">
          {rows.filter((s) => s.region === "JB").map(storeItem)}
          {JB_RECEIPTS_ONLY.map((s) => (
            <li key={s.retailerId} className="flex min-h-11 items-start justify-between gap-3 px-4 py-3">
              <div>
                <p className="text-[0.9375rem] font-medium text-text">{s.name}</p>
                <p className="text-[0.875rem] text-muted">{s.reason}</p>
              </div>
              <span className="shrink-0 rounded-full bg-surface-2 px-2.5 py-1 text-[0.8125rem] font-medium text-muted">Receipts only</span>
            </li>
          ))}
        </ul>
        {rows.some((s) => s.termsReviewed || s.termsNotes) && (
          <details className="border-t border-hairline text-[0.875rem] text-muted">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-4 font-medium text-text [&::-webkit-details-marker]:hidden">
              Terms and limits for each store
              <span aria-hidden>+</span>
            </summary>
            <dl className="space-y-3 px-4 pb-4">
              {rows.filter((s) => s.termsReviewed || s.termsNotes).map((s) => (
                <div key={s.retailerId}>
                  <dt className="font-semibold text-text">{s.name}</dt>
                  {s.termsReviewed && <dd>{s.termsReviewed}</dd>}
                  {s.termsNotes && <dd>{s.termsNotes}</dd>}
                </div>
              ))}
            </dl>
          </details>
        )}
      </Panel>
    </Section>
  );
}
