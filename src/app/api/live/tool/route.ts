import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { resolveOwner } from "@/lib/server/auth";
import { checkRateLimit } from "@/lib/server/security";
import { captureServerError } from "@/lib/server/errors";
import { cleanState } from "@/lib/server/agent/orchestrator";
import { executeTool, newArtifacts, ToolContext } from "@/lib/server/agent/tools";
import { isLiveServerTool, searchWeb, thinkDeeply } from "@/lib/server/live";
import { geminiApiKey, geminiClient } from "@/lib/server/llm";

export const maxDuration = 60;

const ScreenSchema = z
  .object({
    panel: z.string().max(80),
    text: z.string().max(4000),
    controls: z
      .array(z.object({ id: z.string().max(8), label: z.string().max(200), type: z.string().max(20), value: z.string().max(400), options: z.array(z.string().max(120)).max(30).optional() }))
      .max(60),
  })
  .optional()
  .catch(undefined);

const BodySchema = z.object({
  name: z.string().max(60),
  args: z.record(z.string(), z.unknown()).optional().catch({}),
  sessionState: z.unknown().optional(),
  screen: ScreenSchema,
  memoryEnabled: z.boolean().optional().catch(undefined),
  tzOffset: z.number().min(-900).max(900).optional().catch(undefined),
});

const PANELS = ["journey", "followups", "settings", "profile", "lab", "plugins", "humanSupport"];
const PANEL_ALIAS: Record<string, string> = { progress: "journey", dashboard: "journey", reminders: "followups", "follow-ups": "followups", "scenario lab": "lab", connectors: "plugins", "counsellor review": "humanSupport", review: "humanSupport", human_support: "humanSupport" };

/**
 * Real-time speech models sometimes shape arguments loosely ("panel" without "action", "Journey", "UG" as "ug").
 * Repair the obvious cases instead of failing the turn; anything else still goes through the strict schema.
 */
function normaliseArgs(name: string, a: Record<string, unknown>): Record<string, unknown> {
  const out = { ...a };
  const low = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase() : v);
  if (name === "control_app") {
    if (typeof out.panel === "string") {
      const p = low(out.panel) as string;
      out.panel = PANELS.find((x) => x.toLowerCase() === p) || PANEL_ALIAS[p] || out.panel;
    }
    if (typeof out.action === "string") out.action = (low(out.action) as string).replace(/[\s-]+/g, "_");
    if (out.action === "open" || out.action === "open_page" || out.action === "show") out.action = "open_panel";
    if (!out.action) out.action = out.panel ? "open_panel" : out.theme ? "theme" : undefined;
    if (typeof out.theme === "string") out.theme = low(out.theme);
  }
  if (name === "search_course_database") {
    if (typeof out.category === "string") out.category = out.category.toUpperCase();
    if (typeof out.query !== "string") {
      const alt = out.queries ?? out.q ?? out.search ?? out.text;
      if (Array.isArray(alt)) out.query = alt.map(String).join("; ").slice(0, 200);
      else if (typeof alt === "string") out.query = alt.slice(0, 200);
    }
    delete out.queries;
  }
  if (name === "compare_options" && typeof out.options === "string") out.options = out.options.split(/\s*(?:,|\bvs\.?\b|\band\b)\s*/i).filter(Boolean);
  for (const k of Object.keys(out)) if (out[k] === null) delete out[k];
  return out;
}

/** Runs one tool the live counsellor called. Screen changes come back as uiActions for the page to carry out. */
export async function POST(req: NextRequest) {
  const { id: ownerId, user } = resolveOwner(req);
  if (!user || user.provider === "guest") return NextResponse.json({ error: "LOGIN_REQUIRED", message: "Please log in." }, { status: 401 });
  if (!checkRateLimit(`live-tool:${user.id}`, 120, 10 * 60_000).allowed) {
    return NextResponse.json({ result: { status: "rate_limited", note: "Too many actions just now; answer from what you know." } }, { status: 200 });
  }
  let body: z.infer<typeof BodySchema>;
  try {
    const p = BodySchema.safeParse(await req.json());
    if (!p.success) throw new Error("invalid");
    body = p.data;
  } catch {
    return NextResponse.json({ error: "INVALID_REQUEST", message: "That request couldn't be read." }, { status: 400 });
  }
  if (!isLiveServerTool(body.name)) return NextResponse.json({ result: { status: "unknown_tool", name: body.name } });
  if (body.name === "search_web") {
    const a = body.args || {};
    const result = await searchWeb(String(a.query || a.q || a.search || a.question || ""));
    return NextResponse.json({ result });
  }
  if (body.name === "think_deeply") {
    const a = body.args || {};
    // the speech model names the argument loosely (question, query, prompt, description…): take whatever it sent
    const q = String(a.question || a.query || a.prompt || a.description || a.problem || a.task || Object.values(a).filter((v) => typeof v === "string").join("\n") || "");
    const result = await thinkDeeply(q, a.context ? String(a.context) : undefined, typeof a.lang === "string" ? a.lang : undefined, a.detail === true);
    return NextResponse.json({ result });
  }
  const state = cleanState(body.sessionState);
  const key = geminiApiKey();
  const ctx: ToolContext = {
    state,
    artifacts: newArtifacts(),
    ai: key ? geminiClient(key) : undefined,
    deadline: Date.now() + 30_000,
    ownerId,
    memoryEnabled: body.memoryEnabled !== false,
    screen: body.screen,
    tzOffset: body.tzOffset,
  };
  try {
    const args = normaliseArgs(body.name, body.args || {});
    let result = await executeTool(body.name, args, ctx);
    if (result.status === "invalid_arguments") {
      console.warn(`[live] ${body.name} invalid arguments`, JSON.stringify(body.args).slice(0, 300), JSON.stringify(result.issues));
      result = { ...result, note: "Fix the arguments using the tool's schema and call it again once — don't mention the error to the learner." };
    }
    return NextResponse.json({ result, uiActions: ctx.artifacts.uiActions || [], sessionState: state });
  } catch (e) {
    captureServerError(e, `/api/live/tool:${body.name}`, user.id);
    return NextResponse.json({ result: { status: "error", note: "That didn't work just now. Tell the learner briefly and carry on." } });
  }
}
