"use client";

import React, { useEffect, useMemo, useState } from "react";
import { CalendarCheck, ChevronDown, Loader2, Play, Plus, RefreshCw, Sunrise, Timer, Trash2, Wallet, X, Zap } from "lucide-react";
import { Automation, AutomationTemplate, describeSchedule, relativeTime } from "@/lib/automation-schedule";
import { SessionState } from "@/lib/types";
import RichAnswer from "./RichAnswer";

const ICONS: Record<string, React.ReactNode> = {
  "calendar-check": <CalendarCheck className="w-4 h-4" />,
  timer: <Timer className="w-4 h-4" />,
  wallet: <Wallet className="w-4 h-4" />,
  refresh: <RefreshCw className="w-4 h-4" />,
  sunrise: <Sunrise className="w-4 h-4" />,
};
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function fits(t: AutomationTemplate, s: SessionState): boolean {
  if (!t.requires) return true;
  if (t.requires === "plan") return Boolean(s.actionPlan?.length);
  if (t.requires === "shortlist") return Boolean(s.shortlistedOptions?.length);
  if (t.requires === "exam") return Boolean(s.planMeta?.keyDates?.some((k) => k.kind === "exam"));
  return Boolean(s.profile.currentEducation || s.profile.interests?.length);
}

async function call(body: Record<string, unknown>) {
  const res = await fetch("/api/automations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || "Something went wrong.");
  return data;
}

const toggleCls = (on: boolean) => `relative w-9 h-5 rounded-full transition-colors cursor-pointer ${on ? "bg-zinc-100" : "bg-zinc-700"}`;

export default function FollowUpsPanel({
  sessionState,
  automations,
  onAutomations,
  onContinue,
}: {
  sessionState: SessionState;
  automations: Automation[];
  onAutomations: (next: Automation[]) => void;
  onContinue: (a: Automation, text: string) => void;
}) {
  const [templates, setTemplates] = useState<AutomationTemplate[]>([]);
  const [available, setAvailable] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ title: "", prompt: "", freq: "weekly", time: "18:00", weekday: 0, day: 1, date: "" });

  useEffect(() => {
    fetch("/api/automations")
      .then((r) => r.json())
      .then((d) => {
        setTemplates(d.templates || []);
        setAvailable(d.available !== false);
        if (Array.isArray(d.automations)) onAutomations(d.automations);
      })
      .catch(() => setError("Couldn't load your follow-ups."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tz = () => new Date().getTimezoneOffset();
  const upsert = (a: Automation) => onAutomations(automations.some((x) => x.id === a.id) ? automations.map((x) => (x.id === a.id ? a : x)) : [...automations, a]);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(null);
    }
  };

  const suggestions = useMemo(
    // Every template is offered; the ones that match where the learner is right now come first.
    () => templates.filter((t) => !automations.some((a) => a.templateId === t.id)).sort((a, b) => Number(fits(b, sessionState)) - Number(fits(a, sessionState))),
    [templates, sessionState, automations]
  );

  const enableTemplate = (t: AutomationTemplate) =>
    run(`tpl:${t.id}`, async () => {
      const d = await call({ action: "create", title: t.title, prompt: t.prompt, templateId: t.id, schedule: { ...t.schedule, tzOffset: tz() } });
      upsert(d.automation);
    });

  const createCustom = () =>
    run("create", async () => {
      const [h, m] = form.time.split(":").map(Number);
      const schedule = {
        freq: form.freq,
        hour: h || 0,
        minute: m || 0,
        weekday: form.freq === "weekly" ? form.weekday : undefined,
        day: form.freq === "monthly" ? form.day : undefined,
        date: form.freq === "once" ? form.date : undefined,
        tzOffset: tz(),
      };
      const d = await call({ action: "create", title: form.title, prompt: form.prompt, schedule });
      upsert(d.automation);
      setCreating(false);
      setForm({ title: "", prompt: "", freq: "weekly", time: "18:00", weekday: 0, day: 1, date: "" });
    });

  const input = "w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-600";

  return (
    <div className="space-y-6">
      <div>
        <p className="font-display text-[16px] leading-relaxed text-zinc-300">Your counsellor checks in with you on a schedule: weekly progress reviews, exam reminders, scholarship deadlines. Each update arrives in your notifications.</p>
      </div>

      {!available && (
        <div className="rounded-xl border border-zinc-800 px-4 py-3 text-sm text-zinc-300">
          Log in to set up follow-ups. As a guest nothing is saved, so scheduled check-ins can&apos;t be kept for you.
        </div>
      )}
      {error && <div className="rounded-xl border border-red-500/30 bg-red-500/5 px-4 py-2.5 text-sm text-red-300">{error}</div>}

      {/* Active automations */}
      <section>
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-xs uppercase tracking-wider text-zinc-500">Your follow-ups</h3>
          <button type="button" onClick={() => setCreating((v) => !v)} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-zinc-700 text-xs text-zinc-200 hover:bg-zinc-800 transition cursor-pointer">
            {creating ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />} {creating ? "Cancel" : "New follow-up"}
          </button>
        </div>

        {creating && (
          <div className="mb-3 rounded-2xl border border-zinc-800 bg-zinc-900 p-4 space-y-3 animate-fade-up">
            <input className={input} placeholder="Name, e.g. Sunday revision check-in" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} maxLength={80} />
            <textarea
              className={`${input} min-h-[80px] resize-y`}
              placeholder="What should your counsellor do each time? e.g. Review my week and give me a revision timetable."
              value={form.prompt}
              onChange={(e) => setForm({ ...form, prompt: e.target.value })}
              maxLength={1200}
            />
            <div className="flex flex-wrap gap-2">
              <select className={`${input} w-auto`} value={form.freq} onChange={(e) => setForm({ ...form, freq: e.target.value })} aria-label="Frequency">
                <option value="daily">Every day</option>
                <option value="weekly">Every week</option>
                <option value="monthly">Every month</option>
                <option value="once">Once</option>
              </select>
              {form.freq === "weekly" && (
                <select className={`${input} w-auto`} value={form.weekday} onChange={(e) => setForm({ ...form, weekday: Number(e.target.value) })} aria-label="Day of week">
                  {WEEKDAYS.map((d, i) => (
                    <option key={d} value={i}>
                      {d}
                    </option>
                  ))}
                </select>
              )}
              {form.freq === "monthly" && (
                <select className={`${input} w-auto`} value={form.day} onChange={(e) => setForm({ ...form, day: Number(e.target.value) })} aria-label="Day of month">
                  {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                    <option key={d} value={d}>
                      Day {d}
                    </option>
                  ))}
                </select>
              )}
              {form.freq === "once" && <input type="date" className={`${input} w-auto`} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} aria-label="Date" />}
              <input type="time" className={`${input} w-auto`} value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} aria-label="Time" />
              <button
                type="button"
                disabled={busy === "create" || form.title.trim().length < 3 || form.prompt.trim().length < 10 || (form.freq === "once" && !form.date)}
                onClick={() => void createCustom()}
                className="ml-auto inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-zinc-50 text-black text-sm font-medium hover:bg-zinc-200 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {busy === "create" && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Create
              </button>
            </div>
            <p className="text-xs text-zinc-500">Tip: you can also just ask in chat — “check in with me every Sunday evening”.</p>
          </div>
        )}

        {automations.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-zinc-800 px-4 py-8 text-center">
            <Zap className="w-5 h-5 mx-auto text-zinc-600" />
            <div className="mt-2 text-sm text-zinc-300">No follow-ups yet</div>
            <div className="mt-1 text-xs text-zinc-500">Turn one on below, or just say in chat: “check in with me every Sunday”.</div>
          </div>
        ) : (
          <ul className="space-y-2">
            {automations.map((a) => {
              const last = a.history[0];
              const isOpen = expanded === a.id;
              return (
                <li key={a.id} className="rounded-2xl border border-zinc-800 bg-zinc-950">
                  <div className="flex items-center gap-3 px-4 py-3">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${a.enabled ? "bg-zinc-100" : "bg-zinc-700"}`} />
                    <button type="button" onClick={() => setExpanded(isOpen ? null : a.id)} className="min-w-0 flex-1 text-left cursor-pointer">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-zinc-100 truncate">{a.title}</span>
                        {a.source === "agent" && <span className="text-[10px] px-1.5 py-0.5 rounded-md border border-zinc-700 text-zinc-400">added in chat</span>}
                      </div>
                      <div className="text-xs text-zinc-500 truncate">
                        {describeSchedule(a.schedule)} · {a.enabled ? (a.nextRunAt ? `next ${relativeTime(a.nextRunAt)}` : "done") : "paused"}
                        
                      </div>
                    </button>
                    <button
                      type="button"
                      title="Send it now"
                      aria-label={`Send ${a.title} now`}
                      disabled={busy === `run:${a.id}`}
                      onClick={() =>
                        void run(`run:${a.id}`, async () => {
                          const d = await call({ action: "run", id: a.id, sessionState });
                          upsert(d.automation);
                          setExpanded(a.id);
                        })
                      }
                      className="p-2 rounded-full text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition cursor-pointer disabled:opacity-50"
                    >
                      {busy === `run:${a.id}` ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                    </button>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={a.enabled}
                      aria-label={`${a.enabled ? "Pause" : "Resume"} ${a.title}`}
                      onClick={() => void run(`tog:${a.id}`, async () => upsert((await call({ action: "update", id: a.id, enabled: !a.enabled })).automation))}
                      className={toggleCls(a.enabled)}
                    >
                      <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full transition-transform ${a.enabled ? "translate-x-4 bg-zinc-950" : "bg-white"}`} />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${a.title}`}
                      onClick={() =>
                        void run(`del:${a.id}`, async () => {
                          await call({ action: "delete", id: a.id });
                          onAutomations(automations.filter((x) => x.id !== a.id));
                        })
                      }
                      className="p-2 rounded-full text-zinc-500 hover:text-red-300 hover:bg-zinc-800 transition cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                    <ChevronDown className={`w-4 h-4 text-zinc-600 transition-transform ${isOpen ? "rotate-180" : ""}`} />
                  </div>
                  {isOpen && (
                    <div className="border-t border-zinc-800 px-4 py-3 space-y-3 animate-fade-up">
                      <div className="text-xs text-zinc-500">
                        <span className="text-zinc-400">Each time:</span> {templates.find((t) => t.id === a.templateId)?.desc || a.prompt}
                      </div>
                      {last ? (
                        <div>
                          <div className="flex items-center justify-between text-xs text-zinc-500 mb-1.5">
                            <span>
                              Last update · {relativeTime(last.at)}
                            </span>
                            {last.ok && (
                              <button type="button" onClick={() => onContinue(a, last.text)} className="px-3 py-1 rounded-full bg-zinc-50 text-black text-xs font-medium hover:bg-zinc-200 transition cursor-pointer">
                                Continue in chat
                              </button>
                            )}
                          </div>
                          <div className={`prose-chat text-[15px] rounded-xl bg-zinc-900 px-4 py-3 max-h-80 overflow-y-auto ${last.ok ? "" : "text-zinc-400"}`}>
                            <RichAnswer text={last.text} />
                          </div>
                        </div>
                      ) : (
                        <div className="text-xs text-zinc-500">No update yet. Press ▶ to get one now.</div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Suggestions */}
      {suggestions.length > 0 && (
        <section>
          <h3 className="text-xs uppercase tracking-wider text-zinc-500 mb-2">Suggested for you</h3>
          <div className="grid gap-2 sm:grid-cols-2">
            {suggestions.map((t) => (
              <div key={t.id} className="flex flex-col rounded-2xl border border-zinc-800 p-4">
                <div className="flex items-center gap-2.5">
                  <span className="w-8 h-8 rounded-xl bg-zinc-900 text-zinc-300 flex items-center justify-center">{ICONS[t.icon] || <Zap className="w-4 h-4" />}</span>
                  <span className="text-sm font-medium text-zinc-100">{t.title}</span>
                </div>
                <p className="mt-2 text-xs text-zinc-400 leading-relaxed flex-1">{t.desc}</p>
                <div className="mt-3 flex items-center justify-between">
                  <span className="text-[11px] text-zinc-500">{describeSchedule(t.schedule)}</span>
                  <button
                    type="button"
                    disabled={!available || busy === `tpl:${t.id}`}
                    onClick={() => void enableTemplate(t)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-zinc-50 text-black text-xs font-medium hover:bg-zinc-200 transition cursor-pointer disabled:opacity-40"
                  >
                    {busy === `tpl:${t.id}` && <Loader2 className="w-3 h-3 animate-spin" />} Turn on
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
