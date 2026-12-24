"use client";

import Link from "next/link";
import clsx from "clsx";
import { useAppData } from "@/components/data/StoreProvider";
import { SampleSwitch } from "@/components/data/SampleControls";
import { syncLine, syncNotices } from "./syncText";

/** Where the data is saved, plus the sample-data switch. Quiet unless something needs the owner. */
export function SyncStatusLine({ className }: { className?: string }) {
  const { ready, mode, status, statusAt, failed } = useAppData();
  if (!ready) return null;
  const online = typeof navigator === "undefined" || navigator.onLine !== false;
  const line = failed
    ? { text: "This browser will not let Nooki save data", tone: "warning" as const, fix: false }
    : mode === "sample"
      ? { text: "Showing sample data", tone: "quiet" as const, fix: false }
      : status
        ? syncLine(status, online, statusAt)
        : null;
  if (!line) return null;
  const notices = status && mode === "connected" ? syncNotices(status) : [];
  return (
    <div className={clsx("text-[0.8125rem] leading-snug", className)}>
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-3 md:flex-col md:items-start">
        <p role="status" className={clsx("py-1", line.tone === "quiet" ? "text-muted" : "border-l-2 pl-2 font-medium text-text", line.tone === "warning" && "border-accent-text", line.tone === "problem" && "border-negative")}>
          {line.text}
          {line.fix && (
            <>
              {" "}
              <Link href="/settings#sync" className="hit-24 underline decoration-accent decoration-2 underline-offset-[0.2em]">Fix in Settings</Link>
            </>
          )}
        </p>
        <SampleSwitch />
      </div>
      {notices.map((n) => (
        <p key={n} className="border-l-2 border-accent-text py-0.5 pl-2 text-text">
          {n}{" "}
          <Link href="/settings#sync" className="hit-24 underline decoration-accent decoration-2 underline-offset-[0.2em]">Settings</Link>
        </p>
      ))}
    </div>
  );
}
