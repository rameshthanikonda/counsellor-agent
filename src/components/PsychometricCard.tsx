"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { privateStore } from "@/lib/private-storage";
import { ArrowLeft, Check, ClipboardCheck, Loader2 } from "lucide-react";
import { AssessmentSubmission, PublicInstrument } from "@/lib/types";
import { registerAssessment, type AssessmentSnapshot } from "@/lib/assessment-bridge";

interface Props {
  draftKey: string;
  onSubmit: (submission: AssessmentSubmission) => void;
  disabled?: boolean;
  completed?: boolean;
}

interface Question {
  id: string;
  section: string;
  prompt: string;
  text: string;
  options: string[];
  /** Likert answers are 1..5; multiple-choice answers are 0-based option indices. */
  likert: boolean;
}

let instrumentCache: Promise<PublicInstrument> | null = null;
const loadInstrument = () => {
  if (!instrumentCache) {
    instrumentCache = fetch("/api/assessment").then((r) => {
      if (!r.ok) throw new Error("Could not load the assessment.");
      return r.json();
    });
    instrumentCache.catch(() => (instrumentCache = null));
  }
  return instrumentCache;
};

function toQuestions(i: PublicInstrument): Question[] {
  return [
    ...i.interest.map((q) => ({ id: q.id, section: "Interests", prompt: "How much would you enjoy this?", text: q.text, options: i.scales.interest, likert: true })),
    ...i.aptitude.map((q) => ({ id: q.id, section: "Aptitude", prompt: "Choose the best answer", text: q.question, options: q.options, likert: false })),
    ...i.creative.map((q) => ({ id: q.id, section: "Creative style", prompt: "How well does this describe you?", text: q.text, options: i.scales.agree, likert: true })),
    ...i.personality.map((q) => ({ id: q.id, section: "Work style", prompt: "How accurately does this describe you?", text: q.text, options: i.scales.agree, likert: true })),
  ];
}

const storageKey = (k: string) => `cc_assessment_draft_${k}`;

