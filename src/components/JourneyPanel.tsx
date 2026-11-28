"use client";

import React from "react";
import {
  Activity,
  Check,
  CheckCircle2,
  Cpu,
  FileText,
  Sparkles,
  Star,
} from "lucide-react";
import { SessionState } from "@/lib/types";

interface JourneyPanelProps {
  sessionState: SessionState;
  satisfactionScore: number | null;
  onRateSatisfaction: (score: number) => void;
  onTriggerStep?: (prompt: string) => void;
}

export function computeAgenticSteps(sessionState: SessionState) {
  const profileCount = Object.values(sessionState.profile || {}).filter(
    (v) => v !== undefined && v !== "" && (!Array.isArray(v) || v.length > 0)
  ).length;
  const hasIntake = profileCount > 0 || sessionState.stage !== "LEARNER";
  const hasAssess = Boolean(sessionState.psychometricScores?.assessmentCompleted);
  const hasMatch = Boolean(
    sessionState.shortlistedOptions && sessionState.shortlistedOptions.length > 0
  );
  const hasPlan = Boolean(sessionState.actionPlan && sessionState.actionPlan.length > 0);
  const hasReport = Boolean(sessionState.report);

  const steps = [
    {
      id: "intake",
      num: 1,
      title: "Learner Intake",
      detail: profileCount > 0 ? `${profileCount} profile signals captured` : "Share goals & background",
      done: hasIntake,
      prompt: "Help me set up my learner profile with my education, interests, and budget.",
    },
    {
      id: "assess",
      num: 2,
      title: "Strengths Engine",
      detail: hasAssess
        ? `Holland Code: ${sessionState.psychometricScores?.topHollandCode}`
        : "RIASEC & aptitude check-in",
      done: hasAssess,
      prompt: "Start with my interactive Interest, Aptitude & Personality psychometric assessment.",
    },
    {
      id: "match",
      num: 3,
      title: "AI Course Matcher",
      detail: hasMatch
        ? `Top fit: ${sessionState.shortlistedOptions?.[0]?.matchScore ?? 90}% match`
        : "Cosine similarity & ROI ranking",
      done: hasMatch,
      prompt: "Match and shortlist the best courses or career paths for my profile.",
    },
    {
      id: "plan",
      num: 4,
      title: "Strategic Roadmap",
      detail: hasPlan ? "4-Quarter execution plan ready" : "12-month visual milestones",
      done: hasPlan,
      prompt: "/roadmap",
    },
    {
      id: "report",
      num: 5,
      title: "Counselling Dossier",
      detail: hasReport
        ? `Report ${sessionState.report?.reportId} ready`
        : "Downloadable green PDF report",
      done: hasReport,
      prompt: "Please generate my Career Counselling Report now.",
    },
  ];

  const completedCount = steps.filter((s) => s.done).length;
  const completionPct = Math.round((completedCount / steps.length) * 100);
  const activeIndex = steps.findIndex((s) => !s.done);

  return { steps, completedCount, completionPct, activeIndex };
}

