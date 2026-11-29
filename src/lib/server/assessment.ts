/**
 * Server-side scoring for the assessment instrument. Items, Holland meanings, quality thresholds and the
 * aptitude answer key are loaded from /data through the repository — nothing is hardcoded here, and the
 * key never reaches the browser.
 */
import "server-only";
import { getAnswerKey, getInstrument, Instrument } from "./repository";
import { AptitudeScores, AssessmentSubmission, PersonalityScores, PsychometricScores, PublicInstrument, RiasecScores } from "../types";

type RiasecKey = keyof RiasecScores;
type TraitKey = keyof PersonalityScores;
type AptitudeKey = "Quantitative" | "Verbal" | "Analytical" | "SpatialTechnical";

/** Client-safe view of the instrument (no answer key, no scoring metadata). */
export async function publicInstrument(): Promise<PublicInstrument> {
  const i = await getInstrument();
  return {
    instrument: i.instrument,
    scales: i.scales,
    interest: i.interest.map(({ id, text }) => ({ id, text })),
    aptitude: i.aptitude.map(({ id, area, question, options }) => ({ id, area, question, options })),
    creative: i.creative,
    personality: i.personality.map(({ id, text }) => ({ id, text })),
  };
}

export async function hollandMeaning(letter: string): Promise<string> {
  return (await getInstrument()).hollandLabels[letter] || letter;
}

export class AssessmentValidationError extends Error {}

const likertToPct = (mean: number) => Math.round(((mean - 1) / 4) * 100);
const isLikert = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 5;

