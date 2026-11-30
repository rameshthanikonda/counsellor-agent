import "server-only";
import crypto from "crypto";
import { FunctionDeclaration, GoogleGenAI, Type } from "@google/genai";
import { z } from "zod";
import { generateWithFallback } from "../llm";
import { asMatched, build12MonthActionPlan, inferStreams, localYmd, matchOptions } from "../../matching-engine";
import { getCatalog, getExams } from "../repository";
import { resolveOption, searchCatalog } from "../knowledge";
import { examKeyDates, runCareerSkill } from "../skills";
import { addMemory } from "../store";
import { BrowseError, focusText, readPage, sourceRank } from "../browser";
import { AutomationError, createAutomation } from "../automations";
import { describeSchedule } from "../../automation-schedule";
import {
  ActionMilestone,
  ComparisonData,
  CounsellingReport,
  CourseOrCareerOption,
  KeyDate,
  LearnerProfile,
  MatchedOption,
  PlanMeta,
  QuarterlyReview,
  SessionState,
  WebSource,
  OpenLink,
  AutomationCard,
  DocumentFacts,
  UiAction,
} from "../../types";

export type PluginKey = "webSearch" | "docAnalyzer" | "careerSkills" | "roadmapVisualizer" | "memory";

/** UI artefacts produced by tools during one agent turn. */
export interface TurnArtifacts {
  toolsUsed: string[];
  showPsychometricWidget: boolean;
  shortlistedPreview?: MatchedOption[];
  comparisonData?: ComparisonData;
  actionPlanData?: ActionMilestone[];
  planMeta?: PlanMeta;
  reportData?: CounsellingReport;
  memoriesSaved?: string[];
  sources?: WebSource[];
  openLinks?: OpenLink[];
  automationCard?: AutomationCard;
  documentFacts?: DocumentFacts[];
  /** Actions the learner's app performs on screen (open a panel, theme, new chat, open a website…). */
  uiActions?: UiAction[];
}

export const newArtifacts = (): TurnArtifacts => ({ toolsUsed: [], showPsychometricWidget: false });

export interface ToolContext {
  state: SessionState;
  artifacts: TurnArtifacts;
  ai?: GoogleGenAI;
  deadline?: number;
  ownerId: string;
  memoryEnabled: boolean;
  /** The panel the learner has open (text + controls), for explaining and filling it. */
  screen?: { panel: string; text: string; controls: { id: string; label: string; type: string; value: string; options?: string[] }[] };
  /** Learner's timezone offset (minutes, Date#getTimezoneOffset) for scheduling. */
  tzOffset?: number;
  /** Report a sub-step live (e.g. each page read during research). */
  progress?: (label: string, ok?: boolean, ms?: number) => void;
}

const domainOf = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return u;
  }
};
function addSource(ctx: ToolContext, s: Omit<WebSource, "domain">) {
  const list = (ctx.artifacts.sources ||= []);
  if (list.some((x) => x.url === s.url)) return;
  list.push({ ...s, domain: domainOf(s.url) });
}

interface ToolDef<S extends z.ZodType> {
  name: string;
  description: string;
  schema: S;
  plugin?: PluginKey;
  /** Human-readable activity line shown live in the UI. */
  label: (args: z.infer<S>) => string;
  run: (args: z.infer<S>, ctx: ToolContext) => Promise<Record<string, unknown>>;
}

const def = <S extends z.ZodType>(d: ToolDef<S>) => d as unknown as ToolDef<z.ZodType>;

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
/* ------------------------------------------------------------------ */

const brief = (o: CourseOrCareerOption | MatchedOption) => ({
  id: o.id,
  title: o.title,
  category: o.category,
  domain: o.domain,
  duration: o.duration,
  fees: o.feesDisplay,
  eligibility: o.eligibility,
  entranceExams: o.entranceExams,
  typicalOutcomes: o.medianOutcomeSalaryLpa,
  growthOutlook: o.growthOutlook,
  keySkills: o.keySkills,
  whereToStudy: o.providerOrPath,
  ...("matchScore" in o ? { matchScore: o.matchScore, matchReasons: o.matchReasons, affordability: o.affordabilityStatus, eligibilityStatus: o.eligibilityStatus } : {}),
});

async function resolveTarget(state: SessionState, query?: string): Promise<MatchedOption | undefined> {
  const q = (query || "").trim();
  if (q) {
    const inShortlist = state.shortlistedOptions?.find((o) => o.id === q || o.title.toLowerCase().includes(q.toLowerCase()));
    if (inShortlist) return inShortlist;
    const found = await resolveOption(q);
    if (found) return asMatched(found, state.profile);
  }
  return state.shortlistedOptions?.[0];
}

const rankingInputs = (p: LearnerProfile) => [p.learnerType, p.currentEducation, p.streamOrRole, p.budgetInrLakhs, p.interests, p.goals];

