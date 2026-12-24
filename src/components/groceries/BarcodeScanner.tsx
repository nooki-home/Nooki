"use client";

import { productHref } from "@/lib/view/routes";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { Camera, CheckCircle2, Loader2, ScanBarcode, TriangleAlert } from "lucide-react";
import clsx from "clsx";
import { useDataset } from "@/components/data/StoreProvider";
import { SOURCE_LABEL, resolveBarcode, validateBarcode, type ScanResolution } from "@/lib/groceries";

type Created = { name: string; brand: string; pack: string; category: string };
type State =
  | { kind: "idle" }
  | { kind: "looking"; code: string }
  | { kind: "invalid"; error: string }
  | { kind: "result"; code: string; res: ScanResolution }
  | { kind: "created"; code: string; product: Created };

type Props = {
  sample: { known: { code: string; name: string }; unknown: string };
  categories: { id: string; name: string }[];
};

const field = "h-11 w-full rounded-control border border-muted bg-surface px-3 text-[1rem] text-text hover:border-text";
const primary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-control bg-accent px-4 text-[0.9375rem] font-medium text-accent-contrast hover:bg-[var(--chart-peri-2)] disabled:opacity-50";
const secondary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-control border border-muted bg-surface px-4 text-[0.9375rem] font-medium text-text hover:border-text";

export function BarcodeScanner({ sample, categories }: Props) {
  const ds = useDataset();
  const inputId = useId();
  const errId = useId();
  const [text, setText] = useState("");
  const [state, setState] = useState<State>({ kind: "idle" });
  const [saved, setSaved] = useState<Record<string, Created>>({});
  const [cam, setCam] = useState<"off" | "asking" | "on" | "failed">("off");
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const lookup = (raw: string) => {
    const v = validateBarcode(raw);
    if (timer.current) clearTimeout(timer.current);
    if (!v.ok) return setState({ kind: "invalid", error: v.error });
    setState({ kind: "looking", code: v.digits });
    timer.current = setTimeout(() => {
      const mine = saved[v.digits];
      setState({
        kind: "result",
        code: v.digits,
        res: mine ? { found: false } : resolveBarcode(ds, v.digits),
      });
      if (mine) setState({ kind: "created", code: v.digits, product: mine });
    }, 700);
  };

  const startCamera = async () => {
    if (!navigator.mediaDevices?.getUserMedia) return setCam("failed");
    setCam("asking");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      // The page may have been left while the permission prompt was open: release the camera at once.
      if (!alive.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      setCam("on");
      requestAnimationFrame(() => {
        if (videoRef.current) videoRef.current.srcObject = stream;
      });
    } catch {
      setCam("failed");
    }
  };
  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCam("off");
  };

  const busy = state.kind === "looking";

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
              <span className={clsx("absolute inset-x-0 top-1/2 h-0.5 bg-accent", busy && "animate-pulse")} />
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
          {cam === "on" && (
            <p className="mt-2 text-[0.875rem] text-muted">
              This prototype does not read barcodes from the camera yet. Type the number below or try a sample.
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
            <button type="submit" disabled={busy} className={primary}>Look up</button>
          </div>
          {state.kind === "invalid" && (
            <p id={errId} role="alert" className="mt-2 flex items-start gap-2 text-[0.9375rem] font-semibold text-text">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> {state.error}
            </p>
          )}
          <div className="mt-4 border-t border-hairline pt-3">
            <p className="text-[0.875rem] text-muted">No barcode to hand? Try a sample.</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" disabled={busy} onClick={() => { setText(sample.known.code); lookup(sample.known.code); }} className={secondary}>
                Sample: known product
              </button>
              <button type="button" disabled={busy} onClick={() => { setText(sample.unknown); lookup(sample.unknown); }} className={secondary}>
                Sample: unknown product
              </button>
              <button type="button" disabled={busy} onClick={() => { const bad = sample.known.code.slice(0, -1) + ((Number(sample.known.code.at(-1)) + 1) % 10); setText(bad); lookup(bad); }} className={secondary}>
                Sample: a misread code
              </button>
            </div>
          </div>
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
        {state.kind === "looking" && (
          <div className="sheet flex items-center gap-3 px-4 py-6" role="status">
            <Loader2 className="size-5 animate-spin" aria-hidden />
            <p className="text-[1rem]">Looking up <span className="font-num">{state.code}</span></p>
          </div>
        )}
        {state.kind === "invalid" && (
          <div className="sheet px-4 py-6">
            <p className="text-[1rem] font-semibold">That code is not valid</p>
            <p className="mt-1 text-[0.9375rem] text-muted">Rescan it or retype it, then look it up again. Nothing was searched.</p>
          </div>
        )}
        {state.kind === "result" && state.res.found && (
          <div className="sheet px-4 py-4">
            <p className="flex items-center gap-2 text-[0.9375rem] font-semibold text-accent-text"><CheckCircle2 className="size-4" aria-hidden /> Found in the catalogue</p>
            <h2 className="mt-2 text-[1.5rem] leading-tight">{state.res.name}</h2>
            <p className="text-[0.9375rem] text-muted">{state.res.pack}{state.res.note ? `, ${state.res.note}` : ""}</p>
            <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-[0.9375rem]">
              <dt className="text-muted">Barcode</dt><dd className="font-num">{state.code}</dd>
              <dt className="text-muted">Identified by</dt><dd>{SOURCE_LABEL[state.res.source] ?? state.res.source}</dd>
              <dt className="text-muted">Confidence</dt><dd className="font-num">{Math.round(state.res.confidence * 100)}%</dd>
            </dl>
            <Link href={productHref(state.res.productId)} className={clsx(primary, "mt-4 w-full sm:w-auto")}>See prices and should I buy</Link>
          </div>
        )}
        {state.kind === "result" && !state.res.found && (
          <CreateForm key={state.code} code={state.code} categories={categories} onSave={(p) => { setSaved((s) => ({ ...s, [state.code]: p })); setState({ kind: "created", code: state.code, product: p }); }} />
        )}
        {state.kind === "created" && (
          <div className="sheet px-4 py-4">
            <p className="flex items-center gap-2 text-[0.9375rem] font-semibold text-accent-text"><CheckCircle2 className="size-4" aria-hidden /> Product created</p>
            <h2 className="mt-2 text-[1.5rem] leading-tight">{[state.product.brand, state.product.name].filter(Boolean).join(" ")}</h2>
            <p className="text-[0.9375rem] text-muted">{state.product.pack}, {state.product.category}</p>
            <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-[0.9375rem]">
              <dt className="text-muted">Barcode</dt><dd className="font-num">{state.code}</dd>
              <dt className="text-muted">Identified by</dt><dd>{SOURCE_LABEL.manual}</dd>
            </dl>
            <p className="mt-3 text-[0.9375rem] text-muted">It has no purchases yet, so there is no price history and no buy-now call. Scanning this code again finds it. In this prototype it is kept only until you leave this page.</p>
            <button type="button" onClick={() => { setText(""); setState({ kind: "idle" }); }} className={clsx(secondary, "mt-3")}>Scan another</button>
          </div>
        )}
      </div>
    </div>
  );
}

