export type LearnerType = "UG_STUDENT" | "PG_STUDENT" | "WORKING_PROFESSIONAL";

export interface LearnerProfile {
  name?: string;
  learnerType?: LearnerType;
  currentEducation?: string;
  streamOrRole?: string;
  gradesOrExperience?: string;
  budgetInrLakhs?: number;
  preferredLocation?: string;
  preferredMode?: string;
  interests?: string[];
  constraints?: string;
  goals?: string;
}

export interface RiasecScores {
  Realistic: number;
  Investigative: number;
  Artistic: number;
  Social: number;
  Enterprising: number;
  Conventional: number;
}

export interface AptitudeScores {
  Quantitative: number;
  Verbal: number;
  Analytical: number;
  SpatialTechnical: number;
  Creative: number;
}

export interface PersonalityScores {
  Openness: number;
  Conscientiousness: number;
  Extraversion: number;
  Agreeableness: number;
  EmotionalStability: number;
}

export interface AssessmentQuality {
  /** True when answers show too little variation to be interpretable (e.g. same rating everywhere). */
  lowDifferentiation: boolean;
  /** Seconds taken; very fast completion is flagged. */
  durationSec?: number;
  tooFast: boolean;
  itemsAnswered: number;
  itemsTotal: number;
  notes: string[];
}

export interface PsychometricScores {
  riasec: RiasecScores;
  aptitude: AptitudeScores;
  personality: PersonalityScores;
  topHollandCode: string;
  summary: string;
  assessmentCompleted: boolean;
  /** Instrument identity and licence status (guardrail: instruments only under valid licence). */
  instrument?: { id: string; name: string; version: string; licence: string };
  /** Aptitude raw results: correct / attempted per area. */
  aptitudeRaw?: Record<keyof AptitudeScores, { correct: number; total: number }>;
  quality?: AssessmentQuality;
  completedAt?: string;
  /** Plain-language meaning of each letter of the Holland code (from the instrument data). */
  topHollandMeanings?: string[];
}

/** Public (client-safe) view of the assessment instrument — never contains the answer key. */
export interface PublicInstrument {
  instrument: { id: string; name: string; version: string; licence: string };
  scales: { interest: string[]; agree: string[] };
  interest: { id: string; text: string }[];
  aptitude: { id: string; area: string; question: string; options: string[] }[];
  creative: { id: string; text: string }[];
  personality: { id: string; text: string }[];
}

/** Raw answers submitted from the in-chat assessment. Keys are item ids. */
export interface AssessmentSubmission {
  instrumentId: string;
  answers: Record<string, number>;
  startedAt?: string;
  completedAt?: string;
}

export interface CourseOrCareerOption {
  id: string;
  title: string;
  category: "UG" | "PG" | "CAREER";
  domain: string;
  providerOrPath: string;
  duration: string;
  feesInrLakhs: number;
  feesDisplay: string;
  eligibility: string;
  /** Streams / backgrounds that are eligible (used for eligibility filtering). */
  eligibleStreams?: string[];
  entranceExams: string;
  medianOutcomeSalaryLpa: string;
  growthOutlook: string;
  riasecVector: RiasecScores;
  aptitudeWeights: AptitudeScores;
  keySkills: string[];
  highlights: string;
}

export interface MatchedOption extends CourseOrCareerOption {
  matchScore: number;
  matchReasons: string[];
  affordabilityStatus: "Within Budget" | "Stretch" | "Above Budget" | "Not Specified";
  eligibilityStatus?: "Eligible" | "Check Eligibility" | "Not Eligible";
  /** What the score was based on, so the learner sees how it was computed. */
  basis?: "assessment+profile" | "profile-only";
}

export type MilestoneStatus = "not_started" | "in_progress" | "done" | "blocked";

export interface ActionMilestone {
  quarter: "Q1" | "Q2" | "Q3" | "Q4";
  timeframe: string;
  title: string;
  focus: string;
  tasks: string[];
  kpi: string;
  status?: MilestoneStatus;
  startDate?: string;
  endDate?: string;
  /** Indices of tasks the learner has ticked off. */
  tasksDone?: number[];
  /** Main risk for this quarter and how to handle it. */
  risk?: string;
}

export interface KeyDate {
  date: string; // YYYY-MM-DD or YYYY-MM
  label: string;
  kind: "exam" | "application" | "review" | "milestone";
}

export interface PlanMeta {
  target?: string;
  weeklyHours?: number;
  rationale?: string;
  keyDates?: KeyDate[];
  personalised?: boolean;
}

export type ReviewStatus = "DRAFT" | "PENDING_REVIEW" | "APPROVED" | "CHANGES_REQUESTED";

