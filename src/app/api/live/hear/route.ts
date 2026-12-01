import { NextRequest, NextResponse } from "next/server";
import { resolveOwner } from "@/lib/server/auth";
import { checkRateLimit } from "@/lib/server/security";
import { deepgramTranscribe } from "@/lib/server/deepgram";
import { groqTranscribeFull } from "@/lib/server/groq";

export const maxDuration = 20;

/** 16 kHz mono 16-bit PCM → WAV */
function wav(pcm: Uint8Array): Uint8Array {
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
  return new Uint8Array(Buffer.concat([h, Buffer.from(pcm)]));
}

/**
 * POST (raw 16 kHz PCM16 body, ?lang=en|hi|te) → {text, confidence, engine}
 * What the person said in one turn: Deepgram Nova-3 (accurate, Indian English, Hindi, Telugu), with Groq Whisper
 * as the fallback. The voice model then receives this confirmed text instead of guessing from raw audio.
 */
export async function POST(req: NextRequest) {
  const { user } = resolveOwner(req);
  if (!user || user.provider === "guest") return NextResponse.json({ text: null }, { status: 401 });
  if (!checkRateLimit(`hear:${user.id}`, 600, 10 * 60_000).allowed) return NextResponse.json({ text: null, error: "RATE_LIMITED" }, { status: 429 });
  const lang = (req.nextUrl.searchParams.get("lang") || "en") as "en" | "hi" | "te";
  const pcm = new Uint8Array(await req.arrayBuffer());
  if (pcm.length < 6400 || pcm.length > 2_000_000) return NextResponse.json({ text: null }); // < 0.2 s or > 60 s
  const audio = wav(pcm);
  const t0 = Date.now();
  const dg = await deepgramTranscribe(audio, lang);
  if (dg) return NextResponse.json({ ...dg, engine: "deepgram", ms: Date.now() - t0 }, { headers: { "Cache-Control": "no-store" } });
  const w = await groqTranscribeFull(audio, lang === "en" ? "en" : lang);
  return NextResponse.json(
    { text: w?.text ?? null, confidence: w?.text ? 0.8 : 0, engine: w?.text ? "whisper" : null, ms: Date.now() - t0 },
    { headers: { "Cache-Control": "no-store" } }
  );
}
