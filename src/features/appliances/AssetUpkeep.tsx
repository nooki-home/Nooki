"use client";

import { Fold, Panel, Section } from "@/components/layout/Screen";
import { RemoveButton, ROW_WITH_REMOVE } from "@/components/ui/RemoveButton";
import { useDataset } from "@/components/data/StoreProvider";
import { areaCls, labelCls, primaryBtn, secondaryBtn } from "@/components/appliances/fields";
import type { Asset } from "@/core/domain/types";
import { formatDate, formatSGD } from "@/lib/format";
import { dueWords } from "@/lib/view/dates";
import { completeReminder, memberId, parseMoney, storedAsset, withReminder, withServiceRecord, withWarranty } from "./model";
import { Field, Select, money, text } from "./fields";
import { save as saveRecord, useWrite, WriteStatus } from "./useWrite";

const TYPES = ["maintenance", "repair", "inspection", "installation"] as const;
const WARRANTY_KINDS = [{ id: "manufacturer", label: "Manufacturer" }, { id: "extended", label: "Extended" }, { id: "retailer", label: "Retailer" }];
const RECENT = 2;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Change the latest copy of an asset and save it. */
function useAsset(id: string) {
  const w = useWrite();
  const save = (change: (a: Asset) => Asset, done?: string) =>
    w.run(async (store) => {
      const a = store.dataset().assets.find((x) => x.id === id);
      if (!a) throw new Error("That appliance has been removed.");
      await saveRecord(store, "asset", storedAsset(change(a)));
      return done;
    });
  return { w, save };
}

function AddForm({ w, label, onAdd, children }: { w: ReturnType<typeof useWrite>; label: string; onAdd: (fd: FormData) => Promise<boolean>; children: React.ReactNode }) {
  return (
    <div className="mt-3">
    <Fold title={label}>
      <Panel>
      <form
        noValidate
                onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          void onAdd(new FormData(form)).then((ok) => { if (ok) form.reset(); });
        }}
      >
        <fieldset disabled={w.readOnly || w.busy} className="grid gap-4 sm:grid-cols-2">
          {children}
          <div className="sm:col-span-2"><button type="submit" className={primaryBtn}>Save</button></div>
        </fieldset>
      </form>
      </Panel>
    </Fold>
    </div>
  );
}

