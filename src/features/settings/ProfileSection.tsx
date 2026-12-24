"use client";

// Settings, Me: settings/profile.json (D23: one person, "me"). Membership programmes decide which member
// prices count as yours.
import { useState } from "react";
import { useDataset } from "@/components/data/StoreProvider";
import { Panel, Section } from "@/components/layout/Screen";
import { ReadOnlyNote, SaveNote, inputClass, primaryButton } from "@/components/settings/controls";
import { toSgtIso } from "@/core/dates";
import { settingsFilesOf } from "@/lib/sampleStore";
import { applyProfile, profileBase } from "@/lib/view/settings";
import { useSettingsWrite } from "./useSettingsWrite";

export function ProfileSection() {
  const ds = useDataset();
  const files = settingsFilesOf(ds);
  const base = profileBase(ds, files);
  const w = useSettingsWrite();
  const [name, setName] = useState(base.name);
  const [programs, setPrograms] = useState(base.membershipPrograms.join(", "));
  const stamp = JSON.stringify(base);
  const [seen, setSeen] = useState(stamp);
  if (stamp !== seen) {
    setSeen(stamp);
    setName(base.name);
    setPrograms(base.membershipPrograms.join(", "));
  }

  async function onSave(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // A first profile gets its creation time now (the write's own timestamp).
    const start = files?.profile ? base : { ...base, createdAt: toSgtIso(Date.now()) };
    const r = applyProfile(start, { name, programs });
    if (!r.ok) {
      w.setError(r.message);
      return;
    }
    await w.run(() => w.store!.put("settings.profile", { id: "profile", data: r.data }), "Profile.");
  }

  const disabled = w.readOnly || w.busy;
  return (
    <Section id="profile" title="Me">
      <Panel>
        {w.readOnly && <ReadOnlyNote className="mb-3" />}
        <form onSubmit={onSave} noValidate aria-busy={w.busy}>
          <label htmlFor="profile-name" className="block text-[0.9375rem] text-muted">Your name</label>
          <input id="profile-name" type="text" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} disabled={disabled} className={inputClass} />
          <label htmlFor="profile-programs" className="mt-3 block text-[0.9375rem] text-muted">Membership programmes</label>
          <input
            id="profile-programs"
            type="text"
            value={programs}
            onChange={(e) => setPrograms(e.target.value)}
            aria-describedby="profile-programs-hint"
            placeholder="FairPrice Plus!, yuu Rewards"
            disabled={disabled}
            className={inputClass}
          />
          <p id="profile-programs-hint" className="mt-1.5 text-[0.875rem] text-muted">
            Separate with commas, spelled as the store does. Member prices count for you only in these programmes.
          </p>
          <p className="mt-3 text-[0.875rem] text-muted">
            Prices in {base.currency}, GST {Math.round(base.gstRate * 100)}%, times in Singapore.
          </p>
          <SaveNote error={w.error} saved={w.saved} className="mt-3" />
          <button type="submit" disabled={disabled} className={`${primaryButton} mt-4`}>
            {w.busy ? "Saving…" : "Save"}
          </button>
        </form>
      </Panel>
    </Section>
  );
}
