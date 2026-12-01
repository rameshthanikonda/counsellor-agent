import "server-only";
import fs from "fs";
import path from "path";

/**
 * Deepgram speech-to-text (Nova-3): the "ears" of the voice assistant. Keys come from DEEPGRAM_API_KEYS
 * (comma-separated; .env.local or the host's environment). A key that is out of credit or rate-limited is rested
 * and the next one is used; if all fail the caller falls back to Groq Whisper.
 */

function keys(): string[] {
  let raw = process.env.DEEPGRAM_API_KEYS || process.env.DEEPGRAM_API_KEY || "";
  try {
    const t = fs.readFileSync(path.join(process.cwd(), ".env.local"), "utf8");
    raw = t.match(/^\s*DEEPGRAM_API_KEYS?\s*=\s*["']?([^"'\r\n#]+)/m)?.[1] || raw;
  } catch {
    // hosted: environment only
  }
  return raw
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
}

export const deepgramConfigured = () => keys().length > 0;

const rest = new Map<string, number>();
const LANG: Record<string, string> = { en: "en-IN", hi: "hi", te: "te" };

export async function deepgramTranscribe(wav: Uint8Array, lang: "en" | "hi" | "te"): Promise<{ text: string; confidence: number } | null> {
  const params = new URLSearchParams({
    model: "nova-3",
    language: LANG[lang] || "en-IN",
    smart_format: "true",
    punctuate: "true",
  });
  for (const key of keys()) {
    if ((rest.get(key) || 0) > Date.now()) continue;
    try {
      const r = await fetch(`https://api.deepgram.com/v1/listen?${params}`, {
        method: "POST",
        headers: { Authorization: `Token ${key}`, "Content-Type": "audio/wav" },
        body: wav as BodyInit,
        signal: AbortSignal.timeout(8000),
      });
      if (r.status === 401 || r.status === 402 || r.status === 403 || r.status === 429) {
        rest.set(key, Date.now() + (r.status === 429 ? 30_000 : 10 * 60_000));
        continue;
      }
      if (!r.ok) continue;
      const j = (await r.json()) as { results?: { channels?: { alternatives?: { transcript?: string; confidence?: number }[] }[] } };
      const alt = j.results?.channels?.[0]?.alternatives?.[0];
      return { text: (alt?.transcript || "").trim(), confidence: Number(alt?.confidence || 0) };
    } catch {
      // network hiccup: try the next key
    }
  }
  return null;
}
