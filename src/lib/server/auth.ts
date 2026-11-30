import "server-only";
import crypto from "crypto";
import { createClient, SupabaseClient } from "@supabase/supabase-js";

export type UserRole = "USER" | "COUNSELLOR" | "ADMIN";

export interface AuthUser {
  id: string;
  name: string;
  email?: string;
  role: UserRole;
  provider: "credentials" | "google" | "guest" | "counsellor-code";
}

export const SESSION_COOKIE_NAME = "cc_session";
export const CONSENT_COOKIE_NAME = "cc_consent";

/* ----------------------------- Secrets & hashing ----------------------------- */

function getAuthSecret(): string {
  const secret = process.env.AUTH_SECRET?.trim();
  if (secret && secret.length >= 32) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error("AUTH_SECRET must be set (32+ characters) in production.");
  }
  return "career-counsellor-dev-secret-change-in-prod-0000";
}

/** Keyed hash for one-time codes (password reset): a leaked table can't be brute-forced offline. */
export function hashCode(code: string, purpose: string): string {
  return crypto.createHmac("sha256", getAuthSecret()).update(`${purpose}:${code}`).digest("hex");
}

/** The account id for an email/password user (stable: derived from the email). */
export const credentialsUserId = (email: string) => `user-${crypto.createHash("sha256").update(email.trim().toLowerCase()).digest("hex").slice(0, 24)}`;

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

/** Role from environment allow-lists (comma-separated emails). */
export function roleForEmail(email?: string): UserRole {
  const e = (email || "").trim().toLowerCase();
  if (!e) return "USER";
  const list = (v?: string) => (v || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (list(process.env.ADMIN_EMAILS).includes(e)) return "ADMIN";
  if (list(process.env.COUNSELLOR_EMAILS).includes(e)) return "COUNSELLOR";
  return "USER";
}

export const isCounsellor = (u: AuthUser | null) => Boolean(u && (u.role === "COUNSELLOR" || u.role === "ADMIN"));

/* ----------------------------- Session tokens ----------------------------- */

export function signSessionToken(user: AuthUser): string {
  const payload = Buffer.from(
    JSON.stringify({ ...user, exp: Date.now() + 7 * 24 * 60 * 60 * 1000 })
  ).toString("base64url");
  const sig = crypto.createHmac("sha256", getAuthSecret()).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string | undefined): AuthUser | null {
  if (!token || !token.includes(".")) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;

  let expectedSig: string;
  try {
    expectedSig = crypto.createHmac("sha256", getAuthSecret()).update(payload).digest("base64url");
  } catch {
    return null;
  }
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!parsed?.id || !parsed?.name || typeof parsed.exp !== "number" || Date.now() > parsed.exp) return null;
    const role: UserRole = parsed.role === "ADMIN" ? "ADMIN" : parsed.role === "COUNSELLOR" ? "COUNSELLOR" : "USER";
    const provider: AuthUser["provider"] = ["google", "guest", "counsellor-code"].includes(parsed.provider) ? parsed.provider : "credentials";
    return { id: String(parsed.id), name: String(parsed.name), email: parsed.email ? String(parsed.email) : undefined, role, provider };
  } catch {
    return null;
  }
}

/* ----------------------------- Firebase ID-token verification ----------------------------- */

const FIREBASE_CERTS_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
let certCache: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getFirebaseCerts(): Promise<Record<string, string>> {
  if (certCache && Date.now() < certCache.expiresAt) return certCache.certs;
  const res = await fetch(FIREBASE_CERTS_URL, { cache: "no-store" });
  if (!res.ok) throw new Error("Could not fetch Firebase signing certificates.");
  const certs = (await res.json()) as Record<string, string>;
  const maxAge = Number(res.headers.get("cache-control")?.match(/max-age=(\d+)/)?.[1] || 3600);
  certCache = { certs, expiresAt: Date.now() + maxAge * 1000 };
  return certs;
}

export interface VerifiedGoogleUser {
  uid: string;
  email?: string;
  emailVerified: boolean;
  name?: string;
}

/**
 * Verify a Firebase Authentication ID token (RS256) without firebase-admin:
 * signature against Google's published certificates, audience = project id,
 * issuer = securetoken.google.com/<project>, expiry and issue time.
 */
