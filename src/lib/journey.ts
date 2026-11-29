import { ActionMilestone, ChatMessage, LearnerProfile, SessionState } from "./types";

export interface MissingField {
  key: keyof LearnerProfile;
  label: string;
  prompt: string;
}

const PROFILE_FIELDS: MissingField[] = [
  { key: "learnerType", label: "Stage", prompt: "I'm a " },
  { key: "currentEducation", label: "Class / degree", prompt: "I'm currently studying " },
  { key: "gradesOrExperience", label: "Marks / experience", prompt: "My marks are " },
  { key: "budgetInrLakhs", label: "Budget", prompt: "My total budget is about " },
  { key: "preferredLocation", label: "Location", prompt: "I'd prefer to study in " },
  { key: "interests", label: "Interests", prompt: "I'm interested in " },
  { key: "goals", label: "Goal", prompt: "My goal is to " },
];

export function profileCompleteness(p: LearnerProfile) {
  const has = (k: keyof LearnerProfile) => {
    const v = p[k];
    if (k === "currentEducation") return Boolean(p.currentEducation || p.streamOrRole);
    return Array.isArray(v) ? v.length > 0 : v !== undefined && v !== "";
  };
  const missing = PROFILE_FIELDS.filter((f) => !has(f.key));
  return { pct: Math.round(((PROFILE_FIELDS.length - missing.length) / PROFILE_FIELDS.length) * 100), missing };
}

export interface Stage {
  id: string;
  label: string;
  detail: string;
  done: boolean;
}

export function stages(s: SessionState): Stage[] {
  const pc = profileCompleteness(s.profile);
  const sc = s.psychometricScores;
  const review = s.report?.reviewStatus;
  return [
    { id: "learner", label: "Learner", detail: `${pc.pct}% profile`, done: pc.pct >= 40 },
    { id: "assess", label: "Assess", detail: sc?.assessmentCompleted ? sc.topHollandCode : "Not taken", done: Boolean(sc?.assessmentCompleted) },
    { id: "interpret", label: "Interpret", detail: sc?.assessmentCompleted ? "Results explained" : "After assessment", done: Boolean(sc?.assessmentCompleted) },
    { id: "compare", label: "Compare", detail: s.shortlistedOptions?.length ? `${s.shortlistedOptions.length} options` : "No shortlist", done: Boolean(s.shortlistedOptions?.length) },
    { id: "plan", label: "Plan", detail: s.actionPlan?.length ? "12-month plan" : "Not built", done: Boolean(s.actionPlan?.length) },
    {
      id: "review",
      label: "Counsellor",
      detail: review === "APPROVED" ? "Approved" : review === "PENDING_REVIEW" ? "In review" : review === "CHANGES_REQUESTED" ? "Changes asked" : s.report ? "Draft ready" : "No report",
      done: review === "APPROVED",
    },
  ];
}

export interface PlanPosition {
  current?: ActionMilestone;
  index: number;
  daysLeftInQuarter?: number;
  taskPct: number;
  overallPct: number;
}

export function planPosition(plan?: ActionMilestone[], today = new Date()): PlanPosition {
  if (!plan?.length) return { index: -1, taskPct: 0, overallPct: 0 };
  const t = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  let index = plan.findIndex((m) => m.startDate && m.endDate && m.startDate <= t && t <= m.endDate);
  if (index < 0) index = plan[0].startDate && t < plan[0].startDate ? 0 : plan.length - 1;
  const current = plan[index];
  const end = current?.endDate ? current.endDate.split("-").map(Number) : null;
  const daysLeftInQuarter = end ? Math.max(0, Math.ceil((new Date(end[0], end[1] - 1, end[2], 23, 59).getTime() - today.getTime()) / 86_400_000)) : undefined;
  const total = plan.reduce((n, m) => n + m.tasks.length, 0);
  const done = plan.reduce((n, m) => n + (m.status === "done" ? m.tasks.length : (m.tasksDone?.length || 0)), 0);
  const cur = current ? (current.status === "done" ? 100 : Math.round(((current.tasksDone?.length || 0) / Math.max(1, current.tasks.length)) * 100)) : 0;
  return { current, index, daysLeftInQuarter, taskPct: cur, overallPct: Math.round((done / Math.max(1, total)) * 100) };
}

export interface NextAction {
  title: string;
  why: string;
  prompt: string;
  cta: string;
}

/** Decide the single most valuable next step from the live session. */
export function nextBestAction(s: SessionState): NextAction {
  const pc = profileCompleteness(s.profile);
  if (!s.profile.learnerType || !(s.profile.currentEducation || s.profile.streamOrRole)) {
    return {
      title: "Tell your counsellor where you are today",
      why: "Your class/degree and stream decide which courses you are even eligible for.",
      prompt: "Let me share my background: ",
      cta: "Share background",
    };
  }
  if (!s.psychometricScores?.assessmentCompleted) {
    return {
      title: "Take the 10-minute career assessment",
      why: "Interest, aptitude and work-style results turn a generic list into a personal ranking.",
      prompt: "/assess",
      cta: "Start assessment",
    };
  }
  if (s.psychometricScores.quality?.tooFast || s.psychometricScores.quality?.lowDifferentiation) {
    return {
      title: "Discuss your assessment reliability",
      why: s.psychometricScores.quality.notes[0] || "Your results need a second look.",
      prompt: "My assessment had a reliability warning. What does it mean and should I retake it?",
      cta: "Ask the counsellor",
    };
  }
  if (!s.shortlistedOptions?.length) {
    return { title: "Get your shortlist", why: "Rank options by fit, eligibility and budget.", prompt: "Shortlist the best options for me.", cta: "Shortlist" };
  }
  if (pc.missing.some((m) => m.key === "budgetInrLakhs")) {
    return {
      title: "Add your budget",
      why: "Without a budget, the counsellor can't flag options that will strain your family's finances.",
      prompt: "My total budget is about ",
      cta: "Add budget",
    };
  }
  if (!s.actionPlan?.length) {
    const top = s.shortlistedOptions[0];
    return { title: `Build your 12-month plan for ${top.title}`, why: "Turn the decision into dated milestones.", prompt: `/roadmap ${top.title}`, cta: "Build plan" };
  }
  if (!s.report) {
    return { title: "Generate your counselling report", why: "A reviewable record of your profile, options and plan.", prompt: "/report", cta: "Create report" };
  }
  if (s.report.reviewStatus === "DRAFT" || !s.report.reviewStatus) {
    return { title: "Send your report for counsellor review", why: "A human counsellor checks it before it becomes final.", prompt: "", cta: "Open report" };
  }
  const pos = planPosition(s.actionPlan);
  if (pos.current && pos.current.status !== "done") {
    return {
      title: `Focus: ${pos.current.title}`,
      why: `${pos.daysLeftInQuarter ?? "—"} days left in ${pos.current.quarter}. KPI: ${pos.current.kpi}`,
      prompt: `Here's my progress on ${pos.current.quarter}: `,
      cta: "Log progress",
    };
  }
  return { title: "Plan your next quarter", why: "Review progress and adjust the plan.", prompt: "Let's do my quarterly review.", cta: "Review" };
}

export function toolUsage(messages: ChatMessage[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of messages) for (const t of m.toolUsed || []) out[t] = (out[t] || 0) + 1;
  return out;
}
