"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, useEffect } from "react";
import clsx from "clsx";
import { Camera, ChevronLeft, Refrigerator, Settings } from "lucide-react";
import { useAppData } from "@/components/data/StoreProvider";
import { SyncStatusLine } from "./SyncStatusLine";
import { isActive } from "./isActive";
import { NAV_ITEMS, PHONE_TABS_LEFT, PHONE_TABS_RIGHT, type NavItem } from "./nav";

function PhoneTab({ item, active }: { item: NavItem; active: boolean }) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={clsx(
        // Icon-only mode (narrow phone or large text) is sized in px so the bar stays about 64px tall.
        "flex min-h-[3.25rem] flex-col items-center justify-center gap-0.5 rounded-full text-[0.6875rem] font-semibold transition-colors @max-[20.5rem]/tabs:min-h-[56px]",
        active ? "text-accent-text" : "text-muted hover:text-text",
      )}
    >
      <span
        className={clsx(
          "flex h-7 w-12 items-center justify-center rounded-full transition-colors @max-[20.5rem]/tabs:h-[40px] @max-[20.5rem]/tabs:w-[52px]",
          active && "bg-accent-soft text-accent-text",
        )}
      >
        <Icon className="size-[1.375rem] @max-[20.5rem]/tabs:size-[28px]" aria-hidden strokeWidth={active ? 2.25 : 1.75} />
      </span>
      {/* When five labels no longer fit side by side, the words leave the screen but stay the link's name. */}
      <span className="max-w-full truncate @max-[20.5rem]/tabs:sr-only">{item.label}</span>
    </Link>
  );
}

/** Detail screens get a back link in the phone top bar, to the list they came from. */
const BACK: [prefix: string, href: string, label: string][] = [
  ["/groceries/product", "/groceries", "Groceries"],
  ["/groceries/scan", "/groceries", "Groceries"],
  ["/capture/review", "/capture", "Receipts"],
  ["/appliances/assets/item", "/appliances", "Appliances"],
  ["/appliances/item", "/appliances", "Appliances"],
  ["/appliances/compare", "/appliances", "Appliances"],
];
export function backFor(pathname: string) {
  const p = pathname.replace(/^\/Nooki/, "");
  const hit = BACK.find(([prefix]) => p.startsWith(prefix));
  return hit ? { href: hit[1], label: hit[2] } : undefined;
}

