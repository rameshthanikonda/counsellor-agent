import type {
  ActionMilestone,
  CourseOrCareerOption,
  LearnerProfile,
  MatchedOption,
  PsychometricScores,
} from "./types";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function cosineSimilarity(vecA: number[], vecB: number[]): number {
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < vecA.length; i++) {
    dot += vecA[i] * vecB[i];
    magA += vecA[i] * vecA[i];
    magB += vecB[i] * vecB[i];
  }
  if (magA === 0 || magB === 0) return 0;
  return dot / (Math.sqrt(magA) * Math.sqrt(magB));
}

/** Centre a 0-100 vector so that cosine similarity reflects the *shape* of the profile, not its level. */
function centred(v: number[]): number[] {
  const m = v.reduce((s, x) => s + x, 0) / v.length;
  return v.map((x) => x - m);
}

export type StreamCode = "PCM" | "PCB" | "COMMERCE" | "COMMERCE_MATHS" | "ARTS" | "GRADUATE" | "MBBS";

/** Infer the learner's academic stream from free-text profile fields. Returns undefined when unclear. */
export function inferStreams(profile: LearnerProfile): StreamCode[] | undefined {
  const t = `${profile.currentEducation || ""} ${profile.streamOrRole || ""}`.toLowerCase();
  if (!t.trim()) return undefined;
  const s = new Set<StreamCode>();
  if (/\bmbbs\b/.test(t)) s.add("MBBS");
  if (/\b(pcmb)\b/.test(t)) { s.add("PCM"); s.add("PCB"); }
  if (/\b(pcm|mpc|non[-\s]?medical)\b|maths?\s*,?\s*physics|physics\s*,?\s*chem\w*\s*(and|&|,)\s*math/.test(t)) s.add("PCM");
  if (/\b(pcb|bipc|medical)\b|biology/.test(t) && !/non[-\s]?medical/.test(t)) s.add("PCB");
  if (/\b(commerce|mec|cec)\b/.test(t)) s.add(/\b(math|mec)\b|maths/.test(t) ? "COMMERCE_MATHS" : "COMMERCE");
  if (/\b(arts|humanities|hec)\b/.test(t)) s.add("ARTS");
  if (/\b(b\.?\s?tech|b\.?e\b|b\.?sc|b\.?com|b\.?a\b|bba|bca|graduate|graduated|degree|bachelor|mbbs|b\.?des|b\.?arch|ll\.?b)/.test(t)) s.add("GRADUATE");
  return s.size ? Array.from(s) : undefined;
}

function eligibilityFor(option: CourseOrCareerOption, streams?: StreamCode[]): MatchedOption["eligibilityStatus"] {
  const req = option.eligibleStreams;
  if (!req || req.length === 0 || req.includes("ANY")) return "Eligible";
  if (!streams) return "Check Eligibility";
  return req.some((r) => streams.includes(r as StreamCode)) ? "Eligible" : "Not Eligible";
}

function getCategoryFilter(profile: LearnerProfile): ("UG" | "PG" | "CAREER")[] {
  if (profile.learnerType === "UG_STUDENT") return ["UG"];
  if (profile.learnerType === "PG_STUDENT") return ["PG", "CAREER"];
  if (profile.learnerType === "WORKING_PROFESSIONAL") return ["CAREER", "PG"];
  return ["UG", "PG", "CAREER"];
}

const STOP = new Set(["and", "the", "for", "with", "into", "from", "want", "like", "become", "career", "good", "best", "job", "jobs"]);

