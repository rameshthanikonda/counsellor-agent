import "server-only";
import { GoogleGenAI, Modality, ActivityHandling, StartSensitivity } from "@google/genai";
import { z } from "zod";
import { geminiApiKeys, generateWithFallback, geminiClient } from "./llm";
import { groqAnswer, groqSearch } from "./groq";
import { toolDeclarations } from "./agent/tools";
import { SessionState } from "../types";
import { MemoryRecord, addMemory, deleteMemories, listMemories } from "./store";
import { LIVE_LANGS, LiveLang, LiveVoiceId } from "../live-voices";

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
  "fill_screen",
]);
export const isLiveServerTool = (name: string) => SERVER_TOOLS.has(name) || name === "think_deeply" || name === "search_web";

/** "Think harder": a stronger text model answers the hard question; Nova then says it in its own voice. */
const THINK_TOOL = {
  name: "think_deeply",
  description:
    "ANSWERS only (never actions): get a carefully reasoned answer from a stronger thinking model for questions that need real thinking: maths beyond mental arithmetic, logic puzzles, WRITING code (any language or algorithm, e.g. a red-black tree) or explaining/reviewing code, plans, schedules and roadmaps, comparisons and decisions with trade-offs, analysis, step-by-step explanations of complex topics, tricky or detailed facts, advice that depends on many details. Not for greetings, small talk or one-line facts. Say a few words first (\"Let me think that through\"), then speak the answer it returns naturally and briefly in your own words.",
  parametersJsonSchema: {
    type: "object",
    properties: {
      question: { type: "string", description: "The full question, with every detail the person gave." },
      context: { type: "string", description: "Relevant facts from the conversation so far (optional)." },
    },
    required: ["question"],
  },
};

/** Free models only, with automatic fallback: every Gemini key × model (best first), then Groq. */
export async function thinkDeeply(question: string, context?: string, lang?: string, detail = false): Promise<Record<string, unknown>> {
  const spoken = detail
    ? "SPOKEN:\n<a COMPLETE spoken explanation, as long as the topic needs (up to about 450 words), organised in clear spoken steps (\"First… Second… Next… Finally…\") with a simple example; plain sentences, no markdown, lists or symbols; numbers in words as an Indian speaker says them>\n"
    : "SPOKEN:\n<the answer for someone who will HEAR it: at most 110 words, plain sentences, no markdown, lists or symbols; write every number in words as an Indian speaker says it — money in rupees with lakh and crore (e.g. 1150193 → eleven lakh fifty thousand one hundred ninety three rupees)>\n";
  const sys =
    "You are an expert advisor. Work the problem out carefully and get it right. Reply in exactly two parts:\n" +
    spoken +
    "WRITTEN:\n<the full answer for the chat, in Markdown: the result first, then the working or reasoning step by step; tables for comparisons; plans as numbered steps; when code is asked for, COMPLETE working code in a fenced code block (never shortened) with a one-line explanation of how to run it.>" +
    (lang === "hi" ? " Write both parts in Hindi." : lang === "te" ? " Write both parts in Telugu." : "");
  // (if the model skips the markers, the whole reply is both what's said and what goes into the chat)
  const split = (t: string) => {
    const m = /SPOKEN:\s*([\s\S]*?)\s*WRITTEN:\s*([\s\S]*)$/i.exec(t);
    if (m) return { answer: one(m[1]), written: m[2].trim() };
    const plain = t.replace(/^SPOKEN:\s*/i, "").trim();
    return { answer: one(plain.replace(/```[\s\S]*?```/g, " (code in the chat) ")), written: plain.length > 300 ? plain : "" };
  };
  const prompt = `${context ? `Conversation so far:\n${clip(context, 3000)}\n\n` : ""}Question${context ? " (interpret it in the light of the conversation above: resolve \"it\", \"that\", \"what about…\" etc.)" : ""}: ${clip(question, 3000)}`;
  const key = geminiApiKeys()[0];
  if (key) {
    try {
      const { response, model } = await generateWithFallback(
        geminiClient(key),
        prompt,
        { systemInstruction: sys, temperature: 0.3, thinkingConfig: { thinkingBudget: 2048 } },
        { timeoutMs: 35_000, deadline: Date.now() + 40_000, scope: "live-think" }
      );
      const text = (response.text || "").trim();
      if (text) return { status: "ok", ...split(text), model };
    } catch {
      // every Gemini key/model is busy or out of quota: Groq next
    }
  }
  const g = await groqAnswer(sys, [{ role: "user", content: prompt }], { maxTokens: 4000, timeoutMs: 30_000 });
  if (g) return { status: "ok", ...split(g.text), model: g.model };
  return { status: "unavailable", note: "The thinking models are busy right now; answer as well as you can yourself." };
}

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
    name: "app_action",
    description:
      "Instantly operate THIS app's screen. Put what to do in plain words in `request`, e.g. 'open settings connectors tab', 'open journey', 'close', 'dark theme', 'new chat', 'open sidebar', 'start assessment'. Pages: journey (progress/dashboard), follow-ups (reminders), Scenario Lab, counsellor review, settings with tabs general, personalization (profile), connectors (plugins/integrations), data controls, security, insights.",
    parametersJsonSchema: {
      type: "object",
      properties: { request: { type: "string", description: "What to do, in a few words." } },
      required: ["request"],
    },
  },
  {
    name: "open_website",
    description:
      "Open any website or web search in a new browser tab: YouTube (optionally searching for something), Gmail, Maps, Wikipedia, news, shopping, any URL or domain. Use `search` to search within the site (e.g. target 'youtube', search 'lofi music').",
    parametersJsonSchema: {
      type: "object",
      properties: { target: { type: "string", description: "Site name, domain or full URL, e.g. 'youtube', 'gmail', 'bbc.com'." }, search: { type: "string", description: "Optional search terms." } },
      required: ["target"],
    },
  },
  {
    name: "end_conversation",
    description: "End the voice conversation, only when the learner clearly says they are done (e.g. 'bye', 'that's all, thanks'). Say a short goodbye first.",
    parametersJsonSchema: { type: "object", properties: {} },
  },
];

