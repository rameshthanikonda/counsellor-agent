import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { resolveOwner } from "@/lib/server/auth";
import { checkRateLimit } from "@/lib/server/security";
import { groqTranscribeFull } from "@/lib/server/groq";

export const maxDuration = 20;

const BodySchema = z.object({
  /** one turn of the person's speech: 16 kHz mono PCM16, base64 (≤ 30 s) */
  pcm: z.string().max(1_400_000),
  lang: z.enum(["en", "hi", "te"]).optional(),
  /** let Whisper detect the language (strict language check) instead of forcing it */
  detect: z.boolean().optional(),
});

/** 16 kHz mono 16-bit PCM → WAV */
function wav(pcm: Buffer): Uint8Array {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(16000, 24);
  h.writeUInt32LE(32000, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(pcm.length, 40);
  return new Uint8Array(Buffer.concat([h, pcm]));
}

/**
 * POST {pcm, lang} → {text}: a second, sharper transcript of one spoken turn (Groq Whisper large-v3-turbo, free
 * tier). Used only for what's shown and remembered — the conversation never waits for it. {text: null} when
 * Whisper is unavailable (the speech model's own transcript is kept).
 */
export async function POST(req: NextRequest) {
  const { user } = resolveOwner(req);
  if (!user || user.provider === "guest") return NextResponse.json({ text: null }, { status: 401 });
  if (!checkRateLimit(`stt:${user.id}`, 400, 10 * 60_000).allowed) return NextResponse.json({ text: null }, { status: 429 });
  const parsed = BodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ text: null }, { status: 400 });
  const pcm = Buffer.from(parsed.data.pcm, "base64");
  if (pcm.length < 16000) return NextResponse.json({ text: null }); // under half a second: nothing to improve
  const r = await groqTranscribeFull(wav(pcm), parsed.data.detect ? undefined : parsed.data.lang || "en");
  return NextResponse.json({ text: r?.text ?? null, language: r?.language ?? null }, { headers: { "Cache-Control": "no-store" } });
}
