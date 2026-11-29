import type { SessionState } from "./types";
import { localYmd } from "./matching-engine";
import type { Automation } from "./automation-schedule";

export type NoticeKind = "exam" | "deadline" | "review" | "report" | "nudge" | "automation";

export interface Notice {
  /** Stable id: a notice re-appears as unread only when its underlying fact changes. */
  id: string;
  kind: NoticeKind;
  title: string;
  body: string;
  /** Higher sorts first; ≥ 80 is shown as urgent. */
  priority: number;
  /** Message sent to the counsellor when the learner taps the action. */
  action?: { label: string; prompt: string; /** Put the prompt in the composer for the learner to finish instead of sending it. */ fill?: boolean };
  /** Opens a panel instead of sending a message. */
  open?: "journey" | "report" | "followups";
}

const DAY = 86_400_000;

function parseDate(d: string): Date | null {
  const m = d.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?$/);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3] || 1));
}

const fmtMonth = (d: Date) => d.toLocaleDateString(undefined, { month: "long", year: "numeric" });

/**
 * Derive the learner's notifications from their live session state.
 * Nothing here is canned: every notice comes from their plan, exam dates, report or profile.
 */
export function deriveNotices(state: SessionState, now = new Date(), automations: Automation[] = []): Notice[] {
  const out: Notice[] = [];
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const name = state.profile.name ? `${state.profile.name}, ` : "";

  // 1. Exam and application windows from the personalised plan.
  for (const k of state.planMeta?.keyDates || []) {
    if (k.kind !== "exam" && k.kind !== "application") continue;
    const d = parseDate(k.date);
    if (!d) continue;
    const days = Math.round((d.getTime() - today.getTime()) / DAY);
    if (days < 0 || days > (k.kind === "exam" ? 200 : 75)) continue;
    const bucket = days <= 7 ? "7" : days <= 30 ? "30" : days <= 90 ? "90" : "200";
    out.push({
      id: `${k.kind}:${k.label}:${k.date}:${bucket}`,
      kind: k.kind === "exam" ? "exam" : "deadline",
      title: k.kind === "exam" ? `${k.label} in ${days} day${days === 1 ? "" : "s"}` : `${k.label} closes in ${days} day${days === 1 ? "" : "s"}`,
      body:
        k.kind === "exam"
          ? `Typical window: ${fmtMonth(d)}. Confirm the exact date on the official site.`
          : `Application window around ${fmtMonth(d)}. Keep documents ready.`,
      priority: days <= 30 ? 90 : days <= 90 ? 70 : 50,
      action: { label: "Revision plan", prompt: `Give me a focused revision plan for the ${days} days left before ${k.label}, based on my profile and weak areas.` },
    });
  }

  // 2. Current quarter: tasks left and the quarterly review.
  const plan = state.actionPlan || [];
  const nowYmd = localYmd(today);
  const current = plan.find((m) => m.startDate && m.endDate && m.startDate <= nowYmd && nowYmd <= m.endDate);
  if (current?.endDate) {
    const left = current.tasks.length - (current.tasksDone?.length || 0);
    const end = parseDate(current.endDate);
    const days = end ? Math.round((end.getTime() - today.getTime()) / DAY) : 999;
    if (left > 0 && days <= 30) {
      out.push({
        id: `quarter:${current.quarter}:${current.endDate}:${left}`,
        kind: "review",
        title: `${current.quarter} ends in ${days} day${days === 1 ? "" : "s"}`,
        body: `${left} of ${current.tasks.length} tasks left in "${current.title}". Time for your quarterly review.`,
        priority: 85,
        action: { label: "Start review", prompt: `Run my ${current.quarter} quarterly progress review: I have ${left} tasks left in "${current.title}".` },
      });
    } else if (left === 0 && current.tasks.length > 0) {
      out.push({
        id: `quarter-done:${current.quarter}:${current.endDate}`,
        kind: "review",
        title: `${current.quarter} complete`,
        body: `${name}you've finished every task in "${current.title}". Record the review to unlock next quarter's focus.`,
        priority: 60,
        action: { label: "Record review", prompt: `I've completed all ${current.quarter} tasks. Record my quarterly review and tell me what to focus on next.` },
      });
    }
  }

  // 3. Counsellor review of the report.
  const r = state.report;
  if (r) {
    const status = r.reviewStatus || "DRAFT";
    const map = {
      DRAFT: { t: "Report ready to send", b: "Your counselling report is a draft. Send it for counsellor review to make it final.", p: 65 },
      PENDING_REVIEW: { t: "Report with your counsellor", b: "A human counsellor is reviewing your report. You'll be notified here when they decide.", p: 40 },
      APPROVED: { t: "Report approved", b: "Your counsellor approved the report. Download the final PDF from the chat.", p: 95 },
      CHANGES_REQUESTED: { t: "Counsellor asked for changes", b: "Your counsellor left notes on the report. Open it to see what to update.", p: 95 },
    } as const;
    const m = map[status];
    out.push({ id: `report:${r.reportId}:${status}`, kind: "report", title: m.t, body: m.b, priority: m.p, open: "report" });
  }

  // 4. Next-step nudges from what is still missing.
  const p = state.profile;
  if (!state.psychometricScores && (p.currentEducation || p.interests?.length)) {
    out.push({
      id: "nudge:assessment",
      kind: "nudge",
      title: "Discover your strengths",
      body: "The 8-minute assessment sharpens every recommendation.",
      priority: 45,
      action: { label: "Start", prompt: "/assess" },
    });
  }
  if (state.shortlistedOptions?.length && !plan.length) {
    const top = state.shortlistedOptions[0];
    out.push({
      id: `nudge:plan:${top.id}`,
      kind: "nudge",
      title: "Turn your shortlist into a plan",
      body: `Build a 12-month plan for ${top.title}.`,
      priority: 40,
      action: { label: "Build plan", prompt: `/roadmap ${top.title}` },
    });
  }
  if (p.currentEducation && p.budgetInrLakhs === undefined) {
    out.push({
      id: "nudge:budget",
      kind: "nudge",
      title: "Add your budget",
      body: "Knowing your family budget lets me rule out options that don't fit.",
      priority: 30,
      action: { label: "Add budget", prompt: "My family budget for the full course is ", fill: true },
    });
  }

  // 5. Follow-up results from the last week.
  for (const a of automations) {
    const last = a.history[0];
    if (!last || now.getTime() - new Date(last.at).getTime() > 7 * DAY) continue;
    const firstLine = last.text.replace(/```[\s\S]*?```/g, "").replace(/[#*>_`]/g, "").split(/\n+/).map((l) => l.trim()).find((l) => l.length > 20) || "";
    out.push({
      id: `auto:${a.id}:${last.at}`,
      kind: "automation",
      title: last.ok ? `${a.title} is ready` : `${a.title} didn't run`,
      body: last.ok ? (firstLine.length > 140 ? `${firstLine.slice(0, 137)}…` : firstLine) : last.text,
      priority: last.ok ? 75 : 35,
      open: "followups",
    });
  }

  return out.sort((a, b) => b.priority - a.priority);
}
