"use client";

import { useState } from "react";
import Link from "next/link";
import { primaryBtn, secondaryBtn } from "./fields";

type Sl = { id: string; name: string; has: boolean };

/** Add to a shortlist, or mark as bought and add to the asset register. Local state only. */
export function ApplianceActions({ title, shortlists }: { title: string; shortlists: Sl[] }) {
  const [added, setAdded] = useState<string[]>(shortlists.filter((s) => s.has).map((s) => s.id));
  const [sel, setSel] = useState(shortlists[0]?.id ?? "");
  const [msg, setMsg] = useState<string>();
  const [confirmBought, setConfirmBought] = useState(false);
  const [bought, setBought] = useState(false);
  const current = shortlists.find((s) => s.id === sel);
  const already = added.includes(sel);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        {shortlists.length > 0 ? (
          <>
            <div className="min-w-0 flex-1">
              <label htmlFor="sl-pick" className="mb-1 block text-[0.875rem] font-medium text-muted">Shortlist</label>
              <select id="sl-pick" value={sel} onChange={(e) => { setSel(e.target.value); setMsg(undefined); }} className="h-11 w-full rounded-control border border-muted bg-surface px-3 text-[1rem] hover:border-text">
                {shortlists.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <button
              type="button"
              disabled={already}
              className={secondaryBtn}
              onClick={() => { setAdded((a) => [...a, sel]); setMsg(`${title} added to "${current?.name}". Its prices are now tracked.`); }}
            >
              {already ? "On this shortlist" : "Add to shortlist"}
            </button>
          </>
        ) : (
          <p className="text-[0.9375rem] text-muted">No open shortlist for this kind of appliance yet.</p>
        )}
      </div>
      {msg && <p role="status" className="text-[0.9375rem]">{msg}</p>}

      {!bought && !confirmBought && (
        <button type="button" className={primaryBtn} onClick={() => setConfirmBought(true)}>Mark as bought</button>
      )}
      {confirmBought && !bought && (
        <div role="group" aria-label="Confirm purchase" className="border-t border-hairline pt-3">
          <p className="text-[0.9375rem]">Record {title} as bought and add it to the asset register? You can add the serial number and warranty afterwards.</p>
          <div className="mt-2 flex flex-wrap gap-3">
            <button type="button" className={primaryBtn} onClick={() => { setBought(true); setConfirmBought(false); }}>Yes, add to asset register</button>
            <button type="button" className={secondaryBtn} onClick={() => setConfirmBought(false)}>Not yet</button>
          </div>
        </div>
      )}
      {bought && (
        <p role="status" className="border-t border-hairline pt-3 text-[0.9375rem]">
          Added to the asset register as incomplete: serial number, warranty and receipt still to add.{" "}
          <Link href="/appliances/assets" className="hit-24 font-medium underline decoration-accent decoration-2 underline-offset-[0.2em]">Open the register</Link>
        </p>
      )}
    </div>
  );
}
