"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { ProductScreen } from "./ProductScreen";

function FromQuery() {
  const id = useSearchParams().get("id") ?? "";
  // Keyed: moving to another id starts the screen (and any half-typed form) afresh.
  return <ProductScreen key={id} productId={id} />;
}

export function ProductRoute() {
  return (
    <Suspense>
      <FromQuery />
    </Suspense>
  );
}
