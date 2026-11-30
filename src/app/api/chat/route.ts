import { NextRequest, NextResponse } from "next/server";
import { ChatRequestSchema, runAgentTurn, AgentEvent } from "@/lib/server/agent/orchestrator";
import { isSignedInOwner, resolveOwner } from "@/lib/server/auth";
import { checkRateLimit, getClientIp } from "@/lib/server/security";
import { captureServerError } from "@/lib/server/errors";

export const maxDuration = 60;

/**
 * Guests (not logged in) get GUEST_LIMIT questions per day. Only a counter is kept (in memory,
 * keyed by the random device id or IP) — never the questions or answers.
 */
const GUEST_LIMIT = 5;
const guestUse = new Map<string, { n: number; reset: number }>();
function guestTurn(key: string, consume: boolean): number {
  const now = Date.now();
  let u = guestUse.get(key);
  if (!u || u.reset < now) u = { n: 0, reset: now + 24 * 3600_000 };
  if (consume) u.n += 1;
  guestUse.set(key, u);
  if (guestUse.size > 50_000) guestUse.clear();
  return Math.max(0, GUEST_LIMIT - u.n);
}
const GUEST_LIMIT_REPLY =
  "You've used your **5 free questions** as a guest. 🙂\n\n" +
  "Please **log in** (it's free) to keep going. Once you're logged in, your chats, assessment results and 12-month plan are saved, " +
  "and you can send your report to a WAECS counsellor for review. As a guest, nothing you share is stored.";

/**
 * POST /api/chat
 *  - body.stream === true → Server-Sent Events: `step` (live agent activity), `delta` (answer tokens),
 *    `replace` (verified/rewritten answer), `final` (full payload), `error`.
 *  - otherwise → JSON payload (API clients, evaluation suite).
 */
export async function POST(req: NextRequest) {
  const ip = getClientIp(req.headers);
  const owner = resolveOwner(req);
  const rl = checkRateLimit(`chat:${owner.id}:${ip}`, 30, 60_000);
  if (!rl.allowed) {
    return NextResponse.json({ error: "RATE_LIMITED", message: `Too many requests. Please wait ${rl.retryAfterSec}s and try again.` }, { status: 429 });
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "INVALID_REQUEST", message: "Could not read the request." }, { status: 400 });
  }
  const parsed = ChatRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "INVALID_REQUEST", message: "The request is malformed.", issues: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`) },
      { status: 400 }
    );
  }
  const body = parsed.data;
  const input = { body, ownerId: owner.id, ip };

  // Guest limit: finishing the assessment never counts (it continues the question that started it).
  let guestRemaining: number | undefined;
  if (!isSignedInOwner(owner.id)) {
    const key = owner.id === "anonymous" ? `ip:${ip}` : owner.id;
    if (guestTurn(key, false) <= 0) {
      const payload = { reply: GUEST_LIMIT_REPLY, loginRequired: true, guestRemaining: 0, sessionState: body.sessionState };
      if (!body.stream) return NextResponse.json(payload);
      const sse = `event: replace\ndata: ${JSON.stringify({ type: "replace", text: GUEST_LIMIT_REPLY })}\n\nevent: final\ndata: ${JSON.stringify(payload)}\n\n`;
      return new Response(sse, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform" } });
    }
    guestRemaining = guestTurn(key, !body.assessmentSubmission);
  }

  if (!body.stream) {
    try {
      const { status, payload } = await runAgentTurn(input, () => undefined);
      return NextResponse.json({ ...payload, guestRemaining }, { status });
    } catch (err) {
      console.error("[chat] turn failed:", err);
      captureServerError(err, "POST /api/chat");
      return NextResponse.json({ error: "SERVER_ERROR", message: "Something went wrong on our side. Please try again." }, { status: 500 });
    }
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const send = (event: string, data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          closed = true;
        }
      };
      const keepAlive = setInterval(() => send("ping", {}), 15_000);
      try {
        const { status, payload } = await runAgentTurn(input, (e: AgentEvent) => {
          if (e.type === "final") return; // sent below together with the status
          send(e.type, e);
        });
        send(status === 200 ? "final" : "error", { status, ...payload, guestRemaining });
      } catch (err) {
        console.error("[chat] stream turn failed:", err);
        captureServerError(err, "POST /api/chat (stream)");
        send("error", { status: 500, error: "SERVER_ERROR", message: "Something went wrong on our side. Please try again." });
      } finally {
        clearInterval(keepAlive);
        closed = true;
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" },
  });
}
