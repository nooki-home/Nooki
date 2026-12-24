"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { ReceiptReviewScreen } from "./ReceiptReviewScreen";

function FromQuery() {
  const id = useSearchParams().get("id") ?? "";
  // Keyed: moving to another id starts the screen (and any half-typed form) afresh.
  return <ReceiptReviewScreen key={id} id={id} />;
}

export function ReceiptReviewRoute() {
  return (
    <Suspense>
      <FromQuery />
    </Suspense>
  );
}