export async function scoreAssessment(sub: AssessmentSubmission): Promise<PsychometricScores> {
  const inst: Instrument = await getInstrument();
  const key = await getAnswerKey();
  const INSTRUMENT = inst.instrument;
  const INTEREST_ITEMS = inst.interest;
  const APTITUDE_ITEMS = inst.aptitude;
  const CREATIVE_ITEMS = inst.creative;
  const PERSONALITY_ITEMS = inst.personality;
  const TOTAL_ITEMS = INTEREST_ITEMS.length + APTITUDE_ITEMS.length + CREATIVE_ITEMS.length + PERSONALITY_ITEMS.length;
  const APTITUDE_KEY = key.aptitudeKey;
  if (key.instrumentId !== INSTRUMENT.id) throw new Error("Answer key does not match the instrument.");
  if (!sub || sub.instrumentId !== INSTRUMENT.id || typeof sub.answers !== "object" || sub.answers === null) {
    throw new AssessmentValidationError("Unknown or malformed assessment submission.");
  }
  const a = sub.answers;

  // ---- Interests (RIASEC): mean of 4 Likert items per scale ----
  const missing: string[] = [];
  const riasecSums: Record<RiasecKey, number[]> = {
    Realistic: [], Investigative: [], Artistic: [], Social: [], Enterprising: [], Conventional: [],
  };
  for (const item of INTEREST_ITEMS) {
    const v = a[item.id];
    if (!isLikert(v)) missing.push(item.id);
    else riasecSums[item.scale].push(v);
  }
  // ---- Personality (IPIP): reverse-keyed items are 6 − x ----
  const traitVals: Record<TraitKey, number[]> = {
    Openness: [], Conscientiousness: [], Extraversion: [], Agreeableness: [], EmotionalStability: [],
  };
  for (const item of PERSONALITY_ITEMS) {
    const v = a[item.id];
    if (!isLikert(v)) missing.push(item.id);
    else traitVals[item.trait].push(item.reverse ? 6 - v : v);
  }
  const creativeVals: number[] = [];
  for (const item of CREATIVE_ITEMS) {
    const v = a[item.id];
    if (!isLikert(v)) missing.push(item.id);
    else creativeVals.push(v);
  }
  // ---- Aptitude: objective, percent correct per area ----
  const raw: Record<AptitudeKey, { correct: number; total: number }> = {
    Quantitative: { correct: 0, total: 0 },
    Verbal: { correct: 0, total: 0 },
    Analytical: { correct: 0, total: 0 },
    SpatialTechnical: { correct: 0, total: 0 },
  };
  for (const item of APTITUDE_ITEMS) {
    const v = a[item.id];
    raw[item.area].total += 1;
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v >= item.options.length) {
      missing.push(item.id);
      continue;
    }
    if (v === APTITUDE_KEY[item.id]) raw[item.area].correct += 1;
  }

  if (missing.length > 0) {
    throw new AssessmentValidationError(`Assessment incomplete: ${missing.length} of ${TOTAL_ITEMS} items unanswered.`);
  }

  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const riasec = Object.fromEntries(
    (Object.keys(riasecSums) as RiasecKey[]).map((k) => [k, likertToPct(mean(riasecSums[k]))])
  ) as unknown as RiasecScores;
  const personality = Object.fromEntries(
    (Object.keys(traitVals) as TraitKey[]).map((k) => [k, likertToPct(mean(traitVals[k]))])
  ) as unknown as PersonalityScores;
  const pct = (r: { correct: number; total: number }) => Math.round((r.correct / r.total) * 100);
  const aptitude: AptitudeScores = {
    Quantitative: pct(raw.Quantitative),
    Verbal: pct(raw.Verbal),
    Analytical: pct(raw.Analytical),
    SpatialTechnical: pct(raw.SpatialTechnical),
    Creative: likertToPct(mean(creativeVals)),
  };

  // ---- Holland code: top three interest scales (ties keep RIASEC order) ----
  const order: RiasecKey[] = ["Realistic", "Investigative", "Artistic", "Social", "Enterprising", "Conventional"];
  const sorted = [...order].sort((x, y) => riasec[y] - riasec[x]);
  const topHollandCode = sorted.slice(0, 3).map((k) => k[0]).join("-");

  // ---- Response quality checks ----
  const likertIds = [...INTEREST_ITEMS, ...PERSONALITY_ITEMS, ...CREATIVE_ITEMS].map((i) => i.id);
  const likertVals = likertIds.map((id) => a[id]);
  const straightLined = new Set(likertVals).size === 1;
  const spread = riasec[sorted[0]] - riasec[sorted[5]];
  const lowDifferentiation = straightLined || spread < key.quality.lowDifferentiationSpread;
  let durationSec: number | undefined;
  if (sub.startedAt && sub.completedAt) {
    const d = (Date.parse(sub.completedAt) - Date.parse(sub.startedAt)) / 1000;
    if (Number.isFinite(d) && d >= 0) durationSec = Math.round(d);
  }
  const tooFast = durationSec !== undefined && durationSec < key.quality.minSecondsForCarefulCompletion;
  const notes: string[] = [];
  if (straightLined) notes.push("The same rating was given to every statement, so the profile cannot be interpreted reliably.");
  else if (spread < key.quality.lowDifferentiationSpread) notes.push("Interest scores are very even; the Holland code is less decisive and should be discussed with a counsellor.");
  if (tooFast) notes.push(`Completed in ${durationSec}s, which is faster than a careful reading allows; consider retaking it.`);

  const topApt = (Object.keys(aptitude) as (keyof AptitudeScores)[])
    .filter((k) => k !== "Creative")
    .sort((x, y) => aptitude[y] - aptitude[x]);
  const summary =
    `Holland code ${topHollandCode} (${sorted[0]} ${riasec[sorted[0]]}, ${sorted[1]} ${riasec[sorted[1]]}, ${sorted[2]} ${riasec[sorted[2]]} out of 100). ` +
    `Aptitude: ${topApt.map((k) => `${k} ${raw[k as AptitudeKey].correct}/${raw[k as AptitudeKey].total}`).join(", ")}; ` +
    `self-rated creativity ${aptitude.Creative}/100. ` +
    `Leading interest: ${inst.hollandLabels[topHollandCode[0]] || topHollandCode[0]}.`;

  return {
    riasec,
    aptitude,
    personality,
    topHollandCode,
    summary,
    assessmentCompleted: true,
    instrument: { ...INSTRUMENT },
    aptitudeRaw: { ...raw, Creative: { correct: 0, total: 0 } },
    quality: {
      lowDifferentiation,
      durationSec,
      tooFast,
      itemsAnswered: TOTAL_ITEMS,
      itemsTotal: TOTAL_ITEMS,
      notes,
    },
    completedAt: sub.completedAt || new Date().toISOString(),
    topHollandMeanings: topHollandCode.split("-").map((l) => inst.hollandLabels[l] || l),
  };
}
