import "server-only";
import crypto from "crypto";
import { addErrorLog } from "./store";

/**
 * Error tracking (no third-party service needed): browser and server errors are stored in cc_error_logs
 * and shown to counsellors/admins in Settings → Insights. Secrets, emails and long numbers are scrubbed,
 * and repeats of the same error are throttled so a loop can't flood the table.
 */

const SECRET_PATTERNS: [RegExp, string][] = [
  [/AIza[0-9A-Za-z_-]{20,}/g, "[gemini-key]"],
  [/AQ\.[0-9A-Za-z_.-]{20,}/g, "[google-key]"],
  [/gsk_[0-9A-Za-z]{20,}/g, "[groq-key]"],
  [/sbp_[0-9a-f]{20,}/g, "[supabase-token]"],
  [/re_[0-9A-Za-z_]{16,}/g, "[resend-key]"],
  [/eyJ[0-9A-Za-z_-]{10,}\.[0-9A-Za-z_-]{10,}\.[0-9A-Za-z_-]{10,}/g, "[jwt]"],
  [/Bearer\s+[0-9A-Za-z._-]+/gi, "Bearer [token]"],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]"],
  [/\b\d{6,}\b/g, "[number]"],
];

export function scrub(text: string): string {
  let out = text;
  for (const [re, sub] of SECRET_PATTERNS) out = out.replace(re, sub);
  return out;
}

/** Same error → same fingerprint (numbers, ids and quoted values are ignored). */
export function fingerprintOf(message: string, stack?: string): string {
  const firstFrame = (stack || "").split("\n").find((l) => /at |@/.test(l))?.replace(/:\d+:\d+/g, "").replace(/\?[^\s)]*/g, "") || "";
  const norm = message.replace(/\d+/g, "#").replace(/(["'`]).*?\1/g, "''").slice(0, 200);
  return crypto.createHash("sha1").update(`${norm}|${firstFrame.trim()}`).digest("hex").slice(0, 16);
}

const lastSeen = new Map<string, number>();
let windowStart = 0;
let windowCount = 0;

export async function reportError(input: {
  source: "client" | "server";
  message: string;
  stack?: string;
  path?: string;
  userId?: string;
  userAgent?: string;
}): Promise<void> {
  try {
    const message = scrub(String(input.message || "Unknown error")).slice(0, 500);
    const stack = input.stack ? scrub(String(input.stack)).slice(0, 4000) : undefined;
    const fingerprint = fingerprintOf(message, stack);
    const now = Date.now();
    if ((lastSeen.get(fingerprint) || 0) > now - 60_000) return; // same error at most once a minute per server
    if (now - windowStart > 60_000) {
      windowStart = now;
      windowCount = 0;
    }
    if (++windowCount > 60) return; // at most 60 errors a minute overall
    lastSeen.set(fingerprint, now);
    if (lastSeen.size > 2000) lastSeen.clear();
    await addErrorLog({
      id: crypto.randomUUID(),
      at: new Date(now).toISOString(),
      source: input.source,
      fingerprint,
      message,
      stack,
      path: input.path ? scrub(input.path).slice(0, 300) : undefined,
      userId: input.userId,
      userAgent: input.userAgent?.slice(0, 300),
      release: process.env.COMMIT_REF?.slice(0, 12) || process.env.npm_package_version,
    });
  } catch {
    // error tracking must never cause an error
  }
}

/** Server-side helper for catch blocks. */
export function captureServerError(err: unknown, path: string, userId?: string): void {
  const e = err instanceof Error ? err : new Error(String(err));
  void reportError({ source: "server", message: e.message, stack: e.stack, path, userId });
}