export default function PsychometricCard({ draftKey, onSubmit, disabled, completed }: Props) {
  const [inst, setInst] = useState<PublicInstrument | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [step, setStep] = useState(-1); // -1 = intro, questions.length = review
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [startedAt, setStartedAt] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const advanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    loadInstrument()
      .then((i) => active && setInst(i))
      .catch((e: Error) => active && setLoadError(e.message));
    return () => {
      active = false;
    };
  }, []);

  const questions = useMemo(() => (inst ? toQuestions(inst) : []), [inst]);
  const total = questions.length;

  useEffect(() => {
    if (completed || !total) return;
    try {
      const raw = privateStore.get(storageKey(draftKey));
      if (!raw) return;
      const d = JSON.parse(raw) as { step: number; answers: Record<string, number>; startedAt: string };
      queueMicrotask(() => {
        setAnswers(d.answers || {});
        setStep(Math.min(Math.max(-1, d.step ?? -1), total));
        setStartedAt(d.startedAt || null);
      });
    } catch {
      // ignore malformed draft
    }
  }, [draftKey, completed, total]);

  useEffect(() => {
    if (completed || submitted || !startedAt) return;
    try {
      privateStore.set(storageKey(draftKey), JSON.stringify({ step, answers, startedAt }));
    } catch {
      // storage unavailable
    }
  }, [step, answers, startedAt, draftKey, completed, submitted]);

  const answered = Object.keys(answers).length;
  const sections = useMemo(() => {
    const out: { name: string; ids: string[] }[] = [];
    for (const qq of questions) {
      const last = out[out.length - 1];
      if (last && last.name === qq.section) last.ids.push(qq.id);
      else out.push({ name: qq.section, ids: [qq.id] });
    }
    return out;
  }, [questions]);
  const q = step >= 0 && step < total ? questions[step] : null;

  const choose = useCallback(
    (value: number) => {
      if (!q || disabled) return;
      setAnswers((prev) => ({ ...prev, [q.id]: value }));
      if (advanceTimer.current) clearTimeout(advanceTimer.current);
      advanceTimer.current = setTimeout(() => setStep((s) => Math.min(s + 1, total)), 220);
    },
    [q, disabled, total]
  );

  const start = () => {
    if (!startedAt) setStartedAt(new Date().toISOString());
    setStep(0);
    requestAnimationFrame(() => rootRef.current?.focus());
  };

  const submit = () => {
    if (answered < total || submitted || disabled || !inst) return;
    setSubmitted(true);
    try {
      localStorage.removeItem(storageKey(draftKey));
    } catch {
      // ignore
    }
    onSubmit({ instrumentId: inst.instrument.id, answers, startedAt: startedAt || undefined, completedAt: new Date().toISOString() });
  };

  // Voice mode drives the card through this controller (same effect as clicking).
  const live = useRef({ questions, step, answers, total, inst, done: false, submit, start });
  useEffect(() => {
    live.current = { questions, step, answers, total, inst, done: completed || submitted, submit, start };
  });
  useEffect(() => {
    if (completed || submitted || !total) return;
    return registerAssessment({
      snapshot: (): AssessmentSnapshot | null => {
        const L = live.current;
        if (!L.inst || L.done) return null;
        const qq = L.step >= 0 && L.step < L.total ? L.questions[L.step] : null;
        return {
          phase: L.step < 0 ? "intro" : qq ? "question" : "review",
          index: L.step,
          total: L.total,
          answered: Object.keys(L.answers).length,
          section: qq?.section ?? "",
          prompt: qq?.prompt ?? "",
          text: qq?.text ?? "",
          options: qq?.options ?? [],
          likert: qq?.likert ?? true,
          firstUnanswered: L.questions.findIndex((x) => L.answers[x.id] === undefined),
        };
      },
      start: () => live.current.start(),
      answer: (value: number) => {
        const L = live.current;
        const qq = L.questions[L.step];
        if (!qq || L.done) return;
        setAnswers((prev) => ({ ...prev, [qq.id]: value }));
        if (advanceTimer.current) clearTimeout(advanceTimer.current);
        advanceTimer.current = setTimeout(() => setStep((x) => Math.min(x + 1, L.total)), 220);
      },
      back: () => setStep((x) => Math.max(0, x - 1)),
      goTo: (i: number) => setStep(Math.max(0, Math.min(i, live.current.total))),
      submit: () => {
        const L = live.current;
        if (Object.keys(L.answers).length < L.total || L.done) return false;
        L.submit();
        return true;
      },
      reveal: () => rootRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }),
    });
  }, [completed, submitted, total]);

  const onKey = (e: React.KeyboardEvent) => {
    if (!q) return;
    const k = e.key.toUpperCase();
    if (q.likert && /^[1-5]$/.test(k)) choose(Number(k));
    else if (!q.likert && /^[A-D]$/.test(k) && k.charCodeAt(0) - 65 < q.options.length) choose(k.charCodeAt(0) - 65);
    else if (e.key === "ArrowLeft") setStep((s) => Math.max(0, s - 1));
    else if (e.key === "ArrowRight" && answers[q.id] !== undefined) setStep((s) => Math.min(total, s + 1));
    else return;
    e.preventDefault();
  };

  const done = completed || submitted;
  const firstUnanswered = questions.findIndex((x) => answers[x.id] === undefined);

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      onKeyDown={onKey}
      className="my-4 rounded-2xl border border-zinc-800 bg-zinc-900 overflow-hidden outline-none"
    >
      <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-zinc-800">
        <div className="flex items-center gap-2.5 min-w-0">
          <ClipboardCheck className="w-4 h-4 text-zinc-400 shrink-0" />
          <span className="text-sm font-medium text-zinc-100 truncate">{inst?.instrument.name || "Career assessment"}</span>
        </div>
        {done ? (
          <span className="inline-flex items-center gap-1 text-xs text-zinc-400"><Check className="w-3.5 h-3.5" /> Submitted</span>
        ) : q ? (
          <span className="text-xs text-zinc-400 tabular-nums">{step + 1} / {total}</span>
        ) : null}
      </div>
      {q && !done && (
        <div className="flex gap-1 px-5 pt-3" aria-hidden>
          {sections.map((sec) => {
            const n = sec.ids.filter((id) => answers[id] !== undefined).length;
            return (
              <div key={sec.name} className="flex-1">
                <div className="h-1 rounded-full bg-zinc-800 overflow-hidden">
                  <div className="h-full bg-emerald-500 transition-all duration-300" style={{ width: `${(n / sec.ids.length) * 100}%` }} />
                </div>
                <div className={`mt-1.5 text-[10px] uppercase tracking-wider ${q.section === sec.name ? "text-zinc-300" : "text-zinc-600"}`}>{sec.name}</div>
              </div>
            );
          })}
        </div>
      )}

      <div className="px-5 py-5">
        {loadError ? (
          <p className="text-sm text-red-400">{loadError}</p>
        ) : !inst ? (
          <div className="flex items-center gap-2 text-sm text-zinc-400"><Loader2 className="w-4 h-4 animate-spin" /> Loading assessment…</div>
        ) : done ? (
          <p className="text-sm text-zinc-400">Your answers were scored on the server. Your profile and matched options are in the reply.</p>
        ) : step === -1 ? (
          <div className="space-y-4">
            <p className="font-display text-[19px] text-zinc-100 leading-relaxed">
              {total} short questions in four parts. It takes about 8–10 minutes. Answer honestly — only the aptitude questions have right answers.
            </p>
            <ul className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm text-zinc-300">
              <li>Interests · {inst.interest.length}</li>
              <li>Aptitude · {inst.aptitude.length}</li>
              <li>Creative style · {inst.creative.length}</li>
              <li>Work style · {inst.personality.length}</li>
            </ul>
            <p className="text-xs text-zinc-500">{inst.instrument.licence}</p>
            <button type="button" disabled={disabled} onClick={start} className="px-4 py-2 rounded-full bg-zinc-50 text-black text-sm font-medium hover:bg-zinc-50 transition cursor-pointer disabled:opacity-50">
              {answered > 0 ? "Continue" : "Start"}
            </button>
          </div>
        ) : q ? (
          <div className="animate-fade-up" key={q.id}>
            <div className="text-xs text-zinc-500">{q.prompt}</div>
            <h4 className="mt-2 font-display text-[22px] leading-snug text-zinc-50">{q.text}</h4>
            <div className="mt-5 grid gap-2" role="radiogroup" aria-label={q.text}>
              {q.options.map((opt, i) => {
                const value = q.likert ? i + 1 : i;
                const active = answers[q.id] === value;
                return (
                  <button
                    key={opt}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={disabled}
                    onClick={() => choose(value)}
                    className={`flex items-center gap-3 w-full text-left px-4 py-3 rounded-xl border text-sm transition cursor-pointer ${
                      active ? "border-emerald-500 bg-emerald-500/10 text-zinc-50" : "border-zinc-800 bg-zinc-950/40 text-zinc-200 hover:border-zinc-600 hover:bg-zinc-800/60"
                    }`}
                  >
                    <kbd className={`w-6 h-6 shrink-0 rounded-md text-xs flex items-center justify-center font-mono ${active ? "bg-emerald-500 text-zinc-950" : "bg-zinc-800 text-zinc-400"}`}>
                      {q.likert ? i + 1 : String.fromCharCode(65 + i)}
                    </kbd>
                    <span>{opt}</span>
                  </button>
                );
              })}
            </div>
            <div className="mt-5 flex items-center justify-between text-xs text-zinc-500">
              <button type="button" onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step === 0} className="inline-flex items-center gap-1 hover:text-zinc-200 disabled:opacity-40 cursor-pointer">
                <ArrowLeft className="w-3.5 h-3.5" /> Previous
              </button>
              <span className="hidden sm:inline">Press {q.likert ? "1–5" : "A–D"} to answer</span>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-[15px] text-zinc-100">
              {answered === total ? "All done. Submit to see your profile and matched options." : `${total - answered} question(s) still need an answer.`}
            </p>
            <div className="flex flex-wrap gap-2">
              {answered < total ? (
                <button type="button" onClick={() => setStep(firstUnanswered)} className="px-4 py-2 rounded-full border border-zinc-700 text-sm text-zinc-100 hover:bg-zinc-800 cursor-pointer">
                  Go to unanswered
                </button>
              ) : (
                <button type="button" disabled={disabled} onClick={submit} className="px-4 py-2 rounded-full bg-zinc-50 text-black text-sm font-medium hover:bg-zinc-50 transition cursor-pointer disabled:opacity-50">
                  Submit assessment
                </button>
              )}
              <button type="button" onClick={() => setStep(total - 1)} className="px-4 py-2 rounded-full text-sm text-zinc-400 hover:text-zinc-100 cursor-pointer">
                Review last answer
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
