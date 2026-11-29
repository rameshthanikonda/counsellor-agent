"use client";

import React, { useMemo, useState } from "react";
import { ArrowRight, Check, Star } from "lucide-react";
import RadarChart, { ProgressRing, RADAR_COLORS } from "@/components/charts/RadarChart";
import { nextBestAction, planPosition, profileCompleteness, stages, toolUsage } from "@/lib/journey";
import { ChatMessage, SessionState } from "@/lib/types";

interface Props {
  sessionState: SessionState;
  messages: ChatMessage[];
  satisfactionScore: number | null;
  onRateSatisfaction: (score: number, comment?: string) => void;
  onPrompt: (prompt: string) => void;
  onOpenReview: () => void;
}

const RIASEC = ["Realistic", "Investigative", "Artistic", "Social", "Enterprising", "Conventional"] as const;
const LETTER = Object.fromEntries(RIASEC.map((r) => [r[0], r])) as Record<string, string>;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function Card({ title, aside, children, className = "" }: { title?: string; aside?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-zinc-800 bg-zinc-950/50 p-4 min-w-0 ${className}`}>
      {title && (
        <div className="flex items-center justify-between gap-2 mb-3">
          <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-500">{title}</h3>
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

function Insight({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-950/50 px-4 py-3 min-w-0">
      <div className="text-xs text-zinc-500">{label}</div>
      <div className="mt-1 font-display text-[17px] leading-snug text-zinc-100 line-clamp-2">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-zinc-500 truncate">{sub}</div>}
    </div>
  );
}

export default function ProgressDashboard({ sessionState: s, messages, satisfactionScore, onRateSatisfaction, onPrompt, onOpenReview }: Props) {
  const st = stages(s);
  const done = st.filter((x) => x.done).length;
  const current = st.findIndex((x) => !x.done);
  const pct = Math.round((done / st.length) * 100);
  const nba = nextBestAction(s);
  const pc = profileCompleteness(s.profile);
  const pos = planPosition(s.actionPlan);
  const usage = useMemo(() => toolUsage(messages), [messages]);
  const actions = Object.values(usage).reduce((a, b) => a + b, 0);
  const [comment, setComment] = useState("");
  const [rated, setRated] = useState(false);
  const sc = s.psychometricScores?.assessmentCompleted ? s.psychometricScores : undefined;
  const top = s.shortlistedOptions?.[0];

  const nextExam = useMemo(() => {
    const now = new Date();
    const key = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const exam = (s.planMeta?.keyDates || []).filter((d) => d.kind === "exam" && d.date.slice(0, 7) >= key).sort((a, b) => a.date.localeCompare(b.date))[0];
    if (!exam) return null;
    const [y, m] = exam.date.split("-").map(Number);
    const days = Math.max(0, Math.ceil((new Date(y, m - 1, 1).getTime() - now.getTime()) / 86_400_000));
    return { label: exam.label.replace(" (typical window)", ""), month: `${MONTHS[m - 1]} ${y}`, days };
  }, [s.planMeta]);

  const totalTasks = (s.actionPlan || []).reduce((n, m) => n + m.tasks.length, 0);
  const doneTasks = (s.actionPlan || []).reduce((n, m) => n + (m.status === "done" ? m.tasks.length : m.tasksDone?.length || 0), 0);

  return (
    <div className="space-y-4 font-sans">
      <header>
        <h2 className="font-display text-2xl text-zinc-100">{s.profile.name ? `${s.profile.name}'s journey` : "Your journey"}</h2>
        <p className="mt-1 text-sm text-zinc-400">
          {done === st.length ? "Every stage is complete. Keep your quarterly reviews going." : `Stage ${current + 1} of ${st.length} · ${st[current]?.label}. ${pc.pct}% of your profile is filled in.`}
        </p>
      </header>

      <div className="grid grid-cols-1 md:grid-cols-[auto_1fr_auto] gap-3">
        <div className="flex items-center gap-4 rounded-xl border border-zinc-800 bg-zinc-950/50 px-4 py-3">
          <ProgressRing value={pct} size={68} label="Journey completion" />
          <div>
            <div className="text-xs text-zinc-500">Readiness</div>
            <div className="text-sm text-zinc-200">{done} of {st.length} stages</div>
          </div>
        </div>
        <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs text-emerald-300">Next best step</div>
            <div className="mt-0.5 text-[15px] font-medium text-zinc-100">{nba.title}</div>
            <div className="text-xs text-zinc-400 mt-0.5">{nba.why}</div>
          </div>
          <button
            type="button"
            onClick={() => (nba.cta === "Open report" ? onOpenReview() : onPrompt(nba.prompt))}
            className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-zinc-50 hover:bg-zinc-50 text-black text-sm font-medium transition cursor-pointer"
          >
            {nba.cta} <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/50 px-4 py-3 md:w-44">
          <div className="text-xs text-zinc-500">Next exam window</div>
          {nextExam ? (
            <>
              <div className="mt-0.5 font-display text-2xl text-zinc-100 tabular-nums">{nextExam.days} days</div>
              <div className="text-xs text-zinc-400 truncate" title={nextExam.label}>{nextExam.label} · {nextExam.month}</div>
            </>
          ) : (
            <div className="mt-1 text-sm text-zinc-500">Appears once your plan is built</div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Insight label="Strongest interest" value={sc ? sc.topHollandMeanings?.[0]?.split(" — ")[0] || LETTER[sc.topHollandCode[0]] || sc.topHollandCode : "Take the assessment"} sub={sc ? `Holland code ${sc.topHollandCode}` : undefined} />
        <Insight label="Top match" value={top ? top.title : "No shortlist yet"} sub={top ? `${top.matchScore}% fit · ${top.eligibilityStatus || "eligibility to check"}` : undefined} />
        <Insight
          label="Budget fit"
          value={top ? (top.affordabilityStatus === "Not Specified" ? "Budget not set" : top.affordabilityStatus) : "—"}
          sub={typeof s.profile.budgetInrLakhs === "number" ? `Your budget ₹${s.profile.budgetInrLakhs} lakh` : "Add a budget to check affordability"}
        />
        <Insight label="Plan progress" value={totalTasks ? `${doneTasks} of ${totalTasks} tasks` : "No plan yet"} sub={pos.current ? `${pos.current.quarter} · ${pos.daysLeftInQuarter} days left` : undefined} />
      </div>

      <Card title="Workflow">
        <ol className="grid grid-cols-3 sm:grid-cols-6 gap-y-4">
          {st.map((x, i) => {
            const state = x.done ? "done" : i === current ? "current" : "todo";
            return (
              <li key={x.id} className="relative flex flex-col items-center text-center gap-1.5 px-1">
                {i < st.length - 1 && <span aria-hidden className={`hidden sm:block absolute top-3 left-1/2 w-full h-px ${x.done ? "bg-emerald-500/60" : "bg-zinc-800"}`} />}
                <span
                  className={`relative w-6 h-6 rounded-full flex items-center justify-center text-[11px] ${
                    state === "done" ? "bg-emerald-500 text-zinc-950" : state === "current" ? "bg-zinc-950 border-2 border-emerald-500 text-emerald-300" : "bg-zinc-900 border border-zinc-700 text-zinc-500"
                  }`}
                >
                  {state === "done" ? <Check className="w-3.5 h-3.5" /> : i + 1}
                </span>
                <span className={`text-xs ${state === "todo" ? "text-zinc-500" : "text-zinc-100"}`}>{x.label}</span>
                <span className="text-[11px] text-zinc-500 leading-tight">{x.detail}</span>
              </li>
            );
          })}
        </ol>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <Card title="Interest fit" aside={sc && <span className="text-xs text-zinc-500">You vs your top option</span>}>
          {sc ? (
            <RadarChart
              axes={[...RIASEC]}
              size={270}
              series={[
                { name: "You", values: RIASEC.map((k) => sc.riasec[k]), color: RADAR_COLORS.learner },
                ...(top ? [{ name: top.title, values: RIASEC.map((k) => top.riasecVector[k]), color: RADAR_COLORS.compare, dashed: true }] : []),
              ]}
            />
          ) : (
            <div className="min-h-[200px] flex flex-col items-center justify-center text-center gap-3">
              <p className="text-sm text-zinc-400 max-w-xs">Your interest profile will appear here after the assessment.</p>
              <button type="button" onClick={() => onPrompt("/assess")} className="px-3 py-1.5 rounded-lg border border-zinc-700 text-sm text-zinc-100 hover:bg-zinc-800 cursor-pointer">
                Take the assessment
              </button>
            </div>
          )}
        </Card>

        <Card title="12-month plan" aside={s.planTargetTitle && <span className="text-xs text-zinc-500 truncate max-w-[60%]">{s.planTargetTitle}</span>}>
          {s.actionPlan?.length ? (
            <div className="space-y-3">
              {s.actionPlan.map((m, i) => {
                const p = m.status === "done" ? 100 : Math.round(((m.tasksDone?.length || 0) / Math.max(1, m.tasks.length)) * 100);
                const now = i === pos.index;
                return (
                  <div key={m.quarter}>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="flex items-center gap-2 min-w-0">
                        <span className={now ? "text-emerald-300" : "text-zinc-500"}>{m.quarter}</span>
                        <span className="text-zinc-200 truncate">{m.title}</span>
                        {now && <span className="text-[10px] uppercase tracking-wider text-emerald-300">now</span>}
                      </span>
                      <span className="text-zinc-500 tabular-nums shrink-0">{p}%</span>
                    </div>
                    <div className="mt-1.5 h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                      <div className={`h-full rounded-full ${m.status === "blocked" ? "bg-red-500" : "bg-emerald-500"}`} style={{ width: `${p}%` }} />
                    </div>
                  </div>
                );
              })}
              {s.reviews?.length ? <div className="text-xs text-zinc-500">Next quarterly review · {s.reviews[s.reviews.length - 1].nextReviewDate}</div> : null}
            </div>
          ) : (
            <div className="min-h-[200px] flex flex-col items-center justify-center text-center gap-3">
              <p className="text-sm text-zinc-400 max-w-xs">Choose a target and get a dated, quarter-by-quarter plan.</p>
              <button type="button" onClick={() => onPrompt("/roadmap")} className="px-3 py-1.5 rounded-lg border border-zinc-700 text-sm text-zinc-100 hover:bg-zinc-800 cursor-pointer">
                Build my plan
              </button>
            </div>
          )}
        </Card>

        <Card title="Shortlist" aside={s.shortlistedOptions?.[0]?.basis === "profile-only" ? <span className="text-xs text-amber-300">profile only</span> : undefined}>
          {s.shortlistedOptions?.length ? (
            <ul className="space-y-3">
              {s.shortlistedOptions.slice(0, 4).map((o, i) => (
                <li key={o.id}>
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="text-zinc-200 truncate"><span className="text-zinc-500 mr-2">{i + 1}</span>{o.title}</span>
                    <span className="tabular-nums text-zinc-300">{o.matchScore}%</span>
                  </div>
                  <div className="mt-1.5 h-1 rounded-full bg-zinc-800 overflow-hidden">
                    <div className="h-full rounded-full bg-zinc-300" style={{ width: `${o.matchScore}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-zinc-500">No shortlist yet.</p>
          )}
        </Card>

        <Card title="Report & review">
          {s.report ? (
            <div className="space-y-3">
              <ol className="flex flex-wrap items-center gap-2 text-xs">
                {[
                  ["Draft", true],
                  ["With counsellor", ["PENDING_REVIEW", "APPROVED", "CHANGES_REQUESTED"].includes(s.report.reviewStatus || "")],
                  [s.report.reviewStatus === "CHANGES_REQUESTED" ? "Changes asked" : "Approved", s.report.reviewStatus === "APPROVED" || s.report.reviewStatus === "CHANGES_REQUESTED"],
                ].map(([label, on], i) => (
                  <li key={String(label)} className="flex items-center gap-2">
                    {i > 0 && <span className={`w-5 h-px ${on ? "bg-emerald-500" : "bg-zinc-700"}`} />}
                    <span className={`px-2 py-0.5 rounded-md ${on ? "bg-emerald-500/15 text-emerald-200" : "bg-zinc-900 text-zinc-500"}`}>{label}</span>
                  </li>
                ))}
              </ol>
              <div className="text-xs text-zinc-500">{s.report.reportId}{s.report.reviewerName ? ` · reviewed by ${s.report.reviewerName}` : ""}</div>
              <button type="button" onClick={onOpenReview} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-700 text-sm text-zinc-100 hover:bg-zinc-800 cursor-pointer">
                Open report <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <p className="text-sm text-zinc-500">Your report is created once the plan is ready, then a counsellor reviews it.</p>
          )}
          <div className="mt-4 pt-4 border-t border-zinc-800">
            <div className="text-sm text-zinc-300">How helpful has this been?</div>
            <div className="mt-2 flex items-center gap-1">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => {
                    onRateSatisfaction(n, comment.trim() || undefined);
                    setRated(true);
                  }}
                  className="p-1 rounded-md hover:bg-zinc-800 cursor-pointer"
                  aria-label={`Rate ${n} out of 5`}
                >
                  <Star className={`w-5 h-5 ${satisfactionScore && n <= satisfactionScore ? "text-emerald-400 fill-emerald-400" : "text-zinc-600"}`} />
                </button>
              ))}
              <span className="ml-2 text-xs text-zinc-500">{actions} agent actions this chat</span>
            </div>
            <input
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Anything we could do better? (optional)"
              className="mt-2 w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-600"
            />
            {rated && <div className="mt-1.5 text-xs text-emerald-300">Thank you — counsellors use these ratings to improve.</div>}
          </div>
        </Card>
      </div>
    </div>
  );
}
