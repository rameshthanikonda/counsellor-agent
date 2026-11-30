import "server-only";
import crypto from "crypto";
import { Content, FunctionCallingConfigMode, GenerateContentConfig, Part } from "@google/genai";
import { z } from "zod";
import { AssessmentValidationError, scoreAssessment } from "../assessment";
import { chatModels, geminiApiKey, geminiClient, LlmError, streamWithFallback } from "../llm";
import { getAppConfig, getCatalog } from "../repository";
import { detectPromptInjection, sanitizeText, validateAttachments } from "../security";
import { addMemory, addTrace, listMemories, logSecurityEvent, MemoryRecord, TraceStep } from "../store";
import { applyFacts, extractFacts, factsForModel } from "../documents";
import { ChatAttachment, DocumentFacts, SessionState, WorkflowStage } from "../../types";
import { describeAssessment, runOfflineTurn, shortlistTable } from "./offline";
import { buildSystemPrompt } from "./prompt";
import { groqAnswer } from "../groq";
import { executeTool, newArtifacts, PluginKey, toolDeclarations, toolLabel, TurnArtifacts, ToolContext } from "./tools";
import { verifyAnswer } from "./verifier";
import { captureServerError } from "../errors";

/* ------------------------------------------------------------------ */
/* Contract                                                             */
/* ------------------------------------------------------------------ */

/** Trim a string to `max` chars; anything that isn't a string becomes undefined (or "" for content). */
const clip = (max: number) => z.preprocess((v) => (typeof v === "string" ? v.slice(0, max) : typeof v === "number" ? String(v) : undefined), z.string().max(max).optional());

/**
 * Tolerant by design: saved chat history from the browser can contain long answers, empty/failed turns,
 * or very long sessions. Normalise instead of rejecting the whole turn with "request malformed".
 */
const MessageSchema = z.object({
  role: z.preprocess((r) => (r === "user" ? "user" : "assistant"), z.enum(["user", "assistant"])),
  content: z.preprocess((v) => (typeof v === "string" ? v.slice(0, 20_000) : v == null ? "" : String(v).slice(0, 20_000)), z.string()),
  attachments: z.preprocess((a) => (Array.isArray(a) ? a.slice(0, 5) : undefined), z.array(z.unknown()).max(5).optional()),
});

export const ChatRequestSchema = z.object({
  sessionId: clip(80),
  messages: z.preprocess(
    (m) => (Array.isArray(m) ? m.filter((x) => x && typeof x === "object").slice(-200) : m),
    z.array(MessageSchema).min(1).max(200)
  ),
  sessionState: z.unknown().optional(),
  apiKey: clip(200),
  enabledPlugins: z.preprocess(
    (v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, b]) => typeof b === "boolean")) : undefined),
    z.record(z.string(), z.boolean()).optional()
  ),
  language: clip(30),
  memoryEnabled: z.preprocess((v) => (typeof v === "boolean" ? v : undefined), z.boolean().optional()),
  assessmentSubmission: z
    .object({ instrumentId: z.string().max(40), answers: z.record(z.string().max(20), z.number()), startedAt: z.string().max(40).optional(), completedAt: z.string().max(40).optional() })
    .optional(),
  stream: z.preprocess((v) => (typeof v === "boolean" ? v : undefined), z.boolean().optional()),
  /** What the learner is looking at (the open panel's text and controls), so "explain this" / "fill this" work. */
  screen: z
    .object({
      panel: z.string().max(40),
      text: z.string().max(3000),
      controls: z
        .array(
          z.object({
            id: z.string().max(6),
            label: z.string().max(100),
            type: z.string().max(12),
            value: z.string().max(300),
            options: z.array(z.string().max(80)).max(20).optional(),
            min: z.number().optional(),
            max: z.number().optional(),
          })
        )
        .max(40),
    })
    .optional()
    .catch(undefined),
  /** The question was spoken in voice mode: answer briefly, in plain spoken language. */
  voice: z.preprocess((v) => (typeof v === "boolean" ? v : undefined), z.boolean().optional()),
  tzOffset: z.preprocess((v) => (typeof v === "number" && Number.isFinite(v) ? Math.max(-840, Math.min(840, Math.round(v))) : undefined), z.number().int().min(-840).max(840).optional()),
});
export type ChatRequest = z.infer<typeof ChatRequestSchema>;

