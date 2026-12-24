"use client";

// Settings, Alerts: settings/alerts.json (data-contract 4.1). Switches save at once; numbers and quiet hours
// are checked against the contract's ranges and saved together.
import { useState } from "react";
import { useDataset } from "@/components/data/StoreProvider";
import { Panel, Section } from "@/components/layout/Screen";
import { ReadOnlyNote, SaveNote, Switch, inputClass, primaryButton } from "@/components/settings/controls";
import { dayName } from "@/core/dates";
import type { NotificationEventType } from "@/core/domain/types";
import { settingsFilesOf } from "@/lib/sampleStore";
import {
  ALERT_EVENTS, alertParamsInput, alertsBase, applyAlertParams, digestSendWords, quietHoursWarning, ruleOn, withRule,
  type AlertParamsInput, type AlertsData,
} from "@/lib/view/settings";
import { useSettingsWrite } from "./useSettingsWrite";

const PARAM_FIELD: Partial<Record<NotificationEventType, { key: keyof AlertParamsInput; label: string; min: number; max: number }>> = {
  price_drop: { key: "dropPct", label: "Percent below your usual price, for starred products without their own (1 to 90)", min: 1, max: 90 },
  running_out: { key: "runningOutDays", label: "Days before the estimated date (0 to 14)", min: 0, max: 14 },
  warranty_expiry: { key: "warrantyDays", label: "Days before the warranty ends (0 to 365)", min: 0, max: 365 },
  maintenance_due: { key: "maintenanceDays", label: "Days before, for reminders without their own lead (0 to 365)", min: 0, max: 365 },
};

const HOURS = Array.from({ length: 24 }, (_, h) => h);

