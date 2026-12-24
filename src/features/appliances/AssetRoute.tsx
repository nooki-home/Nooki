"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { AssetDetailScreen } from "./AssetDetailScreen";

function FromQuery() {
  const id = useSearchParams().get("id") ?? "";
  // Keyed: moving to another id starts the screen (and any half-typed form) afresh.
  return <AssetDetailScreen key={id} id={id} />;
}

export function AssetRoute() {
  return (
    <Suspense>
      <FromQuery />
    </Suspense>
  );
}