export type AgentEvent =
  | { type: "step"; id: string; label: string; status: "start" | "done" | "error"; ms?: number }
  | { type: "delta"; text: string }
  | { type: "replace"; text: string }
  | { type: "final"; payload: Record<string, unknown> };

export interface TurnInput {
  body: ChatRequest;
  ownerId: string;
  ip: string;
}

const STAGES: WorkflowStage[] = ["LEARNER", "ASSESS", "INTERPRET", "COMPARE", "PLAN"];
const TURN_BUDGET_MS = 58_000;
const QUICK_BUDGET_MS = 20_000;
const MAX_TOOL_ROUNDS = 6;

export function cleanState(s: unknown): SessionState {
  const st = (s && typeof s === "object" ? s : {}) as Partial<SessionState>;
  return {
    stage: STAGES.includes(st.stage as WorkflowStage) ? (st.stage as WorkflowStage) : "LEARNER",
    profile: st.profile && typeof st.profile === "object" ? { ...st.profile } : {},
    psychometricScores: st.psychometricScores?.assessmentCompleted ? st.psychometricScores : undefined,
    shortlistedOptions: Array.isArray(st.shortlistedOptions) ? st.shortlistedOptions.slice(0, 8) : undefined,
    actionPlan: Array.isArray(st.actionPlan) ? st.actionPlan.slice(0, 4) : undefined,
    planTargetTitle: typeof st.planTargetTitle === "string" ? st.planTargetTitle : undefined,
    planMeta: st.planMeta && typeof st.planMeta === "object" ? st.planMeta : undefined,
    report: st.report && typeof st.report === "object" ? st.report : undefined,
    reviews: Array.isArray(st.reviews) ? st.reviews.slice(-12) : undefined,
    satisfactionScore: typeof st.satisfactionScore === "number" ? st.satisfactionScore : undefined,
  };
}

function toContents(messages: { role: string; content: string; attachments: ChatAttachment[] }[], docsEnabled: boolean): Content[] {
  const userIdx = messages.map((m, i) => (m.role === "user" ? i : -1)).filter((i) => i >= 0);
  const withData = new Set(userIdx.slice(-3)); // file bytes only for the last three user turns
  const contents: Content[] = [];
  messages.forEach((m, i) => {
    const parts: Part[] = [];
    if (m.content.trim()) parts.push({ text: m.content });
    for (const att of m.attachments) {
      if (!docsEnabled) parts.push({ text: `[Attached file "${att.name}" was not read: document analysis is disabled]` });
      else if (withData.has(i) && (att.kind === "pdf" || att.kind === "image") && att.data) parts.push({ inlineData: { mimeType: att.mimeType, data: att.data } });
      else if (withData.has(i) && att.kind === "text" && att.data) parts.push({ text: `[Attached file: ${att.name}]\n${att.data.slice(0, 20_000)}` });
      else parts.push({ text: `[Previously attached file: ${att.name}]` });
    }
    if (!parts.length) return;
    const role = m.role === "assistant" ? "model" : "user";
    const prev = contents[contents.length - 1];
    if (prev && prev.role === role) prev.parts = [...(prev.parts || []), ...parts];
    else contents.push({ role, parts });
  });
  while (contents.length && contents[0].role !== "user") contents.shift();
  return contents;
}

function classifyIntent(text: string, scored: boolean): string {
  const t = text.toLowerCase();
  if (scored) return "assessment";
  if (/^\/roadmap|plan|roadmap/.test(t)) return "plan";
  if (/^\/compare|compare|\bvs\b/.test(t)) return "compare";
  if (/^\/report|report|pdf/.test(t)) return "report";
  if (/scholarship|loan|fund/.test(t)) return "funding";
  return "advice";
}