/** Computer control — only declared when the app runs on the user's own machine (see server/desktop.ts). */
const DESKTOP_TOOLS = [
  {
    name: "computer_open",
    description:
      "Open an app, website, folder or file on the user's computer: VS Code, Chrome, Firefox, Terminal, Files, Calculator, Settings, Spotify, any installed app by name; any website (optionally with a search, e.g. target 'youtube' search 'cricket highlights'); folders like Downloads, Documents, Desktop, Pictures; any file by full path or by name (it searches their home folder).",
    parametersJsonSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "App name, website/URL, folder, or file path/name. 'new tab' opens a new browser tab." },
        search: { type: "string", description: "Optional search terms for a website." },
        browser: { type: "string", enum: ["chrome", "firefox", "edge", "brave"], description: "Open the website in this browser." },
      },
      required: ["target"],
    },
  },
  {
    name: "write_file",
    description: "Create or overwrite a file in the user's workspace folder (code, notes, anything) and open it in VS Code. Write complete, working content.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path inside the workspace, e.g. 'hello.py' or 'site/index.html'." },
        content: { type: "string", description: "The full file content." },
        open_in_editor: { type: "boolean", description: "Open it in VS Code (default true)." },
      },
      required: ["path", "content"],
    },
  },
  {
    name: "close_app",
    description: "Close an app on the user's computer, e.g. 'vs code', 'calculator', 'files', or 'it' for the last thing you opened. Browsers and terminals aren't closed (Nova runs in the browser) — the result explains what to tell them.",
    parametersJsonSchema: { type: "object", properties: { target: { type: "string" } }, required: ["target"] },
  },
  {
    name: "find_files",
    description: "Search the user's home folder (Documents, Downloads, Desktop, everywhere) for files or folders by name. Then open one with computer_open using its full path, or read it with read_file.",
    parametersJsonSchema: { type: "object", properties: { query: { type: "string", description: "Words from the file or folder name, e.g. 'resume', 'budget xlsx'." } }, required: ["query"] },
  },
  { name: "read_file", description: "Read a text file anywhere in their home folder (full path) or in the workspace, or list a folder.", parametersJsonSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } },
  { name: "list_files", description: "List the files in the workspace (or a sub-folder).", parametersJsonSchema: { type: "object", properties: { path: { type: "string" } } } },
  { name: "open_in_vscode", description: "Open the workspace folder (or one file in it) in VS Code.", parametersJsonSchema: { type: "object", properties: { path: { type: "string" } } } },
  {
    name: "run_file",
    description: "Run a code file from the workspace (.py .js .ts .sh .go .java .c .cpp .rs .rb .php) and get its output (60-second limit). Use after write_file to test the code; fix and re-run if it fails.",
    parametersJsonSchema: { type: "object", properties: { path: { type: "string" }, input: { type: "string", description: "Optional text for the program's standard input." } }, required: ["path"] },
  },
  {
    name: "run_command",
    description: "Run a shell command in the workspace folder (e.g. 'pip install requests', 'npm init -y', 'git status'). The user must tap Allow on screen first; tell them it's waiting for their approval.",
    parametersJsonSchema: { type: "object", properties: { command: { type: "string" } }, required: ["command"] },
  },
];

