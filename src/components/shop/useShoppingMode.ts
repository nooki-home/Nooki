"use client";

import { useEffect, useState } from "react";

const KEY = "nooki.shopping-mode";

/** Shopping mode survives a reload in the shop (kept for this tab only) and keeps the screen awake where the browser can. */
export function useShoppingMode(): [boolean, (on: boolean) => void] {
  // Screens render only after the store has opened in the browser, so reading storage here is safe.
  const [on, setOn] = useState(() => {
    try {
      return sessionStorage.getItem(KEY) === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (!on || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let done = false;
    // The browser drops the lock whenever the page is hidden, so ask again when it comes back.
    const ask = () => {
      if (document.visibilityState !== "visible") return;
      navigator.wakeLock.request("screen").then(
        (l) => {
          if (done) void l.release();
          else lock = l;
        },
        () => undefined, // Refused, for example on low battery: the list still works.
      );
    };
    ask();
    document.addEventListener("visibilitychange", ask);
    return () => {
      done = true;
      document.removeEventListener("visibilitychange", ask);
      void lock?.release();
    };
  }, [on]);

  const change = (next: boolean) => {
    setOn(next);
    try {
      if (next) sessionStorage.setItem(KEY, "1");
      else sessionStorage.removeItem(KEY);
    } catch {
      // Private browsing: it lasts until the page is closed.
    }
  };
  return [on, change];
}