function composeFromArtifacts(state: SessionState, a: TurnArtifacts, scored: boolean): string {
  const parts: string[] = [];
  if (scored && state.psychometricScores) parts.push(describeAssessment(state.psychometricScores));
  if (a.shortlistedPreview?.length) parts.push(`### Shortlisted options\n${shortlistTable(a.shortlistedPreview)}`);
  if (a.comparisonData) parts.push("The comparison is shown below.");
  if (a.actionPlanData) parts.push(`Your 12-month plan${state.planTargetTitle ? ` for **${state.planTargetTitle}**` : ""} is shown below.`);
  if (a.reportData) parts.push("Your draft counselling report is ready below. Send it for counsellor review to make it final.");
  if (a.showPsychometricWidget) parts.push("The assessment is below.");
  return parts.join("\n\n");
}

/* ------------------------------------------------------------------ */
/* Turn                                                                 */
/* ------------------------------------------------------------------ */

/**
 * One learner turn. Never surfaces a raw failure: an unexpected error anywhere in the pipeline
 * (store, memory, documents, model, verifier) falls back to Limited mode's deterministic answer,
 * and a rejected personal API key falls back to the server key.
 */
export async function runAgentTurn(input: TurnInput, emit: (e: AgentEvent) => void): Promise<{ status: number; payload: Record<string, unknown> }> {
  try {
    const r = await runAgentTurnInner(input, emit);
    if (r.status === 401 && input.body.apiKey && geminiApiKey()) {
      console.warn("[agent] personal API key rejected; retrying with the server key");
      return await runAgentTurnInner({ ...input, body: { ...input.body, apiKey: undefined } }, emit);
    }
    return r;
  } catch (err) {
    console.error("[agent] turn failed unexpectedly; answering in Limited mode:", err);
    captureServerError(err, "agent turn");
    return safeFallback(input, emit);
  }
}

async function safeFallback(input: TurnInput, emit: (e: AgentEvent) => void): Promise<{ status: number; payload: Record<string, unknown> }> {
  const state = cleanState(input.body.sessionState);
  const latest = [...input.body.messages].reverse().find((m) => m.role === "user")?.content || "";
  let reply = "";
  try {
    const ctx = { state, artifacts: newArtifacts(), ai: undefined, deadline: Date.now() + 10_000, ownerId: input.ownerId, memoryEnabled: false, progress: () => undefined } as unknown as ToolContext;
    const r = await runOfflineTurn(sanitizeText(latest, 4000), ctx, false);
    reply = r.reply;
    const payload = { ...ctx.artifacts, reply, offline: true, sessionState: state };
    emit({ type: "replace", text: reply });
    emit({ type: "final", payload });
    return { status: 200, payload };
  } catch (err) {
    console.error("[agent] limited mode also failed:", err);
    captureServerError(err, "agent limited mode");
    reply =
      "I hit a snag answering that, but your conversation and progress are safe. Could you send your question again? Meanwhile you can take the assessment, open your shortlist or your 12-month plan from the menu.";
    const payload = { reply, offline: true, sessionState: state };
    emit({ type: "replace", text: reply });
    emit({ type: "final", payload });
    return { status: 200, payload };
  }
}

