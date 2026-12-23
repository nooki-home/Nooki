/**
 * Order two products by average paid price. Prices per 100 g, per 100 ml and per unit are different measures,
 * so rows are grouped by unit basis first (by basis name) and ordered by price only within a group.
 * `dir` is 1 for lowest first, -1 for highest first.
 */
export function compareAvgPaid(a: { basis: string; avg: number }, b: { basis: string; avg: number }, dir: 1 | -1): number {
  return a.basis.localeCompare(b.basis) || (a.avg - b.avg) * dir;
}
