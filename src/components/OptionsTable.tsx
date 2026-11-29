"use client";

import React, { useState } from "react";
import { Calculator, CalendarRange, ListChecks, Scale, Sun } from "lucide-react";
import { MatchedOption } from "@/lib/types";

const chip = (text: string, tone: "good" | "warn" | "bad" | "muted") => {
  const cls = {
    good: "bg-teal-500/10 text-teal-300 border-teal-500/25",
    warn: "bg-amber-500/10 text-amber-300 border-amber-500/25",
    bad: "bg-red-500/10 text-red-400 border-red-500/25",
    muted: "bg-zinc-900 text-zinc-400 border-zinc-800",
  }[tone];
  return <span className={`inline-block px-1.5 py-0.5 rounded-md border text-[10px] font-medium ${cls}`}>{text}</span>;
};

const affordLabel = (a: MatchedOption["affordabilityStatus"]) => (a === "Not Specified" ? "Budget not set" : a);
const affordTone = (a: MatchedOption["affordabilityStatus"]) =>
  a === "Within Budget" ? "good" : a === "Stretch" ? "warn" : a === "Above Budget" ? "bad" : "muted";
const eligTone = (e?: MatchedOption["eligibilityStatus"]) => (e === "Eligible" ? "good" : e === "Not Eligible" ? "bad" : "warn");

/** Midpoint of the first "₹a – ₹b LPA" range in an outcome string (lakhs per annum), if present. */
export function salaryMidLpa(s: string): number | null {
  const m = s.match(/₹\s?(\d+(?:\.\d+)?)\s*[–-]\s*₹?\s?(\d+(?:\.\d+)?)\s*LPA/i);
  if (!m) return null;
  return (Number(m[1]) + Number(m[2])) / 2;
}

function emi(principalLakhs: number, ratePct: number, years: number) {
  const P = principalLakhs * 100000;
  const r = ratePct / 12 / 100;
  const n = years * 12;
  if (P <= 0) return 0;
  if (r === 0) return P / n;
  return (P * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1);
}

const inr = (v: number) => `₹${Math.round(v).toLocaleString("en-IN")}`;

