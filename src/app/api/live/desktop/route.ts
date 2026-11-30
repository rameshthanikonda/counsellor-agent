import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { resolveOwner } from "@/lib/server/auth";
import { checkRateLimit } from "@/lib/server/security";
import { desktopEnabled, runDesktopTool, WORKSPACE } from "@/lib/server/desktop";

export const maxDuration = 150;

const BodySchema = z.object({
  name: z.string().max(40),
  args: z.record(z.string(), z.unknown()).optional().catch({}),
  /** set by the call window only after the user tapped "Allow" for this exact command */
  approved: z.boolean().optional(),
});


/** Same-origin, signed-in, local only: a web page elsewhere can't drive this through the user's browser. */
function guard(req: NextRequest): NextResponse | null {
  const host = req.headers.get("host");
  if (!desktopEnabled(host)) return NextResponse.json({ enabled: false, error: "DESKTOP_OFF", message: "Computer control works only when the app runs on your own computer at localhost." }, { status: 403 });
  const origin = req.headers.get("origin");
  if (req.method !== "GET" && (!origin || new URL(origin).host !== host)) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  const { user } = resolveOwner(req);
  if (!user || user.provider === "guest") return NextResponse.json({ error: "LOGIN_REQUIRED" }, { status: 401 });
  return null;
}

export async function GET(req: NextRequest) {
  const bad = guard(req);
  if (bad) return NextResponse.json({ enabled: false }, { headers: { "Cache-Control": "no-store" } });
  return NextResponse.json({ enabled: true, workspace: WORKSPACE, platform: process.platform }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const bad = guard(req);
  if (bad) return bad;
  const { user } = resolveOwner(req);
  if (!checkRateLimit(`desktop:${user!.id}`, 120, 10 * 60_000).allowed) return NextResponse.json({ result: { status: "rate_limited" } }, { status: 429 });
  const parsed = BodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ result: { status: "invalid_arguments" } }, { status: 400 });
  const { name, args = {}, approved } = parsed.data;
  const result = await runDesktopTool(name, args, Boolean(approved));
  return NextResponse.json({ result }, { headers: { "Cache-Control": "no-store" } });
}
