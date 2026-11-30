import "server-only";
/**
 * Gemini client with model fallback and per-model circuit breaker.
 *
 * Why: free-tier keys have small per-model daily quotas (e.g. 20 requests/day). When the primary
 * model is exhausted or overloaded we transparently try the next configured model instead of
 * dropping to canned answers. Models that fail are put on cooldown (using Google's retry hint when
 * available) so later requests do not waste time on them.
 */
import { Content, FunctionCall, GenerateContentConfig, GenerateContentResponse, GoogleGenAI, Part } from "@google/genai";

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const DEFAULT_FALLBACKS = ["gemini-3.5-flash-lite", "gemini-flash-lite-latest", "gemini-3-flash-preview"];

/* ------------------------------------------------------------------ */
/* API key: swappable without code changes or restarts                  */
/* ------------------------------------------------------------------ */

const KEY_NAMES = ["GEMINI_API_KEY", "GEMINI_API_KEY_2", "GEMINI_API_KEY_3"] as const;
let envFile: { mtime: number; keys: Record<string, string> } = { mtime: -1, keys: {} };

/**
 * All server Gemini keys, primary first: GEMINI_API_KEY, then the backups GEMINI_API_KEY_2 and
 * GEMINI_API_KEY_3. `.env.local` is re-read whenever it changes on disk, so adding or replacing a key
 * takes effect on the next request (no rebuild or restart). Hosted deployments use environment variables.
 * When every model on one key is rate-limited or failing, the same request continues on the next key.
 */
export function geminiApiKeys(): string[] {
  let fileKeys: Record<string, string> = {};
  try {
    const p = path.join(process.cwd(), ".env.local");
    const st = fs.statSync(p);
    if (st.mtimeMs !== envFile.mtime) {
      const text = fs.readFileSync(p, "utf8");
      const keys: Record<string, string> = {};
      for (const name of KEY_NAMES) {
        const m = text.match(new RegExp(`^\\s*${name}\\s*=\\s*["']?([^"'\\r\\n#\\s]+)`, "m"));
        if (m?.[1]) keys[name] = m[1].trim();
      }
      envFile = { mtime: st.mtimeMs, keys };
    }
    fileKeys = envFile.keys;
  } catch {
    // no .env.local (hosted): environment variables only
  }
  const out: string[] = [];
  for (const name of KEY_NAMES) {
    const k = fileKeys[name] || process.env[name]?.trim() || "";
    if (k && !out.includes(k)) out.push(k);
  }
  return out;
}

/** The primary Gemini key. */
export function geminiApiKey(): string {
  return geminiApiKeys()[0] || "";
}

const keyIdOf = (key: string) => (key ? createHash("sha256").update(key).digest("hex").slice(0, 12) : "none");
const clients = new WeakMap<GoogleGenAI, { key: string; id: string }>();

/** A Gemini client bound to `apiKey`; model health and discovery are tracked per key. */
export function geminiClient(apiKey: string): GoogleGenAI {
  const ai = new GoogleGenAI({ apiKey });
  clients.set(ai, { key: apiKey, id: keyIdOf(apiKey) });
  return ai;
}

/** The next server key after the one `ai` uses (null for a learner's personal key or the last key). */
function backupClient(ai: GoogleGenAI): GoogleGenAI | null {
  const key = clients.get(ai)?.key;
  const keys = geminiApiKeys();
  const i = key ? keys.indexOf(key) : -1;
  return i >= 0 && i + 1 < keys.length ? geminiClient(keys[i + 1]) : null;
}

// Cooldowns are per key: a new key starts with a clean slate.
const FIRST_CHUNK_MS = 10_000;
const MAX_WAIT_MS = 12_000;
const cooldownUntil = new Map<string, number>();
const lastFailure = new Map<string, string>();
const kid = (ai: GoogleGenAI | undefined) => (ai && clients.get(ai)?.id) || "default";
const ck = (ai: GoogleGenAI | undefined, model: string, scope?: string) => `${kid(ai)}|${model}${scope ? `#${scope}` : ""}`;

/* ------------------------------------------------------------------ */
/* Model discovery: works with whatever models a key has access to      */
/* ------------------------------------------------------------------ */

