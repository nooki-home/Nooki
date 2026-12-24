"use client";

import { useAppData, useDataset } from "@/components/data/StoreProvider";
import { formatDate } from "@/lib/format";
import { alertRows, joinedText, pendingInvites, storeRows, telegramStatus } from "@/lib/settings";
import { EmptyNote, ScreenGrid, ScreenHeader, Panel, Section } from "@/components/layout/Screen";
import { InvitePanel } from "@/components/settings/InvitePanel";
import { AlertSwitches } from "@/components/settings/AlertSwitches";

export function HouseholdScreen() {
  const ds = useDataset();
  // Inviting is still a simulation, so it is offered with sample data only.
  const demo = useAppData().mode === "sample";
  const telegram = telegramStatus(ds);
  const channel = telegram.channel;
  const alerts = alertRows(ds);
  const stores = storeRows(ds);
  const quiet = ds.notificationPreferences[0];
  const pending = pendingInvites(ds);
  const takenEmails = ds.members.flatMap((m) => (m.email ? [m.email.toLowerCase()] : []));

  return (
    <ScreenGrid>
      <ScreenHeader title="Household" subline={ds.household.name} />

      <Section id="members" title="Members">
        <Panel flush>
          <p className="px-4 pb-3 pt-4 text-[1rem] text-muted">
            Everyone in the household has the same rights. Every change to a purchase is recorded.
          </p>
          <ul className="divide-y divide-hairline border-t border-hairline">
            {ds.members.map((m) => (
              <li key={m.userId} className="px-4 py-3">
                <p className="text-[1rem] font-semibold leading-snug text-text">{m.displayName}</p>
                {m.email && <p className="break-all text-[0.9375rem] text-muted">{m.email}</p>}
                <p className="text-[0.875rem] text-muted">{joinedText(m)}</p>
              </li>
            ))}
          </ul>
          {ds.members.length === 0 && <EmptyNote title="No members yet" body="Everyone who shares this data will be listed here." />}
          {demo && <InvitePanel initialPending={pending.map((i) => i.email.toLowerCase())} takenEmails={takenEmails} />}
        </Panel>
      </Section>

      <Section id="telegram" title="Telegram">
        <Panel>
          <div className="flex flex-col gap-1">
            {telegram.state === "connected" && channel && (
              <>
                <p className="text-[1rem] font-semibold text-accent-text">Connected</p>
                <p className="text-[0.9375rem] text-text">{channel.displayName}</p>
                <p className="text-[0.875rem] text-muted">
                  {channel.verifiedAt ? `Connected since ${formatDate(channel.verifiedAt)}.` : "Connected."}
                </p>
              </>
            )}
            {telegram.state === "off" && channel && (
              <>
                <p className="text-[1rem] font-semibold text-text">Turned off</p>
                <p className="text-[0.9375rem] text-text">{channel.displayName}</p>
                <p className="text-[0.875rem] text-muted">Alerts and receipt replies are not sent to this group.</p>
              </>
            )}
            {telegram.state === "none" && (
              <>
                <p className="text-[1rem] font-semibold text-text">Not connected</p>
                <p className="text-[0.875rem] text-muted">Follow the steps below to link a household group.</p>
              </>
            )}
          </div>

          <h3 className="mt-5 text-[1.125rem] leading-tight">Link the Nooki bot to a household group</h3>
          <ol className="mt-2 list-decimal space-y-2 pl-5 text-[0.9375rem] text-text marker:text-muted">
            <li>In Telegram, open your household group and add the Nooki bot to it.</li>
            <li>Send the one-time link code shown for this household to the group.</li>
            <li>The bot replies that the group is linked to this household.</li>
            <li>Each member sends the code from their own Telegram account, so receipts they send are recorded under their name.</li>
          </ol>

          <h3 className="mt-5 text-[1.125rem] leading-tight">What the bot does</h3>
          <ul className="mt-2 list-disc space-y-2 pl-5 text-[0.9375rem] text-text marker:text-muted">
            <li>Receipt photos sent to the group go to the review queue.</li>
            <li>Price-drop and reminder alerts are posted to the group.</li>
          </ul>
        </Panel>
      </Section>

      <Section id="alerts" title="Alerts">
        <Panel flush>
          <p className="px-4 pb-3 pt-4 text-[0.9375rem] text-muted">
            {channel ? `Sent to ${channel.displayName}.` : "Connect Telegram to receive alerts."}
          </p>
          <div className="border-t border-hairline">
            {alerts.length === 0 ? <EmptyNote title="No alert settings yet" body="Alert choices appear once your data repo has them." /> : <AlertSwitches rows={alerts} />}
          </div>
          {quiet && (
            <p className="border-t border-hairline px-4 py-3 text-[0.875rem] text-muted">
              Quiet hours: no alerts between {quiet.quietStart} and {quiet.quietEnd}.
            </p>
          )}
        </Panel>
      </Section>

      <Section id="stores" title="Stores Nooki checks">
        <Panel flush>
          <ul className="divide-y divide-hairline">
            {stores.length === 0 && <li><EmptyNote title="No stores set up yet" body="Store checks are set in your data repo." /></li>}
            {stores.map((s) => (
              <li key={s.id} className="px-4 py-3">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="text-[1rem] font-semibold leading-snug text-text">{s.name}</p>
                  <p className="shrink-0 text-[0.9375rem] text-text">{s.on ? "On" : "Off"}</p>
                </div>
                {!s.on && s.offReason && <p className="text-[0.875rem] text-muted">{s.offReason}</p>}
                {s.on && <p className="text-[0.875rem] text-muted">{s.runWindow}</p>}
                <p className="text-[0.875rem] text-muted">{s.lastRun}</p>
                {s.result && (
                  <p className="text-[0.875rem] text-muted">
                    {s.result} {s.listings}
                  </p>
                )}
                <p className="text-[0.875rem] text-muted">{s.terms}</p>
              </li>
            ))}
          </ul>
          <p className="border-t border-hairline px-4 py-3 text-[0.875rem] text-muted">
            Nooki only reads public product pages, slowly, for products you track.
          </p>
        </Panel>
      </Section>

      <Section id="data" title="Your data" className="lg:col-span-2">
        <Panel>
          <p className="text-[1rem] text-text">
            Receipts and prices stay in your household.{" "}
            {demo ? "You are looking at sample data, not your real receipts or prices." : "Until a data repo is connected, anything saved stays on this device."}
          </p>
        </Panel>
      </Section>
    </ScreenGrid>
  );
}
