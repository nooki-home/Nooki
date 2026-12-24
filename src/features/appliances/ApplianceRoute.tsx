"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { ApplianceDetailScreen } from "./ApplianceDetailScreen";

function FromQuery() {
  const id = useSearchParams().get("id") ?? "";
  // Keyed: moving to another id starts the screen (and any half-typed form) afresh.
  return <ApplianceDetailScreen key={id} id={id} />;
}

export function ApplianceRoute() {
  return (
    <Suspense>
      <FromQuery />
    </Suspense>
  );
}