function mergeProfile(current: LearnerProfile, args: Partial<LearnerProfile>): LearnerProfile {
  const next: LearnerProfile = { ...current };
  for (const k of ["name", "currentEducation", "streamOrRole", "gradesOrExperience", "preferredLocation", "preferredMode", "constraints", "goals"] as const) {
    const v = args[k];
    if (typeof v === "string" && v.trim()) next[k] = v.trim().slice(0, 200);
  }
  if (args.learnerType) next.learnerType = args.learnerType;
  if (typeof args.budgetInrLakhs === "number") next.budgetInrLakhs = Math.round(args.budgetInrLakhs * 10) / 10;
  if (args.interests?.length) next.interests = Array.from(new Set([...(current.interests || []), ...args.interests.map((x) => x.trim()).filter(Boolean)])).slice(0, 15);
  return next;
}

const LearnerTypeEnum = z.enum(["UG_STUDENT", "PG_STUDENT", "WORKING_PROFESSIONAL"]);
const Quarter = z.enum(["Q1", "Q2", "Q3", "Q4"]);

const MilestoneInput = z.object({
  quarter: Quarter,
  title: z.string().max(120),
  focus: z.string().max(240),
  tasks: z.array(z.string().max(260)).min(2).max(6),
  kpi: z.string().max(240),
  risk: z.string().max(260).optional(),
});

/* ------------------------------------------------------------------ */
/* 12-month plan intelligence                                           */
/* ------------------------------------------------------------------ */

const WEAK_APTITUDE = 50;

async function draftMilestones(ctx: ToolContext, target?: MatchedOption) {
  if (!ctx.ai) return null;
  const { state } = ctx;
  const skeleton = build12MonthActionPlan(state.profile, target);
  const sc = state.psychometricScores?.assessmentCompleted ? state.psychometricScores : undefined;
  const [sy, sm] = (skeleton[0].startDate || "").split("-").map(Number);
  const exams = target ? await examKeyDates(target.entranceExams, sy && sm ? new Date(sy, sm - 1, 1) : new Date()) : [];
  const facts = {
    learner: state.profile,
    assessment: sc ? { hollandCode: sc.topHollandCode, aptitude: sc.aptitude, personality: sc.personality, notes: sc.quality?.notes } : "not taken",
    target: target ? { title: target.title, exams: target.entranceExams, eligibility: target.eligibility, fees: target.feesDisplay, skills: target.keySkills, budgetFit: target.affordabilityStatus } : "not chosen",
    quarters: skeleton.map((m) => ({ quarter: m.quarter, window: m.timeframe })),
    typicalExamMonths: exams.map((e) => `${e.label} ${e.date}`),
  };
  try {
    const { response } = await generateWithFallback(
      ctx.ai,
      `You are an expert Indian career counsellor. Write a 12-month plan for THIS learner only, using their facts and placing tasks around the real exam months. Each quarter: a sharp title (max 6 words, no quarter prefix), a one-line focus, 3-5 concrete tasks with numbers, one measurable KPI, and the main risk with how to handle it.\n\n${JSON.stringify(facts)}`,
      {
        temperature: 0.4,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            rationale: { type: Type.STRING },
            weeklyHours: { type: Type.NUMBER },
            milestones: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  quarter: { type: Type.STRING, enum: ["Q1", "Q2", "Q3", "Q4"] },
                  title: { type: Type.STRING },
                  focus: { type: Type.STRING },
                  tasks: { type: Type.ARRAY, items: { type: Type.STRING } },
                  kpi: { type: Type.STRING },
                  risk: { type: Type.STRING },
                },
                required: ["quarter", "title", "focus", "tasks", "kpi", "risk"],
              },
            },
          },
          required: ["rationale", "weeklyHours", "milestones"],
        },
      },
      { timeoutMs: 25_000, deadline: ctx.deadline }
    );
    const parsed = z.object({ rationale: z.string(), weeklyHours: z.number(), milestones: z.array(MilestoneInput) }).safeParse(JSON.parse(response.text || "{}"));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

async function buildPersonalisedPlan(
  state: SessionState,
  target: MatchedOption | undefined,
  input: { milestones?: z.infer<typeof MilestoneInput>[]; weeklyHours?: number; rationale?: string }
) {
  const base = build12MonthActionPlan(state.profile, target);
  let personalised = false;
  const plan: ActionMilestone[] = base.map((m) => {
    const g = input.milestones?.find((x) => x.quarter === m.quarter);
    if (!g) return { ...m };
    personalised = true;
    return { ...m, title: g.title.replace(/^\s*Q[1-4]\s*[:\-–—]\s*/i, ""), focus: g.focus, tasks: g.tasks, kpi: g.kpi, risk: g.risk };
  });
  const sc = state.psychometricScores?.assessmentCompleted ? state.psychometricScores : undefined;
  if (sc) {
    const weak = (["Quantitative", "Verbal", "Analytical", "SpatialTechnical"] as const).filter((k) => sc.aptitude[k] < WEAK_APTITUDE);
    if (weak.length && plan[0].tasks.length < 6) {
      plan[0].tasks.push(`Strengthen ${weak.map((k) => (k === "SpatialTechnical" ? "spatial reasoning" : k.toLowerCase())).join(" and ")} (flagged by your assessment): three 30-minute timed practice sets per week`);
    }
    if (sc.quality?.lowDifferentiation && plan[0].tasks.length < 6) {
      plan[0].tasks.push("Your interests scored evenly: try two fields through a short course, workshop or internship before committing");
    }
  }
  if (target && (target.affordabilityStatus === "Stretch" || target.affordabilityStatus === "Above Budget") && plan[1].tasks.length < 6) {
    plan[1].tasks.push("Apply for at least three scholarships and compare two education-loan offers (see /scholarships)");
  }
  const [sy, sm] = (base[0].startDate || "").split("-").map(Number);
  const start = sy && sm ? new Date(sy, sm - 1, 1) : new Date();
  const keyDates: KeyDate[] = [
    ...(target ? await examKeyDates(target.entranceExams, start) : []),
    ...base.map((m) => ({ date: (m.endDate || "").slice(0, 7), label: `${m.quarter} review with counsellor`, kind: "review" as const })),
  ].filter((d) => d.date);
  const defaultHours = state.profile.learnerType === "WORKING_PROFESSIONAL" ? 7 : state.profile.learnerType === "PG_STUDENT" ? 12 : 14;
  const meta: PlanMeta = {
    target: target?.title,
    weeklyHours: input.weeklyHours && input.weeklyHours > 0 && input.weeklyHours <= 70 ? Math.round(input.weeklyHours) : defaultHours,
    rationale: input.rationale?.slice(0, 300),
    keyDates,
    personalised,
  };
  return { plan, meta };
}