export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedGoogleUser> {
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim();
  if (!projectId) throw new Error("Firebase project id is not configured.");
  const parts = idToken.split(".");
  if (parts.length !== 3) throw new Error("Malformed ID token.");
  const [h, p, s] = parts;
  const header = JSON.parse(Buffer.from(h, "base64url").toString("utf8")) as { alg?: string; kid?: string };
  const payload = JSON.parse(Buffer.from(p, "base64url").toString("utf8")) as Record<string, unknown>;
  if (header.alg !== "RS256" || !header.kid) throw new Error("Unexpected token algorithm.");

  let certs = await getFirebaseCerts();
  if (!certs[header.kid]) {
    certCache = null; // keys rotate; refetch once
    certs = await getFirebaseCerts();
  }
  const cert = certs[header.kid];
  if (!cert) throw new Error("Unknown token signing key.");
  const ok = crypto.verify("RSA-SHA256", Buffer.from(`${h}.${p}`), crypto.createPublicKey(cert), Buffer.from(s, "base64url"));
  if (!ok) throw new Error("Invalid token signature.");

  const now = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId) throw new Error("Token audience mismatch.");
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw new Error("Token issuer mismatch.");
  if (typeof payload.exp !== "number" || payload.exp < now) throw new Error("Token expired.");
  if (typeof payload.iat !== "number" || payload.iat > now + 300) throw new Error("Token issued in the future.");
  if (typeof payload.sub !== "string" || !payload.sub) throw new Error("Token has no subject.");

  return {
    uid: payload.sub,
    email: typeof payload.email === "string" ? payload.email.toLowerCase() : undefined,
    emailVerified: payload.email_verified === true,
    name: typeof payload.name === "string" ? payload.name : undefined,
  };
}

/* ----------------------------- Activity log (optional) ----------------------------- */

let logClient: SupabaseClient | null | undefined;
let logTableMissing = false;

export async function logUserActivity(userId: string | null, eventType: string, details: Record<string, unknown> = {}) {
  if (logTableMissing || (process.env.DATA_BACKEND || "").trim().toLowerCase() !== "supabase") return;
  if (logClient === undefined) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    logClient = url && key ? createClient(url, key, { auth: { persistSession: false } }) : null;
  }
  if (!logClient) return;
  try {
    const { error } = await logClient.from("cc_activity_logs").insert({ user_id: userId, event_type: eventType, details });
    if (error && (error.code === "PGRST205" || error.message?.includes("schema cache"))) logTableMissing = true;
  } catch {
    // Non-blocking audit log
  }
}

/* ----------------------------- Owner identity ----------------------------- */

export const DEVICE_COOKIE_NAME = "cc_did";

/**
 * Who owns data created in this request (memory, traces). Signed-in users own their data across
 * devices; anonymous learners get a random, httpOnly device id issued by the proxy.
 */
export function resolveOwner(req: { cookies: { get(name: string): { value: string } | undefined } }): { id: string; user: AuthUser | null } {
  const user = verifySessionToken(req.cookies.get(SESSION_COOKIE_NAME)?.value);
  if (user && user.provider !== "guest") return { id: `user:${user.id}`, user };
  const did = req.cookies.get(DEVICE_COOKIE_NAME)?.value;
  if (did && /^[A-Za-z0-9_-]{16,64}$/.test(did)) return { id: `device:${did}`, user };
  return { id: "anonymous", user };
}

/** True only for a logged-in learner or counsellor. Guests' data is never stored on the server. */
export const isSignedInOwner = (ownerId: string) => ownerId.startsWith("user:");

/* ----------------------------- Brute-force protection ----------------------------- */

const failures = new Map<string, { count: number; until: number }>();
const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60_000;

export function loginLocked(key: string): number {
  const f = failures.get(key);
  if (!f || f.until < Date.now()) return 0;
  return f.count >= MAX_FAILURES ? Math.ceil((f.until - Date.now()) / 1000) : 0;
}

export function recordLoginFailure(key: string) {
  const f = failures.get(key);
  const count = f && f.until > Date.now() ? f.count + 1 : 1;
  failures.set(key, { count, until: Date.now() + LOCK_MS });
  if (failures.size > 5000) failures.clear();
}

export function clearLoginFailures(key: string) {
  failures.delete(key);
}
