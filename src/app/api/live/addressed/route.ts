import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { resolveOwner } from "@/lib/server/auth";
import { checkRateLimit } from "@/lib/server/security";
import { groqAnswer } from "@/lib/server/groq";

export const maxDuration = 10;

const Body = z.object({ text: z.string().max(600), last: z.string().max(600).optional() });

/**
 * POST {text, last?} → {addressed}
 * Asked only for unusually quiet speech: was this said TO the assistant (a question, request or reply), or is it
 * background (TV, radio, news, other people talking to each other, garbled noise)? A fast free model decides.
 * If the check is unavailable the answer is "addressed" — never ignore the person because a service is down.
 */
export async function POST(req: NextRequest) {
  const { user } = resolveOwner(req);
  if (!user || user.provider === "guest") return NextResponse.json({ addressed: true }, { status: 401 });
  if (!checkRateLimit(`addr:${user.id}`, 200, 10 * 60_000).allowed) return NextResponse.json({ addressed: true });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ addressed: true });
  const g = await groqAnswer(
    "You classify one transcribed utterance picked up by a voice assistant's microphone. Reply with exactly one word: ADDRESSED if a person is talking to the assistant (a question, request, instruction, answer or chat with it, even if short or informal), or BACKGROUND if it is a TV, radio or news broadcast, people talking to each other, song lyrics, or garbled/meaningless words.",
    [{ role: "user", content: `${p.data.last ? `The assistant had just said: "${p.data.last}"\n` : ""}Utterance: "${p.data.text}"` }],
    { maxTokens: 300, timeoutMs: 4000, prefer: /gpt-oss-20b|qwen/ } // small, fast models: a one-word verdict
  ).catch(() => null);
  const verdict = (g?.text || "").toUpperCase();
  return NextResponse.json({ addressed: !/BACKGROUND/.test(verdict) || /ADDRESSED/.test(verdict), model: g?.model ?? null });
}
