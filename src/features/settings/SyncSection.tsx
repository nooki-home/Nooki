"use client";

// Settings, Sync: connect this device to the private data repo (docs/sync-design.md section 9).
// The key is read from an uncontrolled password field at submit, cleared from the field at once, handed to
// store.sync.configure and nothing else: never kept in React state, never logged, never in a URL or a record.
import { useRef, useState } from "react";
import { useAppData } from "@/components/data/StoreProvider";
import { syncLine, syncNotices } from "@/components/shell/syncText";
import { Panel, Section } from "@/components/layout/Screen";
import { inlineLink, inputClass, primaryButton, secondaryButton, textLink } from "@/components/settings/controls";
import { todaySgt } from "@/core/dates";
import { formatDate } from "@/lib/format";
import { checkExpiry, parseRepo, setupRefusal, tokenProblem } from "@/lib/view/settings";

const TOKEN_PAGE = "https://github.com/settings/personal-access-tokens/new";

function TokenSteps() {
  return (
    <details className="mt-4 border-t border-hairline pt-3">
      <summary className="hit-24 cursor-pointer text-[0.9375rem] font-medium text-text">How to make the key</summary>
      <ol className="mt-2 list-decimal space-y-2 pl-5 text-[0.9375rem] text-text marker:text-muted">
        <li>
          On GitHub, open{" "}
          <a href={TOKEN_PAGE} target="_blank" rel="noopener noreferrer" className={inlineLink}>
            new fine-grained personal access token
          </a>{" "}
          (Settings, Developer settings, Personal access tokens, Fine-grained tokens).
        </li>
        <li>Resource owner: your own account. Expiration: one year or less; note the date.</li>
        <li>Repository access: Only select repositories, then pick only your data repo (nooki-data).</li>
        <li>Repository permissions: Contents, Read and write. Metadata, Read-only (GitHub adds it). Nothing else.</li>
        <li>Generate the key, copy it and paste it below. Make a separate key for each device, so a lost phone can be cut off alone.</li>
      </ol>
      <p className="mt-2 text-[0.875rem] text-muted">The repo must be private. Nooki refuses a public repo and sends nothing to it.</p>
    </details>
  );
}

