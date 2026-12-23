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

/**
 * D36 (owner, Dec 2026): on a GST-exclusive receipt the printed GST amount must be within this many cents
 * of 9% of the taxable subtotal (integer cents, half-up), otherwise R1 fails and the receipt goes to
 * review. GST-inclusive receipts keep the warning-only plausibility check.
 */
export const GST_EXCLUSIVE_TOLERANCE_CENTS = 1;

/** Longest `ApprovalCheck.detail` written (the contract caps it at 2,000 characters). */
export const MAX_CHECK_DETAIL_CHARS = 2000;

/**
 * G2 tightenings of R1 (never loosenings of D15). A rule only ever sends a receipt to review.
 * Singapore cash rounding is to 5 cents, so a printed rounding line is at most ±S$0.02; anything beyond
 * S$0.05 cannot be rounding and could hide any gap between the lines and the total.
 */
export const MAX_ROUNDING_CENTS = 5;

/** Service charge above 10% of the line items (+1 cent for rounding) is not a service charge. */
export const MAX_SERVICE_CHARGE_PERCENT = 10;

/** R2: a purchase date is present only when it is a real date in [EARLIEST_PURCHASE_DATE, today (SGT) + 1 day]. */
export const EARLIEST_PURCHASE_DATE = "2000-01-01";
export const MAX_PURCHASE_DATE_AHEAD_DAYS = 1;
