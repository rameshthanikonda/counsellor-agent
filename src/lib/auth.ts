import crypto from "crypto";
import { createClient, SupabaseClient } from "@supabase/supabase-js";

export interface AuthUser {
  id: string;
  name: string;
  email?: string;
  role: "USER" | "ADMIN";
  provider: "credentials" | "gmail" | "guest";
}

export const SESSION_COOKIE_NAME = "cc_session";
export const CONSENT_COOKIE_NAME = "cc_consent";

let cachedAdminClient: SupabaseClient | null = null;
let usersTableUnavailable = false;

export function getAdminSupabase(): SupabaseClient | null {
  if (usersTableUnavailable) return null;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;

  if (!cachedAdminClient) {
    cachedAdminClient = createClient(url, key, { auth: { persistSession: false } });
  }
  return cachedAdminClient;
}

export function markUsersTableUnavailable() {
  usersTableUnavailable = true;
}

function getAuthSecret(): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret && process.env.NODE_ENV === "production") {
    console.warn("SECURITY WARNING: AUTH_SECRET is not set in production.");
  }
  return secret || "career-counsellor-dev-secret-change-in-prod";
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, originalHash] = storedHash.split(":");
  if (!salt || !originalHash) return false;
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  const a = Buffer.from(originalHash, "hex");
  const b = Buffer.from(derived, "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function signSessionToken(user: AuthUser): string {
  const payload = Buffer.from(
    JSON.stringify({
      ...user,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000, // 7 days
    })
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", getAuthSecret())
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string | undefined): AuthUser | null {
  if (!token || !token.includes(".")) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;

  const expectedSig = crypto
    .createHmac("sha256", getAuthSecret())
    .update(payload)
    .digest("base64url");

  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!parsed?.id || !parsed?.name || (typeof parsed.exp === "number" && Date.now() > parsed.exp)) {
      return null;
    }
    return {
      id: String(parsed.id),
      name: String(parsed.name),
      email: parsed.email ? String(parsed.email) : undefined,
      role: parsed.role === "ADMIN" ? "ADMIN" : "USER",
      provider:
        parsed.provider === "gmail" || parsed.provider === "guest"
          ? parsed.provider
          : "credentials",
    };
  } catch {
    return null;
  }
}

export async function logUserActivity(
  userId: string | null,
  eventType: string,
  details: Record<string, unknown> = {}
) {
  const supabase = getAdminSupabase();
  if (!supabase) return;
  try {
    const { error } = await supabase.from("user_activity_logs").insert({
      user_id: userId,
      event_type: eventType,
      details,
    });
    if (error && (error.code === "PGRST205" || error.message?.includes("schema cache"))) {
      markUsersTableUnavailable();
    }
  } catch {
    // Non-blocking audit log
  }
}
