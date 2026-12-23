// Pre-registered receipt rule constants. D15 and architecture §4 fix these; never change one to make
// a test pass (build-plan §0).

/** D15 / R1: totals reconcile "within S$0.01": |printed − computed| ≤ 1 cent. */
export const R1_TOLERANCE_CENTS = 1;

/** R3: same retailer + time within ±3 minutes + same printed total. */
export const DUPLICATE_TIME_WINDOW_MS = 3 * 60 * 1000;

/** R4: token similarity at or above this is a suggestion only, never a match. */
export const FUZZY_SUGGESTION_MIN = 0.85;

/** Most suggestions kept per line. */
export const MAX_SUGGESTIONS = 3;
