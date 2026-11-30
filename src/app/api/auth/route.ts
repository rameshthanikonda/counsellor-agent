import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  AuthUser,
  clearLoginFailures,
  hashPassword,
  loginLocked,
  recordLoginFailure,
  logUserActivity,
  roleForEmail,
  SESSION_COOKIE_NAME,
  signSessionToken,
  verifyFirebaseIdToken,
  verifyPassword,
  verifySessionToken,
} from "@/lib/server/auth";
import { checkRateLimit, getClientIp, isValidEmail, sanitizeText } from "@/lib/server/security";
import { getUser, logSecurityEvent, saveUser } from "@/lib/server/store";
import { captureServerError } from "@/lib/server/errors";

function attachSessionCookie(res: NextResponse, user: AuthUser) {
  res.cookies.set(SESSION_COOKIE_NAME, signSessionToken(user), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 7 * 24 * 60 * 60,
  });
  return res;
}

const fail = (status: number, error: string, message: string) => NextResponse.json({ error, message }, { status });

export async function GET(req: NextRequest) {
  const user = verifySessionToken(req.cookies.get(SESSION_COOKIE_NAME)?.value);
  return NextResponse.json({ user });
}

export async function POST(req: NextRequest) {
  const rl = checkRateLimit(`auth:${getClientIp(req.headers)}`, 20, 60_000);
  if (!rl.allowed) return fail(429, "RATE_LIMITED", "Too many sign-in attempts. Please wait a minute.");

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return fail(400, "INVALID_REQUEST", "Unable to read the sign-in request.");
  }
  const mode = String(body?.mode || "credentials");

  try {
    /* ---------- Guest ---------- */
    if (mode === "guest") {
      const user: AuthUser = { id: `guest-${crypto.randomUUID()}`, name: "Guest", role: "USER", provider: "guest" };
      return attachSessionCookie(NextResponse.json({ user }), user);
    }

    /* ---------- Google (Firebase) — the server verifies the ID token; it never trusts a client email ---------- */
    if (mode === "google") {
      const idToken = typeof body.idToken === "string" ? body.idToken : "";
      if (!idToken) return fail(400, "MISSING_TOKEN", "Google sign-in did not return a token. Please try again.");
      let g;
      try {
        g = await verifyFirebaseIdToken(idToken);
      } catch (err) {
        console.warn("[auth] Firebase token rejected:", err instanceof Error ? err.message : err);
        return fail(401, "INVALID_TOKEN", "Google sign-in could not be verified. Please try again.");
      }
      const id = `google-${g.uid}`;
      const existing = await getUser(id);
      const role = roleForEmail(g.emailVerified ? g.email : undefined);
      const user: AuthUser = {
        id,
        name: sanitizeText(g.name || existing?.name || g.email?.split("@")[0] || "Learner", 80),
        email: g.email,
        role: existing?.role === "ADMIN" || existing?.role === "COUNSELLOR" ? existing.role : role,
        provider: "google",
      };
      await saveUser({ id, name: user.name, email: user.email, role: user.role, provider: "google", createdAt: existing?.createdAt || new Date().toISOString() });
      await logUserActivity(user.id, "LOGIN_GOOGLE", {});
      return attachSessionCookie(NextResponse.json({ user }), user);
    }

    /* ---------- Counsellor access code (demo / pilot) ---------- */
    if (mode === "counsellor") {
      const ip = getClientIp(req.headers);
      const lock = loginLocked(`counsellor:${ip}`);
      if (lock) return fail(429, "LOCKED", `Too many failed attempts. Try again in ${Math.ceil(lock / 60)} minutes.`);
      const expected = process.env.COUNSELLOR_ACCESS_CODE?.trim();
      const code = typeof body.code === "string" ? body.code.trim() : "";
      const name = sanitizeText(body.name, 80).trim() || "Counsellor";
      if (!expected || expected.length < 6) {
        return fail(403, "COUNSELLOR_LOGIN_DISABLED", "Counsellor sign-in is not configured. Set COUNSELLOR_ACCESS_CODE in .env.local.");
      }
      const a = Buffer.from(code);
      const b = Buffer.from(expected);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        recordLoginFailure(`counsellor:${ip}`);
        void logSecurityEvent({ at: new Date().toISOString(), type: "counsellor_login_failed", ip });
        return fail(401, "INVALID_CODE", "Incorrect counsellor access code.");
      }
      clearLoginFailures(`counsellor:${ip}`);
      const user: AuthUser = {
        id: `counsellor-${crypto.createHash("sha256").update(name.toLowerCase()).digest("hex").slice(0, 12)}`,
        name,
        role: "COUNSELLOR",
        provider: "counsellor-code",
      };
      await logUserActivity(user.id, "LOGIN_COUNSELLOR", { name });
      return attachSessionCookie(NextResponse.json({ user }), user);
    }

    /* ---------- Email + password ---------- */
    const email = sanitizeText(body.email, 120).trim().toLowerCase();
    const password = typeof body.password === "string" ? body.password : "";
    if (!email || !isValidEmail(email)) return fail(400, "INVALID_EMAIL", "Please enter a valid email address.");
    if (!password) return fail(400, "INVALID_INPUT", "Please enter your password.");

    const id = `user-${crypto.createHash("sha256").update(email).digest("hex").slice(0, 24)}`;
    const lockKey = `login:${email}`;
    const lock = loginLocked(lockKey);
    if (lock) return fail(429, "LOCKED", `Too many failed attempts. Try again in ${Math.ceil(lock / 60)} minutes.`);
    const existing = await getUser(id);
    if (existing) {
      if (!existing.passwordHash || !verifyPassword(password, existing.passwordHash)) {
        recordLoginFailure(lockKey);
        void logSecurityEvent({ at: new Date().toISOString(), type: "login_failed", ip: getClientIp(req.headers), detail: email.replace(/(.{2}).*@/, "$1***@") });
        return fail(401, "INVALID_CREDENTIALS", "Incorrect email or password.");
      }
      clearLoginFailures(lockKey);
      const user: AuthUser = { id, name: existing.name, email: existing.email, role: existing.role, provider: "credentials" };
      await logUserActivity(user.id, "LOGIN_CREDENTIALS", {});
      return attachSessionCookie(NextResponse.json({ user }), user);
    }

    // New account
    if (password.length < 8) {
      return fail(400, "WEAK_PASSWORD", "No account exists for this email yet. To create one, choose a password of at least 8 characters.");
    }
    const name = email.split("@")[0].replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
    const user: AuthUser = { id, name, email, role: roleForEmail(email), provider: "credentials" };
    await saveUser({ id, name, email, passwordHash: hashPassword(password), role: user.role, provider: "credentials", createdAt: new Date().toISOString() });
    await logUserActivity(user.id, "REGISTER_CREDENTIALS", {});
    return attachSessionCookie(NextResponse.json({ user, created: true }), user);
  } catch (err) {
    console.error("[auth] error:", err);
    captureServerError(err, "POST /api/auth");
    return fail(500, "AUTH_ERROR", "Sign-in failed due to a server error. Please try again.");
  }
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE_NAME, "", { httpOnly: true, sameSite: "lax", path: "/", maxAge: 0 });
  return res;
}
