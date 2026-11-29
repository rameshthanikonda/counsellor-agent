"use client";

import React, { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, FlaskConical, Minus, Sparkles } from "lucide-react";
import { matchOptions } from "@/lib/matching-engine";
import { CourseOrCareerOption, LearnerProfile, LearnerType, SessionState } from "@/lib/types";

const STREAMS = [
  { id: "PCM", label: "PCM / MPC", text: "Class 12 (PCM)" },
  { id: "PCB", label: "PCB / BiPC", text: "Class 12 (PCB)" },
  { id: "COM", label: "Commerce", text: "Class 12 (Commerce with Maths)" },
  { id: "ARTS", label: "Arts", text: "Class 12 (Arts / Humanities)" },
  { id: "GRAD", label: "Graduate", text: "Bachelor's degree graduate" },
];
const INTERESTS = ["technology", "coding", "healthcare", "biology", "design", "business", "finance", "data", "law", "research", "teaching", "media", "defence", "agriculture", "people"];
const TYPES: { id: LearnerType; label: string }[] = [
  { id: "UG_STUDENT", label: "School student" },
  { id: "PG_STUDENT", label: "Graduate" },
  { id: "WORKING_PROFESSIONAL", label: "Professional" },
];

function streamFrom(p: LearnerProfile) {
  const t = `${p.currentEducation || ""} ${p.streamOrRole || ""}`.toLowerCase();
  if (/pcb|bipc|biology/.test(t)) return "PCB";
  if (/pcm|mpc/.test(t)) return "PCM";
  if (/commerce|mec|cec/.test(t)) return "COM";
  if (/arts|humanities/.test(t)) return "ARTS";
  if (/graduate|b\.?tech|b\.?sc|b\.?com|degree/.test(t)) return "GRAD";
  return "PCM";
}