function CreateForm({ code, categories, onSave }: { code: string; categories: { id: string; name: string }[]; onSave: (p: Created) => void }) {
  const ids = { n: useId(), b: useId(), p: useId(), c: useId() };
  const [v, setV] = useState({ name: "", brand: "", pack: "", category: "" });
  const [tried, setTried] = useState(false);
  const missing = { name: !v.name.trim(), pack: !v.pack.trim(), category: !v.category };
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV((s) => ({ ...s, [k]: e.target.value }));
  const err = (k: keyof typeof missing, msg: string) => tried && missing[k] && <span className="mt-1 block text-[0.875rem] font-semibold">{msg}</span>;

  return (
    <form
      noValidate
      className="sheet px-4 py-4"
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (missing.name || missing.pack || missing.category) return;
        onSave({ name: v.name.trim(), brand: v.brand.trim(), pack: v.pack.trim(), category: categories.find((c) => c.id === v.category)?.name ?? "" });
      }}
    >
      <p className="text-[1.0625rem] font-semibold">Not found in the catalogue</p>
      <p className="mt-1 text-[0.9375rem] text-muted">
        Nothing matches <span className="font-num">{code}</span>. Add it and the barcode is saved with it, so the next scan finds it.
      </p>
      <div className="mt-3 space-y-3">
        <div>
          <label htmlFor={ids.n} className="mb-1 block text-[0.875rem] text-muted">Product name</label>
          <input id={ids.n} value={v.name} onChange={set("name")} aria-invalid={tried && missing.name} className={field} />
          {err("name", "Add the product name.")}
        </div>
        <div>
          <label htmlFor={ids.b} className="mb-1 block text-[0.875rem] text-muted">Brand (optional)</label>
          <input id={ids.b} value={v.brand} onChange={set("brand")} className={field} />
        </div>
        <div>
          <label htmlFor={ids.p} className="mb-1 block text-[0.875rem] text-muted">Pack size, e.g. 2 × 1 L or 500 g</label>
          <input id={ids.p} value={v.pack} onChange={set("pack")} aria-invalid={tried && missing.pack} className={field} />
          {err("pack", "Add the pack size so unit prices can be compared.")}
        </div>
        <div>
          <label htmlFor={ids.c} className="mb-1 block text-[0.875rem] text-muted">Category</label>
          <select id={ids.c} value={v.category} onChange={set("category")} aria-invalid={tried && missing.category} className={field}>
            <option value="">Choose a category</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          {err("category", "Choose a category.")}
        </div>
      </div>
      <button type="submit" className={clsx(primary, "mt-4 w-full sm:w-auto")}>Create product</button>
    </form>
  );
}
