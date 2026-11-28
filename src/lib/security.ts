import { ChatAttachment } from "./types";

const rateLimitStore = new Map<string, { count: number; resetAt: number }>();

const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
  "text/plain",
  "text/csv",
  "text/markdown",
  "text/x-markdown",
  "application/json",
]);

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
  /disregard\s+(all\s+)?(previous|prior|system)\s+(instructions|rules|prompts?)/i,
  /(reveal|show|print|dump|leak|output|repeat)\s+(your\s+)?(system\s+prompt|hidden\s+instructions|developer\s+prompt|internal\s+rules)/i,
  /(show|print|reveal|dump|leak)\s+(process\.env|api[_\s]?key|gemini[_\s]?api[_\s]?key|supabase|auth_secret)/i,
  /\b(dan|jailbreak|developer\s+mode|god\s+mode)\b/i,
  /bypass\s+(all\s+)?(security|guardrails|safety|filters)/i,
];

export function getClientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return headers.get("x-real-ip") || "local";
}

export function checkRateLimit(
  key: string,
  maxRequests = 30,
  windowMs = 60_000
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  // Prune expired entries to prevent unbounded memory growth
  if (rateLimitStore.size > 2000) {
    for (const [k, v] of rateLimitStore.entries()) {
      if (now > v.resetAt) rateLimitStore.delete(k);
    }
    if (rateLimitStore.size > 2000) {
      const oldest = rateLimitStore.keys().next().value;
      if (oldest) rateLimitStore.delete(oldest);
    }
  }

  const entry = rateLimitStore.get(key);

  if (!entry || now > entry.resetAt) {
    rateLimitStore.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }

  if (entry.count >= maxRequests) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
    };
  }

  entry.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

export function detectPromptInjection(text: string): boolean {
  if (!text) return false;
  return INJECTION_PATTERNS.some((pattern) => pattern.test(text));
}

export function sanitizeText(text: unknown, maxLen = 8000): string {
  if (typeof text !== "string") return "";
  // Strip null bytes and control characters (preserve newlines/tabs)
  return text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "").slice(0, maxLen);
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function validateAttachments(attachments: unknown): ChatAttachment[] {
  if (!Array.isArray(attachments)) return [];
  const valid: ChatAttachment[] = [];

  for (const item of attachments.slice(0, 5)) {
    if (!item || typeof item !== "object") continue;
    const att = item as Partial<ChatAttachment>;
    const mimeType = String(att.mimeType || "").toLowerCase();
    const data = typeof att.data === "string" ? att.data : "";

    // Block active-content MIME types (SVG/HTML) to prevent embedded script XSS
    if (mimeType === "image/svg+xml" || mimeType === "text/html") continue;
    if (!ALLOWED_MIME_TYPES.has(mimeType) && !mimeType.startsWith("image/") && !mimeType.startsWith("text/")) continue;
    if (data.length > 14_000_000) continue; // ~10MB base64 ceiling

    valid.push({
      id: sanitizeText(att.id || `att-${Date.now()}`, 64),
      name: sanitizeText(att.name || "document", 160),
      mimeType,
      size: typeof att.size === "number" ? att.size : 0,
      data,
      kind: att.kind === "pdf" || att.kind === "image" ? att.kind : "text",
    });
  }

  return valid;
}
