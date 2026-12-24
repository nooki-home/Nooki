import Link from "next/link";
import { EmptyState } from "@/components/ui/EmptyState";

// Nooki's own 404 page. Next's built-in one injects an inline <style> at runtime, which the CSP blocks (E-01).
export default function NotFound() {
  return (
    <div className="mx-auto max-w-xl px-4 py-16">
      <h1 className="font-display mb-6 text-[2.5rem] leading-none tracking-[-0.02em] text-text">Not found</h1>
      <EmptyState
        title="This page doesn't exist"
        description="It may have moved when Nooki changed how product and receipt pages are addressed."
        action={
          <Link href="/" className="inline-flex min-h-10 items-center justify-center rounded-control bg-accent px-4 text-sm font-medium text-accent-contrast hover:opacity-90">
            Go to Today
          </Link>
        }
      />
    </div>
  );
}
