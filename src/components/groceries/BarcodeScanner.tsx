"use client";

import { productHref } from "@/lib/view/routes";
import Link from "next/link";
import { useId, useState } from "react";
import { Camera, CheckCircle2, ScanBarcode, TriangleAlert } from "lucide-react";
import clsx from "clsx";
import { useDataset } from "@/components/data/StoreProvider";
import { SOURCE_LABEL, resolveBarcode, validateBarcode } from "@/lib/groceries";
import { gtin14Of, lookupRequest, lookupResultPath } from "@/lib/view/groceryRecords";
import { ProductForm } from "./ProductForm";
import { field, primary, secondary } from "./styles";
import { useBarcodeCamera } from "./useBarcodeCamera";
import { useWrite } from "./useWrite";

type State = { kind: "idle" } | { kind: "invalid"; error: string } | { kind: "result"; code: string };

/** How long to poll quickly for the Open Food Facts answer. */
const LOOKUP_WATCH_MS = 10 * 60_000;

type Props = {
  /** Example codes to try, offered in sample mode only. */
  sample?: { known: { code: string; name: string }; unknown: string };
};

export function BarcodeScanner({ sample }: Props) {
  const ds = useDataset();
  const inputId = useId();
  const errId = useId();
  const [text, setText] = useState("");
  const [state, setState] = useState<State>({ kind: "idle" });
  const { run, error: askError } = useWrite();

  const lookup = (raw: string) => {
    const v = validateBarcode(raw);
    if (!v.ok) return setState({ kind: "invalid", error: v.error });
    setState({ kind: "result", code: v.digits });
    if (resolveBarcode(ds, v.digits).found) return;
    const gtin14 = gtin14Of(v.digits);
    void run(async (s) => {
      try {
        await s.put("lookup.request", lookupRequest(gtin14, Date.now()));
      } catch (e) {
        // One request per barcode: an earlier one is still the request.
        if ((e as { code?: string }).code !== "create_once") throw e;
      }
      s.sync.watch([lookupResultPath(gtin14)], Date.now() + LOOKUP_WATCH_MS);
    });
  };

  const { state: cam, videoRef, start: startCamera, stop: stopCamera } = useBarcodeCamera((code) => {
    setText(code);
    lookup(code);
  });

  const res = state.kind === "result" ? resolveBarcode(ds, state.code) : undefined;
  const answer = state.kind === "result" ? ds.barcodeLookups?.find((l) => l.gtin14 === gtin14Of(state.code)) : undefined;

  return (
    <div className="lg:grid lg:grid-cols-2 lg:gap-10">
      <div>
        <div className="sheet p-4">
          <div
            className="relative aspect-[4/3] w-full overflow-hidden rounded-control bg-[var(--color-ink)]"
            role="img"
            aria-label={cam === "on" ? "Live camera view" : "Camera viewfinder, not active"}
          >
            {cam === "on" && <video ref={videoRef} autoPlay playsInline muted className="absolute inset-0 size-full object-cover" />}
            <div className="absolute inset-[14%] border-2 border-[var(--color-paper)] opacity-80" aria-hidden>
              <span className={clsx("absolute inset-x-0 top-1/2 h-0.5 bg-accent", cam === "on" && "animate-pulse")} />
            </div>
            <p className="absolute inset-x-0 bottom-3 px-4 text-center text-[0.875rem] text-[var(--color-paper)]">
              {cam === "on" ? "Line the barcode up inside the frame" : "Camera is off. This is a preview of the scanning frame."}
            </p>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {cam === "on" ? (
              <button type="button" onClick={stopCamera} className={secondary}>Turn camera off</button>
            ) : (
              <button type="button" onClick={startCamera} disabled={cam === "asking"} className={secondary}>
                <Camera className="size-5" aria-hidden /> {cam === "asking" ? "Waiting for permission" : "Use my camera"}
              </button>
            )}
          </div>
          {cam === "failed" && (
            <p className="mt-2 text-[0.875rem] text-muted" role="status">
              The camera is not available or was blocked. Type the number under the barcode instead.
            </p>
          )}
        </div>

        <form
          className="sheet mt-6 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            lookup(text);
          }}
          noValidate
        >
          <label htmlFor={inputId} className="block text-[1rem] font-semibold">Type the barcode</label>
          <p className="text-[0.875rem] text-muted">The 12 or 13 digits under the bars (UPC-A or EAN-13).</p>
          <div className="mt-2 flex gap-2">
            <input
              id={inputId}
              inputMode="numeric"
              autoComplete="off"
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-invalid={state.kind === "invalid"}
              aria-describedby={state.kind === "invalid" ? errId : undefined}
              placeholder="e.g. 8881234567890"
              className={clsx(field, "font-num min-w-0 flex-1")}
            />
            <button type="submit" className={primary}>Look up</button>
          </div>
          {state.kind === "invalid" && (
            <p id={errId} role="alert" className="mt-2 flex items-start gap-2 text-[0.9375rem] font-semibold text-text">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> {state.error}
            </p>
          )}
          {sample && (
            <div className="mt-4 border-t border-hairline pt-3">
              <p className="text-[0.875rem] text-muted">No barcode to hand? Try a sample.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" onClick={() => { setText(sample.known.code); lookup(sample.known.code); }} className={secondary}>
                  Sample: known product
                </button>
                <button type="button" onClick={() => { setText(sample.unknown); lookup(sample.unknown); }} className={secondary}>
                  Sample: unknown product
                </button>
                <button type="button" onClick={() => { const bad = sample.known.code.slice(0, -1) + ((Number(sample.known.code.at(-1)) + 1) % 10); setText(bad); lookup(bad); }} className={secondary}>
                  Sample: a misread code
                </button>
              </div>
            </div>
          )}
        </form>
      </div>

      <div className="mt-6 lg:mt-0" aria-live="polite">
        {state.kind === "idle" && (
          <div className="sheet px-4 py-6">
            <ScanBarcode className="size-6 text-muted" aria-hidden />
            <p className="mt-2 text-[1rem] font-semibold">Scan or type a barcode</p>
            <p className="mt-1 text-[0.9375rem] text-muted">We check the catalogue first, then show what you paid before and whether it is a good time to buy.</p>
          </div>
        )}
        {state.kind === "invalid" && (
          <div className="sheet px-4 py-6">
            <p className="text-[1rem] font-semibold">That code is not valid</p>
            <p className="mt-1 text-[0.9375rem] text-muted">Rescan it or retype it, then look it up again. Nothing was searched.</p>
          </div>
        )}
        {state.kind === "result" && res?.found && (
          <div className="sheet px-4 py-4">
            <p className="flex items-center gap-2 text-[0.9375rem] font-semibold text-accent-text"><CheckCircle2 className="size-4" aria-hidden /> Found in the catalogue</p>
            <h2 className="mt-2 text-[1.5rem] leading-tight">{res.name}</h2>
            <p className="text-[0.9375rem] text-muted">{res.pack}{res.note ? `, ${res.note}` : ""}</p>
            <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-[0.9375rem]">
              <dt className="text-muted">Barcode</dt><dd className="font-num">{state.code}</dd>
              <dt className="text-muted">Identified by</dt><dd>{SOURCE_LABEL[res.source] ?? res.source}</dd>
              <dt className="text-muted">Confidence</dt><dd className="font-num">{Math.round(res.confidence * 100)}%</dd>
            </dl>
            <Link href={productHref(res.productId)} className={clsx(primary, "mt-4 w-full sm:w-auto")}>See prices and should I buy</Link>
          </div>
        )}
        {state.kind === "result" && res && !res.found && (
          <div className="sheet px-4 py-4">
            <p className="text-[1.0625rem] font-semibold">Not found in the catalogue</p>
            <p className="mt-1 text-[0.9375rem] text-muted">
              Nothing matches <span className="font-num">{state.code}</span>. Add it and the barcode is saved with it, so the next scan finds it.
            </p>
            <p className="mb-3 mt-1 text-[0.9375rem] text-muted" role="status">
              {answer?.status === "found"
                ? "Open Food Facts knows this code; check the details below."
                : answer
                  ? "Open Food Facts has nothing for this code. Type the details."
                  : "Open Food Facts is asked once this device has synced. You can also type the details now."}
            </p>
            {askError && <p role="alert" className="mb-3 text-[0.875rem] font-semibold">{askError}</p>}
            <ProductForm key={state.code} barcode={state.code} draft={answer?.draft} submitLabel="Create product" />
          </div>
        )}
      </div>
    </div>
  );
}
