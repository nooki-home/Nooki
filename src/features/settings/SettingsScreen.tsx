"use client";

import { useAppData } from "@/components/data/StoreProvider";
import { ScreenGrid, ScreenHeader } from "@/components/layout/Screen";
import { AlertsSection } from "./AlertsSection";
import { ConflictsSection, HealthSection } from "./ConflictsSection";
import { ProfileSection } from "./ProfileSection";
import { StoresSection } from "./StoresSection";
import { SyncSection } from "./SyncSection";
import { SystemSection } from "./SystemSection";

export function SettingsScreen() {
  const { mode } = useAppData();
  const subline = mode === "connected" ? "Your data is kept in your private GitHub repo." : "Saved on this device only until you connect a data repo.";
  return (
    <ScreenGrid>
      <ScreenHeader title="Settings" subline={subline} />
      <SyncSection />
      <ConflictsSection />
      <HealthSection />
      <SystemSection />
      <StoresSection />
      <AlertsSection />
      <ProfileSection />
    </ScreenGrid>
  );
}
