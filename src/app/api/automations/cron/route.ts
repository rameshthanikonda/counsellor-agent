import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { runDue } from "@/lib/server/automations";
import { logSecurityEvent } from "@/lib/server/store";
import { getClientIp } from "@/lib/server/security";

export const maxDuration = 60;

/**
 * Background scheduler: runs every learner's due automations using their latest saved state.
 * Call hourly from a cron (vercel.json, GitHub Actions, crontab) with `Authorization: Bearer $CRON_SECRET`.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || secret.length < 16) return NextResponse.json({ error: "NOT_CONFIGURED", message: "This feature isn't set up on the server." }, { status: 503 });
  const given = Buffer.from((req.headers.get("authorization") || "").replace(/^Bearer\s+/i, ""));
  const want = Buffer.from(secret);
  if (given.length !== want.length || !timingSafeEqual(given, want)) {
    await logSecurityEvent({ at: new Date().toISOString(), type: "cron_unauthorized", ip: getClientIp(req.headers) });
    return NextResponse.json({ error: "UNAUTHORIZED", message: "Not authorised." }, { status: 401 });
  }
  const ran = await runDue({ limit: 8, budgetMs: 50_000 });
  return NextResponse.json({ ok: true, ran: ran.map((a) => ({ id: a.id, ok: a.history[0]?.ok, nextRunAt: a.nextRunAt })) });
}