function Wordmark({ className }: { className?: string }) {
  return (
    <span className={clsx("font-display text-[1.625rem] leading-none tracking-[-0.03em] text-text", className)}>Nooki</span>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { ready, mode } = useAppData();
  const back = backFor(pathname);

  // Screens appear after the store opens, so a link to a section (/settings/#sync) scrolls once they do.
  useEffect(() => {
    if (ready && window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
  }, [ready]);

  return (
    <div className="min-h-dvh md:pl-[4.5rem] lg:pl-56">
      <a
        href="#main"
        className="skip-link inline-flex min-h-11 items-center rounded-control bg-accent px-4 text-[0.9375rem] font-semibold text-accent-contrast shadow-[var(--shadow-float)]"
      >
        Skip to content
      </a>
      {/* Desktop rail: the sky enamel band, standing up. */}
      {/* iPad portrait (md) gets a slim icon rail so the page keeps its width; the labels return from lg. */}
      <aside className="fixed inset-y-0 left-0 hidden w-[4.5rem] flex-col bg-rail px-2.5 py-5 text-rail-text md:flex lg:w-56 lg:px-3">
        <Link href="/" aria-label="Nooki home" className="mb-8 px-1 lg:px-3">
          <span aria-hidden className="font-display block text-center text-[1.625rem] leading-none text-text lg:hidden">N</span>
          <Wordmark className="hidden lg:inline" />
          <span className="mt-1.5 hidden text-[0.8125rem] font-medium leading-snug text-rail-muted lg:block">Your Home.<br />Your Intelligence.</span>
        </Link>
        <nav aria-label="Primary" className="flex flex-1 flex-col gap-0.5">
          {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
            const active = isActive(pathname, href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                aria-label={label}
                title={label}
                className={clsx(
                  "relative flex items-center justify-center gap-3 rounded-control px-3 py-2.5 text-[0.9375rem] font-medium transition-colors lg:justify-start",
                  active ? "bg-surface font-semibold text-accent-text shadow-[var(--shadow-sheet)]" : "text-rail-muted hover:bg-rail-2 hover:text-rail-text",
                )}
              >
                <Icon className="size-5 shrink-0" aria-hidden strokeWidth={1.75} />
                <span className="hidden lg:inline">{label}</span>
              </Link>
            );
          })}
          <Link
            href="/settings"
            aria-current={isActive(pathname, "/settings") ? "page" : undefined}
            aria-label="Settings"
            title="Settings"
            className={clsx(
              "mt-auto flex items-center justify-center gap-3 rounded-control px-3 py-2.5 text-[0.9375rem] font-medium lg:justify-start",
              isActive(pathname, "/settings") ? "bg-surface font-semibold text-accent-text shadow-[var(--shadow-sheet)]" : "text-rail-muted hover:bg-rail-2 hover:text-rail-text",
            )}
          >
            <Settings className="size-5 shrink-0" aria-hidden strokeWidth={1.75} />
            <span className="hidden lg:inline">Settings</span>
          </Link>
        </nav>
        <SyncStatusLine className="mt-3 hidden px-3 lg:block" />
        <Link
          href="/capture"
          aria-label="Add a receipt"
          title="Add a receipt"
          className="mt-3 flex min-h-11 items-center justify-center gap-2 rounded-control bg-accent px-3 text-[0.9375rem] font-medium text-accent-contrast transition-colors duration-[var(--dur-micro)] hover:bg-accent-2"
        >
          <Camera className="size-5" aria-hidden strokeWidth={2} />
          <span className="hidden lg:inline">Add a receipt</span>
        </Link>
      </aside>

      {/* Phone header */}
      <header className="@container/hdr sticky top-0 z-30 bg-band pt-[env(safe-area-inset-top)] text-text md:hidden">
        <div className="flex min-h-14 items-center justify-between gap-2 px-4">
          {back ? (
            <Link href={back.href} className="-ml-2 flex min-h-11 min-w-0 items-center gap-1 pr-3 text-[1.0625rem] font-semibold text-accent-text">
              <ChevronLeft className="size-6 shrink-0" aria-hidden strokeWidth={2.25} />
              <span className="truncate">{back.label}</span>
            </Link>
          ) : (
            <Link href="/" aria-label="Nooki home" className="flex min-w-0 items-baseline gap-2.5">
              <Wordmark />
              {/* The tagline steps aside on a narrow phone or with large text, so the icons on the right stay on screen. */}
              <span className="truncate text-[0.8125rem] font-medium text-ink-2 @max-[22.5rem]/hdr:hidden">Your Home. Your Intelligence.</span>
            </Link>
          )}
          <div className="-mr-2 flex shrink-0 items-center">
            <Link
              href="/appliances"
              aria-label="Appliances and home assets"
              aria-current={isActive(pathname, "/appliances") ? "page" : undefined}
              className={clsx(
                "flex size-11 items-center justify-center rounded-full",
                isActive(pathname, "/appliances") ? "text-accent-text" : "text-muted hover:text-text",
              )}
            >
              <Refrigerator className="size-5" aria-hidden strokeWidth={1.75} />
            </Link>
            <Link
              href="/settings"
              aria-label="Settings"
              aria-current={isActive(pathname, "/settings") ? "page" : undefined}
              className={clsx(
                "flex size-11 items-center justify-center rounded-full",
                isActive(pathname, "/settings") ? "text-accent-text" : "text-muted hover:text-text",
              )}
            >
              <Settings className="size-5" aria-hidden strokeWidth={1.75} />
            </Link>
          </div>
        </div>
      </header>

      {/* Phone: the sync line sits under the header and scrolls away with the page. */}
      <SyncStatusLine className="bg-band px-4 md:bg-shelf md:px-8 lg:hidden" />

      <main id="main" tabIndex={-1} className="mx-auto w-full outline-none max-w-6xl px-4 pb-36 pt-5 md:px-8 md:pb-12 md:pt-8">
        {/* Keyed so switching sample data on or off starts every screen afresh. */}
        {ready ? <Fragment key={mode === "sample" ? "sample" : "own"}>{children}</Fragment> : <p role="status" className="text-[0.9375rem] text-muted">Opening Nooki…</p>}
      </main>

      {/* Phone: floating glass tab bar, Capture raised in the middle. */}
      <nav
        aria-label="Primary"
        className="@container/tabs fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 md:hidden"
      >
        <div className="glass-bar grid grid-cols-5 backdrop-blur-[28px] backdrop-saturate-[1.7] items-center rounded-full px-1.5 py-1">
          {PHONE_TABS_LEFT.map((item) => (
            <PhoneTab key={item.href} item={item} active={isActive(pathname, item.href)} />
          ))}
          <div className="flex justify-center">
            <Link
              href="/capture"
              aria-label="Capture a receipt or barcode"
              aria-current={isActive(pathname, "/capture") ? "page" : undefined}
              className="capture-btn -mt-7 flex size-[4.25rem] flex-col items-center justify-center rounded-full bg-accent text-accent-contrast transition-transform duration-[var(--dur-micro)] active:scale-95 @max-[20.5rem]/tabs:-mt-[24px] @max-[20.5rem]/tabs:size-[64px]"
            >
              <Camera className="size-7 @max-[20.5rem]/tabs:size-[28px]" aria-hidden strokeWidth={2} />
              <span className="sr-only">Capture</span>
            </Link>
          </div>
          {PHONE_TABS_RIGHT.map((item) => (
            <PhoneTab key={item.href} item={item} active={isActive(pathname, item.href)} />
          ))}
        </div>
      </nav>
    </div>
  );
}