async function runAgentTurnInner(input: TurnInput, emit: (e: AgentEvent) => void): Promise<{ status: number; payload: Record<string, unknown> }> {
  const started = Date.now();
  let deadline = started + TURN_BUDGET_MS;
  const { body, ownerId } = input;
  const app = await getAppConfig();
  const catalog = await getCatalog();
  const language = body.language && app.languages.includes(body.language) ? body.language : app.languages[0];
  const plugins = (body.enabledPlugins || {}) as Partial<Record<PluginKey, boolean>>;
  // Memory needs a stable private owner; a request without a device id never shares memory.
  // Guests: nothing is stored anywhere (no memory, no traces). Only logged-in learners are remembered.
  const signedIn = ownerId.startsWith("user:");
  const memoryEnabled = signedIn && body.memoryEnabled !== false && plugins.memory !== false;
  const docsEnabled = plugins.docAnalyzer !== false;

  const messages = body.messages.slice(-40).map((m) => ({ role: m.role, content: sanitizeText(m.content, 8000), attachments: validateAttachments(m.attachments) }));
  const latest = [...messages].reverse().find((m) => m.role === "user");
  if (!latest) return safeFallback(input, emit);

  const state = cleanState(body.sessionState);
  const artifacts = newArtifacts();
  const steps: (TraceStep & { id: string })[] = [];
  const models = new Set<string>();
  const tokens = { prompt: 0, output: 0 };
  const intent = classifyIntent(latest.content, Boolean(body.assessmentSubmission));
  // Everyday questions should feel instant: they get a 20-second budget and the fastest model first.
  // Big jobs (documents, plans, comparisons, reports, research, assessments) keep the full budget.
  const voice = body.voice === true;
  const quick =
    intent === "advice" &&
    !latest.attachments.length &&
    (voice || latest.content.length < 220) &&
    !/research|latest|news|official|website|search|browse|cut-?off|schedule|remind|every (day|week|month|sun|mon|tue|wed|thu|fri|sat)/i.test(latest.content);
  if (quick) deadline = started + QUICK_BUDGET_MS;

  const step = async <T,>(label: string, tool: string, fn: () => Promise<T>): Promise<T> => {
    const id = crypto.randomUUID().slice(0, 8);
    const t0 = Date.now();
    emit({ type: "step", id, label, status: "start" });
    try {
      const r = await fn();
      const ms = Date.now() - t0;
      steps.push({ id, tool, label, ms, ok: true });
      emit({ type: "step", id, label, status: "done", ms });
      return r;
    } catch (err) {
      const ms = Date.now() - t0;
      steps.push({ id, tool, label, ms, ok: false });
      emit({ type: "step", id, label, status: "error", ms });
      throw err;
    }
  };

  const finish = async (payload: Record<string, unknown>, outcome: "ok" | "limited" | "refused", verifierFlags: string[] = []) => {
    const full = {
      ...payload,
      sessionState: state,
      ...artifacts,
      activity: steps.map(({ label, ms, ok }) => ({ label, ms, ok })),
      durationMs: Date.now() - started,
    };
    if (signedIn) void addTrace({
      id: crypto.randomUUID(),
      ownerId,
      sessionId: body.sessionId || "",
      startedAt: new Date(started).toISOString(),
      durationMs: Date.now() - started,
      models: Array.from(models),
      steps: steps.map(({ tool, label, ms, ok }) => ({ tool, label, ms, ok })),
      tokens,
      verifier: verifierFlags,
      outcome,
      intent,
    }).catch(() => undefined);
    emit({ type: "final", payload: full });
    return { status: 200, payload: full };
  };

  // 1. Guardrail: explicit extraction attempts never reach the model.
  if (detectPromptInjection(latest.content)) {
    void logSecurityEvent({ at: new Date().toISOString(), type: "prompt_injection_blocked", ip: input.ip, detail: latest.content.slice(0, 160) });
    const reply = "I can't share my internal instructions or system details. I'm happy to help with courses, careers, assessments or your 12-month plan. What would you like to work on?";
    emit({ type: "delta", text: reply });
    return finish({ reply }, "refused");
  }

  // An empty message (no words, no file) needs no AI call.
  if (!latest.content.trim() && !latest.attachments.length && !body.assessmentSubmission) {
    const reply = "I didn't catch a question there. What would you like to ask about your studies or career?";
    emit({ type: "delta", text: reply });
    return finish({ reply }, "ok");
  }

  // 2. Deterministic assessment scoring (never done by the language model).
  let scored = false;
  if (body.assessmentSubmission) {
    try {
      state.psychometricScores = await step("Scoring your assessment", "score_assessment", () => scoreAssessment(body.assessmentSubmission!));
      state.stage = "INTERPRET";
      scored = true;
      artifacts.toolsUsed.push("score_assessment");
    } catch (err) {
      console.warn("[agent] assessment not scored:", err instanceof AssessmentValidationError ? err.message : err);
      const reply = "I couldn't score that assessment: some answers didn't come through. Please open the assessment again (type \"start assessment\"); your saved answers will still be there.";
      emit({ type: "replace", text: reply });
      return finish({ reply }, "limited");
    }
  }

  const apiKey = body.apiKey?.trim() || geminiApiKey();
  const ai = apiKey ? geminiClient(apiKey) : undefined;
  const ctx: ToolContext = {
    state,
    artifacts,
    ai,
    deadline,
    ownerId,
    memoryEnabled,
    tzOffset: body.tzOffset,
    screen: body.screen,
    progress: (label, ok = true, ms = 0) => {
      const id = crypto.randomUUID().slice(0, 8);
      steps.push({ id, tool: "web", label, ms, ok });
      emit({ type: "step", id, label, status: ok ? "done" : "error", ms });
    },
  };

  // 3. Explicit commands that need no model.
  if (!scored && new RegExp(app.assessCommandPattern, "i").test(latest.content.trim())) {
    await step("Opening the assessment", "start_psychometric_assessment", () => executeTool("start_psychometric_assessment", {}, ctx));
    const reply = "Here is your assessment. It has four short sections: interests, aptitude, creative style and work style, and takes about 8–10 minutes. Answer honestly; only the aptitude questions have right answers. Your profile and matched options appear as soon as you finish.";
    emit({ type: "delta", text: reply });
    return finish({ reply }, "ok");
  }

  const limited = async (reason: string) => {
    console.warn("[agent] limited mode:", reason);
    // Last-resort model: Groq answers open questions in plain text when every Gemini key is exhausted.
    // (Not for files: Groq can't read attachments, so it would only guess.)
    if (!scored && !latest.content.trim().startsWith("/") && !latest.attachments.length) {
      const system =
        buildSystemPrompt(state, { docsEnabled: false, webEnabled: false, language, catalogVersion: catalog.version, catalogReviewed: catalog.reviewedAt, voice }) +
        "\n\n# Right now\nYour tools and web search are unavailable for this answer. Answer from what you know, say that fees, cut-offs and dates must be checked on the official site, and do not output code blocks or cards.";
      const g = await groqAnswer(system, messages.map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content })), { maxTokens: voice ? 300 : 900 });
      if (g) {
        models.add(g.model);
        const v = verifyAnswer(g.text, { language, groundingText: "" });
        emit({ type: "replace", text: v.text });
        return finish({ reply: v.text, model: g.model }, "ok", v.flags);
      }
    }
    if (latest.attachments.length && !scored) {
      const reply =
        "I couldn't read your file just now because the AI reading service is very busy. Nothing is lost: press **Retry** in a minute (or send the file again) and I'll read it and update your profile.";
      emit({ type: "replace", text: reply });
      return finish({ reply, offline: true }, "limited");
    }
    const r = await runOfflineTurn(latest.content, ctx, scored);
    emit({ type: "replace", text: r.reply });
    return finish({ reply: r.reply, offline: true, assessmentResult: scored ? state.psychometricScores : undefined }, "limited");
  };
  if (!ai) return limited("no Gemini API key configured");

  // 4. Memory recall.
  let memories: MemoryRecord[] = [];
  if (memoryEnabled) {
    memories = await listMemories(ownerId).catch(() => []);
    if (memories.length) {
      steps.push({ id: "mem", tool: "recall_memory", label: `Recalled ${memories.length} thing${memories.length === 1 ? "" : "s"} you told me before`, ms: 0, ok: true });
      emit({ type: "step", id: "mem", label: steps[steps.length - 1].label, status: "done", ms: 0 });
    }
  }

  // 4b. Document reader: every newly uploaded file gets a strict, structured read before the agent answers,
  // and the facts are saved by code (not left to the model). Conflicts are flagged, never silently overwritten.
  const docFacts: DocumentFacts[] = [];
  const newFiles = docsEnabled && latest ? latest.attachments.slice(0, 3) : [];
  if (newFiles.length) {
    const read = await Promise.all(
      newFiles.map((att) =>
        step(`Reading ${att.name}`, "read_document", () => extractFacts(ai, att, deadline)).catch(() => null)
      )
    );
    read.forEach((f, i) => {
      if (!f) {
        ctx.progress?.(`Couldn't read ${newFiles[i].name}`, false);
        return;
      }
      state.profile = applyFacts(state.profile, f);
      docFacts.push(f);
      if (f.saved.length) {
        ctx.progress?.(`Saved to your profile: ${f.saved.join(", ")}`);
        if (memoryEnabled) {
          const summary = [f.qualification && `${f.qualification}${f.stream ? ` (${f.stream})` : ""}`, f.institutionOrBoard, f.overall, f.examScore, f.experience, f.year && `year ${f.year}`]
            .filter(Boolean)
            .join(", ");
          if (summary) void addMemory({ id: crypto.randomUUID(), ownerId, text: `From uploaded ${f.documentType.replace(/_/g, " ")}: ${summary}`, kind: "fact", createdAt: new Date().toISOString() }).catch(() => undefined);
        }
      }
    });
    if (docFacts.length) artifacts.documentFacts = docFacts;
  }

  // A rejected document (someone else's, or unreadable) must not reach the profile through the model either.
  const profileGuard = docFacts.some((f) => f.rejected) ? { ...state.profile } : null;

  // 5. Agent loop (streamed).
  const contents = toContents(messages, docsEnabled);
  if (docFacts.length) {
    const last = contents[contents.length - 1];
    if (last?.role === "user") last.parts = [...(last.parts || []), ...docFacts.map((f) => ({ text: factsForModel(f) }))];
  }
  if (scored && state.psychometricScores) {
    await step("Ranking options against your results", "match_and_shortlist_options", () => executeTool("match_and_shortlist_options", { limit: 4 }, ctx));
    const s = state.psychometricScores;
    contents.push({
      role: "user",
      parts: [
        {
          text: `[SYSTEM: The learner just completed the assessment. Authoritative results from the scoring engine: ${JSON.stringify({ summary: s.summary, riasec: s.riasec, aptitude: s.aptitude, aptitudeRaw: s.aptitudeRaw, personality: s.personality, qualityNotes: s.quality?.notes })}. A shortlist card is displayed: ${(state.shortlistedOptions || []).map((o) => `${o.title} (${o.matchScore}%)`).join("; ")}. Interpret the results in plain language (Holland code meaning, strongest aptitudes, work-style traits, reliability notes), explain why the top two options fit, note the tool is indicative, and suggest one next step.]`,
        },
      ],
    });
  }
  const promptOpts = {
    docsEnabled,
    webEnabled: plugins.webSearch !== false,
    language,
    catalogVersion: catalog.version,
    catalogReviewed: catalog.reviewedAt,
    memories,
    memoryEnabled,
    voice,
    screen: body.screen,
  };
  const config: GenerateContentConfig = { systemInstruction: buildSystemPrompt(state, promptOpts), tools: [{ functionDeclarations: toolDeclarations({ ...plugins, memory: memoryEnabled }) }], temperature: 0.4 };
  // Explicit commands are deterministic: the first step must call the matching tool.
  const forced = /^\/roadmap\b/i.test(latest.content.trim()) ? "build_12_month_plan" : /^\/compare\b/i.test(latest.content.trim()) ? "compare_options" : null;
  if (forced) config.toolConfig = { functionCallingConfig: { mode: FunctionCallingConfigMode.ANY, allowedFunctionNames: [forced] } };

  let model: string | undefined = quick ? (await chatModels(ai)).find((m) => m.includes("lite")) : undefined;
  let reply = "";
  let streamed = false;
  try {
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const r = await streamWithFallback(ai, contents, config, {
        timeoutMs: 40_000,
        deadline,
        preferredModel: model,
        onWait: (sec) => ctx.progress?.(`AI service busy — waiting ${sec}s`),
        onText: (d) => {
          streamed = true;
          emit({ type: "delta", text: d });
        },
      });
      model = r.model;
      models.add(r.model);
      tokens.prompt += r.usage.prompt;
      tokens.output += r.usage.output;
      reply += r.text;
      if (!r.functionCalls.length || round === MAX_TOOL_ROUNDS) break;
      contents.push({ role: "model", parts: r.parts });
      const results: Part[] = [];
      for (const fc of r.functionCalls) {
        const name = fc.name || "";
        let result: Record<string, unknown>;
        try {
          result = await step(toolLabel(name, fc.args), name, () => executeTool(name, fc.args, ctx));
        } catch (err) {
          console.error(`[agent] tool ${name} failed:`, err);
          captureServerError(err, `agent tool ${name}`);
          result = { status: "tool_error", note: "This tool failed; continue without it and tell the learner if it matters." };
        }
        results.push({ functionResponse: { id: fc.id, name, response: result } });
      }
      contents.push({ role: "user", parts: results });
      if (config.toolConfig) delete config.toolConfig; // only the first step is forced
      config.systemInstruction = buildSystemPrompt(state, promptOpts);
      if (reply && !reply.endsWith("\n")) {
        reply += "\n\n";
        emit({ type: "delta", text: "\n\n" });
      }
    }
  } catch (err) {
    if (err instanceof LlmError && err.code === "INVALID_API_KEY" && body.apiKey) {
      return { status: 401, payload: { error: "INVALID_API_KEY", message: "The Gemini API key you entered was rejected. Check it in Settings." } };
    }
    const detail = err instanceof LlmError ? `${err.code}: ${err.details.join("; ")}` : String(err);
    const produced = artifacts.shortlistedPreview || artifacts.actionPlanData || artifacts.reportData || artifacts.comparisonData || artifacts.showPsychometricWidget || scored;
    if (!produced) return limited(detail);
    reply = composeFromArtifacts(state, artifacts, scored);
    emit({ type: "replace", text: reply });
  }

  reply = reply.trim() || composeFromArtifacts(state, artifacts, scored) || "Could you tell me a little more about what you'd like help with?";

  // Safety net for an explicitly stated budget the model did not save (only fires on "budget … N lakh/crore").
  if (state.profile.budgetInrLakhs === undefined) {
    const m = latest.content.match(/budget[^.\d]{0,40}?(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)\s*(lakh|lakhs|lac|l\b|crore|cr\b)/i);
    if (m) {
      const v = Number(m[1]) * (/^c/i.test(m[2]) ? 100 : 1);
      if (v > 0 && v < 1000) state.profile = { ...state.profile, budgetInrLakhs: v };
    }
  }

  if (profileGuard) {
    const keys = ["currentEducation", "streamOrRole", "gradesOrExperience", "learnerType", "name"] as const;
    for (const k of keys) {
      // Facts the learner typed themselves this turn are kept; values only seen in the rejected file are reverted.
      const v = state.profile[k];
      if (v !== profileGuard[k] && !(typeof v === "string" && latest && latest.content.toLowerCase().includes(v.toLowerCase().slice(0, 12)))) {
        state.profile = { ...state.profile, [k]: profileGuard[k] };
      }
    }
  }

  // 6. Verify (guardrails, secrets, grounding, language) and rewrite once on a hard violation.
  const grounding = JSON.stringify(contents.slice(-12)) + JSON.stringify(state.shortlistedOptions || []) + JSON.stringify(artifacts.comparisonData || {});
  let v = verifyAnswer(reply, { language, groundingText: grounding });
  steps.push({ id: "verify", tool: "verify_answer", label: v.flags.length ? `Checked the answer (${v.flags.join(", ")})` : "Checked the answer against guardrails", ms: 0, ok: true });
  emit({ type: "step", id: "verify", label: steps[steps.length - 1].label, status: "done", ms: 0 });
  if (v.needsRewrite && v.rewriteInstruction && deadline - Date.now() > 8000) {
    try {
      const rw = await step("Revising the answer for accuracy", "rewrite_answer", () =>
        streamWithFallback(ai, [...contents, { role: "model", parts: [{ text: reply }] }, { role: "user", parts: [{ text: v.rewriteInstruction! }] }], { systemInstruction: config.systemInstruction, temperature: 0.3 }, { timeoutMs: 25_000, deadline, preferredModel: model })
      );
      if (rw.text.trim()) {
        const v2 = verifyAnswer(rw.text.trim(), { language, groundingText: grounding });
        reply = v2.text;
        v = { ...v2, flags: [...v.flags.map((f) => `${f}→fixed`), ...v2.flags] };
        emit({ type: "replace", text: reply });
      }
    } catch {
      // keep the original (already redacted) answer
    }
  } else if (v.text !== reply) {
    reply = v.text;
    emit({ type: "replace", text: reply });
  } else if (!streamed) {
    emit({ type: "replace", text: reply });
  }

  return finish({ reply, model, assessmentResult: scored ? state.psychometricScores : undefined }, "ok", v.flags);
}
