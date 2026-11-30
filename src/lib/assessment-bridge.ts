"use client";

/**
 * Lets voice mode drive the assessment card on screen: the active (unfinished) card registers a
 * controller; voice mode reads the current question and answers it exactly as a click would.
 */
export interface AssessmentSnapshot {
  phase: "intro" | "question" | "review";
  index: number;
  total: number;
  answered: number;
  section: string;
  prompt: string;
  text: string;
  options: string[];
  likert: boolean;
  firstUnanswered: number;
}

export interface AssessmentController {
  snapshot(): AssessmentSnapshot | null;
  start(): void;
  answer(value: number): void;
  back(): void;
  goTo(index: number): void;
  submit(): boolean;
  reveal(): void;
}

let current: AssessmentController | null = null;
const waiters = new Set<(c: AssessmentController) => void>();

export function registerAssessment(c: AssessmentController): () => void {
  current = c;
  waiters.forEach((w) => w(c));
  waiters.clear();
  return () => {
    if (current === c) current = null;
  };
}

export const activeAssessment = () => current;

/** Resolves with the card's controller once one is on screen (or null after `ms`). */
export function waitForAssessment(ms = 30_000): Promise<AssessmentController | null> {
  if (current) return Promise.resolve(current);
  return new Promise((resolve) => {
    const done = (c: AssessmentController | null) => {
      waiters.delete(done as (c: AssessmentController) => void);
      clearTimeout(t);
      resolve(c);
    };
    const t = setTimeout(() => done(null), ms);
    waiters.add(done as (c: AssessmentController) => void);
  });
}
