import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  encodeWithinCap,
  LONG_EDGE_PX,
  MAX_PHOTO_BYTES,
  pickedKind,
  QUALITY_STEPS,
  selectionProblem,
  SHORT_EDGE_PX,
  targetSize,
  type Size,
} from "./compress.ts";
import { buildCapture, buildManualCapture, canRetry, captureChannelFor, findFileDuplicates, nextRetry, pageFileName, resultFolder, sha256Hex } from "./records.ts";
import { validateRecord } from "../../core/schema/file.ts";
import { parsePath } from "../../core/paths.ts";

const RC = "rc_01jfz3k9q8w2c7d5x0m4t6v1bn";
const RC2 = "rc_01jfz3k9q8w2c7d5x0m4t6v1bp";

const env = (kind: string, id: string, data: unknown) => ({ _kind: kind, _v: 1, id, updatedAt: 1766300000000, updatedBy: "dev_0a1b2c3d", data });

describe("compression sizing", () => {
  test("a 12 MP portrait photo is fitted to the short edge (1,200 px)", () => {
    assert.deepEqual(targetSize(3024, 4032), { width: 1200, height: 1600 });
  });
  test("a long receipt is fitted to the long edge (2,400 px)", () => {
    const s = targetSize(1000, 6000);
    assert.deepEqual(s, { width: 400, height: 2400 });
    assert.ok(Math.max(s.width, s.height) <= LONG_EDGE_PX && Math.min(s.width, s.height) <= SHORT_EDGE_PX);
  });
  test("a small image is never upscaled", () => {
    assert.deepEqual(targetSize(800, 600), { width: 800, height: 600 });
  });
  test("extra shrink multiplies the fitted size; a zero size is refused", () => {
    assert.deepEqual(targetSize(3024, 4032, 0.5), { width: 600, height: 800 });
    assert.throws(() => targetSize(0, 100), RangeError);
  });

  // A fake encoder whose output size grows with pixels and quality, to drive the steps.
  const fakeEncode = (bytesPerPixelAtQ1: number) => {
    const calls: Array<{ size: Size; q: number }> = [];
    const encode = async (size: Size, q: number) => {
      calls.push({ size, q });
      return new Uint8Array(Math.round(size.width * size.height * bytesPerPixelAtQ1 * q));
    };
    return { calls, encode };
  };

  test("first quality step that fits wins (0.8 when it already fits)", async () => {
    const f = fakeEncode(0.2); // 1200x1600x0.2x0.8 = 307 KB
    const r = await encodeWithinCap({ width: 3024, height: 4032 }, f.encode);
    assert.ok(r.ok);
    assert.equal(r.quality, 0.8);
    assert.equal(r.tries, 1);
    assert.ok(r.bytes.length <= MAX_PHOTO_BYTES);
  });

  test("quality steps 0.8 -> 0.5 in order until <= 400 KB", async () => {
    const f = fakeEncode(0.35); // q0.8: 538 KB, 0.7: 470 KB, 0.6: 403 200 B (> 409 600? no: 403200 <= 409600)
    const r = await encodeWithinCap({ width: 3024, height: 4032 }, f.encode);
    assert.ok(r.ok);
    assert.deepEqual(f.calls.map((c) => c.q), [0.8, 0.7, 0.6]);
    assert.equal(r.quality, 0.6);
    assert.ok(r.bytes.length <= MAX_PHOTO_BYTES);
  });

  test("when 0.5 at full size is still too big, the picture is shrunk and the steps run again", async () => {
    const f = fakeEncode(0.6); // q0.5 full = 576 KB; shrink 0.8 -> 1536x... q0.5 = 368 640 B fits
    const r = await encodeWithinCap({ width: 3024, height: 4032 }, f.encode);
    assert.ok(r.ok);
    assert.deepEqual(f.calls.slice(0, 4).map((c) => c.q), QUALITY_STEPS);
    assert.equal(r.size.width, 960);
    assert.ok(r.bytes.length <= MAX_PHOTO_BYTES);
  });

  test("an encoder that never fits gives too_large, never bytes over the cap", async () => {
    const r = await encodeWithinCap({ width: 3024, height: 4032 }, async () => new Uint8Array(MAX_PHOTO_BYTES + 1));
    assert.equal(r.ok, false);
  });

  test("file kinds and selection limits: 3 photos, one PDF up to 2 MB", () => {
    assert.equal(pickedKind({ type: "image/heic", name: "a.heic" }), "image");
    assert.equal(pickedKind({ type: "", name: "R.PDF" }), "pdf");
    assert.equal(pickedKind({ type: "text/html", name: "x.html" }), "unsupported");
    const img = { type: "image/jpeg", name: "a.jpg", size: 5_000_000 };
    assert.equal(selectionProblem([img, img, img]), null);
    assert.match(selectionProblem([img, img, img, img])!, /at most 3/);
    assert.match(selectionProblem([{ type: "application/pdf", name: "r.pdf", size: 2 * 1024 * 1024 + 1 }])!, /2 MB/);
    assert.match(selectionProblem([{ type: "application/pdf", name: "r.pdf", size: 10 }, img])!, /on its own/);
    assert.equal(selectionProblem([{ type: "application/pdf", name: "r.pdf", size: 2 * 1024 * 1024 }]), null);
  });
});

