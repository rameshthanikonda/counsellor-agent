import "server-only";
import { randomUUID } from "crypto";
import { Automation, AutomationResult, nextRunAt, Schedule, ScheduleSchema } from "../automation-schedule";
import { SessionState } from "../types";
import { getAutomation, getSnapshot, listAutomations, listDueAutomations, MAX_AUTOMATIONS_PER_OWNER, saveAutomation } from "./store";
import { sanitizeText } from "./security";

/**
 * Follow-ups — automations the counsellor agent runs on a schedule for a learner.
 * Each run is a normal agent turn (same tools, verifier and guardrails as chat) on the learner's latest state.
 */

export class AutomationError extends Error {
  constructor(public code: "LIMIT" | "INVALID" | "NOT_FOUND", message: string) {
    super(message);
  }
}

export async function createAutomation(
  ownerId: string,
  input: { title: string; prompt: string; schedule: unknown; source: Automation["source"]; templateId?: string }
): Promise<Automation> {
  const parsed = ScheduleSchema.safeParse(input.schedule);
  if (!parsed.success) throw new AutomationError("INVALID", "That schedule isn't valid.");
  const title = sanitizeText(input.title, 80).trim();
  const prompt = sanitizeText(input.prompt, 1500).trim();
  if (title.length < 3 || prompt.length < 10) throw new AutomationError("INVALID", "Give the follow-up a title and say what it should do.");
  const mine = await listAutomations(ownerId);
  if (mine.length >= MAX_AUTOMATIONS_PER_OWNER) throw new AutomationError("LIMIT", `You can keep up to ${MAX_AUTOMATIONS_PER_OWNER} follow-ups. Delete one to add another.`);
  if (input.templateId && mine.some((a) => a.templateId === input.templateId)) throw new AutomationError("INVALID", "That follow-up is already on.");
  const next = nextRunAt(parsed.data);
  if (!next) throw new AutomationError("INVALID", "That time has already passed.");
  const a: Automation = {
    id: `auto_${randomUUID().slice(0, 12)}`,
    ownerId,
    title,
    prompt,
    schedule: parsed.data,
    enabled: true,
    source: input.source,
    templateId: input.templateId,
    createdAt: new Date().toISOString(),
    nextRunAt: next,
    runCount: 0,
    history: [],
  };
  await saveAutomation(a);
  return a;
}

export async function updateAutomation(ownerId: string, id: string, patch: { enabled?: boolean; schedule?: unknown; title?: string; prompt?: string }): Promise<Automation> {
  const a = await getAutomation(ownerId, id);
  if (!a) throw new AutomationError("NOT_FOUND", "Follow-up not found.");
  let schedule: Schedule = a.schedule;
  if (patch.schedule !== undefined) {
    const p = ScheduleSchema.safeParse(patch.schedule);
    if (!p.success) throw new AutomationError("INVALID", "That schedule isn't valid.");
    schedule = p.data;
  }
  const next: Automation = {
    ...a,
    title: patch.title !== undefined ? sanitizeText(patch.title, 80).trim() || a.title : a.title,
    prompt: patch.prompt !== undefined ? sanitizeText(patch.prompt, 1500).trim() || a.prompt : a.prompt,
    schedule,
    enabled: patch.enabled ?? a.enabled,
  };
  next.nextRunAt = next.enabled ? nextRunAt(schedule) : null;
  await saveAutomation(next);
  return next;
}

/** Run one automation now through the agent and record the result. */
export async function runAutomation(a: Automation, state: SessionState | null): Promise<Automation> {
  // Imported lazily: the orchestrator imports the tool registry, which imports this module.
  const { runAgentTurn } = await import("./agent/orchestrator");
  const started = Date.now();
  let result: AutomationResult;
  try {
    const { status, payload } = await runAgentTurn(
      {
        body: {
          messages: [{ role: "user", content: `[Follow-up · ${a.title}] ${a.prompt}` }],
          sessionState: state || undefined,
          memoryEnabled: true,
          language: "English",
        },
        ownerId: a.ownerId,
        ip: "followups",
      },
      () => undefined
    );
    const reply = typeof payload.reply === "string" ? payload.reply : "";
    const ok = status === 200 && !payload.offline && reply.length > 0;
    result = {
      at: new Date().toISOString(),
      ok,
      text: ok ? reply : "The AI counsellor was unavailable at the scheduled time. I'll try again at the next run.",
      ms: Date.now() - started,
      tools: Array.isArray(payload.toolsUsed) ? (payload.toolsUsed as string[]) : [],
    };
  } catch (err) {
    console.warn("[follow-ups] run failed:", err instanceof Error ? err.message : err);
    result = { at: new Date().toISOString(), ok: false, text: "This run failed. I'll try again at the next scheduled time.", ms: Date.now() - started, tools: [] };
  }
  const updated: Automation = {
    ...a,
    lastRunAt: result.at,
    runCount: a.runCount + 1,
    history: [result, ...a.history].slice(0, 5),
    nextRunAt: a.enabled ? nextRunAt(a.schedule, new Date()) : null,
  };
  if (a.schedule.freq === "once") updated.enabled = false;
  await saveAutomation(updated);
  return updated;
}

/**
 * Run whatever is due. With `ownerId` (the learner's open app), runs only their automations using the
 * state their browser just sent; without it (the scheduler), runs everyone's using their last snapshot.
 * Bounded by count and time so a request never runs away.
 */
export async function runDue(opts: { ownerId?: string; state?: SessionState | null; limit: number; budgetMs: number }): Promise<Automation[]> {
  const started = Date.now();
  const now = new Date();
  const due = opts.ownerId
    ? (await listAutomations(opts.ownerId)).filter((a) => a.enabled && a.nextRunAt && a.nextRunAt <= now.toISOString())
    : await listDueAutomations(now, opts.limit * 3);
  const ran: Automation[] = [];
  for (const a of due.slice(0, opts.limit)) {
    if (Date.now() - started > opts.budgetMs) break;
    const state = opts.ownerId ? opts.state ?? null : await getSnapshot(a.ownerId);
    ran.push(await runAutomation(a, state));
  }
  return ran;
}