export interface CounsellingReport {
  reportId: string;
  generatedAt: string;
  learnerProfile: LearnerProfile;
  /** Absent when the learner has not completed the assessment — never filled with defaults. */
  psychometricScores?: PsychometricScores;
  shortlistedOptions: MatchedOption[];
  actionPlan: ActionMilestone[];
  targetOptionTitle?: string;
  counsellorSummary: string;
  guardrails: string[];
  humanCheckpointStatus: string;
  reviewStatus?: ReviewStatus;
  reviewerName?: string;
  reviewerNotes?: string;
  reviewedAt?: string;
}

export interface QuarterlyReview {
  id: string;
  date: string;
  quarter: "Q1" | "Q2" | "Q3" | "Q4";
  milestoneUpdates: { quarter: string; status: MilestoneStatus; note?: string }[];
  summary: string;
  nextReviewDate: string;
}

export type WorkflowStage = "LEARNER" | "ASSESS" | "INTERPRET" | "COMPARE" | "PLAN";

export interface SessionState {
  stage: WorkflowStage;
  profile: LearnerProfile;
  psychometricScores?: PsychometricScores;
  shortlistedOptions?: MatchedOption[];
  actionPlan?: ActionMilestone[];
  planTargetTitle?: string;
  planMeta?: PlanMeta;
  report?: CounsellingReport;
  reviews?: QuarterlyReview[];
  satisfactionScore?: number;
}

export interface ChatAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  data: string;
  /** "doc" = Word file sent as base64; the server converts it to text. */
  kind: "pdf" | "image" | "text" | "doc";
}

export interface ComparisonData {
  options: MatchedOption[];
  criteria: string[];
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: string;
  attachments?: ChatAttachment[];
  toolUsed?: string[];
  showPsychometricWidget?: boolean;
  shortlistedPreview?: MatchedOption[];
  comparisonData?: ComparisonData;
  assessmentResult?: PsychometricScores;
  actionPlanData?: ActionMilestone[];
  planMeta?: PlanMeta;
  reportData?: CounsellingReport;
  /** Set when the reply was produced without the language model (all models unavailable). */
  offline?: boolean;
  /** Said out loud in a live voice conversation (the transcript is added to the chat when it ends). */
  voice?: boolean;
  /** Real agent activity for this turn (tools, memory, verification) with timings. */
  activity?: { label: string; ms?: number; ok?: boolean }[];
  durationMs?: number;
  memoriesSaved?: string[];
  sources?: WebSource[];
  openLinks?: OpenLink[];
  automationCard?: AutomationCard;
  documentFacts?: DocumentFacts[];
}

/** A web page the agent searched or read during a turn (shown as the answer's sources). */
export interface WebSource {
  title: string;
  url: string;
  domain: string;
  kind: "read" | "search";
}

/** Something the agent does on the learner's screen (from the control_app tool). */
export interface UiAction {
  action: "open_panel" | "close_panel" | "new_chat" | "theme" | "sidebar" | "start_assessment" | "scroll" | "fill";
  panel?: "journey" | "followups" | "settings" | "profile" | "lab" | "plugins" | "humanSupport";
  theme?: "light" | "dark";
  open?: boolean;
  url?: string;
  title?: string;
  to?: "top" | "bottom";
  /** open_panel "settings": which tab of Settings to show */
  tab?: "general" | "personalization" | "connectors" | "data" | "security" | "developer";
  /** fill: set these controls of the open screen (ids from the screen snapshot). */
  steps?: { id: string; value?: string }[];
}

/** A page the agent suggests the learner opens in their own browser. */
export interface OpenLink {
  url: string;
  title: string;
  reason: string;
}

/** Confirmation card for an automation the agent scheduled from chat. */
export interface AutomationCard {
  id: string;
  title: string;
  schedule: string;
  nextRunAt: string | null;
}

/** What the document reader extracted from one uploaded file, and what it saved. */
export interface DocumentFacts {
  fileName: string;
  documentType: "marksheet" | "transcript" | "cv_resume" | "certificate" | "admit_card_or_scorecard" | "offer_or_experience_letter" | "id_document" | "other";
  readable: boolean;
  personName?: string;
  institutionOrBoard?: string;
  qualification?: string;
  stream?: string;
  year?: string;
  subjects?: { name: string; marks: string }[];
  overall?: string;
  examScore?: string;
  skills?: string[];
  experience?: string;
  certifications?: string[];
  notes?: string[];
  confidence: "high" | "medium" | "low";
  /** Profile fields filled from this document. */
  saved: string[];
  /** Differences from what the learner said, or reasons nothing was saved. */
  conflicts: string[];
  /** True when nothing may be saved from this file (someone else's, or unreadable). */
  rejected?: boolean;
}
