"use client";

import { useEffect, useRef, useState } from "react";
import { validateInviteEmail } from "@/lib/settings";

/** Pending invites plus an "Invite someone" form. Prototype-local: adds to state only, nothing is sent. */
export function InvitePanel({ initialPending, takenEmails }: { initialPending: string[]; takenEmails: string[] }) {
  const [pending, setPending] = useState<string[]>(initialPending);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const taken = [...takenEmails, ...pending];
    const problem = validateInviteEmail(value, taken);
    setSentTo(null);
    if (problem) {
      setError(problem);
      return;
    }
    const email = value.trim().toLowerCase();
    setError(null);
    setSending(true);
    timer.current = setTimeout(() => {
      setPending((list) => [...list, email]);
      setSentTo(email);
      setValue("");
      setSending(false);
    }, 600);
  }

  return (
    <div className="border-t border-hairline p-4">
      <h3 className="text-[1.125rem] leading-tight">Pending invites</h3>
      {pending.length === 0 ? (
        <p className="mt-2 text-[0.9375rem] text-muted">No pending invites.</p>
      ) : (
        <ul className="mt-2 divide-y divide-hairline">
          {pending.map((email) => (
            <li key={email} className="flex items-center justify-between gap-3 py-2.5">
              <span className="min-w-0 break-all text-[0.9375rem] text-text">{email}</span>
              <span className="shrink-0 text-[0.875rem] text-muted">Waiting to accept</span>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={onSubmit} noValidate className="mt-4" aria-busy={sending}>
        <h3 className="text-[1.125rem] leading-tight">Invite someone</h3>
        <label htmlFor="invite-email" className="mt-2 block text-[0.9375rem] text-muted">
          Email address
        </label>
        <input
          id="invite-email"
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            if (error) setError(null);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "invite-error" : "invite-hint"}
          disabled={sending}
          placeholder="name@example.com"
          className="mt-1 min-h-11 w-full rounded-control border border-muted bg-surface px-3 text-[1rem] text-text placeholder:text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-60"
        />
        {error ? (
          <p id="invite-error" role="alert" className="mt-1.5 text-[0.875rem] text-text">
            {error}
          </p>
        ) : (
          <p id="invite-hint" className="mt-1.5 text-[0.875rem] text-muted">
            They get the same rights as everyone else once they accept.
          </p>
        )}
        <button
          type="submit"
          disabled={sending}
          className="mt-3 inline-flex min-h-11 items-center rounded-control bg-accent px-4 text-[0.9375rem] font-medium text-accent-contrast hover:bg-[var(--chart-peri-2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus active:opacity-90 disabled:opacity-60"
        >
          {sending ? "Sending invite…" : "Send invite"}
        </button>
        {sentTo && (
          <p role="status" className="mt-3 text-[0.9375rem] text-text">
            Invite sent to {sentTo}.
          </p>
        )}
      </form>
    </div>
  );
}
