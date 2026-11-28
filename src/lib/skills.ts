import { COURSE_AND_CAREER_DB } from "./knowledge-base";
import { LearnerProfile } from "./types";

export type CareerSkillName =
  | "scholarship_and_loan_matcher"
  | "skill_gap_analyzer"
  | "exam_and_timeline_planner";

export function runCareerSkill(
  skillName: CareerSkillName,
  profile: LearnerProfile,
  args: Record<string, unknown>
): Record<string, unknown> {
  const targetQuery = String(args.targetCourseOrRole || "").toLowerCase();
  const matchedCourse =
    COURSE_AND_CAREER_DB.find(
      (c) =>
        c.id.toLowerCase() === targetQuery ||
        c.title.toLowerCase().includes(targetQuery) ||
        c.domain.toLowerCase().includes(targetQuery)
    ) || COURSE_AND_CAREER_DB[0];

  if (skillName === "scholarship_and_loan_matcher") {
    const budget = profile.budgetInrLakhs ?? (typeof args.budgetInrLakhs === "number" ? args.budgetInrLakhs : undefined);
    const category =
      profile.learnerType === "UG_STUDENT"
        ? "UG"
        : profile.learnerType === "PG_STUDENT"
        ? "PG"
        : "CAREER";

    const options = [
      {
        name: "Central Sector / NSP Merit-cum-Means Scholarship",
        fitFor: "UG & PG students with strong 12th/UG scores and family income criteria",
        coverage: "₹12,000 – ₹1,00,000+ per year",
      },
      {
        name: "Vidya Lakshmi / SBI Scholar Education Loan",
        fitFor: "Premier Indian institutes (IITs, IIMs, NITs, BITS, top private universities)",
        coverage: "Up to ₹20L–₹40L collateral-free for premier tier; moratorium during study",
      },
      {
        name: "Institute-Specific Merit Waivers & Teaching Assistantships",
        fitFor: category === "PG" ? "M.Tech / MS / MBA / M.Des admits" : "Top 5–10% entrance rankers",
        coverage: "25% – 100% tuition fee waiver",
      },
    ];

    return {
      skill: "scholarship_and_loan_matcher",
      learnerCategory: category,
      budgetInrLakhs: budget ?? "Not specified",
      targetOption: matchedCourse.title,
      estimatedFees: matchedCourse.feesDisplay,
      fundingOptions: options,
      note: "Verify exact income/rank cutoffs on the official National Scholarship Portal (scholarships.gov.in) or institute financial aid page.",
    };
  }

  if (skillName === "skill_gap_analyzer") {
    const currentSkillsRaw = Array.isArray(args.currentSkills)
      ? args.currentSkills.map((s) => String(s).toLowerCase())
      : (profile.interests || []).map((s) => s.toLowerCase());

    const requiredSkills = matchedCourse.keySkills;
    const missingSkills = requiredSkills.filter(
      (req) => !currentSkillsRaw.some((cur) => cur.includes(req.toLowerCase()) || req.toLowerCase().includes(cur))
    );
    const existingSkills = requiredSkills.filter((req) => !missingSkills.includes(req));

    return {
      skill: "skill_gap_analyzer",
      targetOption: matchedCourse.title,
      requiredSkills,
      existingAlignedSkills: existingSkills,
      missingSkillsToBuild: missingSkills,
      recommendedFocus:
        missingSkills.length > 0
          ? `Prioritize ${missingSkills.slice(0, 3).join(", ")} over the next 8–12 weeks with 1–2 portfolio projects.`
          : "Your current skills align well; focus on portfolio depth and interview/exam readiness.",
    };
  }

  // exam_and_timeline_planner
  return {
    skill: "exam_and_timeline_planner",
    targetOption: matchedCourse.title,
    entranceExams: matchedCourse.entranceExams,
    eligibility: matchedCourse.eligibility,
    duration: matchedCourse.duration,
    prepWindows: [
      "Months 1–3: Syllabus audit, foundational concepts, and diagnostic mock test.",
      "Months 4–6: Core practice sets, sectional drills, and application form tracking.",
      "Months 7–9: Full-length timed mocks, error log review, and backup exam registration.",
      "Months 10–12: Final interviews / counselling rounds (JoSAA, COAP, CAP, or portfolio review).",
    ],
  };
}
