import "server-only";
import { findOptions } from "../matching-engine";
import { CourseOrCareerOption, KeyDate, LearnerProfile } from "../types";
import { getCatalog, getExams, getFunding } from "./repository";

const examMatchers = async () =>
  (await getExams()).exams.map((e) => ({ ...e, pattern: new RegExp(e.match, "i") }));

export type CareerSkillName =
  | "scholarship_and_loan_matcher"
  | "skill_gap_analyzer"
  | "exam_and_timeline_planner";

/** Typical exam windows for an option's entrance exams that fall inside the plan window (start + 12 months). */
export async function examKeyDates(entranceExams: string, start: Date = new Date()): Promise<KeyDate[]> {
  const out: KeyDate[] = [];
  for (const e of (await examMatchers()).filter((x) => x.pattern.test(entranceExams))) {
    for (const m of e.months) {
      // next occurrence of month m on/after the start month
      const yearOffset = m - 1 < start.getMonth() ? 1 : 0;
      const y = start.getFullYear() + yearOffset;
      const monthsAhead = (y - start.getFullYear()) * 12 + (m - 1) - start.getMonth();
      if (monthsAhead >= 0 && monthsAhead < 12) {
        out.push({ date: `${y}-${String(m).padStart(2, "0")}`, label: `${e.exam} (typical window)`, kind: "exam" });
      }
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date)).slice(0, 8);
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

async function resolveTarget(args: Record<string, unknown>, profile: LearnerProfile, fallbackTitle?: string) {
  const query = String(args.targetCourseOrRole || fallbackTitle || profile.goals || "").trim();
  const matches = query ? findOptions((await getCatalog()).options, query, 3) : [];
  return { query, target: matches[0] as CourseOrCareerOption | undefined, alternatives: matches.slice(1) };
}

function monthsUntil(month: number, from = new Date()): number {
  const m = from.getMonth() + 1;
  return (month - m + 12) % 12 || 12;
}

export async function runCareerSkill(
  skillName: CareerSkillName,
  profile: LearnerProfile,
  args: Record<string, unknown>,
  context: { shortlistTopTitle?: string } = {}
): Promise<Record<string, unknown>> {
  if (skillName === "scholarship_and_loan_matcher") {
    const { target } = await resolveTarget(args, profile, context.shortlistTopTitle);
    const category =
      profile.learnerType === "UG_STUDENT" ? "UG" : profile.learnerType === "PG_STUDENT" ? "PG" : profile.learnerType === "WORKING_PROFESSIONAL" ? "PROFESSIONAL" : "UNKNOWN";
    const funding = await getFunding();
    const audience = category === "PROFESSIONAL" ? "PROFESSIONAL" : category === "PG" ? "PG" : "UG";
    const targetText = `${target?.title || ""} ${target?.domain || ""}`;
    const options = funding.schemes
      .filter((s) => s.audience.includes(audience as "UG" | "PG" | "PROFESSIONAL"))
      .filter((s) => !s.targetMatch || new RegExp(s.targetMatch, "i").test(targetText))
      .map(({ name, fitFor, coverage, source }) => ({ name, fitFor, coverage, source }));
    return {
      skill: "scholarship_and_loan_matcher",
      learnerCategory: category,
      budgetInrLakhs: profile.budgetInrLakhs ?? "not provided",
      targetOption: target ? { title: target.title, fees: target.feesDisplay } : "not specified",
      fundingOptions: options,
      note: funding.note,
    };
  }

  if (skillName === "skill_gap_analyzer") {
    const { query, target, alternatives } = await resolveTarget(args, profile, context.shortlistTopTitle);
    if (!target) {
      return {
        skill: "skill_gap_analyzer",
        status: "target_not_found",
        query,
        note: query
          ? `No catalogue entry matches "${query}". Ask the learner to pick a specific course or role, or answer from general knowledge and say it is not from the course database.`
          : "No target course or role given. Ask the learner which course or role they want to analyse.",
      };
    }
    const current = Array.isArray(args.currentSkills) ? args.currentSkills.map((s) => String(s).toLowerCase().trim()).filter(Boolean) : [];
    if (current.length === 0) {
      return {
        skill: "skill_gap_analyzer",
        status: "needs_current_skills",
        targetOption: target.title,
        requiredSkills: target.keySkills,
        note: "The learner's current skills are unknown. Ask them to list their current skills (or upload a CV) before stating gaps; do not assume.",
      };
    }
    const has = (req: string) => current.some((c) => req.toLowerCase().includes(c) || c.includes(req.toLowerCase().split(/[ &/]/)[0]));
    const aligned = target.keySkills.filter(has);
    const missing = target.keySkills.filter((r) => !has(r));
    return {
      skill: "skill_gap_analyzer",
      status: "ok",
      targetOption: target.title,
      requiredSkills: target.keySkills,
      currentSkills: current,
      existingAlignedSkills: aligned,
      missingSkillsToBuild: missing,
      alternativesConsidered: alternatives.map((a) => a.title),
      recommendedFocus:
        missing.length > 0
          ? `Prioritise ${missing.slice(0, 3).join(", ")} over the next 8–12 weeks, with one portfolio project that uses them together.`
          : "Current skills cover the core list; focus on depth, portfolio evidence and interview/exam readiness.",
    };
  }

  // exam_and_timeline_planner
  const { query, target } = await resolveTarget(args, profile, context.shortlistTopTitle);
  if (!target) {
    return {
      skill: "exam_and_timeline_planner",
      status: "target_not_found",
      query,
      note: "Ask the learner which course they are targeting (e.g. B.Tech, MBBS, MBA, B.Des).",
    };
  }
  const exams = (await examMatchers()).filter((e) => e.pattern.test(target.entranceExams));
  const now = new Date();
  const examWindows = exams.map((e) => {
    const next = Math.min(...e.months.map((m) => monthsUntil(m, now)));
    return {
      exam: e.exam,
      typicalMonths: e.months.map((m) => MONTH_NAMES[m - 1]).join(" / "),
      monthsUntilNextWindow: next,
      officialSite: e.official,
    };
  });
  const nearest = examWindows.length ? Math.min(...examWindows.map((e) => e.monthsUntilNextWindow)) : 12;
  const phases =
    nearest <= 3
      ? [
          "Now: register and download admit-card requirements; revise high-weight topics only",
          "Weekly: 2 full-length timed mocks with error analysis",
          "Final 2 weeks: revision notes, formula sheets, exam-day logistics",
          "After the exam: plan counselling rounds and backup applications",
        ]
      : [
          `Months 1–${Math.max(1, Math.round(nearest * 0.35))}: syllabus audit, fundamentals, one diagnostic mock`,
          `Months ${Math.max(2, Math.round(nearest * 0.35) + 1)}–${Math.max(3, Math.round(nearest * 0.75))}: topic-wise practice, sectional tests, application tracking`,
          `Final ${Math.max(1, nearest - Math.round(nearest * 0.75))} month(s): full-length timed mocks every week and revision`,
          "After results: counselling / interview rounds and backup options",
        ];
  return {
    skill: "exam_and_timeline_planner",
    status: "ok",
    targetOption: target.title,
    entranceExams: target.entranceExams,
    eligibility: target.eligibility,
    duration: target.duration,
    examWindows,
    prepPhases: phases,
    note: "Exam months are typical windows from previous cycles. Confirm the current year's dates on the official site before planning.",
  };
}