describe("hash dedupe (R3 file check)", () => {
  test("sha256 matches the known digest", async () => {
    assert.equal(await sha256Hex(new TextEncoder().encode("abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  test("a page already in any capture is flagged with that receipt and its date; repeats in one capture too", async () => {
    const a = await sha256Hex(new Uint8Array([1, 2, 3]));
    const b = await sha256Hex(new Uint8Array([4, 5, 6]));
    const c = await sha256Hex(new Uint8Array([7]));
    const receipts = [
      { id: RC2, createdAt: "2026-12-12T10:00:00+08:00", pages: [{ path: "x", mimeType: "image/jpeg" as const, byteSize: 3, sha256: b.toUpperCase() }] },
      { id: RC, createdAt: "2026-12-10T10:00:00+08:00", pages: [{ path: "y", mimeType: "image/jpeg" as const, byteSize: 3, sha256: b }] },
      { id: "rc_01jfz3k9q8w2c7d5x0m4t6v1bq", createdAt: "2026-12-11T10:00:00+08:00" },
    ];
    assert.deepEqual(findFileDuplicates([a, b, a], receipts), [
      { page: 2, receiptId: RC, capturedAt: "2026-12-10T10:00:00+08:00" }, // the earlier receipt id is named
      { page: 3, receiptId: null },
    ]);
    assert.deepEqual(findFileDuplicates([c], receipts), []);
  });
});

describe("capture and retry records", () => {
  test("capture.json + page paths are valid records under the receipt's inbox folder", async () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 1, 2]);
    const sha = await sha256Hex(bytes);
    const { capture, files } = buildCapture({
      receiptId: RC,
      channel: captureChannelFor("camera", [{ mimeType: "image/jpeg" }]),
      pages: [{ bytes, mimeType: "image/jpeg", sha256: sha, width: 1200, height: 1600 }, { bytes: bytes.slice(1), mimeType: "image/jpeg", sha256: sha }],
      capturedAt: "2026-12-21T10:02:00+08:00",
    });
    assert.deepEqual(files.map((f) => f.path), [`inbox/2024-12/${RC}/p1.jpg`, `inbox/2024-12/${RC}/p2.jpg`]);
    for (const f of files) assert.equal(parsePath(f.path).ok, true);
    assert.equal(capture.captureChannel, "app_camera");
    assert.equal(capture.pages[0].byteSize, 5);
    assert.equal(capture.pages[1].byteSize, 4);
    assert.equal(validateRecord("receipt.capture", env("receipt.capture", RC, capture)).success, true);
  });

  test("a PDF is receipt.pdf and channel app_upload_pdf; a PDF with other pages is refused", () => {
    assert.equal(pageFileName(0, "application/pdf"), "receipt.pdf");
    assert.equal(captureChannelFor("upload", [{ mimeType: "application/pdf" }]), "app_upload_pdf");
    assert.equal(captureChannelFor("upload", [{ mimeType: "image/jpeg" }]), "app_upload_image");
    const p = { bytes: new Uint8Array([1]), sha256: "0".repeat(64) };
    assert.throws(() => buildCapture({ receiptId: RC, channel: "app_upload_pdf", capturedAt: "2026-12-21T10:02:00+08:00", pages: [{ ...p, mimeType: "application/pdf" }, { ...p, mimeType: "image/jpeg" }] }));
    assert.throws(() => buildCapture({ receiptId: RC, channel: "app_camera", capturedAt: "2026-12-21T10:02:00+08:00", pages: [] }));
  });

  test("manual entry capture has no pages and validates", () => {
    const m = buildManualCapture(RC, "2026-12-21T10:02:00+08:00");
    assert.deepEqual(m.pages, []);
    assert.equal(validateRecord("receipt.capture", env("receipt.capture", RC, m)).success, true);
  });

  test("retry n is one past the newest read request; opus is optional; the record validates", () => {
    const r = nextRetry({ id: RC, readRequest: 1 }, { opus: false, reason: "Read failed" });
    assert.deepEqual(r, { receiptId: RC, n: 2, reason: "Read failed" });
    const o = nextRetry({ id: RC, readRequest: 3 }, { opus: true, reason: "x" });
    assert.equal(o.n, 4);
    assert.equal(o.model, "opus");
    assert.equal(validateRecord("receipt.retry", env("receipt.retry", RC, o)).success, true);
    assert.equal(resultFolder(RC), `receipts/2024-12/${RC}/`);
  });

  test("retry is offered for a failed read, or a read that is overdue, never for manual or settled receipts", () => {
    const pages = [{ path: "p", mimeType: "image/jpeg" as const, byteSize: 1, sha256: "a" }];
    const failedRun = { id: "ex_1", receiptId: RC, provider: "p", model: "sonnet", promptVersion: "r1", schemaVersion: "1", status: "failed" as const, startedAt: "x" };
    assert.equal(canRetry({ status: "needs_review", pages, latestExtraction: failedRun, captureChannel: "app_camera" }, false), true);
    assert.equal(canRetry({ status: "needs_review", pages, latestExtraction: { ...failedRun, status: "succeeded" }, captureChannel: "app_camera" }, false), false);
    assert.equal(canRetry({ status: "processing", pages, captureChannel: "app_camera" }, false), false);
    assert.equal(canRetry({ status: "processing", pages, captureChannel: "app_camera" }, true), true);
    assert.equal(canRetry({ status: "approved", pages, captureChannel: "app_camera" }, true), false);
    assert.equal(canRetry({ status: "needs_review", pages: [], latestExtraction: failedRun, captureChannel: "manual_entry" }, true), false);
  });
});
