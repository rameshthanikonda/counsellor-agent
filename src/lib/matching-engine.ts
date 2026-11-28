import { COURSE_AND_CAREER_DB } from "./knowledge-base";
import {
  ActionMilestone,
  AptitudeScores,
  CourseOrCareerOption,
  LearnerProfile,
  MatchedOption,
  PersonalityScores,
  PsychometricScores,
  RiasecScores,
} from "./types";

export interface PsychometricInput {
  // 1-5 scale answers or direct trait ratings
  handsOnBuilding?: number; // R
  researchAndAnalysis?: number; // I
  creativeDesign?: number; // A
  helpingAndTeaching?: number; // S
  leadingAndPersuading?: number; // E
  organizingAndData?: number; // C
  quantComfort?: number;
  verbalComfort?: number;
  analyticalComfort?: number;
  technicalSpatialComfort?: number;
  creativeProblemSolving?: number;
  openness?: number;
  conscientiousness?: number;
  extraversion?: number;
  agreeableness?: number;
  emotionalStability?: number;
}

function toScore100(val: number | undefined, fallback = 60): number {
  if (val === undefined || Number.isNaN(val)) return fallback;
  // Accept either 1-5 scale or 0-100 scale seamlessly
  const normalized = val <= 5 ? val * 20 : val;
  return Math.max(15, Math.min(100, Math.round(normalized)));
}

export function computePsychometricScores(input: PsychometricInput): PsychometricScores {
  const riasec: RiasecScores = {
    Realistic: toScore100(input.handsOnBuilding, 50),
    Investigative: toScore100(input.researchAndAnalysis, 65),
    Artistic: toScore100(input.creativeDesign, 55),
    Social: toScore100(input.helpingAndTeaching, 60),
    Enterprising: toScore100(input.leadingAndPersuading, 60),
    Conventional: toScore100(input.organizingAndData, 55),
  };

  const aptitude: AptitudeScores = {
    Quantitative: toScore100(input.quantComfort, 65),
    Verbal: toScore100(input.verbalComfort, 70),
    Analytical: toScore100(input.analyticalComfort, 70),
    SpatialTechnical: toScore100(input.technicalSpatialComfort, 60),
    Creative: toScore100(input.creativeProblemSolving, 65),
  };

  const personality: PersonalityScores = {
    Openness: toScore100(input.openness, 72),
    Conscientiousness: toScore100(input.conscientiousness, 74),
    Extraversion: toScore100(input.extraversion, 60),
    Agreeableness: toScore100(input.agreeableness, 70),
    EmotionalStability: toScore100(input.emotionalStability, 68),
  };

  const sortedRiasec = (Object.entries(riasec) as [keyof RiasecScores, number][])
    .sort((a, b) => b[1] - a[1]);

  const topHollandCode = sortedRiasec
    .slice(0, 3)
    .map(([k]) => k[0])
    .join("-");

  const topAptitude = (Object.entries(aptitude) as [keyof AptitudeScores, number][])
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([k]) => k);

  const summary = `Holland Code ${topHollandCode} (${sortedRiasec[0][0]} ${sortedRiasec[0][1]}/100, ${sortedRiasec[1][0]} ${sortedRiasec[1][1]}/100). Strongest aptitudes: ${topAptitude.join(" & ")}.`;

  return {
    riasec,
    aptitude,
    personality,
    topHollandCode,
    summary,
    assessmentCompleted: true,
  };
}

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

function getCategoryFilter(profile: LearnerProfile): ("UG" | "PG" | "CAREER")[] {
  if (profile.learnerType === "UG_STUDENT") return ["UG"];
  if (profile.learnerType === "PG_STUDENT") return ["PG"];
  if (profile.learnerType === "WORKING_PROFESSIONAL") return ["CAREER", "PG"];
  return ["UG", "PG", "CAREER"];
}

