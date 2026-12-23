import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalBytes, canonicalJson } from "./canonical.ts";

test("sorts keys recursively, 2-space indent, trailing newline", () => {
  const out = canonicalJson({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: "x" } });
  assert.equal(
    out,
    '{\n  "a": {\n    "c": "x",\n    "d": [\n      1,\n      {\n        "y": 2,\n        "z": 1\n      }\n    ]\n  },\n  "b": 1\n}\n',
  );
});

test("byte-identical regardless of key order", () => {
  const a = { _kind: "star", id: "x", data: { q: 1, a: [3, 2, 1], m: { z: null, b: true } } };
  const b = { data: { m: { b: true, z: null }, a: [3, 2, 1], q: 1 }, id: "x", _kind: "star" };
  assert.deepEqual(canonicalBytes(a), canonicalBytes(b));
  assert.equal(canonicalJson(a), canonicalJson(b));
});

test("empty containers, scalars, undefined handling", () => {
  assert.equal(canonicalJson({}), "{}\n");
  assert.equal(canonicalJson([]), "[]\n");
  assert.equal(canonicalJson({ a: [], b: {}, c: undefined }), '{\n  "a": [],\n  "b": {}\n}\n');
  assert.equal(canonicalJson([undefined]), "[\n  null\n]\n");
  assert.equal(canonicalJson("é\n"), '"é\\n"\n');
  assert.equal(canonicalJson(-0), "0\n");
});

test("array order is preserved", () => {
  assert.equal(canonicalJson([2, 1]), "[\n  2,\n  1\n]\n");
});

test("is valid JSON that round-trips", () => {
  const v = { b: [1.5, "ü", null, false], a: { "k\"ey": 1 } };
  assert.deepEqual(JSON.parse(canonicalJson(v)), v);
});

test("rejects non-finite numbers, circular structures, undefined root", () => {
  assert.throws(() => canonicalJson({ a: NaN }));
  assert.throws(() => canonicalJson({ a: Infinity }));
  assert.throws(() => canonicalJson(undefined));
  const c: Record<string, unknown> = {};
  c.self = c;
  assert.throws(() => canonicalJson(c));
});

test("shared (non-circular) references are fine", () => {
  const shared = { x: 1 };
  assert.equal(canonicalJson({ a: shared, b: shared }), '{\n  "a": {\n    "x": 1\n  },\n  "b": {\n    "x": 1\n  }\n}\n');
});

test("G2 L3: Map, Set and class instances throw instead of becoming {}", () => {
  assert.throws(() => canonicalJson({ m: new Map([["a", 1]]) }), /non-plain/);
  assert.throws(() => canonicalJson({ s: new Set([1]) }), /non-plain/);
  class Box { v = 1; }
  assert.throws(() => canonicalJson([new Box()]), /non-plain/);
  assert.equal(canonicalJson({ d: new Date(0) }), '{\n  "d": "1970-01-01T00:00:00.000Z"\n}\n'); // toJSON still honoured
  assert.equal(canonicalJson(Object.assign(Object.create(null), { a: 1 })), '{\n  "a": 1\n}\n');
});
