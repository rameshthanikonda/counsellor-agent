import { NextRequest, NextResponse } from "next/server";
import { resolveOwner } from "@/lib/server/auth";
import { checkRateLimit } from "@/lib/server/security";
import { deepgramTranscribe } from "@/lib/server/deepgram";
import { groqTranscribeFull } from "@/lib/server/groq";

export const maxDuration = 20;

const PROFANE = /\b(f+u+c+k\w*|sh[i1]t\w*|bitch\w*|bastard\w*|asshole\w*|dick\w*|cunt\w*|motherf\w*|wtf)\b/i;
/** Remove sentences containing profanity (almost always invented from background noise, and never wanted on screen). */
function cleanHeard(text: string): string {
  const parts = text.split(/(?<=[.!?।])\s+/);
  const kept = parts.filter((p) => !PROFANE.test(p));
  return (kept.length ? kept : parts.map((p) => p.replace(PROFANE, "…"))).join(" ").trim();
}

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
 * POST (raw 16 kHz PCM16 body, ?lang=en|hi|te) → {text, confidence, spoken, engine}
 * What the person said in one turn. English: Groq Whisper large-v3-turbo (fast, also detects the language) with
 * Deepgram as the fallback; Hindi/Telugu: Deepgram Nova-3 in that language plus its language detector, with
 * Whisper as the fallback. The voice model then receives this confirmed text instead of guessing from raw audio.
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
  const done = (raw: Record<string, unknown>) => {
    // background chatter can make a recogniser "hear" junk sentences: drop any sentence with profanity
    const body: Record<string, unknown> = { ...raw, text: typeof raw.text === "string" ? cleanHeard(raw.text) : raw.text };
    // one line per heard turn (no content): helps diagnose real microphones
    console.log(`[hear] lang=${lang} engine=${body.engine} spoken=${body.spoken ?? "-"} chars=${String(body.text || "").length} ms=${Date.now() - t0} audio=${(pcm.length / 32000).toFixed(1)}s`);
    return NextResponse.json({ ...body, ms: Date.now() - t0 }, { headers: { "Cache-Control": "no-store" } });
  };
  // English: Groq Whisper (fast, also says which language it heard).
  // Indian-accented English is often labelled "Hindi" by the detector, so that is never treated as another
  // language: the turn is transcribed again as English. Only clearly different languages (Telugu, Tamil…) count.
  if (lang === "en") {
    const w = await groqTranscribeFull(audio);
    if (w?.text) {
      const heard = (w.language || "english").toLowerCase();
      const strip = (t: string) => t.replace(/^(thank you|thanks for watching)[.!]?\s*$/i, "").trim(); // Whisper's stock phrase on near-silence
      if (/^en/.test(heard)) return done({ text: strip(w.text), confidence: 0.92, spoken: "english", spokenConfidence: 0.9, engine: "whisper" });
      if (/hindi|urdu|^hi|^ur/.test(heard)) {
        const e = await groqTranscribeFull(audio, "en");
        return done({ text: strip(e?.text || w.text), confidence: 0.9, spoken: "english", spokenConfidence: 0.5, engine: "whisper-en" });
      }
      return done({ text: strip(w.text), confidence: 0.5, spoken: heard, spokenConfidence: 0.9, engine: "whisper" });
    }
  }
  // Hindi / Telugu: Whisper large-v3 in that language (complete sentences; Deepgram's Telugu model drops words),
  // with a second, language-detecting Whisper call in parallel for the strict language check
  if (lang !== "en") {
    const [main, det] = await Promise.all([groqTranscribeFull(audio, lang, "whisper-large-v3"), groqTranscribeFull(audio)]);
    if (main?.text) return done({ text: main.text, confidence: 0.9, spoken: det?.language, spokenConfidence: det?.language ? 0.85 : 0, engine: "whisper" });
  }
  const dg = await deepgramTranscribe(audio, lang);
  if (dg) return done({ ...dg, engine: "deepgram" });
  const w = await groqTranscribeFull(audio, lang === "en" ? "en" : lang);
  return done({ text: w?.text ?? null, confidence: w?.text ? 0.8 : 0, engine: w?.text ? "whisper" : null });
}