export function matchOptionsToLearner(
  profile: LearnerProfile,
  scores?: PsychometricScores,
  limit = 4
): MatchedOption[] {
  const allowedCategories = getCategoryFilter(profile);
  const candidates = COURSE_AND_CAREER_DB.filter((item) =>
    allowedCategories.includes(item.category)
  );

  const userRiasecVec = scores
    ? [
        scores.riasec.Realistic,
        scores.riasec.Investigative,
        scores.riasec.Artistic,
        scores.riasec.Social,
        scores.riasec.Enterprising,
        scores.riasec.Conventional,
      ]
    : [50, 70, 50, 60, 65, 60];

  const userAptVec = scores
    ? [
        scores.aptitude.Quantitative,
        scores.aptitude.Verbal,
        scores.aptitude.Analytical,
        scores.aptitude.SpatialTechnical,
        scores.aptitude.Creative,
      ]
    : [70, 70, 75, 60, 65];

  const interestKeywords = (profile.interests || [])
    .join(" ")
    .toLowerCase()
    .split(/[\s,;]+/)
    .filter((w) => w.length > 2);

  const goalsText = `${profile.goals || ""} ${profile.streamOrRole || ""}`.toLowerCase();

  const scored: MatchedOption[] = candidates.map((item: CourseOrCareerOption) => {
    const itemRiasecVec = [
      item.riasecVector.Realistic,
      item.riasecVector.Investigative,
      item.riasecVector.Artistic,
      item.riasecVector.Social,
      item.riasecVector.Enterprising,
      item.riasecVector.Conventional,
    ];
    const itemAptVec = [
      item.aptitudeWeights.Quantitative,
      item.aptitudeWeights.Verbal,
      item.aptitudeWeights.Analytical,
      item.aptitudeWeights.SpatialTechnical,
      item.aptitudeWeights.Creative,
    ];

    const riasecSim = cosineSimilarity(userRiasecVec, itemRiasecVec);
    const aptSim = cosineSimilarity(userAptVec, itemAptVec);

    let rawScore = (riasecSim * 0.55 + aptSim * 0.45) * 100;
    const matchReasons: string[] = [];

    if (riasecSim >= 0.9) {
      matchReasons.push(`Strong interest alignment (${Math.round(riasecSim * 100)}% RIASEC fit)`);
    } else if (riasecSim >= 0.82) {
      matchReasons.push(`Solid interest alignment (${Math.round(riasecSim * 100)}% RIASEC fit)`);
    }

    if (aptSim >= 0.9) {
      matchReasons.push(`High aptitude readiness (${Math.round(aptSim * 100)}% capability fit)`);
    }

    // Keyword boost from user's stated interests and goals
    const haystack = `${item.title} ${item.domain} ${item.keySkills.join(" ")} ${item.highlights}`.toLowerCase();
    let keywordHits = 0;
    for (const kw of interestKeywords) {
      if (haystack.includes(kw)) keywordHits++;
    }
    if (goalsText.length > 3) {
      for (const word of goalsText.split(/\s+/)) {
        if (word.length > 3 && haystack.includes(word)) keywordHits += 0.5;
      }
    }
    if (keywordHits > 0) {
      rawScore += Math.min(8, keywordHits * 2.5);
      matchReasons.push("Matches your stated career interests & goals");
    }

    // Budget evaluation
    let affordabilityStatus: MatchedOption["affordabilityStatus"] = "Not Specified";
    if (typeof profile.budgetInrLakhs === "number" && profile.budgetInrLakhs > 0) {
      if (item.feesInrLakhs <= profile.budgetInrLakhs) {
        affordabilityStatus = "Within Budget";
        rawScore += 3;
        matchReasons.push(`Fits within your ₹${profile.budgetInrLakhs}L budget`);
      } else if (item.feesInrLakhs <= profile.budgetInrLakhs * 1.35) {
        affordabilityStatus = "Stretch";
        rawScore -= 2;
      } else {
        affordabilityStatus = "Above Budget";
        rawScore -= 8;
      }
    }

    if (matchReasons.length === 0) {
      matchReasons.push(`Balanced fit across ${item.domain}`);
    }

    return {
      ...item,
      matchScore: Math.max(45, Math.min(98, Math.round(rawScore))),
      matchReasons,
      affordabilityStatus,
    };
  });

  return scored.sort((a, b) => b.matchScore - a.matchScore).slice(0, limit);
}

