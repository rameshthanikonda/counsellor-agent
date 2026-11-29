"use client";

import React from "react";
import { Info } from "lucide-react";
import { PsychometricScores } from "@/lib/types";

const LABELS: Record<string, string> = { SpatialTechnical: "Spatial / technical", EmotionalStability: "Emotional stability" };
/** Standard RIASEC letter names (fallback for sessions saved before meanings were stored). */
const RIASEC_NAMES: Record<string, string> = { R: "Realistic", I: "Investigative", A: "Artistic", S: "Social", E: "Enterprising", C: "Conventional" };

function Bars({ title, data, raw }: { title: string; data: Record<string, number>; raw?: Record<string, { correct: number; total: number }> }) {
  return (
    <div className="min-w-0">
      <div className="text-xs font-medium text-zinc-400 mb-2.5">{title}</div>
      <div className="space-y-2">
        {Object.entries(data).map(([k, v]) => (
          <div key={k} className="grid grid-cols-[118px_1fr_36px] items-center gap-2.5 text-xs">
            <span className="text-zinc-300 truncate">{LABELS[k] || k}</span>
            <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden" title={`${LABELS[k] || k}: ${v}`}>
              <div className="h-full rounded-full bg-zinc-200" style={{ width: `${Math.max(2, v)}%` }} />
            </div>
            <span className="text-right text-zinc-400 tabular-nums">{raw?.[k]?.total ? `${raw[k].correct}/${raw[k].total}` : v}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function AssessmentResultCard({ scores }: { scores: PsychometricScores }) {
  const letters = scores.topHollandCode.split("-");
  return (
    <div className="my-4 rounded-2xl border border-zinc-800 bg-zinc-900 overflow-hidden">
      <div className="px-5 py-4 border-b border-zinc-800">
        <div className="text-xs text-zinc-500">Your profile</div>
        <div className="mt-0.5 flex items-baseline gap-3">
          <span className="text-2xl font-semibold tracking-wide text-zinc-50">{scores.topHollandCode}</span>
          <span className="text-xs text-zinc-500">Holland code · {scores.instrument?.name || "assessment"}</span>
        </div>
        <ol className="mt-3 space-y-1">
          {letters.map((l, i) => (
            <li key={l} className="text-sm text-zinc-300">
              <span className="text-zinc-500 mr-2">{i + 1}.</span>
              {scores.topHollandMeanings?.[i] || RIASEC_NAMES[l] || l}
            </li>
          ))}
        </ol>
      </div>
      <div className="px-5 py-4 grid grid-cols-1 md:grid-cols-3 gap-6">
        <Bars title="Interests" data={scores.riasec as unknown as Record<string, number>} />
        <Bars title="Aptitude (correct)" data={scores.aptitude as unknown as Record<string, number>} raw={scores.aptitudeRaw as unknown as Record<string, { correct: number; total: number }>} />
        <Bars title="Work style" data={scores.personality as unknown as Record<string, number>} />
      </div>
      {(scores.quality?.notes?.length || 0) > 0 && (
        <div className="mx-5 mb-4 px-3 py-2.5 rounded-lg border border-amber-500/20 bg-amber-500/5 text-xs text-amber-200">{scores.quality!.notes.join(" ")}</div>
      )}
      <p className="px-5 pb-4 flex items-start gap-1.5 text-xs text-zinc-500">
        <Info className="w-3.5 h-3.5 mt-px shrink-0" />
        Indicative guidance, not a licensed clinical test. Creative style is self-rated.
      </p>
    </div>
  );
}