interface KeyModels {
  at: number;
  names: Set<string> | null;
}
const discovered = new Map<string, Promise<KeyModels>>();
const SKIP = /tts|image|live|audio|embedding|native|computer|robotics|veo|lyria|imagen|gemma|aqa|learnlm|deep-research|exp\b/;

async function listModels(key: string): Promise<KeyModels> {
  try {
    const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", {
      headers: { "x-goog-api-key": key },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return { at: Date.now(), names: null };
    const j = (await res.json()) as { models?: { name: string; supportedGenerationMethods?: string[] }[] };
    const names = new Set(
      (j.models || []).filter((m) => m.supportedGenerationMethods?.includes("generateContent")).map((m) => m.name.replace(/^models\//, ""))
    );
    return { at: Date.now(), names };
  } catch {
    return { at: Date.now(), names: null };
  }
}

function keyModels(key: string): Promise<KeyModels> {
  const id = keyIdOf(key);
  const hit = discovered.get(id);
  const p = hit ?? listModels(key);
  if (!hit) discovered.set(id, p);
  void p.then((r) => {
    // Refresh every 6 h; retry a failed listing after 2 min.
    if (Date.now() - r.at > (r.names ? 6 * 3600_000 : 120_000)) discovered.delete(id);
  });
  return p;
}

/** Newer, stable "flash" models first; previews after; "latest" aliases last. */
function rank(name: string): number {
  const v = Number(name.match(/gemini-(\d+(?:\.\d+)?)/)?.[1] || 0);
  const preview = /preview|latest/.test(name) ? 1 : 0;
  const lite = name.includes("lite") ? 0.05 : 0;
  return v * 10 - preview * 100 + lite;
}

/**
 * Chat models for this client's key: the configured models the key can use (in configured order),
 * then other usable flash models the key offers. Falls back to the configured list if listing fails.
 */
export async function chatModels(ai?: GoogleGenAI): Promise<string[]> {
  const configured = configuredModels();
  const key = (ai && clients.get(ai)?.key) || geminiApiKey();
  if (!key) return configured;
  const { names } = await keyModels(key);
  if (!names) return configured;
  const usable = configured.filter((m) => names.has(m));
  const extra = [...names]
    .filter((m) => /^gemini-.*flash/.test(m) && !SKIP.test(m) && !usable.includes(m))
    .sort((a, b) => rank(b) - rank(a));
  const out = [...usable, ...extra].slice(0, 6);
  return out.length ? out : configured;
}

/** Speech models for the current key: configured ones it can use, then any other TTS model it offers. */
/** Speech models any configured key can use (each key is tried in turn by restMediaGenerate). */
export async function speechModels(): Promise<string[]> {
  const configured = ttsModels();
  const keys = geminiApiKeys();
  if (!keys.length) return configured;
  const all = new Set<string>();
  for (const key of keys) {
    const { names } = await keyModels(key);
    names?.forEach((m) => /tts/.test(m) && all.add(m));
  }
  if (!all.size) return configured;
  const usable = configured.filter((m) => all.has(m));
  const extra = [...all].filter((m) => !usable.includes(m)).sort((a, b) => rank(b) - rank(a));
  const out = [...usable, ...extra].slice(0, 5);
  return out.length ? out : configured;
}

export class LlmError extends Error {
  constructor(
    public code: "INVALID_API_KEY" | "ALL_MODELS_UNAVAILABLE" | "BAD_REQUEST",
    message: string,
    public details: string[] = []
  ) {
    super(message);
  }
}

export function configuredModels(): string[] {
  const primary = (process.env.GEMINI_MODEL || "").trim();
  const fallbacks = (process.env.GEMINI_FALLBACK_MODELS || DEFAULT_FALLBACKS.join(","))
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  return Array.from(new Set([primary, ...fallbacks].filter(Boolean)));
}

const listFromEnv = (v: string | undefined, fallback: string[]) =>
  (v || fallback.join(",")).split(",").map((m) => m.trim()).filter(Boolean);

/** Speech models (Gemini TTS), tried in order. */
export const ttsModels = () =>
  listFromEnv(process.env.GEMINI_TTS_MODELS, ["gemini-3.8-flash-tts", "gemini-2.5-flash-preview-tts", "gemini-3.1-flash-tts-preview"]);


export function modelStatus(models: string[] = configuredModels(), ai?: GoogleGenAI) {
  const now = Date.now();
  return models.map((m) => ({
    model: m,
    available: (cooldownUntil.get(ck(ai, m)) || 0) <= now,
    retryInSec: Math.max(0, Math.round(((cooldownUntil.get(ck(ai, m)) || 0) - now) / 1000)),
    lastFailure: lastFailure.get(ck(ai, m)),
  }));
}

function parseRetrySeconds(message: string): number | undefined {
  const m = message.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/) || message.match(/retry in (\d+(?:\.\d+)?)s/i);
  if (m) return Number(m[1]);
  const h = message.match(/retry in (\d+)h(\d+)m/i);
  if (h) return Number(h[1]) * 3600 + Number(h[2]) * 60;
  return undefined;
}

interface Classified {
  kind: "auth" | "quota" | "not_found" | "transient" | "bad_request";
  cooldownSec: number;
  summary: string;
}

function classify(err: unknown): Classified {
  const status = typeof (err as { status?: number })?.status === "number" ? (err as { status: number }).status : undefined;
  const msg = err instanceof Error ? err.message : String(err);
  const low = msg.toLowerCase();
  if (low.includes("llm_timeout") || (err as Error)?.name === "AbortError") {
    return { kind: "transient", cooldownSec: 90, summary: "timed out" };
  }
  if (status === 401 || status === 403 || /api key not valid|api_key_invalid|permission_denied|unauthenticated|access_token_type_unsupported/.test(low)) {
    return { kind: "auth", cooldownSec: 0, summary: "API key rejected" };
  }
  if (status === 429 || low.includes("resource_exhausted") || low.includes("quota")) {
    const retry = parseRetrySeconds(msg);
    const daily = low.includes("per day") || low.includes("perday");
    return {
      kind: "quota",
      cooldownSec: Math.min(retry ?? (daily ? 3600 : 60), 6 * 3600),
      summary: daily ? "daily quota exhausted" : "rate limited",
    };
  }
  if (status === 404 || low.includes("not found") || low.includes("no longer available")) {
    return { kind: "not_found", cooldownSec: 24 * 3600, summary: "model not available for this key" };
  }
  // A malformed request (e.g. nothing to send) is our problem, not the model's: never pause the model for it.
  if (status === 400 || /contents are required|invalid[ _]argument|must not be empty/.test(low)) {
    return { kind: "bad_request", cooldownSec: 0, summary: msg.slice(0, 160) };
  }
  return { kind: "transient", cooldownSec: 45, summary: status ? `HTTP ${status}` : msg.slice(0, 120) };
}

export interface GenerateOptions {
  timeoutMs?: number;
  /** Try this model first (used to keep one model for a whole tool-calling conversation). */
  preferredModel?: string;
  /** Absolute deadline (epoch ms) for the whole call including fallbacks. */
  deadline?: number;
  /** Override the model list (e.g. speech models). */
  models?: string[];
  /**
   * Separate cooldown bucket for this kind of call (e.g. "search" for Google-grounded requests), so a
   * quota hit on search never takes the model away from normal answers.
   */
  scope?: string;
}

async function generateOnce(
  ai: GoogleGenAI,
  contents: Content[] | string,
  config: GenerateContentConfig,
  opts: GenerateOptions = {}
): Promise<{ response: GenerateContentResponse; model: string }> {
  const all = opts.models ?? (await chatModels(ai));
  if (all.length === 0) throw new LlmError("ALL_MODELS_UNAVAILABLE", "No Gemini model configured (set GEMINI_MODEL).");
  const now = Date.now();
  const key = (m: string) => ck(ai, m, opts.scope);
  let order = all.filter((m) => (cooldownUntil.get(key(m)) || 0) <= now && (cooldownUntil.get(ck(ai, m)) || 0) <= now);
  if (opts.preferredModel && order.includes(opts.preferredModel)) {
    order = [opts.preferredModel, ...order.filter((m) => m !== opts.preferredModel)];
  }
  if (order.length === 0) {
    throw new LlmError(
      "ALL_MODELS_UNAVAILABLE",
      "All configured Gemini models are cooling down after quota/availability errors.",
      modelStatus(all, ai).map((s) => `${s.model}: ${s.lastFailure || "unavailable"} (retry in ${s.retryInSec}s)`)
    );
  }

  const details: string[] = [];
  for (const model of order) {
    const remaining = opts.deadline ? opts.deadline - Date.now() : Infinity;
    if (remaining < 2500) {
      details.push(`${model}: skipped (time budget exhausted)`);
      break;
    }
    const timeoutMs = Math.min(opts.timeoutMs ?? 25_000, remaining);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("LLM_TIMEOUT")), timeoutMs);
    try {
      const response = await ai.models.generateContent({
        model,
        contents,
        config: { ...config, abortSignal: controller.signal },
      });
      lastFailure.delete(ck(ai, model));
      return { response, model };
    } catch (err) {
      const c = classify(controller.signal.aborted ? new Error("LLM_TIMEOUT") : err);
      if (c.kind === "auth") {
        throw new LlmError("INVALID_API_KEY", "The Gemini API key was rejected.", [`${model}: ${c.summary}`]);
      }
      if (c.kind === "bad_request") {
        // A malformed request will fail on every model; do not burn through the fallbacks.
        throw new LlmError("BAD_REQUEST", c.summary, [`${model}: ${c.summary}`]);
      }
      // A model this key can't use is skipped for every kind of call, not just this scope.
      cooldownUntil.set(c.kind === "not_found" ? ck(ai, model) : key(model), Date.now() + c.cooldownSec * 1000);
      if (!opts.scope) lastFailure.set(ck(ai, model), c.summary);
      details.push(`${model}: ${c.summary}`);
      console.warn(`[llm] ${model}${opts.scope ? ` (${opts.scope})` : ""} failed (${c.summary}); trying next model`);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new LlmError("ALL_MODELS_UNAVAILABLE", "No Gemini model could answer right now.", details);
}

/* ------------------------------------------------------------------ */
/* Media models (speech) via REST                              */
/* ------------------------------------------------------------------ */

/** Cooldowns for speech models, keyed by model name. */
export const mediaCooldown = new Map<string, { until: number; reason: string }>();


const mk = (key: string, model: string) => `${keyIdOf(key)}|${model}`;
export const mediaAvailable = (models: string[]) =>
  geminiApiKeys().some((k) => models.some((m) => (mediaCooldown.get(mk(k, m))?.until || 0) <= Date.now()));
export const mediaFailure = (models: string[]) =>
  geminiApiKeys().flatMap((k) => models.map((m) => mediaCooldown.get(mk(k, m))?.reason)).find(Boolean);

/**
 * Call generateContent over REST with a raw body (used for AUDIO output, where the
 * SDK version in use does not serialise every field). Tries models in order with cooldowns.
 */
export async function restMediaGenerate(
  models: string[],
  body: Record<string, unknown>,
  opts: { timeoutMs?: number; deadline?: number } = {}
): Promise<{ data: string; mimeType: string; model: string }> {
  const keys = geminiApiKeys();
  if (!keys.length) throw new LlmError("ALL_MODELS_UNAVAILABLE", "No Gemini API key configured.");
  const details: string[] = [];
  for (const apiKey of keys)
  for (const model of models) {
    const cool = mk(apiKey, model);
    if ((mediaCooldown.get(cool)?.until || 0) > Date.now()) continue;
    const remaining = opts.deadline ? opts.deadline - Date.now() : Infinity;
    if (remaining < 3000) break;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(opts.timeoutMs ?? 40_000, remaining));
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const text = await res.text();
        const retry = parseRetrySeconds(text);
        const reason = res.status === 429 ? (/limit: 0\b/.test(text) ? "needs a billing-enabled API key" : "quota exhausted") : `HTTP ${res.status}`;
        mediaCooldown.set(cool, { until: Date.now() + Math.min(retry ?? (res.status === 429 ? 3600 : 300), 6 * 3600) * 1000, reason });
        details.push(`${model}: ${reason}`);
        continue;
      }
      const json = await res.json();
      const part = json?.candidates?.[0]?.content?.parts?.find((p: { inlineData?: { data?: string } }) => p.inlineData?.data);
      if (!part) {
        details.push(`${model}: no media returned`);
        continue;
      }
      mediaCooldown.delete(cool);
      return { data: part.inlineData.data as string, mimeType: String(part.inlineData.mimeType || ""), model };
    } catch (err) {
      mediaCooldown.set(cool, { until: Date.now() + 60_000, reason: "timed out" });
      details.push(`${model}: ${err instanceof Error ? err.message : "error"}`);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new LlmError("ALL_MODELS_UNAVAILABLE", "No media model could respond.", details);
}

