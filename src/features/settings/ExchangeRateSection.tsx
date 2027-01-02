"use client";

// Settings, JB exchange rate (D43): the owner's own "S$1 = RM x", kept in settings/profile.json. Nooki never looks a
// rate up. Ringgit receipts are converted at this rate when they are saved; Jaya Grocer prices are shown at it.
import { useState } from "react";
import { useDataset } from "@/components/data/StoreProvider";
import { Panel, Section } from "@/components/layout/Screen";
import { SaveNote, inputClass, primaryButton } from "@/components/settings/controls";
import { toSgtIso } from "@/core/dates";
import { rateText } from "@/core/fx";
import { settingsFilesOf } from "@/lib/sampleStore";
import { applyExchangeRate, exchangeRateWords, profileBase } from "@/lib/view/settings";
import { useSettingsWrite } from "./useSettingsWrite";

/** The rate's date is the write's own timestamp. */
const writeTime = () => toSgtIso(Date.now());

export function ExchangeRateSection() {
  const ds = useDataset();
  const files = settingsFilesOf(ds);
  const base = profileBase(ds, files);
  const w = useSettingsWrite();
  const current = base.exchangeRate ? rateText(base.exchangeRate.myrPerSgd) : "";
  const [text, setText] = useState(current);
  const [seen, setSeen] = useState(current);
  if (current !== seen) {
    setSeen(current);
    setText(current);
  }

  async function onSave(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const now = writeTime();
    const start = files?.profile ? base : { ...base, createdAt: now };
    const r = applyExchangeRate(start, text, now);
    if (!r.ok) {
      w.setError(r.message);
      return;
    }
    await w.run(() => w.store!.put("settings.profile", { id: "profile", data: r.data }), r.data.exchangeRate ? "Exchange rate." : "Exchange rate cleared.");
  }

  const disabled = w.readOnly || w.busy;
  return (
    <Section id="exchange-rate" title="JB exchange rate">
      <Panel>
        <form onSubmit={onSave} noValidate aria-busy={w.busy}>
          <label htmlFor="fx-rate" className="block text-[0.9375rem] text-muted">Ringgit for one Singapore dollar</label>
          <div className="flex items-center gap-2">
            <span aria-hidden className="mt-1 shrink-0 text-[1rem] font-medium text-text">S$1 = RM</span>
            <input
              id="fx-rate"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="3.30"
              aria-describedby="fx-rate-hint fx-rate-now"
              disabled={disabled}
              className={`${inputClass} max-w-[8rem]`}
            />
          </div>
          <p id="fx-rate-hint" className="mt-1.5 text-[0.875rem] text-muted">
            The rate you get, e.g. from your money changer: 1 to 10, up to 4 decimals. Ringgit receipts are saved in S$ at this rate, and the rate is kept with each one.
          </p>
          <p id="fx-rate-now" className="mt-2 text-[0.875rem] text-text">{exchangeRateWords(base.exchangeRate)}</p>
          <SaveNote error={w.error} saved={w.saved} className="mt-3" />
          <button type="submit" disabled={disabled} className={`${primaryButton} mt-4`}>
            {w.busy ? "Saving…" : "Save rate"}
          </button>
        </form>
      </Panel>
    </Section>
  );
}