function ConnectForm({ initialRepo, onDone, onCancel }: { initialRepo?: string; onDone: (message: string) => void; onCancel?: () => void }) {
  const { store } = useAppData();
  const tokenRef = useRef<HTMLInputElement>(null);
  const [repoText, setRepoText] = useState(initialRepo ?? "");
  const [expiry, setExpiry] = useState("");
  const [problem, setProblem] = useState<{ field?: "repo" | "token" | "expiry"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    // First, always: the form has no action and its fields no names, so nothing can be submitted natively.
    e.preventDefault();
    const field = tokenRef.current;
    const token = field ? field.value.trim() : "";
    if (field) field.value = "";
    setProblem(null);
    if (!store) {
      setProblem({ text: "This browser will not let Nooki save data, so it cannot connect." });
      return;
    }
    const repo = parseRepo(repoText);
    if (!repo) {
      setProblem({ field: "repo", text: "Enter the repo as owner/name, for example your-name/nooki-data." });
      return;
    }
    const tp = tokenProblem(token);
    if (tp) {
      setProblem({ field: "token", text: tp });
      return;
    }
    const exp = checkExpiry(expiry, todaySgt(Date.now()));
    if (!exp.ok) {
      setProblem({ field: "expiry", text: exp.message });
      return;
    }
    setBusy(true);
    try {
      const res = await store.sync.configure({ owner: repo.owner, repo: repo.repo, token, ...(exp.value !== undefined && { expiresAt: exp.value }) });
      if (res.ok && res.error === undefined) onDone(res.message);
      else if (res.ok) onDone(setupRefusal(res.error, res.message));
      else setProblem({ text: setupRefusal(res.error, res.message) });
    } catch {
      setProblem({ text: "Could not connect. Nothing was changed. Try again." });
    } finally {
      setBusy(false);
    }
  }

  const err = (f: "repo" | "token" | "expiry") => (problem?.field === f ? true : undefined);
  return (
    <form onSubmit={onSubmit} noValidate autoComplete="off" aria-busy={busy} className="mt-4">
      <label htmlFor="sync-repo" className="block text-[0.9375rem] text-muted">
        Data repo (owner/name)
      </label>
      <input
        id="sync-repo"
        type="text"
        value={repoText}
        onChange={(e) => setRepoText(e.target.value)}
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        placeholder="your-name/nooki-data"
        aria-invalid={err("repo")}
        disabled={busy}
        className={inputClass}
      />
      <label htmlFor="sync-token" className="mt-3 block text-[0.9375rem] text-muted">
        GitHub key (fine-grained personal access token)
      </label>
      <input
        id="sync-token"
        ref={tokenRef}
        type="password"
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        data-1p-ignore
        data-lpignore="true"
        aria-invalid={err("token")}
        aria-describedby="sync-token-hint"
        disabled={busy}
        className={inputClass}
      />
      <p id="sync-token-hint" className="mt-1.5 text-[0.875rem] text-muted">
        Kept on this device only and sent only to GitHub. Never put in your data.
      </p>
      <label htmlFor="sync-expiry" className="mt-3 block text-[0.9375rem] text-muted">
        Key expiry date, as GitHub shows it (optional)
      </label>
      <input
        id="sync-expiry"
        type="date"
        value={expiry}
        onChange={(e) => setExpiry(e.target.value)}
        aria-invalid={err("expiry")}
        disabled={busy}
        className={inputClass}
      />
      {problem && (
        <p role="alert" className="mt-3 text-[0.9375rem] font-medium text-negative">
          {problem.text}
        </p>
      )}
      <div className="mt-4 flex flex-wrap gap-3">
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy ? "Checking the repo…" : "Connect"}
        </button>
        {onCancel && (
          <button type="button" disabled={busy} onClick={onCancel} className={secondaryButton}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

export function SyncSection() {
  const { mode, status, statusAt, store } = useAppData();
  const [message, setMessage] = useState<string | null>(null);
  const [replacing, setReplacing] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [working, setWorking] = useState(false);
  const online = typeof navigator === "undefined" || navigator.onLine !== false;
  const connected = mode === "connected" && status?.repo !== undefined;
  const needsFix = status?.state === "auth";

  async function disconnect() {
    if (!store) return;
    setWorking(true);
    try {
      await store.sync.clear();
      setMessage("Disconnected. The key is forgotten on this device; your data stays here.");
    } catch {
      setMessage("Could not forget the key. Try again.");
    } finally {
      setWorking(false);
      setConfirmDisconnect(false);
      setReplacing(false);
    }
  }

  async function syncNow() {
    if (!store) return;
    setWorking(true);
    try {
      await store.sync.syncNow();
    } finally {
      setWorking(false);
    }
  }

  const done = (m: string) => {
    setMessage(m);
    setReplacing(false);
  };

  return (
    <Section id="sync" title="Sync with GitHub" className="lg:col-span-2">
      <Panel>
        {!connected ? (
          <>
            <p className="text-[1rem] font-semibold text-text">Connect your private data repo</p>
            <p className="mt-1 text-[0.9375rem] text-text">
              Until you connect, everything is saved on this device only and is not backed up. Nooki keeps your data in a private GitHub repo you own; each sync is one commit, so the history is your backup.
            </p>
            <p className="mt-2 text-[0.875rem] text-muted">On iPhone, add Nooki to your Home Screen first (Share, Add to Home Screen). Safari may clear data of sites that are not added.</p>
            {message && (
              <p role="status" className="mt-3 text-[0.9375rem] text-text">
                {message}
              </p>
            )}
            <TokenSteps />
            <ConnectForm onDone={done} />
          </>
        ) : (
          <>
            {status && (
              <p role="status" className="text-[1rem] font-semibold text-text">
                {syncLine(status, online, statusAt).text}
              </p>
            )}
            {status && syncNotices(status).map((n) => (
              <p key={n} className="mt-2 text-[0.9375rem] font-medium text-warning">
                {n}
              </p>
            ))}
            {needsFix && status?.error && (
              <p role="alert" className="mt-3 text-[0.9375rem] font-medium text-negative">
                {setupRefusal(status.error, "")} Paste a new key below.
              </p>
            )}
            {status?.state === "error" && status.error && (
              <p className="mt-3 text-[0.9375rem] font-medium text-warning">{setupRefusal(status.error, "")}</p>
            )}
            {message && (
              <p role="status" className="mt-3 text-[0.9375rem] text-text">
                {message}
              </p>
            )}
            {replacing || needsFix ? (
              <>
                <TokenSteps />
                <ConnectForm initialRepo={status?.repo} onDone={done} onCancel={needsFix ? undefined : () => setReplacing(false)} />
              </>
            ) : (
              <div className="mt-4 flex flex-wrap gap-3">
                <button type="button" onClick={syncNow} disabled={working} className={primaryButton}>
                  Sync now
                </button>
                <button type="button" onClick={() => { setMessage(null); setReplacing(true); }} disabled={working} className={secondaryButton}>
                  Replace key
                </button>
              </div>
            )}
            {/* Once connected, the key and repo details are reference only: folded, so Settings opens on what matters. */}
            <details className="mt-4 rounded-control border border-hairline" open={needsFix || confirmDisconnect || undefined}>
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-3 text-[0.9375rem] font-medium text-text [&::-webkit-details-marker]:hidden">
                Connection details
                <span aria-hidden className="text-muted">+</span>
              </summary>
              <div className="border-t border-hairline px-3 pb-3">
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[0.9375rem]">
              <dt className="text-muted">Repo</dt>
              <dd className="min-w-0 break-all text-text">{status?.repo}</dd>
              {status?.tokenHint && (
                <>
                  <dt className="text-muted">Key</dt>
                  <dd className="text-text">ending in {status.tokenHint}</dd>
                </>
              )}
              <dt className="text-muted">Key expires</dt>
              <dd className="text-text">{status?.tokenExpiresAt !== undefined ? formatDate(status.tokenExpiresAt) : "not known; GitHub shows the date on the key's page"}</dd>
              {status?.pending ? (
                <>
                  <dt className="text-muted">Waiting to upload</dt>
                  <dd className="text-text">{status.pending} {status.pending === 1 ? "change" : "changes"}</dd>
                </>
              ) : null}
            </dl>
            {status?.repo && (
              <p className="mt-3 text-[0.9375rem]">
                <a href={`https://github.com/${status.repo}/commits`} target="_blank" rel="noopener noreferrer" className={textLink}>
                  History on GitHub
                </a>
              </p>
            )}
            <div className="mt-4">
              {!confirmDisconnect ? (
                <button type="button" onClick={() => setConfirmDisconnect(true)} className={secondaryButton}>
                  Disconnect this device
                </button>
              ) : (
                <div role="group" aria-label="Confirm disconnect">
                  <p className="text-[0.9375rem] text-text">
                    Forget the GitHub key on this device? Your data stays here and on GitHub.
                    {status && status.pending > 0 ? ` ${status.pending} ${status.pending === 1 ? "change has" : "changes have"} not reached GitHub yet; they upload when you connect again.` : ""}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-3">
                    <button type="button" onClick={disconnect} disabled={working} className={primaryButton}>
                      Forget the key
                    </button>
                    <button type="button" onClick={() => setConfirmDisconnect(false)} disabled={working} className={secondaryButton}>
                      Keep connected
                    </button>
                  </div>
                </div>
              )}
            </div>
              </div>
            </details>
          </>
        )}
      </Panel>
    </Section>
  );
}
