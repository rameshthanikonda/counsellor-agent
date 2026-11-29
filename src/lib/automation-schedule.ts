import { z } from "zod";

/**
 * Follow-ups schedules. Times are in the learner's local time; `tzOffset` is the browser's
 * Date#getTimezoneOffset() (minutes, UTC − local; India = −330) captured when the automation is created.
 */
export const ScheduleSchema = z
  .object({
    freq: z.enum(["daily", "weekly", "monthly", "once"]),
    hour: z.number().int().min(0).max(23),
    minute: z.number().int().min(0).max(59).default(0),
    weekday: z.number().int().min(0).max(6).optional(), // 0 = Sunday
    day: z.number().int().min(1).max(28).optional(), // day of month
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), // for "once"
    tzOffset: z.number().int().min(-840).max(840).default(0),
  })
  .refine((s) => s.freq !== "weekly" || s.weekday !== undefined, { message: "weekly needs weekday" })
  .refine((s) => s.freq !== "monthly" || s.day !== undefined, { message: "monthly needs day" })
  .refine((s) => s.freq !== "once" || s.date !== undefined, { message: "once needs date" });

export type Schedule = z.infer<typeof ScheduleSchema>;

export interface AutomationResult {
  at: string;
  ok: boolean;
  text: string;
  ms: number;
  tools: string[];
}

export interface Automation {
  id: string;
  ownerId: string;
  title: string;
  prompt: string;
  schedule: Schedule;
  enabled: boolean;
  source: "template" | "custom" | "agent";
  templateId?: string;
  createdAt: string;
  nextRunAt: string | null;
  lastRunAt?: string;
  runCount: number;
  history: AutomationResult[];
}

export interface AutomationTemplate {
  id: string;
  title: string;
  desc: string;
  icon: string;
  prompt: string;
  schedule: Omit<Schedule, "tzOffset">;
  /** Only suggested when this part of the learner's journey exists. */
  requires?: "plan" | "shortlist" | "profile" | "exam";
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MIN = 60_000;

/** Next run strictly after `after`, as an ISO string (UTC), or null when a one-off has passed. */
export function nextRunAt(s: Schedule, after: Date = new Date()): string | null {
  const off = s.tzOffset * MIN;
  // Work in "local wall-clock" by shifting, then read UTC fields.
  const local = new Date(after.getTime() - off);
  const at = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d, s.hour, s.minute));
  let c: Date;
  if (s.freq === "once") {
    const [y, m, d] = s.date!.split("-").map(Number);
    c = at(y, m - 1, d);
    return c.getTime() > local.getTime() ? new Date(c.getTime() + off).toISOString() : null;
  }
  const y = local.getUTCFullYear();
  const mo = local.getUTCMonth();
  const d = local.getUTCDate();
  if (s.freq === "daily") {
    c = at(y, mo, d);
    if (c <= local) c = at(y, mo, d + 1);
  } else if (s.freq === "weekly") {
    c = at(y, mo, d);
    let guard = 0;
    while ((c.getUTCDay() !== s.weekday || c <= local) && guard++ < 8) c = at(c.getUTCFullYear(), c.getUTCMonth(), c.getUTCDate() + 1);
  } else {
    c = at(y, mo, s.day!);
    if (c <= local) c = at(y, mo + 1, s.day!);
  }
  return new Date(c.getTime() + off).toISOString();
}

const two = (n: number) => String(n).padStart(2, "0");
function clock(h: number, m: number) {
  const ap = h >= 12 ? "PM" : "AM";
  const hh = h % 12 || 12;
  return `${hh}:${two(m)} ${ap}`;
}
function ordinal(n: number) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

/** "Every Sunday at 6:00 PM" */
export function describeSchedule(s: Pick<Schedule, "freq" | "hour" | "minute" | "weekday" | "day" | "date">): string {
  const t = clock(s.hour, s.minute ?? 0);
  if (s.freq === "daily") return `Every day at ${t}`;
  if (s.freq === "weekly") return `Every ${WEEKDAYS[s.weekday ?? 0]} at ${t}`;
  if (s.freq === "monthly") return `Monthly on the ${ordinal(s.day ?? 1)} at ${t}`;
  const d = s.date ? new Date(`${s.date}T00:00:00`) : null;
  return `Once on ${d ? d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : s.date} at ${t}`;
}

/** "in 3 days", "in 4 hours", "tomorrow" — relative label for the next run. */
export function relativeTime(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "—";
  const diff = new Date(iso).getTime() - now;
  const abs = Math.abs(diff);
  const fmt = (n: number, u: string) => `${n} ${u}${n === 1 ? "" : "s"}`;
  const v =
    abs < 60 * MIN ? fmt(Math.max(1, Math.round(abs / MIN)), "minute") : abs < 24 * 60 * MIN ? fmt(Math.round(abs / (60 * MIN)), "hour") : fmt(Math.round(abs / (24 * 60 * MIN)), "day");
  return diff >= 0 ? `in ${v}` : `${v} ago`;
}
