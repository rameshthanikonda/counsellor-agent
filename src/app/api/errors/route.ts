import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/server/auth";
import { checkRateLimit, getClientIp } from "@/lib/server/security";
import { reportError } from "@/lib/server/errors";

/** Browser error reports (from the app's error boundaries and global handlers). */
export async function POST(req: NextRequest) {
  const rl = checkRateLimit(`errors:${getClientIp(req.headers)}`, 20, 60_000);
  if (!rl.allowed) return new NextResponse(null, { status: 204 });
  let body: Record<string, unknown> = {};
  try {
    const text = await req.text();
    if (text.length > 16_000) return new NextResponse(null, { status: 204 });
    body = JSON.parse(text);
  } catch {
    return new NextResponse(null, { status: 204 });
  }
  const message = typeof body.message === "string" ? body.message : "";
  if (!message) return new NextResponse(null, { status: 204 });
  const user = verifySessionToken(req.cookies.get(SESSION_COOKIE_NAME)?.value);
  await reportError({
    source: "client",
    message,
    stack: typeof body.stack === "string" ? body.stack : undefined,
    path: typeof body.path === "string" ? body.path : undefined,
    userId: user && user.provider !== "guest" ? user.id : undefined,
    userAgent: req.headers.get("user-agent") || undefined,
  });
  return new NextResponse(null, { status: 204 });
}
