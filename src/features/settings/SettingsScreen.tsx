"use client";

import { useAppData, useDataset } from "@/components/data/StoreProvider";
import { Column, Fold, ScreenGrid, ScreenHeader } from "@/components/layout/Screen";
import { settingsFilesOf } from "@/lib/sampleStore";
import { jobRows } from "@/lib/view/settings";
import { AlertsSection } from "./AlertsSection";
import { ConflictsSection, HealthSection } from "./ConflictsSection";
import { ExchangeRateSection } from "./ExchangeRateSection";
import { ProfileSection } from "./ProfileSection";
import { StoresSection } from "./StoresSection";
import { SyncSection } from "./SyncSection";
import { SystemSection } from "./SystemSection";

export function SettingsScreen() {
  const ds = useDataset();
  const { mode, store } = useAppData();
  const own = mode !== "sample" && store;
  const trouble = Boolean(own && (own.sync.conflicts().length || own.dataHealth().length)) || jobRows(ds, settingsFilesOf(ds)).some((j) => j.failed);
  const subline = mode === "connected" ? "Your data is kept in your private GitHub repo." : "Saved on this device only until you connect a data repo.";
  return (
    <ScreenGrid>
      <ScreenHeader title="Settings" subline={subline} />
      <SyncSection />
      <Column>
        <StoresSection />
        <ProfileSection />
        <ExchangeRateSection />
      </Column>
      <Column>
        <AlertsSection />
      </Column>
      <div className="mt-9 lg:col-span-2 lg:mt-0">
        {/* Opens by itself when something in it needs a look, so folding it hides no problem. */}
        <Fold key={String(trouble)} title={trouble ? "Advanced: something needs a look" : "Advanced"} open={trouble}>
          <ScreenGrid>
            <ConflictsSection />
            <HealthSection />
            <SystemSection />
          </ScreenGrid>
        </Fold>
      </div>
    </ScreenGrid>
  );
}
