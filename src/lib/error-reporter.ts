"use client";

/** Sends browser errors to /api/errors (deduplicated, at most 10 per page view, never throws). */
const sent = new Set<string>();
let count = 0;
const NOISE = /ResizeObserver loop|Script error\.?$|chrome-extension:|moz-extension:|safari-extension:|Non-Error promise rejection captured|AbortError|The user aborted a request|Load failed$|NetworkError when attempting to fetch/i;

export function reportClientError(err: unknown, extra: { path?: string } = {}): void {
  try {
    const e = err instanceof Error ? err : new Error(typeof err === "string" ? err : JSON.stringify(err)?.slice(0, 300) || "Unknown error");
    const message = e.message || String(err);
    if (!message || NOISE.test(message) || NOISE.test(e.stack || "")) return;
    const key = message.slice(0, 160);
    if (sent.has(key) || count >= 10) return;
    sent.add(key);
    count++;
    const body = JSON.stringify({ message, stack: e.stack?.slice(0, 4000), path: extra.path || location.pathname });
    if (!navigator.sendBeacon?.("/api/errors", new Blob([body], { type: "application/json" }))) {
      void fetch("/api/errors", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => {});
    }
  } catch {
    // never let error reporting cause an error
  }
}

let installed = false;
export function installErrorReporting(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (ev) => reportClientError(ev.error || ev.message));
  window.addEventListener("unhandledrejection", (ev) => reportClientError(ev.reason));
}
