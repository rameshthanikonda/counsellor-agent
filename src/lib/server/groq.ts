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
let chosen: { key: string; model: string; at: number } | null = null;
let coolUntil = 0;

async function pickModel(key: string, configured: string): Promise<string> {
  if (configured) return configured;
  if (chosen && chosen.key === key && Date.now() - chosen.at < 6 * 3600_000) return chosen.model;
  let model = "llama-3.3-70b-versatile";
  try {
    const r = await fetch("https://api.groq.com/openai/v1/models", { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(5000) });
    if (r.ok) {
      const ids: string[] = ((await r.json())?.data || []).map((m: { id: string }) => m.id).filter((id: string) => !/whisper|tts|guard|embed|vision|audio/i.test(id));
      for (const re of PREFERRED) {
        const hit = ids.find((id) => re.test(id));
        if (hit) {
          model = hit;
          break;
        }
      }
    }
  } catch {
    // keep the default
  }
  chosen = { key, model, at: Date.now() };
  return model;
}

/** One plain-text answer from Groq, or null if Groq is not configured / unavailable. */
export async function groqAnswer(
  system: string,
  messages: { role: "user" | "assistant"; content: string }[],
  opts: { maxTokens?: number; timeoutMs?: number } = {}
): Promise<{ text: string; model: string } | null> {
  const { key, model: configured } = readEnv();
  if (!key || Date.now() < coolUntil) return null;
  const model = await pickModel(key, configured);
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
      if (r.status === 429) coolUntil = Date.now() + Number(r.headers.get("retry-after") || 30) * 1000;
      if (r.status === 404 || r.status === 400) chosen = null; // model retired: pick again next time
      console.warn(`[groq] ${model} HTTP ${r.status}`);
      return null;
    }
    const text = (await r.json())?.choices?.[0]?.message?.content?.trim();
    return text ? { text, model: `groq:${model}` } : null;
  } catch (err) {
    console.warn("[groq] unavailable:", err instanceof Error ? err.message : err);
    return null;
  }
}
