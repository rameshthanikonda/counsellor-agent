"use client";

import Link from "next/link";
import { BrandMark } from "@/components/brand/BrandLogo";
import React, { useCallback, useEffect, useState } from "react";
import { ArrowLeft, CheckCircle2, Download, LogOut, MessageSquareWarning, RefreshCw, Star } from "lucide-react";
import { downloadCounsellingReportPDF } from "@/lib/pdf-report";
import type { CounsellingReport, ReviewStatus } from "@/lib/types";

interface QueueItem {
  id: string;
  learnerName: string;
  learnerEmail?: string;
  status: ReviewStatus;
  submittedAt: string;
  reviewedAt?: string;
  topOption?: string;
  hollandCode?: string;
  learnerType?: string;
}

interface ReviewDetail {
  id: string;
  learnerName: string;
  learnerEmail?: string;
  status: ReviewStatus;
  submittedAt: string;
  learnerNote?: string;
  reviewerName?: string;
  reviewerNotes?: string;
  reviewedAt?: string;
  report: CounsellingReport;
}

type User = { id: string; name: string; role: string } | null;

const STATUS: Record<ReviewStatus, { label: string; cls: string }> = {
  DRAFT: { label: "Draft", cls: "text-zinc-400 bg-zinc-900 border-zinc-800" },
  PENDING_REVIEW: { label: "Pending review", cls: "text-amber-300 bg-amber-500/10 border-amber-500/25" },
  APPROVED: { label: "Approved", cls: "text-emerald-400 bg-emerald-500/10 border-emerald-500/25" },
  CHANGES_REQUESTED: { label: "Changes requested", cls: "text-amber-400 bg-amber-500/10 border-amber-500/25" },
};