function RoiCalculator({ options }: { options: MatchedOption[] }) {
  const [loanPct, setLoanPct] = useState(80);
  const [rate, setRate] = useState(10.5);
  const [years, setYears] = useState(7);
  return (
    <div className="mt-4 rounded-xl border border-zinc-800 bg-black/40 p-3">
      <div className="flex items-center gap-2 text-xs font-semibold text-white">
        <Calculator className="w-3.5 h-3.5 text-coral-400" /> Return on investment & education loan
      </div>
      <div className="mt-3 grid grid-cols-3 gap-3 text-[11px]">
        {[
          { id: "loanpct", label: `Loan share of fees: ${loanPct}%`, min: 0, max: 100, step: 5, v: loanPct, set: setLoanPct },
          { id: "rate", label: `Interest: ${rate}% p.a.`, min: 7, max: 15, step: 0.25, v: rate, set: setRate },
          { id: "years", label: `Tenure: ${years} yrs`, min: 3, max: 15, step: 1, v: years, set: setYears },
        ].map((f) => (
          <label key={f.id} htmlFor={`roi-${f.id}`} className="flex flex-col gap-1 text-zinc-400">
            {f.label}
            <input id={`roi-${f.id}`} type="range" min={f.min} max={f.max} step={f.step} value={f.v} onChange={(e) => f.set(Number(e.target.value))} className="accent-emerald-500" />
          </label>
        ))}
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[520px] text-[11px]">
          <thead className="text-zinc-500">
            <tr>
              <th className="text-left font-medium py-1.5 pr-2">Option</th>
              <th className="text-right font-medium py-1.5 px-2">Typical fees</th>
              <th className="text-right font-medium py-1.5 px-2">Monthly EMI</th>
              <th className="text-right font-medium py-1.5 px-2">EMI / starting pay</th>
              <th className="text-right font-medium py-1.5 pl-2">Payback*</th>
            </tr>
          </thead>
          <tbody>
            {options.map((o) => {
              const fees = o.feesInrLakhs;
              const e = emi((fees * loanPct) / 100, rate, years);
              const sal = salaryMidLpa(o.medianOutcomeSalaryLpa);
              const monthly = sal ? (sal * 100000) / 12 : null;
              const share = monthly ? e / monthly : null;
              const payback = sal && fees > 0 ? fees / (sal * 0.3) : null;
              return (
                <tr key={o.id} className="border-t border-zinc-900">
                  <td className="py-1.5 pr-2 text-zinc-200">{o.title}</td>
                  <td className="py-1.5 px-2 text-right tabular-nums text-zinc-300">₹{fees}L</td>
                  <td className="py-1.5 px-2 text-right tabular-nums text-white">{fees > 0 ? inr(e) : "—"}</td>
                  <td className={`py-1.5 px-2 text-right tabular-nums ${share === null ? "text-zinc-500" : share > 0.35 ? "text-red-400" : share > 0.2 ? "text-amber-300" : "text-teal-300"}`}>
                    {share === null ? "n/a" : `${Math.round(share * 100)}%`}
                  </td>
                  <td className="py-1.5 pl-2 text-right tabular-nums text-zinc-300">{payback === null ? "n/a" : fees === 0 ? "—" : `${payback.toFixed(1)} yrs`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[10px] text-zinc-500">
        Indicative only: uses the database&apos;s typical fee figure and the midpoint of the typical starting-pay range, before tax. *Payback assumes 30% of gross pay goes to repaying fees. EMI above 35% of pay is a warning sign.
      </p>
    </div>
  );
}

/** Shortlist (ranked list with actions) or side-by-side comparison with ROI calculator. */
export default function OptionsTable({
  options,
  mode,
  onAction,
}: {
  options: MatchedOption[];
  mode: "shortlist" | "compare";
  onAction?: (prompt: string) => void;
}) {
  if (!options.length) return null;
  const profileOnly = options[0]?.basis === "profile-only";

  if (mode === "compare") {
    const rows: [string, (o: MatchedOption) => React.ReactNode][] = [
      ["Typical fees", (o) => o.feesDisplay],
      ["Duration", (o) => o.duration],
      ["Eligibility", (o) => (
        <div className="space-y-1">
          <div>{o.eligibility}</div>
          {o.eligibilityStatus && chip(o.eligibilityStatus, eligTone(o.eligibilityStatus))}
        </div>
      )],
      ["Entrance exams", (o) => o.entranceExams],
      ["Typical outcomes", (o) => o.medianOutcomeSalaryLpa],
      ["Outlook", (o) => o.growthOutlook],
      ["Budget fit", (o) => chip(affordLabel(o.affordabilityStatus), affordTone(o.affordabilityStatus))],
      ["Key skills", (o) => o.keySkills.join(", ")],
    ];
    return (
      <div className="my-4 rounded-2xl border border-zinc-800 bg-zinc-950/80 p-4 shadow-xl">
        <div className="flex items-center gap-2 mb-3">
          <Scale className="w-4 h-4 text-emerald-400" />
          <h3 className="text-sm font-semibold text-white">Side-by-side comparison</h3>
        </div>
        <div className="overflow-x-auto -mx-1 px-1">
          <table className="w-full min-w-[560px] text-[11px] border-separate border-spacing-0">
            <thead>
              <tr>
                <th className="text-left font-medium text-zinc-500 p-2 w-28" />
                {options.map((o) => (
                  <th key={o.id} className="text-left align-top p-2 text-xs font-semibold text-white border-b border-zinc-800">
                    {o.title}
                    <div className="text-[10px] font-normal text-zinc-500 mt-0.5">{o.domain}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(([label, render]) => (
                <tr key={label}>
                  <td className="p-2 text-zinc-500 align-top border-b border-zinc-900">{label}</td>
                  {options.map((o) => (
                    <td key={o.id} className="p-2 text-zinc-200 align-top border-b border-zinc-900">
                      {render(o)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <RoiCalculator options={options} />
        <p className="mt-2 text-[10px] text-zinc-500">Ranges from the course database. Fees, cut-offs and outcomes vary by institute and year — confirm on official websites.</p>
      </div>
    );
  }

  const top = options[0];
  return (
    <div className="my-4 rounded-2xl border border-zinc-800 bg-zinc-950/80 p-4 shadow-xl">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <ListChecks className="w-4 h-4 text-emerald-400" />
          <h3 className="text-sm font-semibold text-white">Shortlisted options</h3>
        </div>
        {chip(profileOnly ? "Based on profile only" : "Assessment + profile", profileOnly ? "warn" : "good")}
      </div>
      <div className="space-y-2">
        {options.map((o, i) => (
          <div key={o.id} className="p-3 rounded-xl border border-zinc-800 bg-black/40 hover:border-zinc-700 transition">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white">
                  <span className="text-zinc-500 mr-1.5">{i + 1}.</span>
                  {o.title}
                </div>
                <div className="text-[11px] text-zinc-500 mt-0.5">
                  {o.duration} · {o.feesDisplay}
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="text-sm font-semibold text-white tabular-nums">{o.matchScore}%</div>
                <div className="text-[10px] text-zinc-500">fit</div>
              </div>
            </div>
            <div className="mt-2 h-1 rounded-full bg-zinc-900 overflow-hidden">
              <div className="h-full rounded-full bg-gradient-brand" style={{ width: `${o.matchScore}%` }} />
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {chip(affordLabel(o.affordabilityStatus), affordTone(o.affordabilityStatus))}
              {o.eligibilityStatus && chip(o.eligibilityStatus, eligTone(o.eligibilityStatus))}
            </div>
            {o.matchReasons.length > 0 && <div className="mt-1.5 text-[11px] text-zinc-400">{o.matchReasons.slice(0, 2).join(" · ")}</div>}
            {onAction && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                <button type="button" onClick={() => onAction(`Describe a realistic day in the life of someone working after ${o.title} in India — hours, tasks, people, pressures and what makes it rewarding.`)} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-zinc-800 text-[10px] text-zinc-300 hover:text-white hover:border-zinc-600 cursor-pointer">
                  <Sun className="w-3 h-3" /> Day in the life
                </button>
                <button type="button" onClick={() => onAction(`/roadmap ${o.title}`)} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-zinc-800 text-[10px] text-zinc-300 hover:text-white hover:border-zinc-600 cursor-pointer">
                  <CalendarRange className="w-3 h-3" /> Build my plan
                </button>
                {i > 0 && (
                  <button type="button" onClick={() => onAction(`/compare ${top.title} vs ${o.title}`)} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-zinc-800 text-[10px] text-zinc-300 hover:text-white hover:border-zinc-600 cursor-pointer">
                    <Scale className="w-3 h-3" /> Compare with #1
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      <p className="mt-2 text-[10px] text-zinc-500">
        {profileOnly ? "Take the assessment for a more personalised ranking. " : ""}Fit scores are guidance, not predictions of admission or outcomes.
      </p>
    </div>
  );
}