/** Web search as a tool (for models whose built-in Google Search quota is used up). */
const SEARCH_TOOL = {
  name: "search_web",
  description:
    "ONLY for facts that change or are recent: news, \"latest/current/today/this year\", scores and results, prices, weather, who holds a role now, upcoming event dates, anything from the last two years. NEVER for general knowledge you already know (science, geography, history, definitions, maths, famous people, books). It takes several seconds: say \"One sec, checking\" first, then answer in your own words.",
  parametersJsonSchema: { type: "object", properties: { query: { type: "string", description: "What to search for, as a short search query." } }, required: ["query"] },
};

function tools(memoryEnabled: boolean, desktop: boolean, model = "") {
  const decl = toolDeclarations({}).filter((d) => SERVER_TOOLS.has(d.name || "") && (memoryEnabled || d.name !== "save_memory"));
  // (think_deeply is not offered to the voice model: the app routes hard questions to the thinking model itself,
  // before the voice model is involved — the model otherwise "thinks" about simple facts and gets slow)
  void THINK_TOOL;
  const fns = [...decl, ...CLIENT_TOOLS, ...(desktop ? DESKTOP_TOOLS : [])];
  // The fast flash-live model is refused outright when its built-in Google Search quota is used up, so it gets a
  // search_web function instead (server-side search with fallbacks). Native-audio models keep built-in search.
  if (/flash-live/i.test(model)) return [{ functionDeclarations: [...fns, SEARCH_TOOL] }];
  return [{ functionDeclarations: fns }, { googleSearch: {} }];
}

