import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logUserActivity, resolveOwner } from "@/lib/server/auth";
import { checkRateLimit } from "@/lib/server/security";
import { listMemories } from "@/lib/server/store";
import { captureServerError } from "@/lib/server/errors";
import { cleanState } from "@/lib/server/agent/orchestrator";
import { conversationContext, createLiveToken, LiveTurnSchema, LiveUnavailableError, liveSystemPrompt, rememberConversation } from "@/lib/server/live";
import { DEFAULT_LIVE_VOICE, isLiveLang, isLiveVoice } from "@/lib/live-voices";
import { desktopEnabled, WORKSPACE } from "@/lib/server/desktop";

export const maxDuration = 30;

const StartSchema = z.object({
  action: z.literal("start"),
  voice: z.string().optional(),
  resumeHandle: z.string().max(4000).optional().catch(undefined),
  history: z.array(LiveTurnSchema).max(200).optional().catch(undefined),
  sessionState: z.unknown().optional(),
  screen: z.string().max(80).optional().catch(undefined),
  memoryEnabled: z.boolean().optional().catch(undefined),
  skip: z.array(z.string().max(160)).max(12).optional().catch(undefined),
  lang: z.string().max(5).optional().catch(undefined),
  /** fetched in advance while the voice screen is open (not a conversation yet) */
  prefetch: z.boolean().optional().catch(undefined),
  /** the browser reached the Nova Desktop Helper on this computer (hosted site) */
  desktopClient: z.object({ workspace: z.string().max(300), platform: z.string().max(20) }).optional().catch(undefined),
});
const EndSchema = z.object({
  action: z.literal("end"),
  seconds: z.number().min(0).max(24 * 3600),
  turns: z.number().int().min(0).max(10_000),
  reconnects: z.number().int().min(0).max(1000).optional(),
  /** what was said (for the conversation summary kept in long-term memory) */
  transcript: z.array(LiveTurnSchema).max(80).optional().catch(undefined),
  memoryEnabled: z.boolean().optional().catch(undefined),
  lang: z.string().max(5).optional().catch(undefined),
});

/**
 * POST {action:"start"} → a single-use token for one live voice connection (signed-in learners only).
 * POST {action:"end"}   → records how long the conversation lasted (usage monitoring).
 */
export async function POST(req: NextRequest) {
  const { id: ownerId, user } = resolveOwner(req);
  if (!user || user.provider === "guest") return NextResponse.json({ error: "LOGIN_REQUIRED", message: "Please log in to talk with the counsellor." }, { status: 401 });

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "INVALID_REQUEST", message: "That request couldn't be read." }, { status: 400 });
  }

  const end = EndSchema.safeParse(raw);
  if (end.success) {
    void logUserActivity(user.id, "voice_live_end", { seconds: Math.round(end.data.seconds), turns: end.data.turns, reconnects: end.data.reconnects || 0 });
    let remembered = 0;
    if (end.data.memoryEnabled !== false && end.data.transcript?.some((t) => t.role === "user" && t.text.trim())) {
      try {
        remembered = await rememberConversation(ownerId, end.data.transcript, end.data.lang);
      } catch (e) {
        captureServerError(e, "/api/live/session#remember", user.id);
      }
    }
    return NextResponse.json({ ok: true, remembered });
  }

  const parsed = StartSchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "INVALID_REQUEST", message: "That request couldn't be read." }, { status: 400 });
  // A 30-minute talk reconnects every ~10 minutes; this still stops abuse.
  if (!checkRateLimit(`live:${user.id}`, 60, 10 * 60_000).allowed) {
    return NextResponse.json({ error: "RATE_LIMITED", message: "Too many voice sessions just now. Please wait a minute." }, { status: 429 });
  }
  const body = parsed.data;
  try {
    const memoryEnabled = body.memoryEnabled !== false;
    const memories = memoryEnabled ? await listMemories(ownerId).catch(() => []) : [];
    const context = !body.resumeHandle && body.history?.length ? await conversationContext(body.history) : "";
    const lang = isLiveLang(body.lang) ? body.lang : "en";
    const local = desktopEnabled(req.headers.get("host"));
    const helper = !local && body.desktopClient ? body.desktopClient : null;
    const desktop = local || Boolean(helper);
    const plat = (p: string) => (p === "linux" ? "Linux" : p === "darwin" ? "macOS" : p === "win32" ? "Windows" : "their OS");
    const systemInstruction = liveSystemPrompt({
      lang,
      desktop: local ? { workspace: WORKSPACE, platform: plat(process.platform) } : helper ? { workspace: helper.workspace || "~/Nova-Workspace", platform: plat(helper.platform) } : null,
      firstName: (user.name || "").split(" ")[0] || undefined,
      state: cleanState(body.sessionState),
      memories,
      screen: body.screen,
      context,
    });
    const voice = isLiveVoice(body.voice) ? body.voice : DEFAULT_LIVE_VOICE;
    const t = await createLiveToken({ voice, systemInstruction, memoryEnabled, resumeHandle: body.resumeHandle, skip: body.skip, lang, desktop });
    if (!body.prefetch) void logUserActivity(user.id, "voice_live_start", { model: t.model, skipped: body.skip?.length || 0, voice, lang, desktop, resumed: Boolean(body.resumeHandle), restored: Boolean(context) });
    return NextResponse.json({ token: t.token, model: t.model, route: t.route, expiresAt: t.expiresAt, voice, lang, desktop }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (!(e instanceof LiveUnavailableError)) captureServerError(e, "/api/live/session", user.id);
    return NextResponse.json(
      { error: "LIVE_UNAVAILABLE", message: "Live voice can't connect right now. Please try again in a minute, or use the classic voice mode." },
      { status: 503 }
    );
  }
}
