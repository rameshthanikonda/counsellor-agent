// PASSWORD RESET BY EMAIL — DISABLED (not needed for now).
// The original implementation is kept below, commented out. To switch it back on: uncomment this file,
// src/lib/server/email.ts and src/components/ForgotPassword.tsx, and the "Forgot password?" parts in src/app/page.tsx.
//
// While disabled, this route answers 404 so nothing can use it:
import { NextResponse } from "next/server";
export const POST = () => NextResponse.json({ error: "NOT_AVAILABLE", message: "Password reset is not available." }, { status: 404 });

// import crypto from "crypto";
// import { NextRequest, NextResponse } from "next/server";
// import {
//   AuthUser,
//   clearLoginFailures,
//   credentialsUserId,
//   hashCode,
//   hashPassword,
//   logUserActivity,
//   SESSION_COOKIE_NAME,
//   signSessionToken,
// } from "@/lib/server/auth";
// import { checkRateLimit, getClientIp, isValidEmail, sanitizeText } from "@/lib/server/security";
// import { countPasswordResets, createPasswordReset, getUser, latestPasswordReset, logSecurityEvent, saveUser, updatePasswordReset } from "@/lib/server/store";
// import { emailConfigured, resetEmail, sendEmail } from "@/lib/server/email";
// import { captureServerError } from "@/lib/server/errors";
//
// /**
//  * Password reset by emailed code.
//  *  POST { action: "request", email }                      → emails a 6-digit code (15 min, 5 attempts)
//  *  POST { action: "confirm", email, code, password }      → sets the new password and signs the user in
//  * Responses to "request" never reveal whether an account exists.
//  */
// const CODE_TTL_MS = 15 * 60_000;
// const MAX_ATTEMPTS = 5;
// const fail = (status: number, error: string, message: string) => NextResponse.json({ error, message }, { status });
// const GENERIC = "If an account exists for that email, we've sent a 6-digit code. It expires in 15 minutes.";
//
// export async function POST(req: NextRequest) {
//   const ip = getClientIp(req.headers);
//   let body: Record<string, unknown>;
//   try {
//     body = await req.json();
//   } catch {
//     return fail(400, "INVALID_REQUEST", "Unable to read the request.");
//   }
//   const action = String(body.action || "");
//   const email = sanitizeText(body.email, 120).trim().toLowerCase();
//   if (!email || !isValidEmail(email)) return fail(400, "INVALID_EMAIL", "Please enter a valid email address.");
//   const userId = credentialsUserId(email);
//
//   try {
//     if (action === "request") {
//       if (!checkRateLimit(`reset-req:${ip}`, 5, 10 * 60_000).allowed) return fail(429, "RATE_LIMITED", "Too many reset requests. Please wait a few minutes.");
//       // EMAIL_DEV_LOG=1 (local testing only): the code is written to the server log instead of being emailed.
//       const devLog = !emailConfigured() && (process.env.NODE_ENV !== "production" || process.env.EMAIL_DEV_LOG === "1");
//       if (!emailConfigured() && !devLog) {
//         return fail(503, "EMAIL_NOT_CONFIGURED", "Password reset by email isn't available right now. Please contact your counsellor.");
//       }
//       const user = await getUser(userId);
//       if (!user || !user.passwordHash) return NextResponse.json({ ok: true, message: GENERIC });
//       const hourAgo = new Date(Date.now() - 3600_000).toISOString();
//       if ((await countPasswordResets(userId, hourAgo)) >= 5) return NextResponse.json({ ok: true, message: GENERIC });
//
//       const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
//       await createPasswordReset({
//         id: crypto.randomUUID(),
//         userId,
//         codeHash: hashCode(code, `reset:${userId}`),
//         expiresAt: new Date(Date.now() + CODE_TTL_MS).toISOString(),
//         attempts: 0,
//         used: false,
//         createdAt: new Date().toISOString(),
//       });
//       if (!emailConfigured()) {
//         console.info(`[reset] RESEND_API_KEY not set (development): reset code for ${email.replace(/(.{2}).*@/, "$1***@")} is ${code}`);
//       } else {
//         const mail = resetEmail(user.name || "there", code);
//         const sent = await sendEmail(email, mail.subject, mail.html, mail.text);
//         if (!sent.ok) return fail(502, "EMAIL_FAILED", "We couldn't send the email just now. Please try again in a minute.");
//       }
//       await logUserActivity(userId, "PASSWORD_RESET_REQUESTED", {});
//       return NextResponse.json({ ok: true, message: GENERIC });
//     }
//
//     if (action === "confirm") {
//       if (!checkRateLimit(`reset-confirm:${ip}`, 15, 10 * 60_000).allowed) return fail(429, "RATE_LIMITED", "Too many attempts. Please wait a few minutes.");
//       const code = String(body.code || "").replace(/\D/g, "");
//       const password = typeof body.password === "string" ? body.password : "";
//       if (code.length !== 6) return fail(400, "INVALID_CODE", "Enter the 6-digit code from the email.");
//       if (password.length < 8) return fail(400, "WEAK_PASSWORD", "Choose a password of at least 8 characters.");
//       if (password.length > 200) return fail(400, "WEAK_PASSWORD", "That password is too long.");
//       const user = await getUser(userId);
//       const reset = user ? await latestPasswordReset(userId) : null;
//       if (!user || !reset || reset.used || Date.parse(reset.expiresAt) < Date.now() || reset.attempts >= MAX_ATTEMPTS) {
//         return fail(400, "CODE_EXPIRED", "This code has expired or was already used. Request a new one.");
//       }
//       const a = Buffer.from(hashCode(code, `reset:${userId}`), "hex");
//       const b = Buffer.from(reset.codeHash, "hex");
//       if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
//         const attempts = reset.attempts + 1;
//         await updatePasswordReset(reset.id, { attempts, used: attempts >= MAX_ATTEMPTS });
//         void logSecurityEvent({ at: new Date().toISOString(), type: "reset_code_wrong", ip });
//         const left = MAX_ATTEMPTS - attempts;
//         return fail(400, "WRONG_CODE", left > 0 ? `That code isn't right. ${left} attempt${left === 1 ? "" : "s"} left.` : "Too many wrong codes. Request a new one.");
//       }
//       await saveUser({ ...user, passwordHash: hashPassword(password) });
//       await updatePasswordReset(reset.id, { used: true });
//       clearLoginFailures(`login:${email}`);
//       await logUserActivity(userId, "PASSWORD_RESET_DONE", {});
//       void logSecurityEvent({ at: new Date().toISOString(), type: "password_reset", ip });
//       const authUser: AuthUser = { id: userId, name: user.name, email: user.email, role: user.role, provider: "credentials" };
//       const res = NextResponse.json({ ok: true, user: authUser, message: "Password updated. You're signed in." });
//       res.cookies.set(SESSION_COOKIE_NAME, signSessionToken(authUser), {
//         httpOnly: true,
//         sameSite: "lax",
//         secure: process.env.NODE_ENV === "production",
//         path: "/",
//         maxAge: 7 * 24 * 60 * 60,
//       });
//       return res;
//     }
//
//     return fail(400, "INVALID_ACTION", "Unknown action.");
//   } catch (err) {
//     captureServerError(err, "POST /api/auth/reset");
//     return fail(500, "RESET_ERROR", "Something went wrong. Please try again.");
//   }
// }

