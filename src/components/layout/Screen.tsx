import Link from "next/link";
import clsx from "clsx";
import { SampleNote } from "@/components/data/SampleControls";

/**
 * Shared screen building blocks (see DESIGN.md). Every screen uses these so
 * spacing, headings and sheets match Home exactly.
 */

/** Screen header: on a phone the bottom of the sky band; bold title, a subline, optional right-hand slot. */
export function ScreenHeader({
  title,
  subline,
  children,
  wide = false,
  className,
}: {
  title: string;
  subline?: React.ReactNode;
  /** Actions (buttons, a back link) sit to the right of the title and drop below it when there is no room. */
  children?: React.ReactNode;
  /** The slot holds figures (stat tiles) that should grow to fill the row rather than keep their own width. */
  wide?: boolean;
  className?: string;
}) {
  return (
    <header
      className={clsx(
        "screen-header band -mx-4 -mt-5 mb-9 px-4 pb-2 pt-3 md:-mx-8 md:-mt-8 md:mb-10 md:px-8 md:pt-10 lg:col-span-2",
        className,
      )}
    >
      {/* Flex, not a fixed grid: the title keeps the width it needs (a narrow column split "Appliances"
          mid-word on iPad), and the slot wraps under it when the row runs out. */}
      <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
        <div className="max-w-[42rem]">
          <h1 className="text-balance text-[2.25rem] leading-[1.05] md:text-[3rem]">{title}</h1>
          {subline && <div className="mt-2 text-pretty text-[1rem] text-muted">{subline}</div>}
          <SampleNote />
        </div>
        {children && <div className={wide ? "min-w-0 grow basis-[24rem] lg:max-w-[44rem]" : "max-w-full shrink-0"}>{children}</div>}
      </div>
    </header>
  );
}

/** Two-up grid on desktop, tops aligned, each card its own height; single column on phone. */
export function ScreenGrid({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={clsx("lg:grid lg:grid-cols-2 lg:items-start lg:gap-x-10 lg:gap-y-10 lg:[&>header]:mb-0", className)}>{children}</div>;
}

/** One column of a ScreenGrid holding several sections, so a short card is not left above a gap set by a tall one beside it. */
export function Column({ children }: { children: React.ReactNode }) {
  return <div className="screen-column flex min-w-0 flex-col lg:gap-10">{children}</div>;
}

/** A titled section: Hedvig h2, optional underlined action link, then its content (usually a Panel). */
export function Section({
  id,
  title,
  action,
  children,
  className,
}: {
  id?: string;
  title: string;
  action?: { href: string; label: string };
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section id={id} className={clsx("mt-9 flex scroll-mt-20 flex-col lg:mt-0", className)}>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-[1.3125rem] leading-tight">{title}</h2>
        {action && (
          <Link
            href={action.href}
            className="-my-3 inline-flex min-h-11 shrink-0 items-center text-[0.9375rem] font-medium text-accent-text underline-offset-[0.2em] hover:underline"
          >
            {action.label}
          </Link>
        )}
      </div>
      <div className="flex flex-col">{children}</div>
    </section>
  );
}

/** A printed sheet. `flush` drops the padding for row lists (divide-y rows carry their own padding). */
export function Panel({ children, flush = false, className }: { children: React.ReactNode; flush?: boolean; className?: string }) {
  return <div className={clsx("sheet flex flex-col", !flush && "p-4", className)}>{children}</div>;
}

/** Something seldom needed, closed until asked for. The content brings its own Panel. */
export function Fold({ id, title, open, children }: { id?: string; title: string; open?: boolean; children: React.ReactNode }) {
  return (
    <details id={id} open={open} className="scroll-mt-20">
      {/* A real button shape (it was a faint underlined line that read as a divider). */}
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-control border border-hairline bg-surface px-4 text-[0.9375rem] font-medium text-text shadow-[0_1px_1px_color-mix(in_oklab,var(--color-ink)_5%,transparent)] transition-colors hover:border-muted hover:bg-surface-2 before:w-3 before:text-center before:text-[1.125rem] before:leading-none before:content-['+'] [details[open]>&]:before:content-['−'] [&::-webkit-details-marker]:hidden">{title}</summary>
      <div className="pt-3">{children}</div>
    </details>
  );
}

/** Empty state inside a sheet: what belongs here and the one action that fills it. */
export function EmptyNote({ title, body, action }: { title: string; body: string; action?: { href: string; label: string } }) {
  return (
    <div className="px-4 py-6">
      <p className="text-[1rem] font-semibold text-text">{title}</p>
      <p className="mt-1 text-[0.9375rem] text-muted">{body}</p>
      {action && (
        <Link
          href={action.href}
          className="mt-3 inline-flex min-h-11 items-center rounded-control bg-accent px-4 text-[0.9375rem] font-medium text-accent-contrast hover:bg-accent-2"
        >
          {action.label}
        </Link>
      )}
    </div>
  );
}