export function Warranties({ asset }: { asset: Asset }) {
  const ds = useDataset();
  const { w, save } = useAsset(asset.id);
  return (
    <Section title="Warranty">
      <Panel flush>
        {asset.warranties.length === 0 ? (
          <div className="px-4 py-6"><p className="font-semibold">No warranty recorded</p><p className="mt-1 text-[0.9375rem] text-muted">Add the provider and dates from the warranty card.</p></div>
        ) : (
          <ul className="divide-y divide-hairline">
            {asset.warranties.map((x) => (
              <li key={x.id} className={ROW_WITH_REMOVE}>
                <p className="text-[1rem] font-semibold">{x.provider}, {x.kind}</p>
                <p className="text-[0.875rem] text-muted">{formatDate(x.startsOn)} to {formatDate(x.endsOn)}: <span className="font-semibold text-text">{x.endsOn < ds.today ? "expired" : "active"}</span></p>
                {x.coverage && <p className="text-[0.875rem] text-muted">Covers: {x.coverage}</p>}
                {x.claimContact && <p className="text-[0.875rem] text-muted">To claim: {x.claimContact}</p>}
                <RemoveButton disabled={w.readOnly || w.busy} what={`warranty from ${x.provider}`} onRemove={() => void save((a) => ({ ...a, warranties: a.warranties.filter((y) => y.id !== x.id) }))} />
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <AddForm
        w={w}
        label="Add warranty"
        onAdd={(fd) =>
          save(
            (a) =>
              withWarranty(a, { kind: text(fd, "kind") as "manufacturer", provider: text(fd, "provider"), startsOn: text(fd, "startsOn"), endsOn: text(fd, "endsOn"), coverage: text(fd, "coverage") || undefined, claimContact: text(fd, "claim") || undefined }, Date.now()),
            "Warranty added.",
          )
        }
      >
        <Select label="Kind" name="kind" options={WARRANTY_KINDS} />
        <Field label="Provider" name="provider" />
        <Field label="Starts" name="startsOn" type="date" defaultValue={asset.purchasedOn ?? ds.today} />
        <Field label="Ends" name="endsOn" type="date" />
        <Field label="Covers (optional)" name="coverage" />
        <Field label="How to claim (optional)" name="claim" />
      </AddForm>
      <div className="mt-2"><WriteStatus w={w} /></div>
    </Section>
  );
}

export function AssetUpkeep({ asset, part }: { asset: Asset; part?: "reminders" | "service" }) {
  const ds = useDataset();
  const reminders = useAsset(asset.id);
  const service = useAsset(asset.id);
  const today = ds.today;
  const active = asset.reminders.filter((r) => r.active).sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  const records = [...asset.serviceRecords].sort((a, b) => b.performedOn.localeCompare(a.performedOn));
  const off = (w: ReturnType<typeof useWrite>) => w.readOnly || w.busy;

  const serviceRow = (r: (typeof records)[number]) => (
                <li key={r.id} className={ROW_WITH_REMOVE}>
                  <p className="text-[1rem] font-semibold">{cap(r.serviceType)}, {formatDate(r.performedOn)}</p>
                  <p className="text-[0.9375rem]">{r.description}</p>
                  <p className="text-[0.875rem] text-muted">
                    {r.provider ?? "Provider not noted"}
                    {r.cost !== undefined && <>, <span className="font-num text-text">{r.cost === 0 ? "no charge" : formatSGD(r.cost)}</span></>}
                  </p>
                  <RemoveButton disabled={off(service.w)} what={`service record: ${r.description}`} onRemove={() => void service.save((a) => ({ ...a, serviceRecords: a.serviceRecords.filter((x) => x.id !== r.id) }))} />
                </li>
  );

  return (
    <>
      {part !== "service" && (
      <Section title="Reminders">
        <Panel flush>
          {active.length === 0 ? (
            <div className="px-4 py-6"><p className="font-semibold">No reminders</p><p className="mt-1 text-[0.9375rem] text-muted">Servicing and other jobs to remember show here.</p></div>
          ) : (
            <ul className="divide-y divide-hairline">
              {active.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                  {/* The text keeps a readable width; the buttons drop under it on a phone instead of squeezing it. */}
                  <span className="min-w-0 flex-1 basis-[15rem]">
                    <span className="block text-[1rem] font-semibold">{r.title}</span>
                    <span className="block text-[0.875rem] text-muted">
                      <span className={r.dueOn < today ? "font-semibold text-warning" : "text-text"}>{dueWords(r.dueOn, today)}</span>, {formatDate(r.dueOn)}
                      {r.intervalMonths && <>, repeats every {r.intervalMonths} months</>}
                    </span>
                  </span>
                  <span className="flex items-center gap-4">
                    <button type="button" disabled={off(reminders.w)} className={secondaryBtn} aria-label={`Mark done: ${r.title}`}
                      onClick={() => void reminders.save((a) => completeReminder(a, r.id, today), `${r.title} marked done.`)}>Mark done</button>
                    <RemoveButton placement="inline" disabled={off(reminders.w)} what={`reminder: ${r.title}`} onRemove={() => void reminders.save((a) => ({ ...a, reminders: a.reminders.filter((x) => x.id !== r.id) }))} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <AddForm
          w={reminders.w}
          label="Add reminder"
          onAdd={(fd) =>
            reminders.save(
              (a) => withReminder(a, { title: text(fd, "title"), dueOn: text(fd, "dueOn"), intervalMonths: Number(text(fd, "interval")) || undefined, leadDays: Number(text(fd, "lead")) || 14 }, Date.now()),
              "Reminder added.",
            )
          }
        >
          <Field label="What to do" name="title" />
          <Field label="Due on" name="dueOn" type="date" />
          <Field label="Repeat every (months, optional)" name="interval" type="number" min="1" step="1" />
          <Field label="Remind me this many days before" name="lead" type="number" min="0" step="1" defaultValue={14} />
        </AddForm>
        <div className="mt-2"><WriteStatus w={reminders.w} /></div>
      </Section>
      )}

      {part !== "reminders" && (
      <Section title="Service history">
        <Panel flush>
          {records.length === 0 ? (
            <div className="px-4 py-6"><p className="font-semibold">No servicing yet</p><p className="mt-1 text-[0.9375rem] text-muted">Installations, repairs and servicing you log appear here.</p></div>
          ) : (
            <ul className="divide-y divide-hairline">
              {records.slice(0, RECENT).map(serviceRow)}
            </ul>
          )}
        </Panel>
        {records.length > RECENT && (
          <div className="mt-3">
            <Fold title={`Earlier records (${records.length - RECENT})`}>
              <Panel flush><ul className="divide-y divide-hairline">{records.slice(RECENT).map(serviceRow)}</ul></Panel>
            </Fold>
          </div>
        )}
        <AddForm
          w={service.w}
          label="Add service record"
          onAdd={(fd) =>
            service.save(
              (a) =>
                withServiceRecord(
                  a,
                  { serviceType: text(fd, "type") as (typeof TYPES)[number], performedOn: text(fd, "on"), provider: text(fd, "provider") || undefined, cost: parseMoney(text(fd, "cost"), "Cost"), description: text(fd, "description") },
                  memberId(ds.members),
                  Date.now(),
                ),
              "Service record added.",
            )
          }
        >
          <Select label="Type of work" name="type" options={TYPES.map((t) => ({ id: t, label: cap(t) }))} />
          <Field label="Date" name="on" type="date" max={today} defaultValue={today} />
          <Field label="Provider (optional)" name="provider" />
          <Field label="Cost in S$ (optional)" name="cost" {...money} />
          <div className="sm:col-span-2">
            <label className={labelCls}>
              What was done
              <textarea name="description" className={`${areaCls} mt-1`} />
            </label>
          </div>
        </AddForm>
        <div className="mt-2"><WriteStatus w={service.w} /></div>
      </Section>
      )}
    </>
  );
}
