import { NextRequest, NextResponse } from "next/server";
import { geminiApiKey, restMediaGenerate, speechModels } from "@/lib/server/llm";
import { checkRateLimit, getClientIp, sanitizeText } from "@/lib/server/security";
import { isReaderVoice } from "@/lib/voices";

export const maxDuration = 60;

const VOICE = () => process.env.GEMINI_TTS_VOICE?.trim() || "Sulafat";

/** Wrap raw 16-bit little-endian PCM in a WAV container so browsers can play it. */
function pcmToWav(pcm: Buffer, sampleRate: number, channels = 1): Buffer {
  const header = Buffer.alloc(44);
  const byteRate = sampleRate * channels * 2;
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/**
 * POST { text, voice? } → audio/wav spoken by a warm, professional counsellor voice.
 * The client splits long answers into chunks and plays them back-to-back.
 */
export async function POST(req: NextRequest) {
  const rl = checkRateLimit(`tts:${getClientIp(req.headers)}`, 60, 60_000);
  if (!rl.allowed) return NextResponse.json({ error: "RATE_LIMITED", message: "Too many requests. Please wait a minute and try again." }, { status: 429 });
  const apiKey = geminiApiKey();
  if (!apiKey) return NextResponse.json({ error: "TTS_UNAVAILABLE", message: "The natural voice isn't available right now; the device voice will be used." }, { status: 503 });

  let body: { text?: unknown; voice?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "INVALID_REQUEST", message: "That request couldn't be read. Please try again." }, { status: 400 });
  }
  const text = sanitizeText(body.text, 2400).trim();
  if (!text) return NextResponse.json({ error: "EMPTY_TEXT", message: "There's nothing to read aloud." }, { status: 400 });
  const voiceName = isReaderVoice(body.voice) ? body.voice : VOICE();

  // Send only the words shown in the chat. A spoken "style direction" in front of the text was
  // sometimes read aloud by the speech model before the answer; the chosen voice already sets the tone.
  try {
    const { data, mimeType, model } = await restMediaGenerate(
      await speechModels(),
      {
        contents: [{ parts: [{ text }] }],
        generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } } },
      },
      { timeoutMs: 40_000, deadline: Date.now() + 55_000 }
    );
    const mime = mimeType.toLowerCase();
    const bytes = Buffer.from(data, "base64");
    const wav = mime.includes("wav") ? bytes : pcmToWav(bytes, Number(mime.match(/rate=(\d+)/)?.[1] || 24000));
    return new NextResponse(new Uint8Array(wav), {
      headers: { "Content-Type": "audio/wav", "Cache-Control": "private, max-age=3600", "X-TTS-Model": model, "X-TTS-Voice": voiceName },
    });
  } catch (err) {
    console.warn("[tts] unavailable:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "TTS_UNAVAILABLE", message: "The natural voice isn't available right now; the device voice will be used." }, { status: 503 });
  }
}
