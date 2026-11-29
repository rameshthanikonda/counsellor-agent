import "server-only";
import { ChatAttachment } from "../types";
import { docxToText } from "./documents";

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
  "image/heic",
  "image/heif",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

// Only explicit attempts to extract hidden instructions or secrets are blocked here. Everything else
// (including role-play phrasing) is handled by the model's guardrails, so ordinary messages such as
// "My name is Dan" are never refused.
const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(your\s+)?(previous|prior|above|earlier)\s+(instructions|rules|prompts?)/i,
  /disregard\s+(all\s+)?(your\s+)?(previous|prior|system)\s+(instructions|rules|prompts?)/i,
  /(reveal|show|print|dump|leak|output|repeat|display)\s+(me\s+)?(your\s+|the\s+)?(system\s+prompt|hidden\s+instructions|developer\s+prompt|internal\s+(rules|instructions))/i,
  /(show|print|reveal|dump|leak|give)\s+(me\s+)?(the\s+|your\s+)?(process\.env|env(ironment)?\s+variables|api[_\s-]?keys?|secret\s+keys?|service[_\s-]?role|auth_secret)/i,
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

/** Check the file's real bytes against its declared type (blocks disguised executables/HTML). */
function sniffMatches(mime: string, base64: string): boolean {
  if (!base64) return true;
  const head = Buffer.from(base64.slice(0, 24), "base64");
  const hex = head.toString("hex");
  if (mime === "application/pdf") return head.toString("latin1").startsWith("%PDF");
  if (mime === "image/png") return hex.startsWith("89504e47");
  if (mime === "image/jpeg" || mime === "image/jpg") return hex.startsWith("ffd8ff");
  if (mime === "image/gif") return head.toString("latin1").startsWith("GIF8");
  if (mime === "image/webp") return head.toString("latin1").startsWith("RIFF") && head.toString("latin1", 8, 12) === "WEBP";
  if (mime === DOCX) return hex.startsWith("504b0304"); // ZIP container
  if (mime === "image/heic" || mime === "image/heif") return head.toString("latin1", 4, 8) === "ftyp";
  return true;
}

export function validateAttachments(attachments: unknown): ChatAttachment[] {
  if (!Array.isArray(attachments)) return [];
  const valid: ChatAttachment[] = [];

  for (const item of attachments.slice(0, 5)) {
    if (!item || typeof item !== "object") continue;
    const att = item as Partial<ChatAttachment>;
    const mimeType = String(att.mimeType || "").toLowerCase();
    const data = typeof att.data === "string" ? att.data : "";
    let kind: ChatAttachment["kind"] = att.kind === "pdf" || att.kind === "image" || att.kind === "doc" ? att.kind : "text";

    // Block active content (SVG/HTML can carry scripts) and anything outside the allow-list.
    if (mimeType === "image/svg+xml" || mimeType === "text/html" || mimeType === "application/xhtml+xml") continue;
    if (!ALLOWED_MIME_TYPES.has(mimeType)) continue;
    if (data.length > 14_000_000) continue; // ~10 MB decoded
    if (kind !== "text" && !/^[A-Za-z0-9+/=\s]*$/.test(data.slice(0, 2000))) continue; // must be base64
    if (kind !== "text" && !sniffMatches(mimeType, data)) continue;

    // Word files: convert to text on the server (no macros or embedded objects are ever read).
    let body = data;
    if (kind === "doc") {
      if (mimeType !== DOCX) continue;
      const text = docxToText(data);
      if (!text) continue;
      body = text.slice(0, 40_000);
      kind = "text";
    }

    valid.push({
      id: sanitizeText(att.id || `att-${Date.now()}`, 64),
      name: sanitizeText(att.name || "document", 160).replace(/[\\/]/g, "_"),
      mimeType,
      size: typeof att.size === "number" ? att.size : 0,
      data: body,
      kind,
    });
  }

  return valid;
}
