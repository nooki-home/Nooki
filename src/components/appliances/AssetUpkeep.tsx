"use client";

import { useId, useState } from "react";
import { Panel, Section } from "@/components/layout/Screen";
import { formatDate, formatSGD } from "@/lib/format";
import { addMonthsIso, dueWords } from "@/lib/view/dates";
import { areaCls, inputCls, labelCls, primaryBtn, secondaryBtn } from "./fields";

type Reminder = { id: string; title: string; dueOn: string; intervalMonths?: number };
type Rec = { id: string; type: string; on: string; provider?: string; cost?: number; description: string };

const TYPES = ["maintenance", "repair", "inspection", "installation"];

/** Reminders with "Mark done" and the service history, with an add form. Prototype-local state. */
export function AssetUpkeep({ reminders: r0, records: s0, today }: { reminders: Reminder[]; records: Rec[]; today: string }) {
  const uid = useId();
  const [reminders, setReminders] = useState(r0);
  const [records, setRecords] = useState(s0);
  const [done, setDone] = useState<string>();
  const [saved, setSaved] = useState<string>();
  const [error, setError] = useState<string>();

  function markDone(r: Reminder) {
    if (r.intervalMonths) {
      const next = addMonthsIso(today, r.intervalMonths);
      setReminders((xs) => xs.map((x) => (x.id === r.id ? { ...x, dueOn: next } : x)));
      setDone(`${r.title} marked done today. Next one is due ${formatDate(next)}.`);
    } else {
      setReminders((xs) => xs.filter((x) => x.id !== r.id));
      setDone(`${r.title} marked done. It does not repeat, so it is cleared.`);
    }
  }

  function add(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const description = String(fd.get("description") ?? "").trim();
    const on = String(fd.get("on") ?? "");
    const costRaw = String(fd.get("cost") ?? "");
    if (!description || !on) {
      setError("Add a date and a short description of the work.");
      return;
    }
    if (costRaw !== "" && !(Number(costRaw) >= 0)) {
      setError("Cost must be zero or more.");
      return;
    }
    setError(undefined);
    setRecords((xs) => [{ id: `new-${xs.length}`, type: String(fd.get("type")), on, provider: String(fd.get("provider") ?? "") || undefined, cost: costRaw === "" ? undefined : Number(costRaw), description }, ...xs]);
    setSaved("Service record added to the history below.");
    form.reset();
  }

  const sorted = [...records].sort((a, b) => b.on.localeCompare(a.on));

  return (
    <>
      <Section title="Reminders">
        <Panel flush>
          {reminders.length === 0 ? (
            <div className="px-4 py-6"><p className="font-semibold">No reminders</p><p className="mt-1 text-[0.9375rem] text-muted">Maintenance and warranty reminders for this asset show here.</p></div>
          ) : (
            <ul className="divide-y divide-hairline">
              {reminders.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="block text-[1rem] font-semibold">{r.title}</span>
                    <span className="block text-[0.875rem] text-muted">
                      <span className={dueWords(r.dueOn, today).includes("overdue") ? "font-semibold text-accent-text" : "text-text"}>{dueWords(r.dueOn, today)}</span>, {formatDate(r.dueOn)}
                      {r.intervalMonths && <>, repeats every {r.intervalMonths} months</>}
                    </span>
                  </span>
                  <button type="button" className={secondaryBtn} onClick={() => markDone(r)} aria-label={`Mark done: ${r.title}`}>Mark done</button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        {done && <p role="status" className="mt-2 text-[0.9375rem]">{done}</p>}
      </Section>

      <Section title="Service history">
        <Panel flush>
          {sorted.length === 0 ? (
            <div className="px-4 py-6"><p className="font-semibold">No service yet</p><p className="mt-1 text-[0.9375rem] text-muted">Installations, repairs and servicing you log appear here.</p></div>
          ) : (
            <ul className="divide-y divide-hairline">
              {sorted.map((r) => (
                <li key={r.id} className="px-4 py-3">
                  <p className="text-[1rem] font-semibold">{r.type.charAt(0).toUpperCase() + r.type.slice(1)}, {formatDate(r.on)}</p>
                  <p className="text-[0.9375rem]">{r.description}</p>
                  <p className="text-[0.875rem] text-muted">
                    {r.provider ?? "Provider not noted"}
                    {r.cost !== undefined && <>, <span className="font-num text-text">{r.cost === 0 ? "no charge" : formatSGD(r.cost)}</span></>}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </Section>

      <Section title="Add a service record">
        <form onSubmit={add} noValidate className="sheet grid gap-4 p-4 sm:grid-cols-2">
          <div>
            <label htmlFor={`${uid}-type`} className={labelCls}>Type of work</label>
            <select id={`${uid}-type`} name="type" className={inputCls} defaultValue="maintenance">{TYPES.map((t) => <option key={t} value={t}>{t.charAt(0).toUpperCase() + t.slice(1)}</option>)}</select>
          </div>
          <div>
            <label htmlFor={`${uid}-on`} className={labelCls}>Date</label>
            <input id={`${uid}-on`} name="on" type="date" max={today} defaultValue={today} className={inputCls} />
          </div>
          <div>
            <label htmlFor={`${uid}-prov`} className={labelCls}>Provider (optional)</label>
            <input id={`${uid}-prov`} name="provider" type="text" className={inputCls} />
          </div>
          <div>
            <label htmlFor={`${uid}-cost`} className={labelCls}>Cost in S$ (optional)</label>
            <input id={`${uid}-cost`} name="cost" type="number" inputMode="decimal" step="0.01" min="0" className={inputCls} />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor={`${uid}-desc`} className={labelCls}>What was done</label>
            <textarea id={`${uid}-desc`} name="description" className={areaCls} aria-invalid={!!error} />
          </div>
          <div className="sm:col-span-2">
            {error && <p role="alert" className="mb-2 text-[0.9375rem] font-medium">{error}</p>}
            <button type="submit" className={primaryBtn}>Add service record</button>
            {saved && <p role="status" className="mt-2 text-[0.9375rem]">{saved}</p>}
          </div>
        </form>
      </Section>
    </>
  );
}
