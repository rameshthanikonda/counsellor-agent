import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isSignedInOwner, resolveOwner } from "@/lib/server/auth";
import { checkRateLimit, getClientIp } from "@/lib/server/security";
import { getAppConfig } from "@/lib/server/repository";
import { deleteAutomation, getAutomation, listAutomations, saveSnapshot } from "@/lib/server/store";
import { AutomationError, createAutomation, runAutomation, runDue, updateAutomation } from "@/lib/server/automations";
import { SessionState } from "@/lib/types";
import { captureServerError } from "@/lib/server/errors";

export const maxDuration = 60;

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), title: z.string().max(120), prompt: z.string().max(2000), schedule: z.unknown(), templateId: z.string().max(60).optional() }),
  z.object({ action: z.literal("update"), id: z.string().max(40), enabled: z.boolean().optional(), schedule: z.unknown().optional(), title: z.string().max(120).optional(), prompt: z.string().max(2000).optional() }),
  z.object({ action: z.literal("delete"), id: z.string().max(40) }),
  z.object({ action: z.literal("run"), id: z.string().max(40), sessionState: z.unknown().optional() }),
  z.object({ action: z.literal("due"), sessionState: z.unknown().optional() }),
]);

/** Owners need a private, stable identity (account or device cookie). */
function owner(req: NextRequest) {
  // Follow-ups are saved on the server, so they need a login (guests' data is never stored).
  const o = resolveOwner(req);
  return isSignedInOwner(o.id) ? o.id : null;
}

const asState = (v: unknown): SessionState | null => (v && typeof v === "object" && "profile" in (v as object) ? (v as SessionState) : null);

/** GET → this learner's automations and the template gallery (from data/app.json). */
export async function GET(req: NextRequest) {
  const id = owner(req);
  const { automationTemplates } = await getAppConfig();
  if (!id) return NextResponse.json({ automations: [], templates: automationTemplates, available: false });
  return NextResponse.json({ automations: await listAutomations(id), templates: automationTemplates, available: true });
}

export async function POST(req: NextRequest) {
  const id = owner(req);
  if (!id) return NextResponse.json({ error: "NO_OWNER", message: "Log in to set up follow-ups. Without login nothing is saved." }, { status: 403 });
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "INVALID_REQUEST", message: "That request couldn't be read. Please try again." }, { status: 400 });
  }
  const parsed = Body.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "INVALID_REQUEST", message: "The request is malformed." }, { status: 400 });
  const b = parsed.data;

  // Runs call the model; keep them tightly rate-limited.
  const heavy = b.action === "run" || b.action === "due";
  const rl = checkRateLimit(`auto:${heavy ? "run" : "edit"}:${id}:${getClientIp(req.headers)}`, heavy ? 12 : 40, 60_000);
  if (!rl.allowed) return NextResponse.json({ error: "RATE_LIMITED", message: `Please wait ${rl.retryAfterSec}s.` }, { status: 429 });

  try {
    switch (b.action) {
      case "create":
        return NextResponse.json({ automation: await createAutomation(id, { ...b, source: b.templateId ? "template" : "custom" }) });
      case "update":
        return NextResponse.json({ automation: await updateAutomation(id, b.id, b) });
      case "delete":
        await deleteAutomation(id, b.id);
        return NextResponse.json({ ok: true });
      case "run": {
        const a = await getAutomation(id, b.id);
        if (!a) return NextResponse.json({ error: "NOT_FOUND", message: "Follow-up not found." }, { status: 404 });
        const state = asState(b.sessionState);
        if (state) await saveSnapshot(id, state);
        return NextResponse.json({ automation: await runAutomation(a, state) });
      }
      case "due": {
        const state = asState(b.sessionState);
        if (state) await saveSnapshot(id, state);
        const ran = await runDue({ ownerId: id, state, limit: 2, budgetMs: 45_000 });
        return NextResponse.json({ ran, automations: await listAutomations(id) });
      }
    }
  } catch (err) {
    if (err instanceof AutomationError) return NextResponse.json({ error: err.code, message: err.message }, { status: err.code === "NOT_FOUND" ? 404 : 400 });
    console.error("[automations]", err);
    captureServerError(err, "/api/automations");
    return NextResponse.json({ error: "SERVER_ERROR", message: "Something went wrong. Please try again." }, { status: 500 });
  }
}
