"use client";

import React, { useState } from "react";
import { CheckCircle2, Sparkles, Zap } from "lucide-react";

interface PsychometricCardProps {
  onSubmit: (summaryMessage: string, ratings: Record<string, number>) => void;
  disabled?: boolean;
}

interface StrengthCluster {
  id: string;
  label: string;
  hint: string;
  weights: Record<string, number>;
}

const STRENGTH_CLUSTERS: StrengthCluster[] = [
  {
    id: "tech",
    label: "AI, Coding & Systems",
    hint: "Building apps, models, or architectures",
    weights: { technicalSpatialComfort: 5, handsOnBuilding: 5, researchAndAnalysis: 4 },
  },
  {
    id: "data",
    label: "Data, Math & Research",
    hint: "Analytics, experiments, and problem-solving",
    weights: { researchAndAnalysis: 5, quantComfort: 5, analyticalComfort: 5 },
  },
  {
    id: "design",
    label: "Design, UX & Storytelling",
    hint: "Visuals, interfaces, and creative products",
    weights: { creativeDesign: 5, creativeProblemSolving: 5, verbalComfort: 4 },
  },
  {
    id: "lead",
    label: "Product, Strategy & Leadership",
    hint: "Pitching, leading teams, and growth",
    weights: { leadingAndPersuading: 5, verbalComfort: 5, organizingAndData: 4 },
  },
  {
    id: "people",
    label: "Mentoring, Teaching & Impact",
    hint: "Coaching, education, or healthcare",
    weights: { helpingAndTeaching: 5, verbalComfort: 4 },
  },
  {
    id: "finance",
    label: "Finance, Ops & Structured Systems",
    hint: "Planning, budgets, and execution",
    weights: { organizingAndData: 5, quantComfort: 4, leadingAndPersuading: 4 },
  },
];

const ALL_KEYS = [
  "researchAndAnalysis",
  "creativeDesign",
  "helpingAndTeaching",
  "leadingAndPersuading",
  "handsOnBuilding",
  "organizingAndData",
  "quantComfort",
  "verbalComfort",
  "technicalSpatialComfort",
];

export default function PsychometricCard({ onSubmit, disabled }: PsychometricCardProps) {
  const [selected, setSelected] = useState<string[]>(["tech"]);
  const [goalNote, setGoalNote] = useState("");
  const [submitted, setSubmitted] = useState(false);

  const toggleCluster = (id: string) => {
    if (submitted || disabled) return;
    setSelected((prev) =>
      prev.includes(id) ? (prev.length > 1 ? prev.filter((item) => item !== id) : prev) : [...prev, id]
    );
  };

  const handleAnalyze = () => {
    if (submitted || disabled || selected.length === 0) return;
    setSubmitted(true);

    const ratings: Record<string, number> = {};
    for (const k of ALL_KEYS) ratings[k] = 2;

    for (const id of selected) {
      const cluster = STRENGTH_CLUSTERS.find((c) => c.id === id);
      if (!cluster) continue;
      for (const [k, v] of Object.entries(cluster.weights)) {
        ratings[k] = Math.max(ratings[k] ?? 2, v);
      }
    }

    const pickedLabels = STRENGTH_CLUSTERS.filter((c) => selected.includes(c.id))
      .map((c) => c.label)
      .join(", ");
    const formatted = ALL_KEYS.map((k) => `${k} (${k}): ${ratings[k]}/5`).join("; ");
    const goalClause = goalNote.trim() ? ` Target goal: ${goalNote.trim()}.` : "";

    onSubmit(
      `Here are my Psychometric Assessment ratings (1=Low, 5=High) for [${pickedLabels}]: ${formatted}.${goalClause} Please score my profile and shortlist my best-fit options.`,
      ratings
    );
  };

  return (
    <div className="my-4 rounded-2xl border border-zinc-800 bg-[#09090b] p-4 sm:p-5 shadow-lg">
      <div className="flex items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 flex items-center justify-center">
            <Sparkles className="w-3.5 h-3.5" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white">AI Strengths &amp; Career Profiler</h3>
            <p className="text-[11px] text-zinc-500">
              {submitted ? "Profile analyzed" : "Tap what energizes you — instant AI matching"}
            </p>
          </div>
        </div>

        {submitted && (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 bg-emerald-500/10 border border-emerald-500/25 px-2.5 py-1 rounded-full">
            <CheckCircle2 className="w-3.5 h-3.5" /> Done
          </span>
        )}
      </div>

      {submitted ? (
        <p className="text-xs text-zinc-400">
          Your strengths signature has been scored and matched to your top pathways.
        </p>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {STRENGTH_CLUSTERS.map((cluster) => {
              const active = selected.includes(cluster.id);
              return (
                <button
                  key={cluster.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => toggleCluster(cluster.id)}
                  className={`text-left p-2.5 rounded-xl border transition cursor-pointer ${
                    active
                      ? "bg-emerald-500/15 border-emerald-500/45 text-white"
                      : "bg-black/60 border-zinc-800 text-zinc-300 hover:bg-zinc-900 hover:border-zinc-700"
                  }`}
                >
                  <div className="text-xs font-semibold">{cluster.label}</div>
                  <div className="text-[11px] text-zinc-400 mt-0.5">{cluster.hint}</div>
                </button>
              );
            })}
          </div>

          <input
            type="text"
            value={goalNote}
            onChange={(e) => setGoalNote(e.target.value)}
            placeholder="Optional: current stage or goal (e.g. 12th PCM, AI switch, UX)"
            className="w-full rounded-xl border border-zinc-800 bg-black px-3.5 py-2 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-zinc-600"
          />

          <button
            type="button"
            disabled={disabled || selected.length === 0}
            onClick={handleAnalyze}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition cursor-pointer disabled:opacity-50"
          >
            <Zap className="w-3.5 h-3.5" />
            Analyze My Strengths &amp; Match Pathways
          </button>
        </div>
      )}
    </div>
  );
}
