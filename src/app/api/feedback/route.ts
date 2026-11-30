import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { isCounsellor, SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/server/auth";
import { checkRateLimit, getClientIp, sanitizeText } from "@/lib/server/security";
import { addFeedback, feedbackSummary } from "@/lib/server/store";

/** Learner satisfaction score (KPI). One score per session; later ratings replace earlier ones. */
export async function POST(req: NextRequest) {
  const rl = checkRateLimit(`feedback:${getClientIp(req.headers)}`, 20, 60_000);
  if (!rl.allowed) return NextResponse.json({ error: "RATE_LIMITED", message: "Too many requests. Please wait a minute and try again." }, { status: 429 });
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "INVALID_REQUEST", message: "That request couldn't be read. Please try again." }, { status: 400 });
  }
  const score = Number(body.score);
  const sessionId = sanitizeText(body.sessionId, 80);
  if (!sessionId || !Number.isInteger(score) || score < 1 || score > 5) {
    return NextResponse.json({ error: "INVALID_REQUEST", message: "Score must be 1–5." }, { status: 400 });
  }
  const user = verifySessionToken(req.cookies.get(SESSION_COOKIE_NAME)?.value);
  // Guests: the rating stays in this browser tab only; nothing is stored without login.
  if (!user || user.provider === "guest") return NextResponse.json({ ok: true, stored: false });
  await addFeedback({
    id: crypto.randomUUID(),
    sessionId,
    userId: user?.id ?? null,
    score,
    comment: sanitizeText(body.comment, 1000) || undefined,
    createdAt: new Date().toISOString(),
  });
  return NextResponse.json({ ok: true });
}

export async function GET(req: NextRequest) {
  const user = verifySessionToken(req.cookies.get(SESSION_COOKIE_NAME)?.value);
  if (!isCounsellor(user)) return NextResponse.json({ error: "FORBIDDEN", message: "You don't have access to this." }, { status: 403 });
  return NextResponse.json(await feedbackSummary());
}
