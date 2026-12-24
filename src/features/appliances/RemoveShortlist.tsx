"use client";

import { useState } from "react";
import Link from "next/link";
import type { Shortlist } from "@/core/domain/types";
import { useDataset } from "@/components/data/StoreProvider";
import { applianceById, applianceTitle } from "@/lib/appliances";
import { applianceHref } from "@/lib/view/routes";
import { withoutItem } from "./model";
import { save, useWrite, WriteStatus } from "./useWrite";

const linkBtn = "min-h-11 text-[0.8125rem] font-medium underline underline-offset-2 disabled:text-muted";

/** Take models off a shortlist, or delete the shortlist. */
export function RemoveShortlist({ shortlist: s }: { shortlist: Shortlist }) {
  const ds = useDataset();
  const w = useWrite();
  const [edit, setEdit] = useState(false);
  return (
    <div className="border-t border-hairline px-4 py-2">
      <button type="button" aria-expanded={edit} className={linkBtn} onClick={() => setEdit((v) => !v)}>
        {edit ? "Done editing" : `Edit ${s.name}`}
      </button>
      {edit && (
        <ul>
          {s.items.map((it) => {
            const a = applianceById(ds, it.productId);
            const name = a ? applianceTitle(a) : "Removed model";
            return (
              <li key={it.productId} className="flex items-center justify-between gap-3">
                {a ? <Link href={applianceHref(a.id)} className="hit-24 text-[0.875rem]">{name}</Link> : <span className="text-[0.875rem]">{name}</span>}
                <button type="button" disabled={w.readOnly || w.busy} className={linkBtn} aria-label={`Remove ${name} from ${s.name}`}
                  onClick={() => void w.run(async (store) => save(store, "shortlist", withoutItem(s, it.productId)))}>
                  Remove
                </button>
              </li>
            );
          })}
          <li>
            <button type="button" disabled={w.readOnly || w.busy} className={linkBtn} onClick={() => void w.run(async (store) => store.remove("shortlist", s.id))}>
              Delete shortlist
            </button>
          </li>
        </ul>
      )}
      {edit && <WriteStatus w={w} />}
    </div>
  );
}