function keywordHits(profile: LearnerProfile, item: CourseOrCareerOption): number {
  const haystack = `${item.title} ${item.domain} ${item.keySkills.join(" ")} ${item.highlights}`.toLowerCase();
  const words = `${(profile.interests || []).join(" ")} ${profile.goals || ""}`
    .toLowerCase()
    .split(/[^a-z0-9.+#]+/)
    .filter((w) => w.length > 2 && !STOP.has(w));
  let hits = 0;
  for (const w of new Set(words)) if (haystack.includes(w)) hits += 1;
  return hits;
}

/* ------------------------------------------------------------------ */
/* Matching                                                            */
/* ------------------------------------------------------------------ */

export interface MatchResult {
  options: MatchedOption[];
  basis: "assessment+profile" | "profile-only";
  /** Things the learner should provide to make the ranking more reliable. */
  missingInputs: string[];
  excludedNotEligible: number;
}

/**
 * Rank catalogue options for a learner.
 * - With a completed assessment: 50% interest-shape fit (RIASEC), 30% aptitude fit, 20% stated interests/goals.
 * - Without an assessment: ranking uses stated interests/goals only and is labelled "profile-only".
 * Budget and stream eligibility then adjust the score. Nothing is invented when inputs are missing.
 */
/** Isomorphic: the catalogue is passed in (server: repository; browser: /api/catalog). */
export function matchOptions(catalog: CourseOrCareerOption[], profile: LearnerProfile, scores?: PsychometricScores, limit = 4): MatchResult {
  const streams = inferStreams(profile);
  const hasAssessment = Boolean(scores?.assessmentCompleted);
  const candidates = catalog.filter((item) => getCategoryFilter(profile).includes(item.category));

  const missingInputs: string[] = [];
  if (!profile.learnerType) missingInputs.push("learner type (school student, graduate, or working professional)");
  if (!streams && profile.learnerType !== "WORKING_PROFESSIONAL") missingInputs.push("current class/degree and stream");
  if (!profile.interests?.length && !profile.goals) missingInputs.push("interests or goals");
  if (profile.budgetInrLakhs === undefined) missingInputs.push("budget in ₹ lakhs");
  if (!hasAssessment) missingInputs.push("psychometric assessment");

  const scored: MatchedOption[] = candidates.map((item) => {
    const reasons: string[] = [];
    const hits = keywordHits(profile, item);
    const interestFit = Math.min(1, hits / 3); // 0..1

    let raw: number;
    if (hasAssessment && scores) {
      const u = [scores.riasec.Realistic, scores.riasec.Investigative, scores.riasec.Artistic, scores.riasec.Social, scores.riasec.Enterprising, scores.riasec.Conventional];
      const v = [item.riasecVector.Realistic, item.riasecVector.Investigative, item.riasecVector.Artistic, item.riasecVector.Social, item.riasecVector.Enterprising, item.riasecVector.Conventional];
      const riasecFit = (cosineSimilarity(centred(u), centred(v)) + 1) / 2; // 0..1
      const ua = [scores.aptitude.Quantitative, scores.aptitude.Verbal, scores.aptitude.Analytical, scores.aptitude.SpatialTechnical, scores.aptitude.Creative];
      const ia = [item.aptitudeWeights.Quantitative, item.aptitudeWeights.Verbal, item.aptitudeWeights.Analytical, item.aptitudeWeights.SpatialTechnical, item.aptitudeWeights.Creative];
      // Aptitude readiness: how well the learner's results cover what the option demands (weighted mean).
      const wsum = ia.reduce((s, x) => s + x, 0);
      const aptFit = ia.reduce((s, w, i) => s + w * Math.min(1, ua[i] / Math.max(1, w)), 0) / wsum; // 0..1
      raw = 100 * (0.5 * riasecFit + 0.3 * aptFit + 0.2 * interestFit);
      if (riasecFit >= 0.8) reasons.push(`Strong interest-profile fit (${scores.topHollandCode})`);
      else if (riasecFit >= 0.65) reasons.push(`Good interest-profile fit (${scores.topHollandCode})`);
      if (aptFit >= 0.85) reasons.push("Aptitude results meet what this path demands");
      else if (aptFit < 0.6) reasons.push("Aptitude areas to strengthen for this path");
    } else {
      raw = 35 + 55 * interestFit;
    }
    if (hits > 0) reasons.push("Matches your stated interests/goals");

    let affordabilityStatus: MatchedOption["affordabilityStatus"] = "Not Specified";
    if (typeof profile.budgetInrLakhs === "number" && profile.budgetInrLakhs >= 0) {
      if (item.feesInrLakhs <= profile.budgetInrLakhs) {
        affordabilityStatus = "Within Budget";
        reasons.push(`Typical fees within your ₹${profile.budgetInrLakhs}L budget`);
      } else if (item.feesInrLakhs <= profile.budgetInrLakhs * 1.35) {
        affordabilityStatus = "Stretch";
        raw -= 4;
        reasons.push("Slightly above budget — scholarships or loans may bridge the gap");
      } else {
        affordabilityStatus = "Above Budget";
        raw -= 12;
      }
    }

    const eligibilityStatus = eligibilityFor(item, streams);
    if (eligibilityStatus === "Not Eligible") raw -= 40;
    if (eligibilityStatus === "Check Eligibility") reasons.push(`Check eligibility: ${item.eligibility}`);

    if (reasons.length === 0) reasons.push(hasAssessment ? `Moderate overall fit in ${item.domain}` : "Ranked on limited information");

    return {
      ...item,
      matchScore: Math.max(0, Math.min(99, Math.round(raw))),
      matchReasons: reasons,
      affordabilityStatus,
      eligibilityStatus,
      basis: hasAssessment ? "assessment+profile" : "profile-only",
    };
  });

  const eligible = scored.filter((o) => o.eligibilityStatus !== "Not Eligible");
  const pool = eligible.length >= Math.min(limit, 2) ? eligible : scored;
  const options = pool.sort((a, b) => b.matchScore - a.matchScore).slice(0, Math.max(1, Math.min(limit, 8)));
  return {
    options,
    basis: hasAssessment ? "assessment+profile" : "profile-only",
    missingInputs,
    excludedNotEligible: scored.length - eligible.length,
  };
}

/** Find catalogue options by id or by fuzzy title/domain text. */
export function findOptions(catalog: CourseOrCareerOption[], query: string, limit = 5): CourseOrCareerOption[] {
  const q = query.toLowerCase().trim();
  if (!q) return [];
  const exact = catalog.find((c) => c.id.toLowerCase() === q);
  if (exact) return [exact];
  const words = q.split(/[^a-z0-9.+]+/).filter((w) => w.length > 1);
  const scored = catalog.map((c) => {
    const hay = `${c.id} ${c.title} ${c.domain} ${c.keySkills.join(" ")} ${c.entranceExams}`.toLowerCase();
    let s = 0;
    if (c.title.toLowerCase().includes(q)) s += 5;
    for (const w of words) if (hay.includes(w)) s += 1;
    return { c, s };
  })
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s);
  return scored.slice(0, limit).map((x) => x.c);
}

export function asMatched(option: CourseOrCareerOption, profile: LearnerProfile): MatchedOption {
  const streams = inferStreams(profile);
  let affordabilityStatus: MatchedOption["affordabilityStatus"] = "Not Specified";
  if (typeof profile.budgetInrLakhs === "number") {
    affordabilityStatus =
      option.feesInrLakhs <= profile.budgetInrLakhs
        ? "Within Budget"
        : option.feesInrLakhs <= profile.budgetInrLakhs * 1.35
        ? "Stretch"
        : "Above Budget";
  }
  return {
    ...option,
    matchScore: 0,
    matchReasons: ["Selected for comparison"],
    affordabilityStatus,
    eligibilityStatus: eligibilityFor(option, streams),
    basis: "profile-only",
  };
}

/* ------------------------------------------------------------------ */
/* 12-month action plan                                                */
/* ------------------------------------------------------------------ */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Format a local date as YYYY-MM-DD (never via toISOString, which shifts dates in IST). */
export const localYmd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function quarterWindow(start: Date, q: number) {
  const s = new Date(start.getFullYear(), start.getMonth() + q * 3, 1);
  const e = new Date(start.getFullYear(), start.getMonth() + q * 3 + 3, 0);
  const label = `${MONTHS[s.getMonth()]} ${s.getFullYear()} – ${MONTHS[e.getMonth()]} ${e.getFullYear()}`;
  return { label, startDate: localYmd(s), endDate: localYmd(e) };
}

export function build12MonthActionPlan(
  profile: LearnerProfile,
  topOption?: MatchedOption | CourseOrCareerOption,
  startDate: Date = new Date()
): ActionMilestone[] {
  const targetTitle = topOption?.title || "your chosen course or role";
  const exams = topOption?.entranceExams || "the relevant entrance exams or interviews";
  const skills = topOption?.keySkills.slice(0, 3).join(", ") || "the core skills for your target";
  const domain = topOption?.domain || "your target field";
  const isCareer = profile.learnerType === "WORKING_PROFESSIONAL" || topOption?.category === "CAREER";
  const isPG = !isCareer && (profile.learnerType === "PG_STUDENT" || topOption?.category === "PG");
  const w = [0, 1, 2, 3].map((q) => quarterWindow(startDate, q));

  const make = (
    i: number,
    title: string,
    focus: string,
    tasks: string[],
    kpi: string
  ): ActionMilestone => ({
    quarter: (["Q1", "Q2", "Q3", "Q4"] as const)[i],
    timeframe: `Months ${i * 3 + 1}–${i * 3 + 3} (${w[i].label})`,
    title,
    focus,
    tasks,
    kpi,
    status: "not_started",
    startDate: w[i].startDate,
    endDate: w[i].endDate,
  });

  if (isCareer) {
    return [
      make(0, "Foundation & Skill-Gap Closure", `Build the core competencies for ${targetTitle}`, [
        `Audit your current skills against ${skills} and pick 1–2 structured courses`,
        "Shortlist 3–5 target roles/companies and collect their job descriptions",
        "Block a fixed weekly learning schedule (e.g. 6–8 hours) and keep a learning log",
      ], "Foundational course completed + first mini-project published"),
      make(1, "Proof of Work", "Create verifiable portfolio evidence", [
        `Complete 2 realistic projects or case studies in ${domain}`,
        "Volunteer for a stretch assignment or cross-team project at your current job",
        "Get feedback on your work from a practitioner or mentor",
      ], "2 portfolio pieces reviewed by a practitioner"),
      make(2, "Interview Readiness & Networking", "Prepare for selection processes", [
        `Practise for ${exams}`,
        "Hold 8–10 informational conversations with people already in the role",
        "Rewrite your CV and LinkedIn profile around measurable outcomes",
      ], "5+ mock interviews completed with written feedback"),
      make(3, "Transition & Review", "Apply, evaluate offers and review progress", [
        "Apply through referrals and targeted job boards; track every application",
        "Compare offers on role scope, learning, growth and pay — not pay alone",
        "Hold a quarterly review with your counsellor and set next year's goals",
      ], "Applications submitted and quarterly counsellor review completed"),
    ];
  }

  if (isPG) {
    return [
      make(0, "Shortlist & Exam Strategy", `Confirm ${targetTitle} as the primary target`, [
        `Map the syllabus, pattern and dates for ${exams} from official notifications`,
        "Take one full diagnostic mock test to find your baseline",
        "Shortlist 6–10 programmes across ambitious, realistic and safe options",
      ], "Diagnostic score recorded + programme shortlist finalised"),
      make(1, "Preparation & Profile", "Raise scores and strengthen your profile", [
        "Follow a weekly study plan with sectional tests and an error log",
        `Add one project, internship or certification relevant to ${domain}`,
        "Request recommendation letters early and collect transcripts",
      ], "Mock scores at target level + profile item completed"),
      make(2, "Applications & Selection Rounds", "Submit applications and prepare for interviews", [
        "Write and revise your Statement of Purpose / essays",
        "Submit applications before each deadline; keep a tracker",
        "Practise group discussions, written ability tests and personal interviews",
      ], "All planned applications submitted + 3 mock interviews done"),
      make(3, "Decisions & Funding", "Choose the best offer and arrange funding", [
        "Compare admits on curriculum, total cost, outcomes and location",
        "Finalise scholarships or an education loan; check repayment terms",
        `Start pre-programme preparation in ${skills} and hold a counsellor review`,
      ], "Admission confirmed with a funding plan in place"),
    ];
  }

  return [
    make(0, "Baseline & Exam Plan", `Lock your shortlist led by ${targetTitle}`, [
      `Download the official syllabus and dates for ${exams}`,
      "Set a weekly routine that balances board exams and entrance preparation",
      `Explore the field through a short course or workshop in ${skills}`,
    ], "Diagnostic mock test taken + shortlist of 3–4 programmes"),
    make(1, "Focused Preparation", "Improve scores steadily", [
      "Take timed mock tests every two weeks and keep an error-analysis log",
      `Build one small project or activity related to ${domain}`,
      "Shortlist backup colleges and scholarships with their deadlines",
    ], "Mock scores trending towards your target"),
    make(2, "Exams & Applications", "Appear for exams and complete applications", [
      "Register for every exam on time and keep admit cards/documents ready",
      "Apply to primary and backup institutions; prepare for interviews or portfolio rounds if required",
      "Verify eligibility documents (marksheets, certificates, category proofs)",
    ], "All target exams attempted + applications submitted"),
    make(3, "Counselling & Admission", "Choose and secure your seat", [
      "Participate in counselling rounds (e.g. JoSAA, MCC, state CAP) as applicable",
      "Compare offers on fees, location, curriculum and outcomes",
      `Arrange funding and start bridge preparation in ${skills}; review with your counsellor`,
    ], "Admission secured with funding plan"),
  ];
}
