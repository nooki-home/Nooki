"use client";

// Settings, System: the latest run of each background job and the Actions minutes they used (runs/ files).
import { useAppData, useDataset } from "@/components/data/StoreProvider";
import { Panel, Section } from "@/components/layout/Screen";
import { textLink } from "@/components/settings/controls";
import { settingsFilesOf } from "@/lib/sampleStore";
import { jobRows, minutesThisMonth } from "@/lib/view/settings";

export function SystemSection() {
  const ds = useDataset();
  const { status } = useAppData();
  const files = settingsFilesOf(ds);
  const jobs = jobRows(ds, files);
  const used = minutesThisMonth(ds, files);
  return (
    <Section id="system" title="Background jobs">
      <Panel flush>
        <ul className="divide-y divide-hairline">
          {jobs.map((j) => (
            <li key={j.workflow} className="px-4 py-3">
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-[1rem] font-semibold leading-snug text-text">{j.label}</p>
                <p className={j.failed ? "shrink-0 text-[0.9375rem] font-medium text-text" : "shrink-0 text-[0.9375rem] text-text"}>{j.status ?? "No run yet"}</p>
              </div>
              {j.when && (
                <p className="text-[0.875rem] text-muted">
                  Last run {j.when}
                  {j.minutes !== undefined ? `, ${j.minutes} ${j.minutes === 1 ? "minute" : "minutes"}` : ""}.
                </p>
              )}
              {j.error && <p className="break-words text-[0.875rem] text-text">{j.error}</p>}
            </li>
          ))}
        </ul>
        <div className="border-t border-hairline px-4 py-3 text-[0.875rem] text-muted">
          {used ? (
            <p>
              <span className="font-num">{used.minutes}</span> Actions {used.minutes === 1 ? "minute" : "minutes"} used this month by {used.runs} {used.runs === 1 ? "run" : "runs"}, counted from the run records. GitHub Free includes 2,000 a month for private repos.
            </p>
          ) : (
            <p>No job runs recorded yet. They appear once the data repo&apos;s jobs have run.</p>
          )}
          {status?.repo && (
            <p className="mt-1">
              <a href={`https://github.com/${status.repo}/actions`} target="_blank" rel="noopener noreferrer" className={textLink}>
                Runs on GitHub
              </a>
            </p>
          )}
        </div>
      </Panel>
    </Section>
  );
}