export function build12MonthActionPlan(
  profile: LearnerProfile,
  topOption?: MatchedOption
): ActionMilestone[] {
  const targetTitle = topOption?.title || "Target Course / Career Track";
  const exams = topOption?.entranceExams || "Target Entrance / Portfolio Assessments";
  const skills = topOption?.keySkills.slice(0, 3).join(", ") || "Core Domain Skills";
  const isPro = profile.learnerType === "WORKING_PROFESSIONAL";

  if (isPro) {
    return [
      {
        quarter: "Q1",
        timeframe: "Months 1–3",
        title: "Foundation & Skill Gap Closure",
        focus: `Bridge core competencies for ${targetTitle}`,
        tasks: [
          `Audit current skills against ${skills} and complete 1–2 structured modules`,
          "Identify 3–5 target roles/companies and benchmark job descriptions",
          "Start a documented learning log and weekly 6-hour upskilling cadence",
        ],
        kpi: "Complete foundational certification + 1st portfolio mini-project",
      },
      {
        quarter: "Q2",
        timeframe: "Months 4–6",
        title: "Applied Portfolio & Internal Visibility",
        focus: "Build verifiable proof-of-work",
        tasks: [
          `Deliver 2 real-world case studies or capstone projects in ${topOption?.domain || "target domain"}`,
          "Seek stretch assignments or cross-functional shadowing in current workplace",
          "Publish 2 technical/domain write-ups to demonstrate applied expertise",
        ],
        kpi: "2 peer-reviewed portfolio artifacts + 1 internal/external mentor review",
      },
      {
        quarter: "Q3",
        timeframe: "Months 7–9",
        title: "Interview Readiness & Network Expansion",
        focus: "Targeted outreach and mock evaluations",
        tasks: [
          `Practice ${exams} (mock interviews, case rounds, system/portfolio critiques)`,
          "Conduct 8–10 informational interviews with practitioners in target roles",
          "Refine resume & LinkedIn positioning around measurable outcomes",
        ],
        kpi: "Complete 5+ mock interviews with ≥80% readiness score",
      },
      {
        quarter: "Q4",
        timeframe: "Months 10–12",
        title: "Active Transition & Quarterly Review",
        focus: "Role conversion and 90-day onboarding prep",
        tasks: [
          "Execute targeted applications via referrals and hiring pipelines",
          "Evaluate offers on role scope, learning curve, and compensation",
          "Conduct quarterly career review with counsellor to lock next-year goals",
        ],
        kpi: "Target role transition initiated + Q4 counsellor review completed",
      },
    ];
  }

  return [
    {
      quarter: "Q1",
      timeframe: "Months 1–3",
      title: "Academic Baseline & Exam Strategy",
      focus: `Lock target shortlist led by ${targetTitle}`,
      tasks: [
        `Map syllabus and timeline for ${exams}`,
        "Establish a 10–12 hr/week structured preparation & academic routine",
        `Explore foundational exposure in ${skills}`,
      ],
      kpi: "Diagnostic mock test completed + final shortlist of 3–4 programs",
    },
    {
      quarter: "Q2",
      timeframe: "Months 4–6",
      title: "Intensive Prep & Profile Building",
      focus: "Score improvement and co-curricular differentiation",
      tasks: [
        "Take bi-weekly timed mock tests and maintain an error-analysis log",
        `Build 1–2 tangible projects or certifications aligned with ${topOption?.domain || "chosen field"}`,
        "Shortlist backup institutions & scholarship/financial-aid options",
      ],
      kpi: "Mock scores trending in target percentile + 1 completed project",
    },
    {
      quarter: "Q3",
      timeframe: "Months 7–9",
      title: "Applications, SOPs & Entrance Attempts",
      focus: "Execution of applications and interviews",
      tasks: [
        "Submit applications across primary and safe-bet institutions before deadlines",
        "Draft Statement of Purpose / Personal Essays & prepare for PI/WAT rounds",
        "Verify all eligibility documents, transcripts, and fee-planning",
      ],
      kpi: "100% target applications submitted + 3 mock interviews completed",
    },
    {
      quarter: "Q4",
      timeframe: "Months 10–12",
      title: "Offer Evaluation & Pre-Program Readiness",
      focus: "Final selection and smooth transition",
      tasks: [
        "Compare admission offers on curriculum, fees, ROI, and location",
        "Finalize education financing / scholarships and complete enrollment",
        `Complete pre-term bridge prep in ${skills} & quarterly counsellor check-in`,
      ],
      kpi: "Final program enrolled + pre-program readiness checklist 100% done",
    },
  ];
}
