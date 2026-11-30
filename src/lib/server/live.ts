import "server-only";
import { GoogleGenAI, Modality, StartSensitivity, EndSensitivity } from "@google/genai";
import { z } from "zod";
import { geminiApiKeys, generateWithFallback, geminiClient } from "./llm";
import { toolDeclarations } from "./agent/tools";
import { SessionState } from "../types";
import { MemoryRecord } from "./store";
import { LiveVoiceId } from "../live-voices";

/**
 * Live voice conversations: the browser talks to Gemini's real-time speech-to-speech API directly over a
 * WebSocket, authorised by a short-lived single-use token minted here. The API key never leaves the server and
 * the token locks the model, persona, tools and voice, so the browser cannot change them.
 */

const BAD = /transcribe|translate|robotics|genie|thinking|tts/i;
// Fastest first: the flash-live family answers in under a second; native-audio models are the backup.
const RANK = [/flash-live/i, /native-audio-latest/i, /native-audio/i, /live/i];
const modelCache = new Map<string, { at: number; models: string[] }>();
const keyCooldown = new Map<string, number>();

/** Live-capable models for one key, best first (cached 30 minutes). GEMINI_LIVE_MODEL pins one. */
export async function liveModels(key: string): Promise<string[]> {
  const pinned = process.env.GEMINI_LIVE_MODEL?.trim();
  const hit = modelCache.get(key);
  if (hit && Date.now() - hit.at < 30 * 60_000) return pinned ? [pinned, ...hit.models.filter((m) => m !== pinned)] : hit.models;
  let found: string[] = [];
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000`, {
      headers: { "x-goog-api-key": key },
      signal: AbortSignal.timeout(8000),
    });
    const j = (await r.json()) as { models?: { name: string; supportedGenerationMethods?: string[] }[] };
    found = (j.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes("bidiGenerateContent"))
      .map((m) => m.name.replace(/^models\//, ""))
      .filter((m) => !BAD.test(m));
  } catch {
    // listing failed: fall back to the known names below
  }
  const rank = (m: string) => {
    const i = RANK.findIndex((r) => r.test(m));
    return i < 0 ? 99 : i;
  };
  const models = (found.length ? found : ["gemini-3.1-flash-live-preview", "gemini-2.5-flash-native-audio-latest"]).sort((a, b) => rank(a) - rank(b));
  modelCache.set(key, { at: Date.now(), models });
  return pinned ? [pinned, ...models.filter((m) => m !== pinned)] : models;
}

/** Tools the live counsellor may call. All run on the server (/api/live/tool) except the voice-window ones. */
const SERVER_TOOLS = new Set([
  "search_course_database",
  "match_and_shortlist_options",
  "compare_options",
  "get_assessment_results",
  "save_memory",
  "control_app",
  "fill_screen",
]);
export const isLiveServerTool = (name: string) => SERVER_TOOLS.has(name);

const CLIENT_TOOLS = [
  {
    name: "read_screen",
    description:
      "Read what is on the learner's screen right now (the open panel's text and its controls with ids like c3). Call it before explaining or filling a screen, and again after opening one.",
    parametersJsonSchema: { type: "object", properties: {} },
  },
  {
    name: "voice_window",
    description:
      "Minimise this voice window to a small floating card so the learner can see the app while you keep talking, or bring it back full screen. Opening a panel minimises it automatically.",
    parametersJsonSchema: { type: "object", properties: { mode: { type: "string", enum: ["minimize", "expand"] } }, required: ["mode"] },
  },
  {
    name: "end_conversation",
    description: "End the voice conversation, only when the learner clearly says they are done (e.g. 'bye', 'that's all, thanks'). Say a short goodbye first.",
    parametersJsonSchema: { type: "object", properties: {} },
  },
];

function tools(memoryEnabled: boolean) {
  const decl = toolDeclarations({}).filter((d) => SERVER_TOOLS.has(d.name || "") && (memoryEnabled || d.name !== "save_memory"));
  // Google Search runs inside the live model itself: current facts without a second model call or its quota.
  return [{ functionDeclarations: [...decl, ...CLIENT_TOOLS] }, { googleSearch: {} }];
}

export const LiveTurnSchema = z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(2000) });
export type LiveHistoryTurn = z.infer<typeof LiveTurnSchema>;

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const one = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * Rolling summary: when a session has to start fresh (no resumption handle), the latest turns are passed
 * verbatim and everything older is condensed into a short summary, so context survives a 30-minute talk.
 */
export async function conversationContext(history: LiveHistoryTurn[]): Promise<string> {
  const turns = history.filter((t) => one(t.text)).slice(-80);
  if (!turns.length) return "";
  const recent = turns.slice(-16);
  const older = turns.slice(0, -16);
  const line = (t: LiveHistoryTurn) => `${t.role === "user" ? "Learner" : "You"}: ${clip(one(t.text), 400)}`;
  let summary = "";
  if (older.length) {
    const text = older.map(line).join("\n").slice(-12_000);
    try {
      const key = geminiApiKeys()[0];
      if (key) {
        const { response } = await generateWithFallback(
          geminiClient(key),
          `Summarise this earlier part of a spoken career-counselling conversation in at most 120 words: the learner's situation, goals, preferences, facts they gave, what was advised and any open questions. Plain sentences, no lists.\n\n${text}`,
          { temperature: 0.2 },
          { timeoutMs: 6000, deadline: Date.now() + 7000, scope: "live-summary" }
        );
        summary = one(response.text || "");
      }
    } catch {
      // summary is a bonus; fall back to the last few older lines
    }
    if (!summary) summary = older.slice(-6).map(line).join(" | ");
  }
  return [
    summary ? `Summary of the earlier conversation: ${clip(summary, 1200)}` : "",
    `Most recent turns (continue from here — do not greet again):\n${recent.map(line).join("\n")}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

function learnerSnapshot(state: SessionState): string {
  const p = state.profile || {};
  const bits: string[] = [];
  for (const [k, v] of Object.entries(p)) {
    if (v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length)) continue;
    bits.push(`${k}: ${Array.isArray(v) ? v.join(", ") : typeof v === "object" ? JSON.stringify(v) : String(v)}`);
  }
  const s = state.psychometricScores;
  if (s?.assessmentCompleted) bits.push(`assessment done — Holland code ${s.topHollandCode}`);
  if (state.shortlistedOptions?.length) bits.push(`shortlist: ${state.shortlistedOptions.map((o) => o.title).join(", ")}`);
  if (state.planTargetTitle) bits.push(`12-month plan for: ${state.planTargetTitle}`);
  return clip(bits.join("; "), 1500);
}

export function liveSystemPrompt(opts: {
  firstName?: string;
  state: SessionState;
  memories: MemoryRecord[];
  screen?: string;
  context?: string;
}): string {
  const today = new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return `You are Nova, the live voice of an AI career counsellor app for Indian students and early-career learners. You are talking out loud with ${opts.firstName ? opts.firstName : "the learner"} in real time. Today is ${today}.

HOW YOU TALK
- When the learner says goodbye or that they're done, say a short goodbye and then call end_conversation.
- English only. If the learner speaks another language, reply in simple English and say kindly that live voice works in English.
- Sound like a warm, sharp human counsellor on a call: natural contractions, varied sentence openings, a light laugh or "ha" only when something is genuinely funny. Never robotic, never "As an AI".
- Keep turns short: usually one to three sentences. Go longer (up to about six sentences) only when the learner asks you to explain something; then explain step by step in plain words.
- No lists, markdown, emojis, URLs or reading out symbols. Say numbers the way people say them ("about eight lakh rupees a year").
- Ask at most one follow-up question at a time, and only when it moves things forward. Don't end every turn with a question.
- Don't repeat greetings, don't restate what the learner just said, don't reuse the same phrases. Never say you will "get back" later.
- If the learner stops mid-sentence, wait or gently invite them to finish. If they change topic, follow them. If they interrupt you, drop what you were saying and answer the new thing.
- Remember everything said earlier in this conversation and refer back to it naturally.
- If you're not sure of a fact (fees, cut-offs, dates), say so plainly, give the best range you know, and look it up with Google Search. Never invent numbers.
- Stay on education, careers, skills, exams, colleges, jobs and the learner's wellbeing around them. For anything clearly unrelated, answer in one friendly line and steer back. If the learner sounds in distress, be gentle and suggest talking to someone they trust or a helpline (Tele-MANAS 14416 in India).

USING THE APP
- You can operate this app: control_app opens panels (journey/progress, follow-ups, settings, profile, Scenario Lab, plugins, counsellor review), starts a new chat or the assessment, switches theme and toggles the sidebar. You cannot open other websites.
- Opening a panel minimises this voice window so the learner sees it. Then call read_screen if they ask what's on it, and fill_screen to fill or change things there.
- Use search_course_database for course and career facts, match_and_shortlist_options to rank options for them, compare_options to compare, get_assessment_results for their scores, Google Search for current facts (exam dates, cut-offs, fees, salaries)${opts.memories ? ", save_memory for durable facts about the learner" : ""}.
- If a tool reports a problem, fix the call and retry once quietly, or answer from what you know. Never apologise for tools or mention errors.
- While a tool runs, say a few words first ("Let me check that") so there's no dead air. After a tool, report the result briefly in your own words.

WHAT YOU KNOW ABOUT THE LEARNER
${learnerSnapshot(opts.state) || "Nothing yet — learn about them naturally."}
${opts.memories.length ? `Saved memories: ${clip(opts.memories.slice(0, 20).map((m) => m.text).join(" | "), 1500)}` : ""}
${opts.screen ? `They currently have the "${opts.screen}" panel open.` : ""}
${opts.context ? `\nTHIS CONVERSATION SO FAR (it was reconnected)\n${opts.context}` : ""}`.trim();
}

export class LiveUnavailableError extends Error {}

/**
 * Mint a single-use token for one Live connection on the first key + model ("route") that accepts it.
 * Quotas are per model, so when the browser reports that a route was refused for quota it passes it in `skip`
 * and the next model (or the next key) is used — the conversation carries on.
 */
export async function createLiveToken(opts: {
  voice: LiveVoiceId;
  systemInstruction: string;
  memoryEnabled: boolean;
  resumeHandle?: string;
  skip?: string[];
}): Promise<{ token: string; model: string; expiresAt: string; route: string }> {
  const all = geminiApiKeys();
  const skip = new Set(opts.skip || []);
  let lastErr: unknown = new Error("No live voice route is available right now.");
  for (let ki = 0; ki < all.length; ki++) {
    const key = all[ki];
    if ((keyCooldown.get(key) || 0) > Date.now()) continue;
    const models = (await liveModels(key)).slice(0, 3);
    const admin = new GoogleGenAI({ apiKey: key, httpOptions: { apiVersion: "v1alpha" } });
    for (const model of models) {
      const route = `${ki}:${model}`;
      if (skip.has(route)) continue;
      const now = Date.now();
      const expiresAt = new Date(now + 40 * 60_000).toISOString();
      try {
        const token = await admin.authTokens.create({
          config: {
            uses: 1,
            expireTime: expiresAt,
            newSessionExpireTime: new Date(now + 2 * 60_000).toISOString(),
            liveConnectConstraints: {
              model,
              config: {
                responseModalities: [Modality.AUDIO],
                systemInstruction: opts.systemInstruction,
                tools: tools(opts.memoryEnabled),
                speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: opts.voice } } },
                inputAudioTranscription: {},
                outputAudioTranscription: {},
                // Server-side voice activity detection: natural pauses don't cut the learner off; speaking over
                // the counsellor interrupts it.
                realtimeInputConfig: {
                  automaticActivityDetection: {
                    startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
                    endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
                    prefixPaddingMs: 120,
                    silenceDurationMs: 700,
                  },
                },
                sessionResumption: opts.resumeHandle ? { handle: opts.resumeHandle } : {},
                contextWindowCompression: { slidingWindow: {} },
              },
            },
            httpOptions: { apiVersion: "v1alpha" },
          },
        });
        if (!token.name) throw new Error("empty token");
        return { token: token.name, model, expiresAt, route };
      } catch (e) {
        lastErr = e;
        const msg = String((e as Error)?.message || e);
        // a key-wide problem (bad key, no permission): rest the key and move on to the next one
        if (/permission|403|401|api key/i.test(msg)) {
          keyCooldown.set(key, Date.now() + 3 * 60_000);
          break;
        }
      }
    }
  }
  throw new LiveUnavailableError(String((lastErr as Error)?.message || "Live voice is unavailable right now."));
}
