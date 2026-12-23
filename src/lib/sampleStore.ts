// The prototype's store: the read side of NookiStore (dataset(), subscribe()) over the sample dataset.
//
// This is deliberately not FakeStore. FakeStore pulls the whole write path (zod record schemas, sync, IndexedDB)
// into every page's JavaScript, and zod's `Function("")` probe trips the post-build CSP scan (scripts/csp.mjs
// refuses eval-like text outside its exact ALLOWED list). Screens only read, so they depend on this two-method
// surface; swap in FakeStore or the real store in StoreProvider when writes arrive (and add that probe to ALLOWED).
import sample from "../core/testing/sample/index.ts";
import type { Dataset } from "../core/domain/dataset.ts";
import type { NookiStore } from "../storage/store.ts";

/** What the screens need from a store. NookiStore (and FakeStore) satisfy it. */
export type DatasetStore = Pick<NookiStore<Dataset>, "dataset" | "subscribe">;

export function createSampleStore(ds: Dataset = sample): DatasetStore {
  return {
    dataset: () => ds,
    // The sample dataset never changes, so there is nothing to subscribe to.
    subscribe: () => () => undefined,
  };
}