export async function makeReport(state: SessionState, counsellorSummary: string, target?: MatchedOption): Promise<CounsellingReport> {
  const catalog = await getCatalog();
  const scores = state.psychometricScores?.assessmentCompleted ? state.psychometricScores : undefined;
  return {
    reportId: `CC-${localYmd(new Date()).replace(/-/g, "")}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
    generatedAt: new Date().toISOString(),
    learnerProfile: state.profile,
    psychometricScores: scores,
    shortlistedOptions: state.shortlistedOptions || [],
    actionPlan: state.actionPlan || [],
    targetOptionTitle: target?.title || state.planTargetTitle,
    counsellorSummary,
    guardrails: [
      "No promise of admission, placement, salary or exam results is made or implied. Figures are indicative historical ranges.",
      scores
        ? `Assessment: ${scores.instrument?.name || "assessment"} — ${scores.instrument?.licence || "indicative guidance only"}`
        : "No psychometric assessment was completed; recommendations are based on the learner's stated profile only.",
      `Course data: catalogue version ${catalog.version} (reviewed ${catalog.reviewedAt}); verify fees, eligibility and dates on official websites.`,
      "Learner data is confidential and used only for this counselling engagement.",
    ],
    humanCheckpointStatus: "Draft — must be reviewed and approved by a human counsellor before it is final.",
    reviewStatus: "DRAFT",
  };
}

/* ------------------------------------------------------------------ */
/* Registry                                                             */
/* ------------------------------------------------------------------ */

export const TOOLS: ToolDef<z.ZodType>[] = [
  def({
    name: "update_learner_profile",
    description:
      "Save facts the learner explicitly stated (never guesses). Include only new or changed fields. learnerType: UG_STUDENT = school student choosing an undergraduate course; PG_STUDENT = undergraduate/graduate choosing postgraduate study or a first job; WORKING_PROFESSIONAL = employed person.",
    schema: z.object({
      name: z.string().max(80).optional(),
      learnerType: LearnerTypeEnum.optional(),
      currentEducation: z.string().max(200).optional().describe("e.g. 'Class 12 (PCM)', 'B.Com 2nd year'"),
      streamOrRole: z.string().max(200).optional(),
      gradesOrExperience: z.string().max(200).optional(),
      budgetInrLakhs: z.number().min(0).max(1000).optional(),
      preferredLocation: z.string().max(120).optional(),
      preferredMode: z.string().max(60).optional(),
      interests: z.array(z.string().max(60)).max(10).optional(),
      constraints: z.string().max(300).optional(),
      goals: z.string().max(300).optional(),
    }),
    label: () => "Updating your profile",
    run: async (args, ctx) => {
      const { state, artifacts } = ctx;
      const before = JSON.stringify(rankingInputs(state.profile));
      state.profile = mergeProfile(state.profile, args);
      if (state.stage === "LEARNER" && state.profile.learnerType) state.stage = "ASSESS";
      let refreshed: string[] | undefined;
      if (state.shortlistedOptions?.length && JSON.stringify(rankingInputs(state.profile)) !== before) {
        state.shortlistedOptions = matchOptions((await getCatalog()).options, state.profile, state.psychometricScores, state.shortlistedOptions.length).options;
        artifacts.shortlistedPreview = state.shortlistedOptions;
        refreshed = state.shortlistedOptions.map((o) => o.title);
      }
      return { status: "saved", profile: state.profile, inferredStreams: inferStreams(state.profile) || "unknown", ...(refreshed ? { shortlistRefreshed: refreshed } : {}) };
    },
  }),
  def({
    name: "save_memory",
    description:
      "Remember a durable fact about the learner for future conversations (goals, constraints, preferences, decisions such as 'decided against MBBS because of budget'). Do not save trivia or anything the learner asked you not to remember.",
    schema: z.object({ text: z.string().min(5).max(240), kind: z.enum(["fact", "preference", "goal", "decision"]) }),
    plugin: "memory",
    label: () => "Saving to memory",
    run: async (args, ctx) => {
      if (!ctx.memoryEnabled) return { status: "memory_disabled", note: "The learner has turned memory off. Do not mention saving." };
      await addMemory({ id: crypto.randomUUID(), ownerId: ctx.ownerId, text: args.text.trim(), kind: args.kind, createdAt: new Date().toISOString() });
      ctx.artifacts.memoriesSaved = [...(ctx.artifacts.memoriesSaved || []), args.text.trim()];
      return { status: "saved" };
    },
  }),
  def({
    name: "start_psychometric_assessment",
    description: "Show the in-chat assessment (interests, objective aptitude, creative style, Big-Five personality). Never ask the questions in text and never invent scores.",
    schema: z.object({ reason: z.string().max(200).optional() }),
    label: () => "Opening the assessment",
    run: async (_args, ctx) => {
      ctx.artifacts.showPsychometricWidget = true;
      ctx.state.stage = "ASSESS";
      return { status: "assessment_card_displayed", previouslyCompleted: Boolean(ctx.state.psychometricScores?.assessmentCompleted) };
    },
  }),
  def({
    name: "get_assessment_results",
    description: "Return the learner's stored assessment results, or that it has not been completed.",
    schema: z.object({}),
    label: () => "Reading your assessment results",
    run: async (_args, ctx) => {
      const s = ctx.state.psychometricScores;
      return s?.assessmentCompleted ? { status: "completed", ...s } : { status: "not_completed", note: "Offer the assessment; do not estimate scores." };
    },
  }),
  def({
    name: "search_course_database",
    description: "Semantic search over the course & career catalogue (fees, eligibility, exams, duration, outcomes). Use for factual questions about courses/roles or to explore a domain.",
    schema: z.object({
      query: z.string().max(200).describe("Course, role or need in natural language, e.g. 'healthcare without NEET'"),
      category: z.enum(["UG", "PG", "CAREER"]).optional(),
      maxFeesLakhs: z.number().min(0).optional(),
    }),
    label: (a) => `Searching the catalogue for “${a.query}”`,
    run: async (args) => {
      const catalog = await getCatalog();
      let hits = await searchCatalog(args.query, 12);
      if (args.category) hits = hits.filter((h) => h.option.category === args.category);
      if (typeof args.maxFeesLakhs === "number") hits = hits.filter((h) => h.option.feesInrLakhs <= args.maxFeesLakhs!);
      return {
        status: hits.length ? "ok" : "no_match",
        retrieval: hits[0]?.mode || "none",
        catalogueVersion: catalog.version,
        results: hits.slice(0, 6).map((h) => ({ ...brief(h.option), relevance: Math.round(h.score * 100) / 100 })),
        note: hits.length ? "Figures are indicative ranges." : "Nothing matches; say so and consider search_web_evidence.",
      };
    },
  }),
  def({
    name: "match_and_shortlist_options",
    description: "Rank and shortlist best-fit courses or roles using profile, stream eligibility, budget and assessment results. Returns missing inputs — ask for them rather than guessing.",
    schema: z.object({ limit: z.number().int().min(3).max(6).optional() }),
    label: () => "Ranking options for you",
    run: async (args, ctx) => {
      const res = matchOptions((await getCatalog()).options, ctx.state.profile, ctx.state.psychometricScores, args.limit ?? 4);
      ctx.state.shortlistedOptions = res.options;
      ctx.state.stage = "COMPARE";
      ctx.artifacts.shortlistedPreview = res.options;
      return {
        status: "shortlisted",
        basis: res.basis,
        missingInputs: res.missingInputs,
        optionsExcludedAsNotEligible: res.excludedNotEligible,
        shortlist: res.options.map(brief),
        note: res.basis === "profile-only" ? "Ranking used stated interests only (no assessment). Say so and offer the assessment." : "Ranking combined assessment results with the profile.",
      };
    },
  }),
  def({
    name: "compare_options",
    description: "Side-by-side comparison of 2–4 courses or roles on fees, eligibility, exams, duration, outcomes, with an ROI/loan calculator shown to the learner.",
    schema: z.object({ options: z.array(z.string().max(120)).min(2).max(4) }),
    label: (a) => `Comparing ${a.options.slice(0, 3).join(" vs ")}`,
    run: async (args, ctx) => {
      const resolved: MatchedOption[] = [];
      const notFound: string[] = [];
      for (const n of args.options) {
        const t = await resolveTarget(ctx.state, n);
        if (t && !resolved.some((r) => r.id === t.id)) resolved.push(t);
        else if (!t) notFound.push(n);
      }
      if (resolved.length < 2) return { status: "insufficient_options", resolved: resolved.map((r) => r.title), notFound };
      ctx.artifacts.comparisonData = { options: resolved, criteria: ["Fees", "Duration", "Eligibility", "Entrance exams", "Typical outcomes", "Growth outlook"] };
      return { status: "comparison_displayed", options: resolved.map(brief), notFound };
    },
  }),
  def({
    name: "build_12_month_plan",
    description:
      "Build and display the learner's personalised 12-month career path map. The server adds real dates, exam windows, reviews and workload. Supply `milestones` written for THIS learner (their marks, weak areas, budget, city, deadlines): four quarters with a sharp title, focus, 3-5 concrete numeric tasks, a KPI and the main risk.",
    schema: z.object({
      targetCourseOrRole: z.string().max(120).optional(),
      weeklyHours: z.number().min(1).max(70).optional(),
      rationale: z.string().max(300).optional(),
      milestones: z.array(MilestoneInput).max(4).optional(),
    }),
    plugin: "roadmapVisualizer",
    label: (a) => `Building your 12-month plan${a.targetCourseOrRole ? ` for ${a.targetCourseOrRole}` : ""}`,
    run: async (args, ctx) => {
      const target = await resolveTarget(ctx.state, args.targetCourseOrRole);
      let input: { milestones?: z.infer<typeof MilestoneInput>[]; weeklyHours?: number; rationale?: string } = args;
      if ((args.milestones?.length || 0) < 4) {
        const drafted = await draftMilestones(ctx, target);
        if (drafted) input = { ...args, ...drafted };
      }
      const { plan, meta } = await buildPersonalisedPlan(ctx.state, target, input);
      Object.assign(ctx.state, { actionPlan: plan, planTargetTitle: target?.title, planMeta: meta, stage: "PLAN" });
      ctx.artifacts.actionPlanData = plan;
      ctx.artifacts.planMeta = meta;
      return {
        status: "plan_displayed",
        target: target?.title || "not yet chosen",
        personalised: meta.personalised,
        weeklyHours: meta.weeklyHours,
        keyDates: meta.keyDates,
        plan: plan.map((m) => ({ quarter: m.quarter, timeframe: m.timeframe, title: m.title, kpi: m.kpi })),
        note: "The interactive roadmap is displayed. Explain the logic of the sequence and the first two weeks of action; do not repeat every task.",
      };
    },
  }),
  def({
    name: "record_progress_review",
    description: "Record a quarterly progress review: update milestone statuses from what the learner reports, summarise progress and schedule the next review in 3 months.",
    schema: z.object({
      quarter: Quarter,
      updates: z.array(z.object({ quarter: Quarter, status: z.enum(["not_started", "in_progress", "done", "blocked"]), note: z.string().max(300).optional() })).min(1),
      summary: z.string().max(1000),
    }),
    label: (a) => `Recording your ${a.quarter} review`,
    run: async (args, ctx) => {
      const plan = ctx.state.actionPlan;
      if (!plan?.length) return { status: "no_plan", note: "There is no 12-month plan yet. Offer to build one first." };
      const applied: QuarterlyReview["milestoneUpdates"] = [];
      for (const u of args.updates) {
        const m = plan.find((x) => x.quarter === u.quarter);
        if (!m) continue;
        m.status = u.status;
        if (u.status === "done") m.tasksDone = m.tasks.map((_, i) => i);
        applied.push(u);
      }
      const next = new Date();
      next.setMonth(next.getMonth() + 3);
      const review: QuarterlyReview = { id: crypto.randomUUID(), date: new Date().toISOString(), quarter: args.quarter, milestoneUpdates: applied, summary: args.summary, nextReviewDate: localYmd(next) };
      ctx.state.reviews = [...(ctx.state.reviews || []), review].slice(-12);
      ctx.artifacts.actionPlanData = plan;
      ctx.artifacts.planMeta = ctx.state.planMeta;
      return { status: "review_recorded", review };
    },
  }),
  def({
    name: "generate_counselling_report",
    description: "Generate the counselling report as a DRAFT that a human counsellor must approve. Call when the learner asks for their report/PDF.",
    schema: z.object({ counsellorSummary: z.string().max(2000), targetCourseOrRole: z.string().max(120).optional() }),
    label: () => "Drafting your counselling report",
    run: async (args, ctx) => {
      const { state } = ctx;
      const missing: string[] = [];
      if (!state.profile.learnerType) missing.push("learner type");
      if (!state.profile.currentEducation && !state.profile.streamOrRole) missing.push("current education or role");
      // With real work done (assessment, shortlist or plan) a report is still useful: the human counsellor confirms
      // the missing basics during review. Only an empty session is turned back.
      const hasWork = Boolean(state.psychometricScores?.assessmentCompleted || state.shortlistedOptions?.length || state.actionPlan?.length);
      if (missing.length && !hasWork) return { status: "missing_information", missing };
      const target = await resolveTarget(state, args.targetCourseOrRole || state.planTargetTitle);
      const ranked = matchOptions((await getCatalog()).options, state.profile, state.psychometricScores, 4).options;
      state.shortlistedOptions = target && !ranked.some((o) => o.id === target.id) ? [target, ...ranked.slice(0, 3)] : ranked;
      if (!state.actionPlan?.length || (target && state.planTargetTitle !== target.title)) {
        const { plan, meta } = await buildPersonalisedPlan(state, target, {});
        Object.assign(state, { actionPlan: plan, planMeta: meta, planTargetTitle: target?.title });
      }
      const summary = args.counsellorSummary.trim() || "Summary to be completed by the reviewing counsellor.";
      const report = await makeReport(state, missing.length ? `${summary} (Not yet stated by the learner: ${missing.join(", ")} — please confirm during review.)` : summary, target);
      state.report = report;
      state.stage = "PLAN";
      ctx.artifacts.reportData = report;
      return { status: "draft_report_created", reportId: report.reportId, assessmentIncluded: Boolean(report.psychometricScores), note: "Tell the learner it is a draft and to use 'Send for counsellor review'." };
    },
  }),
  def({
    name: "run_career_skill",
    description: "'scholarship_and_loan_matcher' (funding), 'skill_gap_analyzer' (needs the learner's current skills), 'exam_and_timeline_planner' (entrance exams, typical windows, prep phases).",
    schema: z.object({
      skillName: z.enum(["scholarship_and_loan_matcher", "skill_gap_analyzer", "exam_and_timeline_planner"]),
      targetCourseOrRole: z.string().max(120).optional(),
      currentSkills: z.array(z.string().max(60)).max(20).optional(),
    }),
    plugin: "careerSkills",
    label: (a) => ({ scholarship_and_loan_matcher: "Matching scholarships and loans", skill_gap_analyzer: "Analysing your skill gaps", exam_and_timeline_planner: "Planning entrance exams" })[a.skillName],
    run: async (args, ctx) => runCareerSkill(args.skillName, ctx.state.profile, args, { shortlistTopTitle: ctx.state.planTargetTitle || ctx.state.shortlistedOptions?.[0]?.title }),
  }),
  def({
    name: "browse_page",
    description:
      "Open and read a specific public web page (an official exam, university, scholarship or government page) and return its readable text and links. Use `focus` to pull the passages that matter (e.g. 'eligibility and fees'). Follow a returned link with another browse_page call when the answer is one click deeper.",
    schema: z.object({ url: z.string().url().max(600), focus: z.string().max(200).optional() }),
    plugin: "webSearch",
    label: (a) => `Reading ${domainOf(a.url)}`,
    run: async (args, ctx) => {
      try {
        const page = await readPage(args.url);
        addSource(ctx, { title: page.title || page.domain, url: page.url, kind: "read" });
        const terms = (args.focus || "").toLowerCase().match(/[a-z]{4,}/g) || [];
        const links = page.links
          .map((l) => ({ ...l, s: terms.filter((t) => l.text.toLowerCase().includes(t)).length + (domainOf(l.url) === page.domain ? 0.5 : 0) }))
          .sort((a, b) => b.s - a.s)
          .slice(0, 15)
          .map(({ text, url }) => ({ text, url }));
        return { status: "ok", url: page.url, title: page.title, description: page.description, content: focusText(page.text, args.focus, 6000), links, readAt: page.fetchedAt };
      } catch (err) {
        const msg = err instanceof BrowseError ? err.message : "The page could not be read.";
        ctx.progress?.(`Couldn't open ${domainOf(args.url)}`, false);
        return { status: "unavailable", note: `${msg} Tell the learner and give the official site to check.` };
      }
    },
  }),
  def({
    name: "deep_research",
    description:
      "Multi-step web research for questions that need current, verified facts from several sources (this year's dates, cut-offs, fee notifications, scheme rules, comparing institutes). Searches the web, opens the most authoritative pages (official .gov.in / .ac.in first), reads them and returns findings with the passages and URLs you can cite.",
    schema: z.object({ question: z.string().min(8).max(400), preferSites: z.array(z.string().max(80)).max(4).optional() }),
    plugin: "webSearch",
    label: (a) => `Researching: ${a.question.slice(0, 70)}`,
    run: async (args, ctx) => {
      if (!ctx.ai) return { status: "research_unavailable" };
      const sitesHint = args.preferSites?.length ? ` Prioritise these sites: ${args.preferSites.join(", ")}.` : "";
      let findings = "";
      let candidates: { title: string; url: string }[] = [];
      try {
        const { response } = await generateWithFallback(
          ctx.ai,
          `Search the web for: ${args.question}.${sitesHint} Prefer official sources (NTA, MCC, state counselling authorities, university and government portals). Summarise verified facts with numbers and dates, and say what you could not confirm.`,
          { tools: [{ googleSearch: {} }], temperature: 0.1 },
          { timeoutMs: 22_000, deadline: ctx.deadline, scope: "search" }
        );
        findings = (response.text || "").slice(0, 3500);
        candidates = (response.candidates?.[0]?.groundingMetadata?.groundingChunks || [])
          .map((c) => ({ title: c.web?.title || "Source", url: c.web?.uri || "" }))
          .filter((c) => c.url);
        ctx.progress?.(`Searched the web · ${candidates.length} sources found`);
      } catch {
        ctx.progress?.("Web search is busy — going straight to official sites", false);
      }
      // Always add the official sites we know for exams named in the question (works even without search).
      const { exams } = await getExams();
      const q = args.question.toLowerCase();
      for (const e of exams) {
        if (new RegExp(e.match, "i").test(q) && e.official) candidates.unshift({ title: e.official, url: `https://${e.official.replace(/^https?:\/\//, "")}` });
      }
      for (const site of args.preferSites || []) candidates.unshift({ title: site, url: /^https?:/.test(site) ? site : `https://${site}` });
      candidates = candidates.filter((c, i, arr) => arr.findIndex((x) => x.url === c.url) === i);
      if (!candidates.length && !findings) {
        return { status: "research_unavailable", note: "Web research is unavailable right now. Answer from the catalogue, label it, and point to the official site." };
      }
      // Grounding links are redirects; titles carry the real domain. Read the most authoritative few in parallel.
      const ranked = candidates
        .map((c) => ({ ...c, rank: sourceRank(`https://${c.title}`) }))
        .sort((a, b) => a.rank - b.rank)
        .slice(0, 4);
      const budget = ctx.deadline ? ctx.deadline - Date.now() - 15_000 : 20_000;
      const pages = await Promise.all(
        ranked.map(async (c) => {
          if (budget < 4000) return null;
          const t0 = Date.now();
          try {
            const page = await Promise.race([readPage(c.url), new Promise<never>((_, rej) => setTimeout(() => rej(new Error("slow")), Math.min(12_000, budget)))]);
            ctx.progress?.(`Read ${page.domain}`, true, Date.now() - t0);
            addSource(ctx, { title: page.title || page.domain, url: page.url, kind: "read" });
            return { title: page.title, url: page.url, excerpt: focusText(page.text, args.question, 2200) };
          } catch {
            ctx.progress?.(`Couldn't open ${c.title}`, false, Date.now() - t0);
            addSource(ctx, { title: c.title, url: c.url, kind: "search" });
            return null;
          }
        })
      );
      const read = pages.filter(Boolean);
      return {
        status: "ok",
        findings,
        pagesRead: read,
        note: read.length
          ? "Base the answer on pagesRead first, then findings. Cite pages as markdown links using their url. Flag anything the sources disagree on."
          : "No page could be opened; rely on findings, say they are from web search, and give official sites to verify.",
      };
    },
  }),
  def({
    name: "open_for_learner",
    description:
      "Put an official page in front of the learner with a one-tap Open button (application portals, registration pages, official notices) when they need to act there themselves — for example to register or download an information bulletin.",
    schema: z.object({ url: z.string().url().max(600), title: z.string().max(100), reason: z.string().max(200) }),
    label: (a) => `Preparing a link to ${domainOf(a.url)}`,
    run: async (args, ctx) => {
      if (!/^https:\/\//.test(args.url)) return { status: "rejected", note: "Only https links can be offered." };
      const list = (ctx.artifacts.openLinks ||= []);
      if (list.length < 3 && !list.some((l) => l.url === args.url)) list.push({ url: args.url, title: args.title, reason: args.reason });
      return { status: "link_card_displayed" };
    },
  }),
  def({
    name: "control_app",
    description:
      "Operate this app's screen for the learner whenever they ask you to open, show, switch, start or go to something in it — in any words or language. Panels: journey (progress/dashboard), followups (reminders), settings, profile, lab (Scenario Lab / what-if), plugins (connectors), humanSupport (counsellor review). Also: start a new chat, light/dark theme, open/close the sidebar, scroll to top/bottom, start the assessment. It cannot open other websites.",
    schema: z.object({
      action: z.enum(["open_panel", "new_chat", "theme", "sidebar", "start_assessment", "scroll"]),
      panel: z.enum(["journey", "followups", "settings", "profile", "lab", "plugins", "humanSupport"]).optional(),
      theme: z.enum(["light", "dark"]).optional(),
      open: z.boolean().optional().describe("sidebar: true to open, false to close"),
      to: z.enum(["top", "bottom"]).optional(),
    }),
    label: (a) => `Updating your screen (${a.action.replace(/_/g, " ")})`,
    run: async (args, ctx) => {
      if (args.action === "open_panel" && !args.panel) return { status: "rejected", note: "Say which panel to open." };
      if (args.action === "theme" && !args.theme) return { status: "rejected", note: "Say light or dark." };
      const acts = (ctx.artifacts.uiActions ||= []);
      if (acts.length < 4) acts.push(args as UiAction);
      return { status: "done_on_screen", note: "Done on the learner's screen. Confirm in a few words." };
    },
  }),
  def({
    name: "fill_screen",
    description:
      "Fill in or change controls on the panel the learner has open (listed under 'On the learner's screen now' with ids like c3): type into fields, set a slider or number, pick an option, tick or untick a box, flip a switch, or press a choice button. Use it whenever they ask you to fill, set, change, choose, select, tick, turn on/off or press something on that screen.",
    schema: z.object({
      steps: z
        .array(z.object({ id: z.string().regex(/^c\d{1,2}$/), value: z.string().max(300).optional().describe("text / number / option name; 'on' or 'off' for boxes and switches; omit to press a choice button") }))
        .min(1)
        .max(20),
    }),
    label: (a) => `Filling ${a.steps.length} item${a.steps.length === 1 ? "" : "s"} on your screen`,
    run: async (args, ctx) => {
      const controls = ctx.screen?.controls || [];
      if (!controls.length) return { status: "no_screen", note: "No panel is open. Ask the learner to open the screen first (you can open it with control_app)." };
      const known = new Map(controls.map((c) => [c.id, c]));
      const steps = args.steps.filter((s) => known.has(s.id));
      if (!steps.length) return { status: "rejected", note: "Those control ids are not on the screen." };
      const acts = (ctx.artifacts.uiActions ||= []);
      acts.push({ action: "fill", steps });
      return { status: "done_on_screen", changed: steps.map((s) => `${known.get(s.id)!.label} → ${s.value ?? "pressed"}`), note: "Tell the learner briefly what you set." };
    },
  }),
  def({
    name: "schedule_automation",
    description:
      "Create a follow-up: a check-in you will run for the learner on a schedule (weekly check-in, daily study nudge, monthly scholarship watch, exam countdown coaching, a one-off reminder). Times are the learner's local time.",
    schema: z.object({
      title: z.string().min(3).max(80),
      instruction: z.string().min(15).max(1200).describe("Self-contained task to perform on each run, written to yourself."),
      frequency: z.enum(["daily", "weekly", "monthly", "once"]),
      hour: z.number().int().min(0).max(23),
      minute: z.number().int().min(0).max(59).optional(),
      weekday: z.number().int().min(0).max(6).optional().describe("0 = Sunday; required for weekly"),
      dayOfMonth: z.number().int().min(1).max(28).optional().describe("required for monthly"),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD; required for once"),
    }),
    label: (a) => `Scheduling "${a.title}"`,
    run: async (args, ctx) => {
      if (!ctx.ownerId.startsWith("user:")) return { status: "login_required", note: "Follow-ups are saved, so the learner must log in first (without login nothing is stored). Ask them to log in, then set it up." };
      const schedule = {
        freq: args.frequency,
        hour: args.hour,
        minute: args.minute ?? 0,
        weekday: args.frequency === "weekly" ? args.weekday ?? 0 : undefined,
        day: args.frequency === "monthly" ? args.dayOfMonth ?? 1 : undefined,
        date: args.frequency === "once" ? args.date : undefined,
        tzOffset: ctx.tzOffset ?? -330,
      };
      try {
        const a = await createAutomation(ctx.ownerId, { title: args.title, prompt: args.instruction, schedule, source: "agent" });
        const when = describeSchedule(a.schedule);
        ctx.artifacts.automationCard = { id: a.id, title: a.title, schedule: when, nextRunAt: a.nextRunAt };
        return { status: "scheduled", schedule: when, nextRunAt: a.nextRunAt };
      } catch (err) {
        return { status: "not_scheduled", reason: err instanceof AutomationError ? err.message : "Could not schedule it." };
      }
    },
  }),
  def({
    name: "search_web_evidence",
    description: "Live Google search for current facts not in the catalogue: this year's exam dates, cut-offs, NIRF ranks, specific college fees. Cite the sources returned.",
    schema: z.object({ query: z.string().min(3).max(300) }),
    plugin: "webSearch",
    label: (a) => `Searching the web: ${a.query}`,
    run: async (args, ctx) => {
      if (!ctx.ai) return { status: "search_unavailable" };
      try {
        const { response } = await generateWithFallback(
          ctx.ai,
          `Search the web and summarise verified, current facts with numbers and dates for: ${args.query}. Prefer official sources (NTA, NIRF, institute websites, government portals). Say clearly if not found.`,
          { tools: [{ googleSearch: {} }], temperature: 0.1 },
          { timeoutMs: 25_000, deadline: ctx.deadline, scope: "search" }
        );
        const sources = (response.candidates?.[0]?.groundingMetadata?.groundingChunks || [])
          .map((c) => ({ title: c.web?.title || "Source", url: c.web?.uri || "" }))
          .filter((s) => s.url)
          .slice(0, 6);
        return { status: "ok", findings: (response.text || "").slice(0, 4000), sources };
      } catch {
        return { status: "search_unavailable", note: "Answer from the catalogue or general knowledge, label it as such, and point to the official website." };
      }
    },
  }),
];