const fmt = (d?: string) => (d ? new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");

export default function CounsellorPortal() {
  const [user, setUser] = useState<User>(null);
  const [checking, setChecking] = useState(true);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ReviewStatus | "ALL">("PENDING_REVIEW");
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [kpi, setKpi] = useState<{ count: number; average: number | null } | null>(null);
  const [selected, setSelected] = useState<ReviewDetail | null>(null);
  const [summary, setSummary] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const isCounsellor = user && (user.role === "COUNSELLOR" || user.role === "ADMIN");

  const loadQueue = useCallback(async () => {
    const [q, f] = await Promise.all([
      fetch(`/api/reviews?scope=queue${filter === "ALL" ? "" : `&status=${filter}`}`).then((r) => (r.ok ? r.json() : { reviews: [] })),
      fetch("/api/feedback").then((r) => (r.ok ? r.json() : null)),
    ]);
    setQueue(q.reviews || []);
    setKpi(f);
  }, [filter]);

  useEffect(() => {
    fetch("/api/auth")
      .then((r) => r.json())
      .then((d) => setUser(d.user || null))
      .catch(() => setUser(null))
      .finally(() => setChecking(false));
  }, []);

  useEffect(() => {
    if (isCounsellor) queueMicrotask(() => void loadQueue());
  }, [isCounsellor, loadQueue]);

  const signIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const res = await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "counsellor", name, code }),
    });
    const data = await res.json();
    if (!res.ok) {
      setAuthError(data.message || "Sign-in failed.");
      return;
    }
    setUser(data.user);
    setCode("");
  };

  const signOut = async () => {
    await fetch("/api/auth", { method: "DELETE" });
    setUser(null);
    setSelected(null);
  };

  const open = async (id: string) => {
    setMessage(null);
    const res = await fetch(`/api/reviews?id=${encodeURIComponent(id)}`);
    if (!res.ok) return;
    const { review } = (await res.json()) as { review: ReviewDetail };
    setSelected(review);
    setSummary(review.report.counsellorSummary || "");
    setNotes(review.reviewerNotes || "");
  };

  const decide = async (status: "APPROVED" | "CHANGES_REQUESTED") => {
    if (!selected) return;
    setBusy(true);
    setMessage(null);
    const res = await fetch("/api/reviews", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: selected.id, status, reviewerNotes: notes, counsellorSummary: summary }),
    });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) {
      setMessage(data.message || "Could not save the review.");
      return;
    }
    await open(selected.id);
    await loadQueue();
    setMessage(status === "APPROVED" ? "Approved. The learner will see the final report." : "Changes requested. The learner will see your notes.");
  };

  if (checking) return <div className="min-h-screen" />;

  if (!isCounsellor) {
    return (
      <div className="min-h-screen text-zinc-100 flex items-center justify-center px-4">
        <form onSubmit={signIn} className="w-full max-w-sm rounded-3xl border border-zinc-800 bg-zinc-950 p-6 space-y-3">
          <div className="flex items-center gap-2.5">
            <BrandMark size={30} />
            <div>
              <h1 className="text-sm font-semibold">Counsellor review portal</h1>
              <p className="text-[11px] text-zinc-500">WAECS · WAE Consultancy Services</p>
            </div>
          </div>
          <p className="text-xs text-zinc-400">
            Review AI-generated counselling reports before they reach learners. Sign in with the counsellor access code, or log in on the main page with an email listed in COUNSELLOR_EMAILS.
          </p>
          {authError && <div className="p-2.5 rounded-xl bg-red-950/50 border border-red-900/70 text-red-300 text-xs">{authError}</div>}
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            placeholder="Your name (shown on approved reports)"
            className="w-full rounded-full border border-zinc-700 bg-black px-4 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-zinc-500"
          />
          <input
            type="password"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            required
            placeholder="Counsellor access code"
            className="w-full rounded-full border border-zinc-700 bg-black px-4 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-zinc-500"
          />
          <button type="submit" className="w-full py-2.5 rounded-full bg-white text-black text-sm font-semibold hover:bg-zinc-200 transition cursor-pointer">
            Sign in
          </button>
          <Link href="/" className="block text-center text-[11px] text-zinc-500 hover:text-zinc-300">
            Back to the learner app
          </Link>
        </form>
      </div>
    );
  }

  const r = selected?.report;
  const s = r?.psychometricScores;

  return (
    <div className="min-h-screen text-zinc-100 overflow-y-auto h-screen">
      <header className="h-14 px-4 sm:px-6 flex items-center justify-between border-b border-zinc-900">
        <div className="flex items-center gap-2.5">
          <BrandMark size={26} />
          <span className="text-sm font-semibold">Counsellor review</span>
        </div>
        <div className="flex items-center gap-3 text-xs text-zinc-400">
          <span className="hidden sm:inline">{user!.name}</span>
          <button type="button" onClick={() => void signOut()} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-zinc-800 hover:bg-zinc-900 cursor-pointer">
            <LogOut className="w-3.5 h-3.5" /> Sign out
          </button>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6">
        {!selected ? (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mb-5">
              <div className="p-3 rounded-2xl border border-zinc-800 bg-zinc-950">
                <div className="text-[11px] text-zinc-500">Showing</div>
                <div className="text-lg font-semibold">{queue.length}</div>
              </div>
              <div className="p-3 rounded-2xl border border-zinc-800 bg-zinc-950">
                <div className="text-[11px] text-zinc-500 flex items-center gap-1"><Star className="w-3 h-3" /> Learner satisfaction</div>
                <div className="text-lg font-semibold">{kpi?.average != null ? `${kpi.average}/5` : "—"}</div>
                <div className="text-[10px] text-zinc-500">{kpi?.count || 0} ratings</div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="flex flex-wrap gap-1.5">
                {(["PENDING_REVIEW", "CHANGES_REQUESTED", "APPROVED", "ALL"] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setFilter(f)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-medium transition cursor-pointer ${filter === f ? "bg-white text-black" : "bg-zinc-900 text-zinc-400 hover:text-white"}`}
                  >
                    {f === "ALL" ? "All" : STATUS[f].label}
                  </button>
                ))}
              </div>
              <button type="button" onClick={() => void loadQueue()} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-zinc-800 text-xs text-zinc-300 hover:bg-zinc-900 cursor-pointer">
                <RefreshCw className="w-3.5 h-3.5" /> Refresh
              </button>
            </div>

            {queue.length === 0 ? (
              <div className="p-8 rounded-2xl border border-zinc-900 bg-zinc-950 text-center text-xs text-zinc-500">
                No reports in this view. Learners send reports here with “Send for counsellor review”.
              </div>
            ) : (
              <div className="space-y-2">
                {queue.map((q) => (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => void open(q.id)}
                    className="w-full text-left p-3.5 rounded-2xl border border-zinc-800 bg-zinc-950 hover:bg-zinc-900 transition cursor-pointer"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold truncate">{q.learnerName}</div>
                        <div className="text-[11px] text-zinc-500 truncate">
                          {q.id} · {q.learnerType?.replace(/_/g, " ").toLowerCase() || "learner type not set"}
                          {q.hollandCode ? ` · ${q.hollandCode}` : " · no assessment"}
                          {q.topOption ? ` · ${q.topOption}` : ""}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[11px] text-zinc-500">{fmt(q.submittedAt)}</span>
                        <span className={`px-2 py-0.5 rounded-md border text-[10px] font-medium ${STATUS[q.status].cls}`}>{STATUS[q.status].label}</span>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </>
        ) : (
          <div className="space-y-4">
            <button type="button" onClick={() => setSelected(null)} className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white cursor-pointer">
              <ArrowLeft className="w-3.5 h-3.5" /> Back to queue
            </button>

            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h1 className="text-lg font-semibold">{selected.learnerName}</h1>
                <p className="text-xs text-zinc-500">
                  {selected.id} · submitted {fmt(selected.submittedAt)}
                  {selected.learnerEmail ? ` · ${selected.learnerEmail}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className={`px-2 py-0.5 rounded-md border text-[11px] font-medium ${STATUS[selected.status].cls}`}>{STATUS[selected.status].label}</span>
                <button
                  type="button"
                  onClick={() => downloadCounsellingReportPDF({ ...selected.report, counsellorSummary: summary || selected.report.counsellorSummary })}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-zinc-800 text-xs text-zinc-300 hover:bg-zinc-900 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> PDF preview
                </button>
              </div>
            </div>

            {selected.learnerNote && (
              <div className="p-3 rounded-2xl border border-zinc-800 bg-zinc-900 text-xs text-zinc-200">
                <span className="font-semibold">Learner&apos;s note:</span> {selected.learnerNote}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-[1fr_380px] gap-4">
              <div className="space-y-4 min-w-0">
                <section className="p-4 rounded-2xl border border-zinc-800 bg-zinc-950">
                  <h2 className="text-xs font-semibold mb-2">Learner profile</h2>
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                    {Object.entries(r!.learnerProfile).map(([k, v]) => (
                      <div key={k} className="flex gap-2 min-w-0">
                        <dt className="text-zinc-500 shrink-0">{k.replace(/([A-Z])/g, " $1").toLowerCase()}</dt>
                        <dd className="text-zinc-200 truncate">
                          {Array.isArray(v) ? v.join(", ") : k === "learnerType" ? String(v).replace(/_/g, " ").toLowerCase() : String(v)}
                        </dd>
                      </div>
                    ))}
                    {Object.keys(r!.learnerProfile).length === 0 && <p className="text-zinc-500">No profile details captured.</p>}
                  </dl>
                </section>

                <section className="p-4 rounded-2xl border border-zinc-800 bg-zinc-950">
                  <h2 className="text-xs font-semibold mb-2">Assessment</h2>
                  {s ? (
                    <div className="space-y-2 text-xs">
                      <p className="text-zinc-300">{s.summary}</p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        {([["Interests", s.riasec], ["Aptitude", s.aptitude], ["Work style", s.personality]] as [string, object][]).map(([title, obj]) => (
                          <div key={title} className="p-2.5 rounded-xl border border-zinc-900 bg-black">
                            <div className="text-[11px] font-semibold text-zinc-300 mb-1">{title}</div>
                            {Object.entries(obj as Record<string, number>).map(([k, v]) => (
                              <div key={k} className="flex justify-between text-[11px]">
                                <span className="text-zinc-500">{k}</span>
                                <span className="tabular-nums">{v}</span>
                              </div>
                            ))}
                          </div>
                        ))}
                      </div>
                      {s.quality?.notes?.length ? <p className="text-amber-400 text-[11px]">{s.quality.notes.join(" ")}</p> : null}
                    </div>
                  ) : (
                    <p className="text-xs text-amber-400">Assessment not completed — recommendations are profile-only.</p>
                  )}
                </section>

                <section className="p-4 rounded-2xl border border-zinc-800 bg-zinc-950">
                  <h2 className="text-xs font-semibold mb-2">Shortlist</h2>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[520px] text-[11px]">
                      <thead className="text-zinc-500">
                        <tr>
                          <th className="text-left p-1.5">Option</th>
                          <th className="text-left p-1.5">Fit</th>
                          <th className="text-left p-1.5">Fees</th>
                          <th className="text-left p-1.5">Eligibility</th>
                          <th className="text-left p-1.5">Budget</th>
                        </tr>
                      </thead>
                      <tbody>
                        {r!.shortlistedOptions.map((o) => (
                          <tr key={o.id} className="border-t border-zinc-900">
                            <td className="p-1.5 text-zinc-200">{o.title}</td>
                            <td className="p-1.5">{o.matchScore}%</td>
                            <td className="p-1.5 text-zinc-400">{o.feesDisplay}</td>
                            <td className="p-1.5 text-zinc-400">{o.eligibilityStatus || "—"}</td>
                            <td className="p-1.5 text-zinc-400">{o.affordabilityStatus}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>

                <section className="p-4 rounded-2xl border border-zinc-800 bg-zinc-950">
                  <h2 className="text-xs font-semibold mb-2">12-month plan {r!.targetOptionTitle ? `· ${r!.targetOptionTitle}` : ""}</h2>
                  <div className="space-y-2">
                    {r!.actionPlan.map((m) => (
                      <div key={m.quarter} className="p-2.5 rounded-xl border border-zinc-900 bg-black text-[11px]">
                        <div className="font-semibold text-zinc-200">
                          {m.quarter} · {m.title} <span className="font-normal text-zinc-500">({m.timeframe})</span>
                        </div>
                        <ul className="mt-1 list-disc pl-4 text-zinc-400 space-y-0.5">
                          {m.tasks.map((t) => (
                            <li key={t}>{t}</li>
                          ))}
                        </ul>
                        <div className="mt-1 text-zinc-500">KPI: {m.kpi}</div>
                      </div>
                    ))}
                  </div>
                </section>
              </div>

              <aside className="space-y-3 lg:sticky lg:top-4 self-start">
                <div className="p-4 rounded-2xl border border-zinc-800 bg-zinc-950 space-y-3">
                  <div>
                    <label htmlFor="summary" className="text-xs font-semibold">Counsellor summary (shown on the report)</label>
                    <textarea
                      id="summary"
                      value={summary}
                      onChange={(e) => setSummary(e.target.value)}
                      rows={7}
                      className="mt-1.5 w-full rounded-xl border border-zinc-800 bg-black px-3 py-2 text-xs text-white focus:outline-none focus:border-zinc-600"
                    />
                  </div>
                  <div>
                    <label htmlFor="notes" className="text-xs font-semibold">Notes to the learner</label>
                    <textarea
                      id="notes"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      rows={4}
                      placeholder="Required when requesting changes"
                      className="mt-1.5 w-full rounded-xl border border-zinc-800 bg-black px-3 py-2 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-zinc-600"
                    />
                  </div>
                  {message && <p className="text-[11px] text-emerald-400">{message}</p>}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void decide("CHANGES_REQUESTED")}
                      className="inline-flex items-center justify-center gap-1.5 py-2 rounded-xl border border-amber-900/70 bg-amber-950/30 text-amber-300 text-xs font-semibold hover:bg-amber-950/60 transition cursor-pointer disabled:opacity-50"
                    >
                      <MessageSquareWarning className="w-3.5 h-3.5" /> Request changes
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void decide("APPROVED")}
                      className="inline-flex items-center justify-center gap-1.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-zinc-950 text-xs font-semibold transition cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                    </button>
                  </div>
                  <p className="text-[10px] text-zinc-500">Check that recommendations are realistic, eligibility is correct and no outcome is promised before approving.</p>
                </div>
              </aside>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
