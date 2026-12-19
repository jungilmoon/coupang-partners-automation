"use client";

import { useEffect } from "react";

const WINDOW_MS = 30 * 60 * 1000;

/**
 * Step 14: counts one /v visit per browser tab session and code every 30 minutes (sessionStorage,
 * no cookie). Sends a beacon to /api/v-visit; never redirects, blocks or shows anything.
 */
export function VideoVisitBeacon({ code }: { code: string }) {
  useEffect(() => {
    const key = `cp-v-visit:${code}`;
    try {
      const last = Number(sessionStorage.getItem(key) ?? 0);
      if (Date.now() - last < WINDOW_MS) return;
      sessionStorage.setItem(key, String(Date.now()));
    } catch {
      // Storage blocked: still count, just without the 30-minute guard.
    }
    const body = JSON.stringify({ code });
    if (typeof navigator.sendBeacon === "function" && navigator.sendBeacon("/api/v-visit", new Blob([body], { type: "application/json" }))) return;
    void fetch("/api/v-visit", { method: "POST", body, keepalive: true, headers: { "content-type": "application/json" } }).catch(() => undefined);
  }, [code]);
  return null;
}
