import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { isCounsellor, SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/server/auth";
import { getCatalog, replaceCatalog } from "@/lib/server/repository";
import { logSecurityEvent } from "@/lib/server/store";
import { getClientIp } from "@/lib/server/security";

/** Counsellors/admins maintain the catalogue without code changes. Every update is validated and versioned. */
export async function GET(req: NextRequest) {
  const user = verifySessionToken(req.cookies.get(SESSION_COOKIE_NAME)?.value);
  if (!isCounsellor(user)) return NextResponse.json({ error: "FORBIDDEN", message: "You don't have access to this." }, { status: 403 });
  return NextResponse.json(await getCatalog());
}

export async function PUT(req: NextRequest) {
  const user = verifySessionToken(req.cookies.get(SESSION_COOKIE_NAME)?.value);
  if (!user || user.role !== "ADMIN") return NextResponse.json({ error: "FORBIDDEN", message: "Admin access required." }, { status: 403 });
  try {
    const result = await replaceCatalog(await req.json(), user.name);
    void logSecurityEvent({ at: new Date().toISOString(), type: "catalog_updated", ip: getClientIp(req.headers), detail: `${user.name}: v${result.version}` });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json({ error: "INVALID_CATALOG", issues: err.issues.slice(0, 10).map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 400 });
    }
    return NextResponse.json({ error: "INVALID_REQUEST", message: "That request couldn't be read. Please try again." }, { status: 400 });
  }
}
