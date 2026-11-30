import "server-only";
/**
 * Server-side persistence for data that must be shared between the learner and the human
 * counsellor (review queue, feedback) and for credential accounts.
 *
 * Backend selection:
 *   - Supabase, when DATA_BACKEND=supabase and the cc_* tables from supabase/schema.sql exist.
 *   - Otherwise a local JSON file in DATA_DIR (default ./.data). This keeps demos working with
 *     zero setup. It is suitable for a single server instance, not for serverless deployments.
 */
import { promises as fs } from "fs";
import path from "path";
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { CounsellingReport, ReviewStatus, SessionState } from "../types";
import type { Automation } from "../automation-schedule";

export interface ReviewRecord {
  id: string; // = reportId
  sessionId: string;
  userId: string | null;
  learnerName: string;
  learnerEmail?: string;
  submittedAt: string;
  status: ReviewStatus;
  report: CounsellingReport;
  sessionSnapshot: Pick<SessionState, "profile" | "psychometricScores" | "shortlistedOptions" | "actionPlan" | "reviews">;
  learnerNote?: string;
  reviewerName?: string;
  reviewerNotes?: string;
  reviewedAt?: string;
  updatedAt: string;
  /** SHA-256 of the learner's private status token (never the token itself). */
  tokenHash?: string;
}

export interface FeedbackRecord {
  id: string;
  sessionId: string;
  userId: string | null;
  score: number; // 1-5
  comment?: string;
  createdAt: string;
}

export interface MemoryRecord {
  id: string;
  ownerId: string;
  text: string;
  kind: "fact" | "preference" | "goal" | "decision";
  createdAt: string;
}

export interface TraceStep {
  tool: string;
  label: string;
  ms: number;
  ok: boolean;
}

export interface TraceRecord {
  id: string;
  ownerId: string;
  sessionId: string;
  startedAt: string;
  durationMs: number;
  models: string[];
  steps: TraceStep[];
  tokens: { prompt: number; output: number };
  verifier: string[];
  outcome: "ok" | "limited" | "refused" | "error";
  intent?: string;
}

export interface UserRecord {
  id: string;
  name: string;
  email?: string;
  passwordHash?: string;
  role: "USER" | "COUNSELLOR" | "ADMIN";
  provider: "credentials" | "google" | "guest";
  createdAt: string;
}

/* ----------------------------- Supabase ----------------------------- */

let sb: SupabaseClient | null | undefined;
let sbTablesMissing = false;

function supabase(): SupabaseClient | null {
  if (sbTablesMissing) return null;
  if ((process.env.DATA_BACKEND || "").trim().toLowerCase() !== "supabase") return null;
  if (sb !== undefined) return sb;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  sb = url && key ? createClient(url, key, { auth: { persistSession: false } }) : null;
  return sb;
}

function isMissingTable(error: { code?: string; message?: string } | null): boolean {
  return Boolean(error && (error.code === "PGRST205" || error.code === "42P01" || error.message?.includes("schema cache")));
}

function onSbError(error: { code?: string; message?: string }) {
  if (isMissingTable(error)) {
    if (!sbTablesMissing) console.warn("[store] Supabase cc_* tables not found — using local file store. Run supabase/schema.sql.");
    sbTablesMissing = true;
  } else {
    console.error("[store] Supabase error:", error.message);
  }
}

/* ----------------------------- File store ----------------------------- */

interface FileDb {
  reviews: Record<string, ReviewRecord>;
  feedback: FeedbackRecord[];
  users: Record<string, UserRecord>;
  memories: MemoryRecord[];
  traces: TraceRecord[];
  security: SecurityEvent[];
  automations: Automation[];
  /** Latest session snapshot per owner, used by scheduled runs when the learner is away. */
  snapshots: Record<string, { state: SessionState; at: string }>;
  resets: PasswordReset[];
  errors: ErrorLog[];
}