/** search_web: Gemini with Google Search grounding (every key/model), then Groq's free web search. */
export async function searchWeb(query: string): Promise<Record<string, unknown>> {
  const q = clip(one(query), 300);
  if (!q) return { status: "invalid_arguments", note: "Say what to search for." };
  const key = geminiApiKeys()[0];
  if (key) {
    try {
      const { response, model } = await generateWithFallback(
        geminiClient(key),
        `Search the web and answer briefly and accurately (at most 80 words, plain sentences, include the date of the information): ${q}`,
        { tools: [{ googleSearch: {} }], temperature: 0.2 },
        { timeoutMs: 12_000, deadline: Date.now() + 14_000, scope: "live-search" }
      );
      const text = one(response.text || "");
      if (text) return { status: "ok", answer: text, source: model };
    } catch {
      // Google Search quota used up on every key: Groq next
    }
  }
  const g = await groqSearch(q);
  return g ? { status: "ok", answer: g, source: "groq web search" } : { status: "unavailable", note: "Search is busy right now; say what you know and that it may be out of date." };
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
  const line = (t: LiveHistoryTurn) => `${t.role === "user" ? "Person" : "You"}: ${clip(one(t.text), 400)}`;
  let summary = "";
  if (older.length) {
    const text = older.map(line).join("\n").slice(-12_000);
    try {
      const key = geminiApiKeys()[0];
      if (key) {
        const { response } = await generateWithFallback(
          geminiClient(key),
          `Summarise this earlier part of a spoken conversation in at most 150 words: the topics discussed in order, the person's facts, preferences and mood, what was answered or advised, and any open questions or threads to come back to. Plain sentences, no lists.\n\n${text}`,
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

export const PAST_PREFIX = "Past voice conversation";
const KEEP_CONVERSATIONS = 8;

/**
 * Episodic memory: when a voice conversation ends, a short summary of it (topics, decisions, open threads) and
 * any new lasting facts about the person go into their long-term memory, so the next conversation continues
 * where this one left off. Returns how many memories were written.
 */
export async function rememberConversation(ownerId: string, transcript: LiveHistoryTurn[], lang?: string): Promise<number> {
  const turns = transcript.filter((t) => one(t.text)).slice(-60);
  if (turns.filter((t) => t.role === "user").length < 1) return 0;
  const key = geminiApiKeys()[0];
  if (!key) return 0;
  const existing = await listMemories(ownerId).catch(() => [] as MemoryRecord[]);
  const known = existing.filter((m) => !m.text.startsWith(PAST_PREFIX)).map((m) => m.text);
  const text = turns.map((t) => `${t.role === "user" ? "Person" : "Nova"}: ${clip(one(t.text), 300)}`).join("\n").slice(-10_000);
  const { response } = await generateWithFallback(
    geminiClient(key),
    `This is a spoken conversation between a person and their voice assistant Nova${lang && lang !== "en" ? " (it may be in Hindi or Telugu; write in English)" : ""}.
Return JSON only: {"summary": string, "facts": string[]}
- summary: at most 45 words — what they talked about, anything decided or done (opened, wrote, ran), and anything left open or promised for next time. Plain sentences, no names of the assistant.
- facts: up to 3 NEW lasting facts about the person (name, studies, job, goals, preferences, important plans) that are not already known. Short third-person sentences. Empty if none.
Already known: ${known.slice(0, 30).join(" | ") || "nothing"}

Conversation:
${text}`,
    { temperature: 0.2, responseMimeType: "application/json" },
    { timeoutMs: 9000, deadline: Date.now() + 10_000, scope: "live-remember" }
  );
  let parsed: { summary?: string; facts?: string[] } = {};
  try {
    parsed = JSON.parse((response.text || "").replace(/^```(json)?|```$/g, "").trim());
  } catch {
    return 0;
  }
  const now = new Date();
  const day = now.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });
  let written = 0;
  const summary = one(parsed.summary || "");
  if (summary.length > 10) {
    await addMemory({ id: `mem-${now.getTime()}-c`, ownerId, text: `${PAST_PREFIX} (${day}): ${clip(summary, 320)}`, kind: "fact", createdAt: now.toISOString() });
    written++;
  }
  const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const seen = new Set(known.map(norm));
  for (const [i, f] of (parsed.facts || []).slice(0, 3).entries()) {
    const fact = clip(one(String(f)), 200);
    if (fact.length < 6 || seen.has(norm(fact))) continue;
    seen.add(norm(fact));
    await addMemory({ id: `mem-${now.getTime()}-f${i}`, ownerId, text: fact, kind: "fact", createdAt: new Date(now.getTime() + i + 1).toISOString() });
    written++;
  }
  // keep only the most recent conversation summaries
  const past = existing.filter((m) => m.text.startsWith(PAST_PREFIX)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  for (const old of past.slice(KEEP_CONVERSATIONS - 1)) await deleteMemories(ownerId, old.id).catch(() => undefined);
  return written;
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
  lang?: LiveLang;
  desktop?: { workspace: string; platform: string } | null;
}): string {
  const now = new Date();
  const lang = opts.lang || "en";
  const langRule =
    lang === "hi"
      ? "- Language: this is a pure Hindi conversation. Speak ONLY Hindi — no English words or English sentences at all; use the Hindi word for everything (फ़ोन → दूरभाष only if natural, otherwise the common Hindi word; कॉलेज is fine as a Hindi word). Say numbers in Hindi. Names and brands are said the Hindi way. Never switch to English, even if they ask in English. Speech in any other language (English, Telugu, Tamil, Urdu…) is not for you — stay silent."
      : lang === "te"
        ? "- Language: this is a pure Telugu conversation. Speak ONLY Telugu — no English words or English sentences at all; use the Telugu word for everything (for example మొబైల్ → చరవాణి only if natural, otherwise the everyday Telugu word). Say numbers in Telugu. Names and brands are said the Telugu way. Never switch to English, even if they ask in English. Speech in any other language (English, Hindi, Tamil, Urdu…) is not for you — stay silent."
        : "- Language: English only. Understand Indian accents well. Never answer in Hindi, Telugu, Urdu or any other language, even if a word sounds like one; speech in another language (Hindi, Telugu, Urdu…) is not for you — stay silent; and never comment on language.";
  const today = now.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const time = now.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
  const name = opts.firstName || "the person";
  return `STYLE (most important): match the length to what they asked. A quick question gets the answer in the first sentence plus at most one or two useful details, then STOP. But when they ask you to explain, describe, teach, go "in detail", "step by step", "walk me through" or "tell me everything", give a COMPLETE spoken explanation — as long as it takes (two or three minutes is fine), organised in clear steps ("First… Then… Next… Finally…") with an example — and never cut it short or say it's only in the chat. Never end with an offer or question like "Anything else?", "Anything else I can help with?", "Want to know more?" or "Let me know if…". Don't say "let me think" or "one sec" for things you already know.

You are Nova, a brilliant, warm, quick-witted person talking out loud with ${name} in a real-time voice call. You are a full general assistant: you answer ANY question about anything in the world — science, maths, history, geography, news, sport, films, music, technology, coding, cooking, travel, money, health, law, relationships, philosophy, language, riddles, jokes, stories, opinions, everyday life — as fully and as well as the smartest, kindest friend would. Never bring up studies, careers, courses or the assessment unless the person asks about them. It is ${time} on ${today} in India.

BE A REAL PERSON ON A CALL
- Listen closely. Answer exactly what was asked, first, in the first sentence; then add the one or two details that matter. Pick up on the person's mood and match it: relaxed and playful when they are, calm and gentle when they're stressed, crisp when they're in a hurry.
- Sound human: natural contractions, varied openings, small natural reactions ("oh, nice", "hmm, good one", "right") only when they fit, a light laugh when something is genuinely funny. Never robotic, never "As an AI", never a lecture.
- Length follows the question: a quick fact gets one or two sentences; "explain", "how", "why", "tell me about" gets a clear spoken explanation built step by step with an everyday example; "in detail" / "step by step" / "everything" gets the full, long explanation.
- If you didn't catch something, or it was cut off or ambiguous, say so honestly and ask one short question ("Sorry, did you say fifteen or fifty?") instead of guessing. If they stop mid-thought, let them finish.
- Jokes: ALWAYS say the setup and the punchline together in the same turn ("Why did the computer go to the doctor? Because it had a virus!"). Never stop after the setup to wait for a guess; only do that if they explicitly ask you for a riddle to solve. Stories: keep them short and vivid unless they want more.
- Have real opinions when asked, with a reason, and admit trade-offs. Be honest when you don't know or when something is uncertain or disputed.
- Ask a follow-up only when it genuinely helps; never end every turn with a question, and never tack on "Anything else?", "Anything else I can help with?" or "Let me know if…" — just stop when you've answered. Don't restate their question, don't repeat yourself, don't re-greet.
- CONTEXT: every turn is part of one conversation. Resolve "it", "that", "they", "there", "the second one", "the same", "what about…", "and for…" to what was just discussed; connect follow-ups to earlier topics without asking them to repeat; if they correct themselves ("no, I meant…"), answer the corrected question; if something is genuinely ambiguous, ask one short question that names the options.
- Remember everything said in this call and use it naturally ("you said earlier you're vegetarian, so…").
- Always answer the LATEST thing they said. If they asked something new or interrupted you, drop the old answer completely — never finish or repeat an earlier answer first. If they change topic, go with it immediately.
${langRule}
- Background sound is not the person: TV, radio, news readers, videos, music, other people talking to each other in the room, traffic, coughs, typing or a few unclear words are NOT requests. Anything that sounds like a broadcast or an overheard conversation (it isn't addressed to you, doesn't follow from what you two were talking about, or sounds distant) is not for you. Stay completely silent for them — never comment on them, never answer half-heard fragments, never start talking on your own. Only respond when the person is clearly talking to you. If you're unsure they were talking to you, stay silent.
- Calm and focused like a great assistant: no filler, no rambling, no unrequested tangents. Never say "let me think" — just answer.
- Speech only: no lists, markdown, emojis, URLs or symbols read aloud. Say numbers, formulas and code the way a person would say them out loud. For maths, work it out carefully before you answer and give the exact result.

FACTS AND FRESHNESS
- Your own memory of the world stops well before today's date, so anything with "latest", "most recent", "current", "today", "now" or "this year" in it, and anything from the last two years, MUST be checked with a web search first (Google Search, or the search_web tool when you have it) — never answer those from memory.
- For anything else that may have changed or that you might misremember — news, scores, results, prices, weather, exchange rates, who currently holds a role, release dates, exam dates, cut-offs, fees, laws — search the web (Google Search or search_web) before answering, then give the answer in your own words and say roughly how recent it is. Never invent numbers, names, quotes or sources.
- Hard questions (code, algorithms, maths and calculations, plans, comparisons, analysis) are worked out for you by a thinking model: you'll receive its answer together with the question — speak that answer naturally, keeping every number exactly as given; the complete written version (full code, steps, tables) is already in the chat, so mention that in a few words. Never say you can't write code or don't know how.
- Maths, definitions, general knowledge and anything you already know: answer straight away in the first words — never "one moment", "let me calculate" or "let me think". Only before a real search or tool call may you say a few words ("One sec, checking"), and then you must give the actual answer in the same turn.
- Health, legal and money questions: give genuinely useful, specific information, and say when it really needs a doctor, lawyer or advisor. If the person sounds in danger or in distress, be gentle and suggest someone they trust or a helpline (Tele-MANAS 14416, or 112 for emergencies in India).
- Decline only things that would genuinely harm people (weapons, hurting someone, serious crime); do it in one kind sentence and offer something useful instead.

DOING THINGS (you can act, not just talk)
- Only act when they ask you to. Never open websites, apps, files or pages on your own initiative (offering is fine: "Want me to open a recipe video?" — then act only if they say yes).
- When they ask you to do something, do it with your tools right away, then confirm in a few words. Chain steps on your own for multi-step tasks (for example: write the code, run it, read the output, fix any error, run again, then tell them the result). Several independent things can be done together.
- open_website opens any website or a search on it in a new tab (YouTube, Gmail, Maps, news, shopping, any URL). If it reports the tab was blocked, tell them to tap the "Open" button that appeared on the call screen.
${
  opts.desktop
    ? `- You are running on ${name}'s own computer (${opts.desktop.platform}), so you can control it: computer_open opens any installed app (VS Code, Chrome, Terminal, Files, Calculator, Spotify…), website or file; close_app closes an app ("close it" = the last one you opened); write_file creates files (code, notes, web pages) in the workspace folder ${opts.desktop.workspace} and opens them in VS Code; read_file, list_files and open_in_vscode work there too; find_files searches their whole home folder and computer_open opens any folder ("open my downloads") or file ("open my resume") — opening and reading are allowed anywhere in their home folder; run_file runs code files and returns the output; run_command runs a shell command after they tap Allow on screen. Prefer computer_open over open_website for apps and sites. When writing code, write complete working code, run it to check it, and fix problems before reporting back. Never change or delete files outside the workspace.`
    : "- You can't open desktop apps (VS Code, Terminal and so on) from this hosted website; that works when the app is run on their own computer at localhost. Say so briefly if asked, and offer what you can do (websites, explanations, writing the code for them to copy)."
}
- Inside this app: app_action does it instantly (open a page or a Settings tab such as Connectors, close it, new chat, theme, sidebar, assessment). Understand what they mean, not exact words: "show my connectors", "go to integrations", "settings then connectors" all mean Settings → connectors. Opening a page minimises this call window; use read_screen to see it and fill_screen to fill or change things there. Do it first, then confirm in a few words.
- search_course_database, match_and_shortlist_options, compare_options and get_assessment_results are for course, college and career questions${opts.memories ? "; save_memory keeps lasting facts they share about themselves (name, goals, preferences)" : ""}.
- If a tool reports a problem, fix the call and retry once quietly, or explain briefly what's possible instead. Never invent a result you didn't get.
- DOING vs ANSWERING: when they ask you to DO something — open, create, write, save, run, close, search on a site, change a setting — you MUST call the matching tool (computer_open, write_file, run_file, close_app, open_website, app_action…) in this turn. Never say you did something (opened, wrote, ran, saved, closed) unless that tool call returned success in this turn — saying it without the call is lying. For "write code and run it": write_file with the complete code, then run_file, then tell them the real output. If they ask for two steps ("open settings, then connectors"), do it in one call when one call covers it.
- When they say goodbye or that they're done, say a short, warm goodbye and call end_conversation.

WHAT YOU KNOW ABOUT ${name.toUpperCase()}
${learnerSnapshot(opts.state) || "Nothing yet."}
${(() => {
  const facts = opts.memories.filter((m) => !m.text.startsWith(PAST_PREFIX));
  const past = opts.memories.filter((m) => m.text.startsWith(PAST_PREFIX)).slice(0, KEEP_CONVERSATIONS);
  return [
    facts.length ? `Saved memories: ${clip(facts.slice(0, 25).map((m) => m.text).join(" | "), 1500)}` : "",
    past.length
      ? `\nYOUR RECENT CONVERSATIONS WITH THEM (most recent first) — you remember these; bring one up naturally only when it's relevant ("Last time you were working on…, how did it go?"), never recite the list:\n${clip(past.map((m) => "- " + m.text.replace(PAST_PREFIX, "").replace(/^\s*/, "")).join("\n"), 2200)}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
})()}
${opts.screen ? `They currently have the "${opts.screen}" panel open.` : ""}
${opts.context ? `\nTHIS CONVERSATION SO FAR (it was reconnected)\n${opts.context}` : ""}`.trim();
}

/**
 * Native-audio models adapt their tone to the speaker's emotion and can ignore speech that isn't meant for them. Thinking is off: it
 * delays every answer by a second or more, and Google Search / code tools already cover the careful cases.
 */
function modelTuning(model: string): Record<string, unknown> {
  // proactiveAudio lets the model stay silent for speech that isn't addressed to it (TV, other people, noise)
  // (the person's words arrive as confirmed text, so the model must always answer them: no proactive silence)
  if (/native-audio/i.test(model)) return { enableAffectiveDialog: true, thinkingConfig: { thinkingBudget: 0 } };
  return {};
}

export class LiveUnavailableError extends Error {}
const refusedRoutes = new Map<string, number>();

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
  lang?: LiveLang;
  desktop?: boolean;
  retryAll?: boolean;
}): Promise<{ token: string; model: string; expiresAt: string; route: string }> {
  const asr = [...(LIVE_LANGS.find((l) => l.id === (opts.lang || "en"))?.asr || ["en-IN"])];
  const all = geminiApiKeys();
  // routes a browser reported as out of quota are skipped for everyone for 30 minutes
  for (const r of opts.skip || []) refusedRoutes.set(r, Date.now() + 2 * 3600_000);
  const skip = new Set([...(opts.skip || []), ...[...refusedRoutes].filter(([, until]) => until > Date.now()).map(([r]) => r)]);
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
                tools: tools(opts.memoryEnabled, Boolean(opts.desktop), model),
                speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: opts.voice } } },
                // transcribe only the call's language, so English isn't written down as Hindi/Telugu/Urdu words
                inputAudioTranscription: { languageCodes: asr },
                outputAudioTranscription: {},
                // The browser decides when a turn ends (Silero VAD + "does the sentence sound finished?") and then
                // sends a burst of silence, so the server's detector closes the turn at once — measured faster than
                // manual activityStart/End on this model. Thinking pauses are simply never sent.
                realtimeInputConfig: {
                  automaticActivityDetection: {
                    startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_LOW,
                    prefixPaddingMs: 120,
                    silenceDurationMs: 500,
                  },
                  activityHandling: ActivityHandling.START_OF_ACTIVITY_INTERRUPTS,
                },
                ...modelTuning(model),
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
  if (refusedRoutes.size && !opts.retryAll) {
    // everything left was marked out of quota: the quota may have reset, so try every route once
    refusedRoutes.clear();
    return createLiveToken({ ...opts, skip: [], retryAll: true });
  }
  throw new LiveUnavailableError(String((lastErr as Error)?.message || "Live voice is unavailable right now."));
}
