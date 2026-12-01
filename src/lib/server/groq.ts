import "server-only";
import fs from "fs";
import path from "path";

/**
 * Groq: the last-resort model when every Gemini key is rate-limited or out of quota.
 * Add GROQ_API_KEY (free at console.groq.com) to .env.local or the host's environment; picked up without a restart.
 * Groq answers in plain text (no tools), so the learner always gets a real answer instead of "try again later".
 */

let cache = { mtime: -1, key: "", model: "" };
function readEnv(): { key: string; model: string } {
  try {
    const p = path.join(process.cwd(), ".env.local");
    const st = fs.statSync(p);
    if (st.mtimeMs !== cache.mtime) {
      const t = fs.readFileSync(p, "utf8");
      const get = (n: string) => t.match(new RegExp(`^\\s*${n}\\s*=\\s*["']?([^"'\\r\\n#\\s]+)`, "m"))?.[1]?.trim() || "";
      cache = { mtime: st.mtimeMs, key: get("GROQ_API_KEY"), model: get("GROQ_MODEL") };
    }
  } catch {
    // hosted: environment only
  }
  return { key: cache.key || process.env.GROQ_API_KEY?.trim() || "", model: cache.model || process.env.GROQ_MODEL?.trim() || "" };
}

export const groqConfigured = () => Boolean(readEnv().key);

const PREFERRED = [/llama-3\.3-70b/, /llama-4/, /gpt-oss-120b/, /qwen/, /llama/, /gpt-oss/];
let chosen: { key: string; model: string; at: number; all: string[] } | null = null;
const coolUntil = new Map<string, number>(); // per model: Groq rate-limits each model separately

/** Usable Groq chat models for this key, best first (the configured one first when set). */
async function pickModels(key: string, configured: string): Promise<string[]> {
  if (chosen && chosen.key === key && Date.now() - chosen.at < 6 * 3600_000) return configured ? [configured, ...chosen.all.filter((m) => m !== configured)] : chosen.all;
  let model = configured || "llama-3.3-70b-versatile";
  let all: string[] = [];
  try {
    const r = await fetch("https://api.groq.com/openai/v1/models", { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(5000) });
    if (r.ok) {
      const ids: string[] = ((await r.json())?.data || []).map((m: { id: string }) => m.id).filter((id: string) => !/whisper|tts|guard|embed|vision|audio|orpheus|compound/i.test(id));
      const ranked: string[] = [];
      for (const re of PREFERRED) for (const id of ids) if (re.test(id) && !ranked.includes(id)) ranked.push(id);
      all = ranked;
      if (!configured && ranked[0]) model = ranked[0];
    }
  } catch {
    // keep the default
  }
  all = [model, ...all.filter((m) => m !== model)];
  chosen = { key, model, at: Date.now(), all };
  return all;
}

/** One plain-text answer from Groq, or null if Groq is not configured / unavailable. */
export async function groqAnswer(
  system: string,
  messages: { role: "user" | "assistant"; content: string }[],
  opts: { maxTokens?: number; timeoutMs?: number } = {}
): Promise<{ text: string; model: string } | null> {
  const { key, model: configured } = readEnv();
  if (!key) return null;
  const models = (await pickModels(key, configured)).filter((m) => (coolUntil.get(m) || 0) <= Date.now()).slice(0, 3);
  for (const model of models) {
    try {
      const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          temperature: 0.5,
          max_tokens: opts.maxTokens ?? 900,
          messages: [{ role: "system", content: system }, ...messages.slice(-12).map((m) => ({ role: m.role, content: m.content.slice(0, 6000) }))],
        }),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
      });
      if (!r.ok) {
        if (r.status === 429) coolUntil.set(model, Date.now() + Math.min(120, Number(r.headers.get("retry-after") || 30)) * 1000);
        if (r.status === 404 || r.status === 400) chosen = null; // model retired: list again next time
        console.warn(`[groq] ${model} HTTP ${r.status}; trying the next Groq model`);
        continue;
      }
      const text = (await r.json())?.choices?.[0]?.message?.content?.trim();
      if (text) return { text, model: `groq:${model}` };
    } catch (err) {
      console.warn("[groq] unavailable:", err instanceof Error ? err.message : err);
    }
  }
  return null;
}

/**
 * Speech-to-text with Groq's free Whisper (whisper-large-v3-turbo): a sharper transcript of what the person said
 * (Indian accents, fast speech) for the live transcript and memory. Null if Groq isn't configured or busy —
 * the speech model's own transcript is kept then.
 */
const sttCool = { until: 0 };
export async function groqTranscribe(wav: Uint8Array, language?: string): Promise<string | null> {
  return (await groqTranscribeFull(wav, language))?.text ?? null;
}

/** Like groqTranscribe; with no `language` Whisper also reports which language it heard. */
export async function groqTranscribeFull(wav: Uint8Array, language?: string, model?: string): Promise<{ text: string; language?: string } | null> {
  const { key } = readEnv();
  if (!key || sttCool.until > Date.now()) return null;
  for (const m of model ? [model, "whisper-large-v3-turbo"] : ["whisper-large-v3-turbo", "whisper-large-v3"]) {
    try {
      const form = new FormData();
      form.append("file", new Blob([wav as BlobPart], { type: "audio/wav" }), "turn.wav");
      form.append("model", m);
      form.append("response_format", language ? "json" : "verbose_json");
      form.append("temperature", "0");
      if (language) form.append("language", language);
      const r = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}` },
        body: form,
        signal: AbortSignal.timeout(8000),
      });
      if (r.status === 429) {
        sttCool.until = Date.now() + Math.min(300, Number(r.headers.get("retry-after") || 60)) * 1000;
        return null;
      }
      if (!r.ok) continue;
      const j = (await r.json()) as { text?: string; language?: string };
      const text = String(j?.text || "").trim();
      return text ? { text, language: j.language } : null;
    } catch {
      // try the next model
    }
  }
  return null;
}