export function AlertsSection() {
  const ds = useDataset();
  const files = settingsFilesOf(ds);
  const base = alertsBase(ds, files);
  const sw = useSettingsWrite();
  const form = useSettingsWrite();
  const [input, setInput] = useState<AlertParamsInput>(() => alertParamsInput(base));
  const [bad, setBad] = useState<keyof AlertParamsInput | null>(null);
  const unsaved = files !== undefined && files.alerts === undefined;
  // A sync or another tab can change the file: show what is stored now.
  const stamp = JSON.stringify(base);
  const [seen, setSeen] = useState(stamp);
  if (stamp !== seen) {
    setSeen(stamp);
    setInput(alertParamsInput(base));
  }

  const put = (data: AlertsData) => async () => {
    await sw.store!.put("settings.alerts", { id: "alerts", data });
  };
  const set = (k: keyof AlertParamsInput) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setInput((v) => ({ ...v, [k]: e.target.value }));
    if (bad === k) setBad(null);
  };

  async function onSave(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const r = applyAlertParams(base, input);
    if (!r.ok) {
      setBad(r.field);
      form.setError(r.message);
      return;
    }
    setBad(null);
    await form.run(put(r.data), "Alert settings.");
  }

  const warning = quietHoursWarning(input.quietStart, input.quietEnd);
  const digest = /^\d+$/.test(input.digestDow) && /^\d+$/.test(input.digestHour) ? digestSendWords(Number(input.digestDow), Number(input.digestHour)) : null;
  const disabled = form.readOnly || form.busy;

  return (
    <Section id="alerts" title="Alerts">
      <Panel flush>
        <p className="px-4 pb-3 pt-4 text-[0.9375rem] text-muted">
          Alerts go to your Telegram chat with the Nooki bot and to the inbox on Insights. They are checked once a day at 08:17, and on Sundays also at 18:43.
        </p>
        {sw.readOnly && <ReadOnlyNote className="px-4 pb-3" />}
        {unsaved && !sw.readOnly && <p className="px-4 pb-3 text-[0.875rem] text-muted">Not saved yet: these are the defaults the alerts job uses until you change something.</p>}
        <SaveNote error={sw.error} saved={sw.saved} className="mx-4 mb-3" />
        <ul className="divide-y divide-hairline border-t border-hairline">
          <li>
            <Switch
              label="Send to Telegram"
              description="Off keeps alerts in the Nooki inbox only."
              checked={base.telegramEnabled}
              disabled={sw.readOnly || sw.busy}
              onChange={(on) => sw.run(put({ ...base, telegramEnabled: on }), `Telegram ${on ? "on" : "off"}.`)}
            />
          </li>
          {ALERT_EVENTS.map((ev) => (
            <li key={ev.eventType}>
              <Switch
                label={ev.title}
                description={ev.description}
                checked={ruleOn(base, ev.eventType)}
                disabled={sw.readOnly || sw.busy}
                onChange={(on) => sw.run(put(withRule(base, ev.eventType, { enabled: on })), `${ev.title} ${on ? "on" : "off"}.`)}
              />
            </li>
          ))}
        </ul>

        <form onSubmit={onSave} noValidate className="border-t border-hairline p-4" aria-busy={form.busy}>
          <h3 className="text-[1.125rem] leading-tight">When alerts are sent</h3>
          {ALERT_EVENTS.map((ev) => {
            const f = PARAM_FIELD[ev.eventType];
            if (!f) return null;
            return (
              <div key={f.key} className="mt-3">
                <label htmlFor={`alert-${f.key}`} className="block text-[0.9375rem] text-muted">
                  {ev.title}: {f.label}
                </label>
                <input id={`alert-${f.key}`} type="number" inputMode="numeric" min={f.min} max={f.max} step={1} value={input[f.key]} onChange={set(f.key)} aria-invalid={bad === f.key ? true : undefined} disabled={disabled} className={`${inputClass} max-w-40 font-num`} />
              </div>
            );
          })}

          <div className="mt-3 grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="alert-digestDow" className="block text-[0.9375rem] text-muted">Weekly digest day</label>
              <select id="alert-digestDow" value={input.digestDow} onChange={set("digestDow")} aria-invalid={bad === "digestDow" ? true : undefined} disabled={disabled} className={inputClass}>
                {[0, 1, 2, 3, 4, 5, 6].map((d) => <option key={d} value={String(d)}>{dayName(d)}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="alert-digestHour" className="block text-[0.9375rem] text-muted">From</label>
              <select id="alert-digestHour" value={input.digestHour} onChange={set("digestHour")} aria-invalid={bad === "digestHour" ? true : undefined} disabled={disabled} className={`${inputClass} font-num`}>
                {HOURS.map((h) => <option key={h} value={String(h)}>{`${String(h).padStart(2, "0")}:00`}</option>)}
              </select>
            </div>
          </div>
          {digest && <p className="mt-1.5 text-[0.875rem] text-muted">{digest}</p>}

          <h3 className="mt-5 text-[1.125rem] leading-tight">Quiet hours</h3>
          <div className="mt-1 grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="alert-quietStart" className="block text-[0.9375rem] text-muted">From</label>
              <input id="alert-quietStart" type="time" step={60} value={input.quietStart} onChange={set("quietStart")} aria-invalid={bad === "quietStart" ? true : undefined} aria-describedby="alert-quiet-note" disabled={disabled} className={`${inputClass} font-num`} />
            </div>
            <div>
              <label htmlFor="alert-quietEnd" className="block text-[0.9375rem] text-muted">Until</label>
              <input id="alert-quietEnd" type="time" step={60} value={input.quietEnd} onChange={set("quietEnd")} aria-invalid={bad === "quietEnd" ? true : undefined} aria-describedby="alert-quiet-note" disabled={disabled} className={`${inputClass} font-num`} />
            </div>
          </div>
          <div id="alert-quiet-note">
            {warning ? (
              <p className="mt-2 border-l-2 border-negative pl-2 text-[0.9375rem] font-medium text-text">{warning}</p>
            ) : (
              <p className="mt-1.5 text-[0.875rem] text-muted">No alerts are sent in this window. Set both to the same time for none.</p>
            )}
          </div>

          <SaveNote error={form.error} saved={form.saved} className="mt-3" />
          <button type="submit" disabled={disabled} className={`${primaryButton} mt-4`}>
            {form.busy ? "Saving…" : "Save alert settings"}
          </button>
        </form>
      </Panel>
    </Section>
  );
}