/* ------------------------------------------------------------------ */
/* Streaming with fallback                                             */
/* ------------------------------------------------------------------ */

export interface StreamResult {
  model: string;
  text: string;
  parts: Part[];
  functionCalls: FunctionCall[];
  usage: { prompt: number; output: number };
}

/**
 * Stream one model turn. Text deltas are pushed to `onText` as they arrive. If a model fails before
 * emitting anything, the next configured model is tried; a failure mid-stream is surfaced to the caller.
 */
async function streamOnce(
  ai: GoogleGenAI,
  contents: Content[],
  config: GenerateContentConfig,
  opts: GenerateOptions & { onText?: (delta: string) => void }
): Promise<StreamResult> {
  const all = opts.models ?? (await chatModels(ai));
  const now = Date.now();
  let order = all.filter((m) => (cooldownUntil.get(ck(ai, m)) || 0) <= now);
  if (opts.preferredModel && order.includes(opts.preferredModel)) order = [opts.preferredModel, ...order.filter((m) => m !== opts.preferredModel)];
  if (!order.length) throw new LlmError("ALL_MODELS_UNAVAILABLE", "All configured models are cooling down.", modelStatus(all, ai).map((s) => `${s.model}: ${s.lastFailure || "unavailable"}`));

  const details: string[] = [];
  for (const model of order) {
    const remaining = opts.deadline ? opts.deadline - Date.now() : Infinity;
    if (remaining < 2500) break;
    const controller = new AbortController();
    // A busy model can accept the request and then sit silent for minutes: if nothing arrives within
    // FIRST_CHUNK_MS, move on to the next model instead of making the learner wait.
    const firstChunkMs = Math.min(FIRST_CHUNK_MS, remaining);
    let timer = setTimeout(() => controller.abort(new Error("LLM_TIMEOUT")), firstChunkMs);
    let started = false;
    const parts: Part[] = [];
    const functionCalls: FunctionCall[] = [];
    let text = "";
    let usage = { prompt: 0, output: 0 };
    try {
      const stream = await ai.models.generateContentStream({ model, contents, config: { ...config, abortSignal: controller.signal } });
      for await (const chunk of stream) {
        if (!started) {
          clearTimeout(timer);
          // Once words are flowing, let the answer finish rather than cut it off mid-sentence.
          timer = setTimeout(() => controller.abort(new Error("LLM_TIMEOUT")), Math.max(15_000, Math.min(opts.timeoutMs ?? 30_000, (opts.deadline ?? Infinity) - Date.now())));
        }
        started = true;
        const cParts = chunk.candidates?.[0]?.content?.parts || [];
        parts.push(...cParts);
        for (const p of cParts) {
          if (p.functionCall) functionCalls.push(p.functionCall);
          else if (typeof p.text === "string" && !p.thought && p.text) {
            text += p.text;
            opts.onText?.(p.text);
          }
        }
        if (chunk.usageMetadata) usage = { prompt: chunk.usageMetadata.promptTokenCount || 0, output: chunk.usageMetadata.candidatesTokenCount || 0 };
      }
      lastFailure.delete(ck(ai, model));
      return { model, text, parts: mergeTextParts(parts), functionCalls, usage };
    } catch (err) {
      if (started) throw err;
      const c = classify(controller.signal.aborted ? new Error("LLM_TIMEOUT") : err);
      if (c.kind === "auth") throw new LlmError("INVALID_API_KEY", "The Gemini API key was rejected.", [`${model}: ${c.summary}`]);
      if (c.kind === "bad_request") throw new LlmError("BAD_REQUEST", c.summary, [`${model}: ${c.summary}`]);
      cooldownUntil.set(ck(ai, model), Date.now() + c.cooldownSec * 1000);
      lastFailure.set(ck(ai, model), c.summary);
      details.push(`${model}: ${c.summary}`);
      console.warn(`[llm] ${model} failed (${c.summary}); trying next model`);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new LlmError("ALL_MODELS_UNAVAILABLE", "No Gemini model could answer right now.", details);
}

/** Merge adjacent plain-text parts produced by streaming (keeps thought signatures and calls intact). */
function mergeTextParts(parts: Part[]): Part[] {
  const out: Part[] = [];
  for (const p of parts) {
    const prev = out[out.length - 1];
    const plain = (x: Part) => typeof x.text === "string" && !x.thought && !x.thoughtSignature && Object.keys(x).length === 1;
    if (prev && plain(prev) && plain(p)) prev.text = (prev.text || "") + p.text;
    else out.push({ ...p });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Short rate-limit waits                                               */
/* ------------------------------------------------------------------ */

/**
 * Free-tier keys hit per-minute limits mid-turn (e.g. after a research call). When every model is cooling
 * down but one comes back within the turn's budget, wait for it once instead of degrading the answer.
 */
async function waitForModel(ai: GoogleGenAI, models: string[], opts: GenerateOptions & { onWait?: (sec: number) => void }): Promise<boolean> {
  const now = Date.now();
  // Scoped calls (search) don't wait: they have their own fallback.
  if (opts.scope) return false;
  const soonest = Math.min(...models.map((m) => (cooldownUntil.get(ck(ai, m)) || 0) - now));
  const room = (opts.deadline ?? now + 60_000) - now - 9_000;
  // Only short waits: a learner should never sit for long on a rate limit (Limited mode answers instead).
  if (!Number.isFinite(soonest) || soonest <= 0 || soonest > Math.min(MAX_WAIT_MS, room)) return false;
  opts.onWait?.(Math.ceil(soonest / 1000));
  await new Promise((r) => setTimeout(r, soonest + 250));
  return true;
}

export async function generateWithFallback(
  ai: GoogleGenAI,
  contents: Content[] | string,
  config: GenerateContentConfig,
  opts: GenerateOptions & { onWait?: (sec: number) => void } = {}
): Promise<{ response: GenerateContentResponse; model: string }> {
  try {
    return await generateOnce(ai, contents, config, opts);
  } catch (err) {
    // Backup key first (immediately, no waiting), then a short wait for the soonest model.
    const next = err instanceof LlmError && err.code !== "BAD_REQUEST" ? backupClient(ai) : null;
    if (next) {
      console.warn("[llm] switching to backup Gemini key");
      return generateWithFallback(next, contents, config, { ...opts, models: undefined });
    }
    if (err instanceof LlmError && err.code === "ALL_MODELS_UNAVAILABLE" && (await waitForModel(ai, opts.models ?? (await chatModels(ai)), opts))) {
      return generateOnce(ai, contents, config, opts);
    }
    throw err;
  }
}

export async function streamWithFallback(
  ai: GoogleGenAI,
  contents: Content[],
  config: GenerateContentConfig,
  opts: GenerateOptions & { onText?: (delta: string) => void; onWait?: (sec: number) => void }
): Promise<StreamResult> {
  try {
    return await streamOnce(ai, contents, config, opts);
  } catch (err) {
    // Backup key first (immediately, no waiting), then a short wait for the soonest model.
    const next = err instanceof LlmError && err.code !== "BAD_REQUEST" ? backupClient(ai) : null;
    if (next) {
      console.warn("[llm] switching to backup Gemini key");
      return streamWithFallback(next, contents, config, { ...opts, models: undefined, preferredModel: undefined });
    }
    if (err instanceof LlmError && err.code === "ALL_MODELS_UNAVAILABLE" && (await waitForModel(ai, opts.models ?? (await chatModels(ai)), opts))) {
      return streamOnce(ai, contents, config, opts);
    }
    throw err;
  }
}
