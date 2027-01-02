"use client";

import { useEffect } from "react";

const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

/**
 * Registers the app-shell service worker (out/sw.js, written by scripts/sw.mjs after the build) so the installed
 * app opens with no signal. It caches only Nooki's own static files and never touches api.github.com
 * (docs/architecture.md, service worker). Skipped in `next dev`, where there is no sw.js.
 */
export function ServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register(`${base}/sw.js`, { scope: `${base}/` }).catch(() => {
      // No service worker (private browsing, an old browser): the app still works online.
    });
  }, []);
  return null;
}