export default function ScenarioLab({ sessionState, onApply }: { sessionState: SessionState; onApply: (profile: LearnerProfile, summary: string) => void }) {
  const p = sessionState.profile;
  const [type, setType] = useState<LearnerType>(p.learnerType || "UG_STUDENT");
  const [stream, setStream] = useState(streamFrom(p));
  const [budget, setBudget] = useState<number>(typeof p.budgetInrLakhs === "number" ? p.budgetInrLakhs : 10);
  const [noBudget, setNoBudget] = useState(typeof p.budgetInrLakhs !== "number");
  const [interests, setInterests] = useState<string[]>(
    (p.interests || []).map((x) => x.toLowerCase()).filter((x) => INTERESTS.includes(x)).length
      ? (p.interests || []).map((x) => x.toLowerCase()).filter((x) => INTERESTS.includes(x))
      : ["technology"]
  );
  const hasAssessment = Boolean(sessionState.psychometricScores?.assessmentCompleted);
  const [catalog, setCatalog] = useState<CourseOrCareerOption[]>([]);
  useEffect(() => {
    fetch("/api/catalog")
      .then((r) => r.json())
      .then((c) => setCatalog(c.options || []))
      .catch(() => setCatalog([]));
  }, []);
  const [useAssessment, setUseAssessment] = useState(hasAssessment);

  const scenario: LearnerProfile = useMemo(
    () => ({
      ...p,
      learnerType: type,
      currentEducation: STREAMS.find((s) => s.id === stream)!.text,
      streamOrRole: undefined,
      budgetInrLakhs: noBudget ? undefined : budget,
      interests,
    }),
    [p, type, stream, budget, noBudget, interests]
  );
  const ranked = useMemo(
    () => (catalog.length ? matchOptions(catalog, scenario, useAssessment ? sessionState.psychometricScores : undefined, 6).options : []),
    [catalog, scenario, useAssessment, sessionState.psychometricScores]
  );
  const before = sessionState.shortlistedOptions || [];

  const summary = `${TYPES.find((t) => t.id === type)?.label}, ${STREAMS.find((s) => s.id === stream)?.label}, ${noBudget ? "no fixed budget" : `budget ₹${budget}L`}, interests: ${interests.join(", ")}`;

  return (
    <div className="space-y-4">
      <p className="text-xs text-zinc-400 leading-relaxed">
        Change one thing at a time and watch how your options move. This uses the same matching engine as the counsellor, live, with no waiting.
      </p>
      <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] gap-4">
        {/* Controls */}
        <div className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4">
          <fieldset>
            <legend className="text-[10px] uppercase tracking-wider text-zinc-500 mb-1.5">I am a</legend>
            <div className="grid grid-cols-3 gap-1.5">
              {TYPES.map((t) => (
                <button key={t.id} type="button" onClick={() => setType(t.id)} className={`px-2 py-1.5 rounded-lg text-[11px] border transition cursor-pointer ${type === t.id ? "bg-emerald-500/15 border-emerald-500/50 text-white" : "border-zinc-800 text-zinc-400 hover:text-white"}`}>
                  {t.label}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="text-[10px] uppercase tracking-wider text-zinc-500 mb-1.5">Stream / background</legend>
            <div className="flex flex-wrap gap-1.5">
              {STREAMS.map((s) => (
                <button key={s.id} type="button" onClick={() => setStream(s.id)} className={`px-2 py-1.5 rounded-lg text-[11px] border transition cursor-pointer ${stream === s.id ? "bg-emerald-500/15 border-emerald-500/50 text-white" : "border-zinc-800 text-zinc-400 hover:text-white"}`}>
                  {s.label}
                </button>
              ))}
            </div>
          </fieldset>
          <div>
            <label htmlFor="lab-budget" className="flex items-center justify-between text-[10px] uppercase tracking-wider text-zinc-500 mb-1.5">
              <span>Total budget</span>
              <span className="text-xs normal-case tracking-normal font-semibold text-white tabular-nums">{noBudget ? "No limit" : `₹${budget} lakh`}</span>
            </label>
            <input id="lab-budget" type="range" min={0} max={60} step={1} value={budget} disabled={noBudget} onChange={(e) => setBudget(Number(e.target.value))} className="w-full accent-emerald-500 disabled:opacity-40" />
            <label className="mt-1 inline-flex items-center gap-1.5 text-[11px] text-zinc-400 cursor-pointer">
              <input type="checkbox" checked={noBudget} onChange={(e) => setNoBudget(e.target.checked)} className="accent-emerald-500" /> No fixed budget
            </label>
          </div>
          <fieldset>
            <legend className="text-[10px] uppercase tracking-wider text-zinc-500 mb-1.5">Interests</legend>
            <div className="flex flex-wrap gap-1.5">
              {INTERESTS.map((i) => {
                const on = interests.includes(i);
                return (
                  <button key={i} type="button" onClick={() => setInterests((prev) => (on ? prev.filter((x) => x !== i) : [...prev, i]))} className={`px-2 py-1 rounded-full text-[11px] border transition cursor-pointer capitalize ${on ? "bg-coral-500/15 border-coral-500/50 text-white" : "border-zinc-800 text-zinc-400 hover:text-white"}`}>
                    {i}
                  </button>
                );
              })}
            </div>
          </fieldset>
          <label className={`flex items-center justify-between gap-2 text-[11px] ${hasAssessment ? "text-zinc-300 cursor-pointer" : "text-zinc-600"}`}>
            <span>Use my assessment results {hasAssessment ? `(${sessionState.psychometricScores!.topHollandCode})` : "(not taken yet)"}</span>
            <input type="checkbox" disabled={!hasAssessment} checked={useAssessment} onChange={(e) => setUseAssessment(e.target.checked)} className="accent-emerald-500" />
          </label>
        </div>

        {/* Live results */}
        <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4 min-w-0">
          <div className="flex items-center justify-between mb-3">
            <h3 className="flex items-center gap-2 text-xs font-semibold text-white"><FlaskConical className="w-3.5 h-3.5 text-coral-400" />Live ranking</h3>
            <span className="text-[10px] text-zinc-500">{useAssessment && hasAssessment ? "assessment + scenario" : "scenario only"}</span>
          </div>
          <ol className="space-y-2.5">
            {ranked.map((o, i) => {
              const prev = before.findIndex((b) => b.id === o.id);
              const move = prev < 0 ? "new" : prev - i;
              return (
                <li key={o.id} className="animate-fade-up" style={{ animationDelay: `${i * 30}ms` }}>
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="flex items-center gap-1.5 min-w-0">
                      <span className="w-4 text-zinc-500 tabular-nums">{i + 1}</span>
                      <span className="text-zinc-100 truncate">{o.title}</span>
                    </span>
                    <span className="flex items-center gap-2 shrink-0">
                      {before.length > 0 && (
                        <span className="text-[10px]">
                          {move === "new" ? (
                            <span className="text-coral-300">new</span>
                          ) : move > 0 ? (
                            <span className="inline-flex items-center text-teal-300"><ArrowUp className="w-3 h-3" />{move}</span>
                          ) : move < 0 ? (
                            <span className="inline-flex items-center text-red-400"><ArrowDown className="w-3 h-3" />{-move}</span>
                          ) : (
                            <Minus className="w-3 h-3 text-zinc-600" />
                          )}
                        </span>
                      )}
                      <span className="tabular-nums font-semibold text-white">{o.matchScore}%</span>
                    </span>
                  </div>
                  <div className="mt-1 ml-5 h-1.5 rounded-full bg-zinc-900 overflow-hidden">
                    <div className="h-full rounded-full bg-gradient-brand transition-all duration-500" style={{ width: `${o.matchScore}%` }} />
                  </div>
                  <div className="mt-0.5 ml-5 text-[10px] text-zinc-500">
                    {o.eligibilityStatus} · {o.affordabilityStatus === "Not Specified" ? "no budget set" : o.affordabilityStatus.toLowerCase()} · {o.feesDisplay}
                  </div>
                </li>
              );
            })}
          </ol>
          <button
            type="button"
            onClick={() => onApply(scenario, summary)}
            className="mt-4 w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200 transition cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" /> Apply this scenario and ask the counsellor
          </button>
        </div>
      </div>
    </div>
  );
}