export default function JourneyPanel({
  sessionState,
  satisfactionScore,
  onRateSatisfaction,
  onTriggerStep,
}: JourneyPanelProps) {
  const { steps, completedCount, completionPct, activeIndex } =
    computeAgenticSteps(sessionState);

  return (
    <div className="flex flex-col gap-3.5 w-full">
      {/* Agentic Progress Tracker */}
      <div className="rounded-2xl border border-zinc-800/80 bg-black/70 p-3 sm:p-4">
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-emerald-400 shrink-0" />
            <h2 className="text-xs font-semibold text-white tracking-tight">
              Agentic Progress
            </h2>
          </div>
          <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-[11px] font-mono font-semibold text-emerald-400">
            {completionPct}%
          </span>
        </div>

        {/* Completion Progress Bar */}
        <div className="h-1.5 w-full rounded-full bg-zinc-900 overflow-hidden mb-3.5">
          <div
            className="h-full bg-emerald-500 transition-all duration-300 ease-out rounded-full"
            style={{ width: `${completionPct}%` }}
          />
        </div>

        <div className="space-y-1.5">
          {steps.map((step, idx) => {
            const isCurrent = idx === activeIndex;
            return (
              <button
                key={step.id}
                type="button"
                onClick={() => {
                  if (!step.done && onTriggerStep) {
                    onTriggerStep(step.prompt);
                  }
                }}
                className={`w-full text-left flex items-start gap-2.5 p-2 rounded-xl transition ${
                  isCurrent
                    ? "bg-emerald-500/10 border border-emerald-500/25 cursor-pointer"
                    : step.done
                    ? "bg-zinc-900/50 border border-zinc-800/60 cursor-default"
                    : "border border-transparent hover:bg-zinc-900/40 cursor-pointer"
                }`}
              >
                <div
                  className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-semibold shrink-0 mt-0.5 ${
                    step.done
                      ? "bg-emerald-500 text-black"
                      : isCurrent
                      ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/40"
                      : "bg-zinc-900 text-zinc-500 border border-zinc-800"
                  }`}
                >
                  {step.done ? <Check className="w-3 h-3 stroke-[2.5]" /> : step.num}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className={`text-xs font-medium ${
                        isCurrent || step.done ? "text-white" : "text-zinc-400"
                      }`}
                    >
                      {step.title}
                    </span>
                    {isCurrent && (
                      <span className="inline-flex items-center gap-1 text-[10px] text-emerald-400">
                        <Activity className="w-2.5 h-2.5" />
                        Next
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-zinc-500 leading-snug truncate">
                    {step.detail}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        <div className="mt-3 pt-2.5 border-t border-zinc-900 flex items-center justify-between text-[11px] text-zinc-500">
          <span>Stages completed</span>
          <span className="text-zinc-300 font-medium">
            {completedCount} / {steps.length}
          </span>
        </div>
      </div>

      {/* Your Outputs */}
      <div className="rounded-2xl border border-zinc-800/80 bg-black/70 p-3 sm:p-4">
        <div className="flex items-center gap-2 mb-3">
          <FileText className="w-4 h-4 text-zinc-400 shrink-0" />
          <h2 className="text-xs font-semibold text-white tracking-tight">Live Outputs</h2>
        </div>

        <div className="space-y-2">
          {[
            { label: "Counselling report", done: Boolean(sessionState.report) },
            {
              label: "Shortlisted courses or roles",
              done: Boolean(sessionState.shortlistedOptions?.length),
            },
            {
              label: "12-month action plan",
              done: Boolean(sessionState.actionPlan?.length),
            },
            {
              label: "Psychometric signature",
              done: Boolean(sessionState.psychometricScores?.assessmentCompleted),
            },
          ].map((item) => (
            <div
              key={item.label}
              className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-black/70 border border-zinc-900 text-xs"
            >
              <span className={item.done ? "text-zinc-100" : "text-zinc-500"}>{item.label}</span>
              <CheckCircle2
                className={`w-4 h-4 shrink-0 transition-colors ${
                  item.done ? "text-emerald-400" : "text-zinc-800"
                }`}
              />
            </div>
          ))}
        </div>

        {/* Learner Satisfaction Score */}
        <div className="mt-3 pt-3 border-t border-zinc-900">
          <div className="flex items-center justify-between text-[11px] text-zinc-400 mb-1.5">
            <span className="inline-flex items-center gap-1">
              <Sparkles className="w-3 h-3 text-emerald-400" />
              Satisfaction score
            </span>
            {satisfactionScore && (
              <span className="text-emerald-400 font-medium">{satisfactionScore}/5</span>
            )}
          </div>
          <div className="flex items-center gap-1">
            {[1, 2, 3, 4, 5].map((star) => (
              <button
                key={star}
                type="button"
                onClick={() => onRateSatisfaction(star)}
                className="p-1 rounded-md hover:bg-zinc-900 transition cursor-pointer"
                title={`Rate ${star} out of 5`}
                aria-label={`Rate ${star} out of 5`}
              >
                <Star
                  className={`w-3.5 h-3.5 transition ${
                    satisfactionScore && star <= satisfactionScore
                      ? "text-emerald-400 fill-emerald-400"
                      : "text-zinc-700 hover:text-zinc-400"
                  }`}
                />
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
