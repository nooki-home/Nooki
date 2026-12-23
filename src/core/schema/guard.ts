// Plain-JSON guard (docs/data-contract.md section 7): runs on a parsed file before any zod schema.
// Rejects prototype-pollution keys, depth over 8, strings over 20,000 chars, non-finite numbers and
// anything that JSON.parse could not have produced. Pure; no recursion (hostile depth cannot overflow the stack).

export const LIMITS = {
  /** Largest JSON record file, in UTF-8 bytes. */
  maxFileBytes: 256 * 1024,
  /** Deepest container nesting (the root object is depth 1). */
  maxDepth: 8,
  maxStringChars: 20_000,
  maxKeyChars: 200,
  /** Upper bound on values visited, so a wide file cannot burn CPU. */
  maxNodes: 100_000,
} as const;

/** Keys that never appear in a record, at any depth. */
export const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

export function isForbiddenKey(key: string): boolean {
  return FORBIDDEN_KEYS.has(key);
}

/** Returns a short description of the first problem found, or null when `value` is plain, bounded JSON. */
export function checkPlainJson(value: unknown, maxDepth: number = LIMITS.maxDepth): string | null {
  const stack: Array<{ v: unknown; depth: number; at: string }> = [{ v: value, depth: 0, at: "$" }];
  let nodes = 0;
  while (stack.length > 0) {
    const { v, depth, at } = stack.pop()!;
    if (++nodes > LIMITS.maxNodes) return "too many values";
    if (v === null || typeof v === "boolean") continue;
    if (typeof v === "string") {
      if (v.length > LIMITS.maxStringChars) return `string too long at ${at}`;
      continue;
    }
    if (typeof v === "number") {
      if (!Number.isFinite(v)) return `non-finite number at ${at}`;
      continue;
    }
    if (typeof v !== "object") return `unsupported value (${typeof v}) at ${at}`;
    if (depth + 1 > maxDepth) return `nesting deeper than ${maxDepth} at ${at}`;
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) stack.push({ v: v[i], depth: depth + 1, at: `${at}[${i}]` });
      continue;
    }
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) return `non-plain object at ${at}`;
    if (Object.getOwnPropertySymbols(v).length > 0) return `symbol key at ${at}`;
    for (const key of Object.keys(v)) {
      if (FORBIDDEN_KEYS.has(key)) return `forbidden key "${key}" at ${at}`;
      if (key.length > LIMITS.maxKeyChars) return `key too long at ${at}`;
      stack.push({ v: (v as Record<string, unknown>)[key], depth: depth + 1, at: `${at}.${key}` });
    }
  }
  return null;
}
