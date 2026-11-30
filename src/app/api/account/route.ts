import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME, verifyPassword, verifySessionToken } from "@/lib/server/auth";
import { checkRateLimit, getClientIp } from "@/lib/server/security";
import { deleteUserData, getUser, logSecurityEvent } from "@/lib/server/store";
import { captureServerError } from "@/lib/server/errors";

/**
 * POST { action: "delete", confirm: "DELETE", password? } — permanently deletes the signed-in account and all
 * of its data. Email/password accounts must re-enter their password; Google accounts type DELETE.
 */
export async function POST(req: NextRequest) {
  const user = verifySessionToken(req.cookies.get(SESSION_COOKIE_NAME)?.value);
  if (!user || user.provider === "guest") return NextResponse.json({ error: "LOGIN_REQUIRED", message: "Please log in first." }, { status: 401 });
  if (user.provider === "counsellor-code") {
    return NextResponse.json({ error: "NOT_APPLICABLE", message: "Counsellor access-code sessions have no stored account to delete." }, { status: 400 });
  }
  if (!checkRateLimit(`account-delete:${getClientIp(req.headers)}`, 5, 10 * 60_000).allowed) {
    return NextResponse.json({ error: "RATE_LIMITED", message: "Too many attempts. Please wait a few minutes." }, { status: 429 });
  }
  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    // empty body
  }
  if (body.action !== "delete" || String(body.confirm || "").trim().toUpperCase() !== "DELETE") {
    return NextResponse.json({ error: "CONFIRM_REQUIRED", message: "Type DELETE to confirm." }, { status: 400 });
  }
  try {
    const record = await getUser(user.id);
    if (record?.passwordHash) {
      const password = typeof body.password === "string" ? body.password : "";
      if (!password || !verifyPassword(password, record.passwordHash)) {
        void logSecurityEvent({ at: new Date().toISOString(), type: "account_delete_wrong_password", ip: getClientIp(req.headers) });
        return NextResponse.json({ error: "WRONG_PASSWORD", message: "That password isn't right." }, { status: 401 });
      }
    }
    const result = await deleteUserData(user.id);
    void logSecurityEvent({ at: new Date().toISOString(), type: "account_deleted", ip: getClientIp(req.headers), detail: result.ok ? "complete" : `partial: ${result.failed.join(",")}` });
    const res = NextResponse.json(
      result.ok
        ? { ok: true, message: "Your account and all your data have been deleted." }
        : { ok: false, error: "PARTIAL", message: "Your account was deleted, but some data couldn't be removed yet. We'll finish it; contact support if you see it again." },
      { status: result.ok ? 200 : 207 }
    );
    res.cookies.set(SESSION_COOKIE_NAME, "", { httpOnly: true, sameSite: "lax", path: "/", maxAge: 0 });
    return res;
  } catch (err) {
    captureServerError(err, "POST /api/account", user.id);
    return NextResponse.json({ error: "DELETE_FAILED", message: "We couldn't delete your account just now. Please try again." }, { status: 500 });
  }
}
