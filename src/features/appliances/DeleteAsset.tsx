"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { primaryBtn, secondaryBtn } from "@/components/appliances/fields";
import { useWrite, WriteStatus } from "./useWrite";

export function DeleteAsset({ id }: { id: string }) {
  const w = useWrite();
  const router = useRouter();
  const [confirm, setConfirm] = useState(false);
  const remove = async () => {
    if (await w.run((store) => store.remove("asset", id))) router.push("/appliances");
  };
  return (
    <div className="mt-3">
      {!confirm ? (
        <button type="button" disabled={w.readOnly} className={secondaryBtn} onClick={() => setConfirm(true)}>Delete appliance</button>
      ) : (
        <div role="group" aria-label="Confirm delete" className="flex flex-wrap items-center gap-3">
          <p className="w-full text-[0.9375rem]">Delete this appliance with its warranties, reminders and history?</p>
          <button type="button" disabled={w.busy} className={primaryBtn} onClick={() => void remove()}>Yes, delete</button>
          <button type="button" className={secondaryBtn} onClick={() => setConfirm(false)}>Keep it</button>
        </div>
      )}
      <WriteStatus w={w} />
    </div>
  );
}
