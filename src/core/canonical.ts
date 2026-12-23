// Canonical JSON (docs/data-contract.md C3): keys sorted recursively, 2-space indent, "\n" at end.
// Same value => same bytes => same git blob SHA, whatever the input key order.

function ser(value: unknown, indent: string, stack: unknown[]): string {
  if (value !== null && typeof value === "object") {
    const toJSON = (value as { toJSON?: unknown }).toJSON;
    if (typeof toJSON === "function") {
      return ser((toJSON as () => unknown).call(value), indent, stack);
    }
  }
  if (value === null) return "null";
  switch (typeof value) {
    case "string":
      return JSON.stringify(value);
    case "boolean":
      return value ? "true" : "false";
    case "number":
      if (!Number.isFinite(value)) throw new TypeError(`cannot serialise non-finite number: ${value}`);
      return JSON.stringify(value);
    case "object":
      break;
    default:
      throw new TypeError(`cannot serialise value of type ${typeof value}`);
  }
  if (stack.includes(value)) throw new TypeError("cannot serialise circular structure");
  stack.push(value);
  const inner = indent + "  ";
  let out: string;
  if (Array.isArray(value)) {
    if (value.length === 0) {
      out = "[]";
    } else {
      const items: string[] = [];
      for (let i = 0; i < value.length; i++) {
        const v: unknown = value[i];
        items.push(inner + (v === undefined ? "null" : ser(v, inner, stack)));
      }
      out = "[\n" + items.join(",\n") + "\n" + indent + "]";
    }
  } else {
    // Plain objects only (G2 L3): a Map, Set or class instance would otherwise serialise as {} and lose data.
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      stack.pop();
      throw new TypeError(`cannot serialise a non-plain object (${(value as object).constructor?.name ?? "unknown"})`);
    }
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).filter((k) => obj[k] !== undefined && typeof obj[k] !== "function" && typeof obj[k] !== "symbol");
    keys.sort(); // UTF-16 code unit order, locale independent
    if (keys.length === 0) {
      out = "{}";
    } else {
      const items = keys.map((k) => `${inner}${JSON.stringify(k)}: ${ser(obj[k], inner, stack)}`);
      out = "{\n" + items.join(",\n") + "\n" + indent + "}";
    }
  }
  stack.pop();
  return out;
}

/** Canonical JSON text, ending in a single newline. */
export function canonicalJson(value: unknown): string {
  if (value === undefined) throw new TypeError("cannot serialise undefined");
  return ser(value, "", []) + "\n";
}

/** Canonical JSON as UTF-8 bytes (what gets hashed and committed). */
export function canonicalBytes(value: unknown): Uint8Array {
  return new TextEncoder().encode(canonicalJson(value));
}