const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

/** Gemini function declarations from the zod schemas (single source of truth). */
export function toolDeclarations(enabled: Partial<Record<PluginKey, boolean>>): FunctionDeclaration[] {
  return TOOLS.filter((t) => !t.plugin || enabled[t.plugin] !== false).map((t) => {
    const schema = z.toJSONSchema(t.schema) as Record<string, unknown>;
    delete schema.$schema;
    return { name: t.name, description: t.description, parametersJsonSchema: schema };
  });
}

export function toolLabel(name: string, args: unknown): string {
  const t = BY_NAME.get(name);
  if (!t) return name;
  const parsed = t.schema.safeParse(args);
  try {
    return parsed.success ? t.label(parsed.data) : t.label(args as never);
  } catch {
    return name.replace(/_/g, " ");
  }
}

/** Validate arguments against the tool's schema, then run it. Invalid arguments are reported back to the model. */
export async function executeTool(name: string, args: unknown, ctx: ToolContext): Promise<Record<string, unknown>> {
  const t = BY_NAME.get(name);
  ctx.artifacts.toolsUsed.push(name);
  if (!t) return { status: "unknown_tool", name };
  const parsed = t.schema.safeParse(args ?? {});
  if (!parsed.success) {
    return { status: "invalid_arguments", issues: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`) };
  }
  return t.run(parsed.data, ctx);
}
