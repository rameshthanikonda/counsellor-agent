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

export interface PsychometricScores {
  riasec: RiasecScores;
  aptitude: AptitudeScores;
  personality: PersonalityScores;
  topHollandCode: string;
  summary: string;
  assessmentCompleted: boolean;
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
}

export interface ActionMilestone {
  quarter: "Q1" | "Q2" | "Q3" | "Q4";
  timeframe: string;
  title: string;
  focus: string;
  tasks: string[];
  kpi: string;
}

export interface CounsellingReport {
  reportId: string;
  generatedAt: string;
  learnerProfile: LearnerProfile;
  psychometricScores: PsychometricScores;
  shortlistedOptions: MatchedOption[];
  actionPlan: ActionMilestone[];
  counsellorSummary: string;
  guardrails: string[];
  humanCheckpointStatus: string;
}

export type WorkflowStage = "LEARNER" | "ASSESS" | "INTERPRET" | "COMPARE" | "PLAN";

export interface SessionState {
  stage: WorkflowStage;
  profile: LearnerProfile;
  psychometricScores?: PsychometricScores;
  shortlistedOptions?: MatchedOption[];
  actionPlan?: ActionMilestone[];
  report?: CounsellingReport;
}

export interface ChatAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  data: string;
  kind: "pdf" | "image" | "text";
}

export interface CareerVisualData {
  title: string;
  subtitle: string;
  skills: string[];
  tools: string[];
  salaryRange: string;
  growthOutlook: string;
  accentColor: string;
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
  actionPlanData?: ActionMilestone[];
  careerVisualData?: CareerVisualData;
  reportData?: CounsellingReport;
}
