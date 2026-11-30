"use client";

import { useEffect } from "react";
import { reportClientError } from "@/lib/error-reporter";

/** Last-resort screen when the root layout itself fails (renders its own document; styles inline). */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    reportClientError(error, { path: typeof location !== "undefined" ? location.pathname : undefined });
  }, [error]);
  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "#000", color: "#f4f4f5", fontFamily: "system-ui, -apple-system, Segoe UI, sans-serif" }}>
        <title>Something went wrong · Career Counsellor</title>
        <div style={{ maxWidth: 420, textAlign: "center", padding: 24 }}>
          <h1 style={{ fontSize: 26, fontWeight: 500, margin: "0 0 12px" }}>We hit a bump</h1>
          <p style={{ color: "#a1a1aa", fontSize: 14, lineHeight: 1.6, margin: "0 0 24px" }}>
            Your chats and progress are safe. We&apos;ve been notified. Please try again.
          </p>
          <button type="button" onClick={() => retry()} style={{ padding: "10px 20px", borderRadius: 999, border: 0, background: "#fafafa", color: "#000", fontSize: 14, cursor: "pointer" }}>
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