export interface SecurityEvent {
  at: string;
  type: string;
  ip?: string;
  detail?: string;
}

const dataDir = () => process.env.DATA_DIR?.trim() || path.join(/* turbopackIgnore: true */ process.cwd(), ".data");
const dbFile = () => path.join(/* turbopackIgnore: true */ dataDir(), "store.json");
let writeChain: Promise<unknown> = Promise.resolve();

async function readDb(): Promise<FileDb> {
  try {
    const raw = await fs.readFile(dbFile(), "utf8");
    const parsed = JSON.parse(raw) as Partial<FileDb>;
    return {
      reviews: parsed.reviews || {},
      feedback: parsed.feedback || [],
      users: parsed.users || {},
      memories: parsed.memories || [],
      traces: parsed.traces || [],
      security: parsed.security || [],
      automations: parsed.automations || [],
      snapshots: parsed.snapshots || {},
      resets: parsed.resets || [],
      errors: parsed.errors || [],
    };
  } catch {
    return { reviews: {}, feedback: [], users: {}, memories: [], traces: [], security: [], automations: [], snapshots: {}, resets: [], errors: [] };
  }
}

function mutateDb<T>(fn: (db: FileDb) => T): Promise<T> {
  const run = writeChain.then(async () => {
    const db = await readDb();
    const result = fn(db);
    await fs.mkdir(dataDir(), { recursive: true });
    const tmp = `${dbFile()}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(db, null, 2), { mode: 0o600 });
    await fs.rename(tmp, dbFile());
    return result;
  });
  writeChain = run.catch(() => undefined);
  return run;
}

export function storageBackend(): "supabase" | "file" {
  return supabase() ? "supabase" : "file";
}

/* ----------------------------- Reviews ----------------------------- */

const toRow = (r: ReviewRecord) => ({
  id: r.id,
  session_id: r.sessionId,
  user_id: r.userId,
  learner_name: r.learnerName,
  learner_email: r.learnerEmail ?? null,
  status: r.status,
  report: r.report,
  session_snapshot: r.sessionSnapshot,
  learner_note: r.learnerNote ?? null,
  reviewer_name: r.reviewerName ?? null,
  reviewer_notes: r.reviewerNotes ?? null,
  reviewed_at: r.reviewedAt ?? null,
  submitted_at: r.submittedAt,
  updated_at: r.updatedAt,
  token_hash: r.tokenHash ?? null,
});

type ReviewRow = ReturnType<typeof toRow>;
const fromRow = (row: ReviewRow): ReviewRecord => ({
  id: row.id,
  sessionId: row.session_id,
  userId: row.user_id,
  learnerName: row.learner_name,
  learnerEmail: row.learner_email ?? undefined,
  status: row.status as ReviewStatus,
  report: row.report,
  sessionSnapshot: row.session_snapshot,
  learnerNote: row.learner_note ?? undefined,
  reviewerName: row.reviewer_name ?? undefined,
  reviewerNotes: row.reviewer_notes ?? undefined,
  reviewedAt: row.reviewed_at ?? undefined,
  submittedAt: row.submitted_at,
  updatedAt: row.updated_at,
  tokenHash: row.token_hash ?? undefined,
});

export async function saveReview(record: ReviewRecord): Promise<void> {
  const client = supabase();
  if (client) {
    const { error } = await client.from("cc_report_reviews").upsert(toRow(record), { onConflict: "id" });
    if (!error) return;
    onSbError(error);
  }
  await mutateDb((db) => {
    db.reviews[record.id] = record;
  });
}

export async function getReview(id: string): Promise<ReviewRecord | null> {
  const client = supabase();
  if (client) {
    const { data, error } = await client.from("cc_report_reviews").select("*").eq("id", id).maybeSingle();
    if (!error) return data ? fromRow(data as ReviewRow) : null;
    onSbError(error);
  }
  const db = await readDb();
  return db.reviews[id] || null;
}

export async function listReviews(filter: { status?: ReviewStatus; sessionId?: string; userId?: string } = {}): Promise<ReviewRecord[]> {
  const client = supabase();
  if (client) {
    let q = client.from("cc_report_reviews").select("*").order("submitted_at", { ascending: false }).limit(200);
    if (filter.status) q = q.eq("status", filter.status);
    if (filter.sessionId) q = q.eq("session_id", filter.sessionId);
    if (filter.userId) q = q.eq("user_id", filter.userId);
    const { data, error } = await q;
    if (!error) return (data as ReviewRow[]).map(fromRow);
    onSbError(error);
  }
  const db = await readDb();
  return Object.values(db.reviews)
    .filter((r) => (!filter.status || r.status === filter.status) && (!filter.sessionId || r.sessionId === filter.sessionId) && (!filter.userId || r.userId === filter.userId))
    .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
}

/* ----------------------------- Feedback ----------------------------- */

export async function addFeedback(f: FeedbackRecord): Promise<void> {
  const client = supabase();
  if (client) {
    const { error } = await client.from("cc_feedback").insert({
      id: f.id, session_id: f.sessionId, user_id: f.userId, score: f.score, comment: f.comment ?? null, created_at: f.createdAt,
    });
    if (!error) return;
    onSbError(error);
  }
  await mutateDb((db) => {
    db.feedback = [...db.feedback.filter((x) => x.sessionId !== f.sessionId), f];
  });
}

export async function feedbackSummary(): Promise<{ count: number; average: number | null }> {
  const client = supabase();
  if (client) {
    const { data, error } = await client.from("cc_feedback").select("score").limit(5000);
    if (!error) {
      const s = (data as { score: number }[]).map((d) => d.score);
      return { count: s.length, average: s.length ? Math.round((s.reduce((a, b) => a + b, 0) / s.length) * 10) / 10 : null };
    }
    onSbError(error);
  }
  const db = await readDb();
  const s = db.feedback.map((f) => f.score);
  return { count: s.length, average: s.length ? Math.round((s.reduce((a, b) => a + b, 0) / s.length) * 10) / 10 : null };
}

/* ----------------------------- Users ----------------------------- */

export async function getUser(id: string): Promise<UserRecord | null> {
  const client = supabase();
  if (client) {
    const { data, error } = await client.from("cc_users").select("*").eq("id", id).maybeSingle();
    if (!error) {
      if (!data) return null;
      return {
        id: data.id, name: data.name, email: data.email ?? undefined, passwordHash: data.password_hash ?? undefined,
        role: data.role, provider: data.provider, createdAt: data.created_at,
      };
    }
    onSbError(error);
  }
  const db = await readDb();
  return db.users[id] || null;
}

export async function saveUser(u: UserRecord): Promise<void> {
  const client = supabase();
  if (client) {
    const { error } = await client.from("cc_users").upsert(
      { id: u.id, name: u.name, email: u.email ?? null, password_hash: u.passwordHash ?? null, role: u.role, provider: u.provider, created_at: u.createdAt },
      { onConflict: "id" }
    );
    if (!error) return;
    onSbError(error);
  }
  await mutateDb((db) => {
    db.users[u.id] = u;
  });
}

/* ----------------------------- Long-term memory ----------------------------- */

const MAX_MEMORIES_PER_OWNER = 60;

export async function listMemories(ownerId: string): Promise<MemoryRecord[]> {
  const client = supabase();
  if (client) {
    const { data, error } = await client.from("cc_memories").select("*").eq("owner_id", ownerId).order("created_at", { ascending: false }).limit(MAX_MEMORIES_PER_OWNER);
    if (!error) return (data as { id: string; owner_id: string; text: string; kind: MemoryRecord["kind"]; created_at: string }[]).map((m) => ({ id: m.id, ownerId: m.owner_id, text: m.text, kind: m.kind, createdAt: m.created_at }));
    onSbError(error);
  }
  return (await readDb()).memories.filter((m) => m.ownerId === ownerId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function addMemory(m: MemoryRecord): Promise<void> {
  const client = supabase();
  if (client) {
    const { error } = await client.from("cc_memories").insert({ id: m.id, owner_id: m.ownerId, text: m.text, kind: m.kind, created_at: m.createdAt });
    if (!error) return;
    onSbError(error);
  }
  await mutateDb((db) => {
    const mine = db.memories.filter((x) => x.ownerId === m.ownerId);
    // Replace near-duplicates of the same fact instead of piling them up.
    const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    db.memories = db.memories.filter((x) => !(x.ownerId === m.ownerId && norm(x.text) === norm(m.text)));
    if (mine.length >= MAX_MEMORIES_PER_OWNER) {
      const oldest = mine.sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
      db.memories = db.memories.filter((x) => x.id !== oldest.id);
    }
    db.memories.push(m);
  });
}

export async function deleteMemories(ownerId: string, id?: string): Promise<void> {
  const client = supabase();
  if (client) {
    let q = client.from("cc_memories").delete().eq("owner_id", ownerId);
    if (id) q = q.eq("id", id);
    const { error } = await q;
    if (!error) return;
    onSbError(error);
  }
  await mutateDb((db) => {
    db.memories = db.memories.filter((x) => !(x.ownerId === ownerId && (!id || x.id === id)));
  });
}

/* ----------------------------- Agent traces (observability) ----------------------------- */

const MAX_TRACES = 500;

export async function addTrace(t: TraceRecord): Promise<void> {
  await mutateDb((db) => {
    db.traces = [...db.traces, t].slice(-MAX_TRACES);
  });
}

export async function listTraces(limit = 100): Promise<TraceRecord[]> {
  return (await readDb()).traces.slice(-limit).reverse();
}

/* ----------------------------- Security audit log ----------------------------- */

export async function logSecurityEvent(e: SecurityEvent): Promise<void> {
  await mutateDb((db) => {
    db.security = [...db.security, e].slice(-1000);
  }).catch(() => undefined);
}

export async function listSecurityEvents(limit = 100): Promise<SecurityEvent[]> {
  return (await readDb()).security.slice(-limit).reverse();
}

/* ----------------------------- Follow-ups (automations) ----------------------------- */

export const MAX_AUTOMATIONS_PER_OWNER = 12;
/** Separate flag: a missing cc_automations table must not switch the rest of the app off Supabase. */
let autoTableMissing = false;

type AutoRow = {
  id: string;
  owner_id: string;
  data: Automation;
  next_run_at: string | null;
  enabled: boolean;
  updated_at: string;
};
const autoRow = (a: Automation): AutoRow => ({ id: a.id, owner_id: a.ownerId, data: a, next_run_at: a.nextRunAt, enabled: a.enabled, updated_at: new Date().toISOString() });

function autoClient() {
  return autoTableMissing ? null : supabase();
}
function autoError(error: { code?: string; message?: string }) {
  if (isMissingTable(error)) {
    if (!autoTableMissing) console.warn("[store] cc_automations table not found — automations use the local file store. Run supabase/schema.sql.");
    autoTableMissing = true;
  } else console.error("[store] automations:", error.message);
}

export async function listAutomations(ownerId: string): Promise<Automation[]> {
  const client = autoClient();
  if (client) {
    const { data, error } = await client.from("cc_automations").select("data").eq("owner_id", ownerId).order("updated_at", { ascending: false });
    if (!error) return (data as { data: Automation }[]).map((r) => r.data).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    autoError(error);
  }
  return (await readDb()).automations.filter((a) => a.ownerId === ownerId);
}

export async function getAutomation(ownerId: string, id: string): Promise<Automation | null> {
  return (await listAutomations(ownerId)).find((a) => a.id === id) || null;
}

export async function saveAutomation(a: Automation): Promise<void> {
  const client = autoClient();
  if (client) {
    const { error } = await client.from("cc_automations").upsert(autoRow(a), { onConflict: "id" });
    if (!error) return;
    autoError(error);
  }
  await mutateDb((db) => {
    db.automations = [...db.automations.filter((x) => x.id !== a.id), a];
  });
}

export async function deleteAutomation(ownerId: string, id: string): Promise<void> {
  const client = autoClient();
  if (client) {
    const { error } = await client.from("cc_automations").delete().eq("owner_id", ownerId).eq("id", id);
    if (!error) return;
    autoError(error);
  }
  await mutateDb((db) => {
    db.automations = db.automations.filter((x) => !(x.ownerId === ownerId && x.id === id));
  });
}

/** Enabled automations whose next run is due, across all owners (for the scheduler). */
export async function listDueAutomations(now: Date, limit: number): Promise<Automation[]> {
  const iso = now.toISOString();
  const client = autoClient();
  if (client) {
    const { data, error } = await client.from("cc_automations").select("data").eq("enabled", true).lte("next_run_at", iso).order("next_run_at").limit(limit);
    if (!error) return (data as { data: Automation }[]).map((r) => r.data);
    autoError(error);
  }
  return (await readDb()).automations
    .filter((a) => a.enabled && a.nextRunAt && a.nextRunAt <= iso)
    .sort((a, b) => (a.nextRunAt || "").localeCompare(b.nextRunAt || ""))
    .slice(0, limit);
}

/** Latest learner state per owner, so scheduled runs have context while the learner is away (deleted with their data). */
export async function saveSnapshot(ownerId: string, state: SessionState): Promise<void> {
  await mutateDb((db) => {
    db.snapshots[ownerId] = { state, at: new Date().toISOString() };
  }).catch(() => undefined);
}

export async function getSnapshot(ownerId: string): Promise<SessionState | null> {
  return (await readDb()).snapshots[ownerId]?.state || null;
}

/* ----------------------------- Password reset codes ----------------------------- */

export interface PasswordReset {
  id: string;
  userId: string;
  codeHash: string;
  expiresAt: string;
  attempts: number;
  used: boolean;
  createdAt: string;
}

/** Stores a new reset code for a user and invalidates any earlier ones. */
export async function createPasswordReset(r: PasswordReset): Promise<void> {
  const client = supabase();
  if (client) {
    await client.from("cc_password_resets").update({ used: true }).eq("user_id", r.userId).eq("used", false);
    const { error } = await client.from("cc_password_resets").insert({
      id: r.id, user_id: r.userId, code_hash: r.codeHash, expires_at: r.expiresAt, attempts: 0, used: false, created_at: r.createdAt,
    });
    if (!error) return;
    onSbError(error);
  }
  await mutateDb((db) => {
    db.resets = [...db.resets.map((x) => (x.userId === r.userId ? { ...x, used: true } : x)), r].slice(-500);
  });
}

/** The newest unused reset for a user (may be expired). */
export async function latestPasswordReset(userId: string): Promise<PasswordReset | null> {
  const client = supabase();
  if (client) {
    const { data, error } = await client
      .from("cc_password_resets").select("*").eq("user_id", userId).eq("used", false)
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (!error) {
      return data
        ? { id: data.id, userId: data.user_id, codeHash: data.code_hash, expiresAt: data.expires_at, attempts: data.attempts, used: data.used, createdAt: data.created_at }
        : null;
    }
    onSbError(error);
  }
  const db = await readDb();
  return [...db.resets].reverse().find((x) => x.userId === userId && !x.used) || null;
}

/** How many reset codes were requested for a user since `sinceIso` (abuse limit). */
export async function countPasswordResets(userId: string, sinceIso: string): Promise<number> {
  const client = supabase();
  if (client) {
    const { count, error } = await client.from("cc_password_resets").select("id", { count: "exact", head: true }).eq("user_id", userId).gte("created_at", sinceIso);
    if (!error) return count || 0;
    onSbError(error);
  }
  const db = await readDb();
  return db.resets.filter((x) => x.userId === userId && x.createdAt >= sinceIso).length;
}

export async function updatePasswordReset(id: string, patch: { attempts?: number; used?: boolean }): Promise<void> {
  const client = supabase();
  if (client) {
    const { error } = await client.from("cc_password_resets").update(patch).eq("id", id);
    if (!error) return;
    onSbError(error);
  }
  await mutateDb((db) => {
    db.resets = db.resets.map((x) => (x.id === id ? { ...x, ...patch } : x));
  });
}

/* ----------------------------- Account deletion ----------------------------- */

/**
 * Permanently deletes a user and everything stored for them: account, chats, reports sent for review,
 * feedback, activity log, memory, follow-ups, reset codes and the follow-up snapshot.
 */
export async function deleteUserData(userId: string): Promise<{ ok: boolean; failed: string[] }> {
  const owner = `user:${userId}`;
  const failed: string[] = [];
  const client = supabase();
  if (client) {
    const steps: [string, string, string][] = [
      ["cc_counselling_sessions", "user_id", userId],
      ["cc_report_reviews", "user_id", userId],
      ["cc_feedback", "user_id", userId],
      ["cc_activity_logs", "user_id", userId],
      ["cc_memories", "owner_id", owner],
      ["cc_automations", "owner_id", owner],
      ["cc_password_resets", "user_id", userId],
      ["cc_error_logs", "user_id", userId],
      ["cc_users", "id", userId],
    ];
    for (const [table, col, val] of steps) {
      const { error } = await client.from(table).delete().eq(col, val);
      if (error && !isMissingTable(error)) failed.push(table);
    }
  }
  await mutateDb((db) => {
    delete db.users[userId];
    db.memories = db.memories.filter((x) => x.ownerId !== owner);
    db.automations = db.automations.filter((x) => x.ownerId !== owner);
    db.feedback = db.feedback.filter((x) => x.userId !== userId);
    db.resets = db.resets.filter((x) => x.userId !== userId);
    db.errors = db.errors.filter((x) => x.userId !== userId);
    for (const [id, r] of Object.entries(db.reviews)) if (r.userId === userId) delete db.reviews[id];
    delete db.snapshots[owner];
  });
  return { ok: failed.length === 0, failed };
}

/* ----------------------------- Error tracking ----------------------------- */

export interface ErrorLog {
  id: string;
  at: string;
  source: "client" | "server";
  fingerprint: string;
  message: string;
  stack?: string;
  path?: string;
  userId?: string;
  userAgent?: string;
  release?: string;
}

export async function addErrorLog(e: ErrorLog): Promise<void> {
  const client = supabase();
  if (client) {
    const { error } = await client.from("cc_error_logs").insert({
      id: e.id, at: e.at, source: e.source, fingerprint: e.fingerprint, message: e.message, stack: e.stack ?? null,
      path: e.path ?? null, user_id: e.userId ?? null, user_agent: e.userAgent ?? null, release: e.release ?? null,
    });
    if (!error) return;
    if (!isMissingTable(error)) console.error("[store] error log insert failed:", error.message);
  }
  await mutateDb((db) => {
    db.errors = [...db.errors, e].slice(-1000);
  }).catch(() => undefined);
}

export async function listErrorLogs(limit = 300): Promise<ErrorLog[]> {
  const client = supabase();
  if (client) {
    const { data, error } = await client.from("cc_error_logs").select("*").order("at", { ascending: false }).limit(limit);
    if (!error && data) {
      return data.map((d) => ({
        id: d.id, at: d.at, source: d.source, fingerprint: d.fingerprint, message: d.message, stack: d.stack ?? undefined,
        path: d.path ?? undefined, userId: d.user_id ?? undefined, userAgent: d.user_agent ?? undefined, release: d.release ?? undefined,
      }));
    }
  }
  return (await readDb()).errors.slice(-limit).reverse();
}
