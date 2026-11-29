"use client";

import React, { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Circle, Clock, Download, Flag, Map, Sparkles, Target } from "lucide-react";
import { ActionMilestone, PlanMeta } from "@/lib/types";

interface RoadmapFlowchartProps {
  milestones: ActionMilestone[];
  meta?: PlanMeta;
  /** When provided, tasks become checkable and progress is saved. */
  onToggleTask?: (quarter: ActionMilestone["quarter"], taskIndex: number) => void;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const QUARTER_TINT = ["#f5f5f7", "#c7c7cc", "#a1a1a8", "#86868d"]; // monochrome ramp: the current quarter is brightest

const ym = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

function monthsFrom(start?: string) {
  const [y, m] = (start || "").split("-").map(Number);
  const s = y && m ? new Date(y, m - 1, 1) : new Date();
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(s.getFullYear(), s.getMonth() + i, 1);
    return { key: ym(d), label: MONTHS[d.getMonth()], year: d.getFullYear() };
  });
}

function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const words = text.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const t = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(t).width > max && cur) {
      lines.push(cur);
      cur = w;
    } else cur = t;
  }
  if (cur) lines.push(cur);
  return lines;
}

function downloadPng(milestones: ActionMilestone[], meta: PlanMeta | undefined, months: ReturnType<typeof monthsFrom>) {
  const W = 1680;
  const H = 980;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d");
  if (!ctx) return;
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, "#0f0f10");
  bg.addColorStop(1, "#161618");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  const font = (w: number, s: number) => `${w} ${s}px system-ui, -apple-system, Segoe UI, sans-serif`;

  ctx.fillStyle = "#e5e5ea";
  ctx.font = font(700, 14);
  ctx.fillText("CAREER COUNSELLOR  •  WAECS  •  12-MONTH CAREER PATH MAP", 64, 60);
  ctx.fillStyle = "#ffffff";
  ctx.font = font(700, 34);
  ctx.fillText(meta?.target ? `Path to ${meta.target}` : "12-month career path", 64, 106);
  ctx.fillStyle = "#c7c7cc";
  ctx.font = font(400, 16);
  ctx.fillText(`${meta?.weeklyHours ? `${meta.weeklyHours} hrs/week  •  ` : ""}${milestones[0]?.timeframe.replace(/^Months 1–3 \(|\)$/g, "") || ""} → ${milestones[3]?.endDate?.slice(0, 7) || ""}`, 64, 136);

  // month ruler
  const x0 = 64;
  const rw = W - 128;
  const mw = rw / 12;
  milestones.forEach((_, q) => {
    ctx.fillStyle = QUARTER_TINT[q] + "55";
    ctx.beginPath();
    ctx.roundRect(x0 + q * 3 * mw + 2, 168, 3 * mw - 4, 34, 10);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.font = font(700, 14);
    ctx.fillText(milestones[q].quarter, x0 + q * 3 * mw + 16, 190);
  });
  months.forEach((m, i) => {
    ctx.fillStyle = "#a1a1a8";
    ctx.font = font(500, 13);
    ctx.textAlign = "center";
    ctx.fillText(`${m.label} ${String(m.year).slice(2)}`, x0 + i * mw + mw / 2, 226);
    ctx.textAlign = "left";
  });
  (meta?.keyDates || []).filter((d) => d.kind === "exam").forEach((d) => {
    const i = months.findIndex((m) => m.key === d.date.slice(0, 7));
    if (i < 0) return;
    const x = x0 + i * mw + mw / 2;
    ctx.fillStyle = "#e5e5ea";
    ctx.beginPath();
    ctx.arc(x, 246, 6, 0, Math.PI * 2);
    ctx.fill();
  });

  // quarter cards
  const cw = (rw - 3 * 28) / 4;
  milestones.slice(0, 4).forEach((m, q) => {
    const x = x0 + q * (cw + 28);
    const y = 280;
    ctx.fillStyle = "#1c1c1e";
    ctx.strokeStyle = QUARTER_TINT[q] + "99";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(x, y, cw, 620, 20);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = QUARTER_TINT[q];
    ctx.font = font(700, 13);
    ctx.fillText(`${m.quarter}  •  ${m.timeframe.replace(/^Months \d+–\d+ \(|\)$/g, "")}`, x + 24, y + 40);
    ctx.fillStyle = "#ffffff";
    ctx.font = font(700, 21);
    let yy = y + 78;
    wrap(ctx, m.title, cw - 48).slice(0, 2).forEach((l) => {
      ctx.fillText(l, x + 24, yy);
      yy += 28;
    });
    ctx.fillStyle = "#c7c7cc";
    ctx.font = font(400, 14.5);
    wrap(ctx, m.focus, cw - 48).slice(0, 3).forEach((l) => {
      ctx.fillText(l, x + 24, yy);
      yy += 21;
    });
    yy += 14;
    ctx.font = font(400, 14);
    m.tasks.slice(0, 5).forEach((t, ti) => {
      const done = m.status === "done" || m.tasksDone?.includes(ti);
      ctx.fillStyle = done ? "#e5e5ea" : "#f5f5f7";
      wrap(ctx, `${done ? "✓" : "•"}  ${t}`, cw - 48).slice(0, 3).forEach((l) => {
        if (yy < y + 540) {
          ctx.fillText(l, x + 24, yy);
          yy += 20;
        }
      });
      yy += 8;
    });
    ctx.fillStyle = "#161618";
    ctx.beginPath();
    ctx.roundRect(x + 18, y + 556, cw - 36, 46, 12);
    ctx.fill();
    ctx.fillStyle = "#e5e5ea";
    ctx.font = font(700, 12.5);
    wrap(ctx, `KPI: ${m.kpi}`, cw - 60).slice(0, 2).forEach((l, li) => ctx.fillText(l, x + 30, y + 576 + li * 16));
  });
  ctx.fillStyle = "#86868d";
  ctx.font = font(400, 12);
  ctx.fillText("Indicative plan generated by Career Counsellor. Confirm exam dates on official websites. Reviewed quarterly with your counsellor.", 64, H - 36);

  const a = document.createElement("a");
  a.download = `Career_Path_${(meta?.target || "Plan").replace(/[^a-z0-9]+/gi, "_")}.png`;
  a.href = c.toDataURL("image/png");
  a.click();
}

export default function RoadmapFlowchart({ milestones, meta, onToggleTask }: RoadmapFlowchartProps) {
  const months = useMemo(() => monthsFrom(milestones[0]?.startDate), [milestones]);
  const todayKey = ym(new Date());
  const todayIdx = months.findIndex((m) => m.key === todayKey);
  const defaultQ = Math.max(0, Math.min(3, todayIdx >= 0 ? Math.floor(todayIdx / 3) : 0));
  const [active, setActive] = useState(defaultQ);
  const m = milestones[active];
  if (!m) return null;

  const pctOf = (x: ActionMilestone) => (x.status === "done" ? 100 : Math.round(((x.tasksDone?.length || 0) / Math.max(1, x.tasks.length)) * 100));
  const totalTasks = milestones.reduce((n, x) => n + x.tasks.length, 0);
  const doneTasks = milestones.reduce((n, x) => n + (x.status === "done" ? x.tasks.length : x.tasksDone?.length || 0), 0);
  const overall = Math.round((doneTasks / Math.max(1, totalTasks)) * 100);
  const pins = meta?.keyDates || [];

  return (
    <div className="my-4 rounded-2xl border border-zinc-800 bg-zinc-950/80 p-4 sm:p-5 shadow-xl">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-zinc-900">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-gradient-brand flex items-center justify-center shrink-0">
            <Map className="w-4 h-4 text-white" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-white">{meta?.target ? `Your path to ${meta.target}` : "Your 12-month career path"}</h3>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
              {meta?.personalised && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-coral-500/40 bg-coral-500/10 text-coral-300">
                  <Sparkles className="w-3 h-3" /> Personalised
                </span>
              )}
              {meta?.weeklyHours && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-zinc-700 text-zinc-300">
                  <Clock className="w-3 h-3" /> {meta.weeklyHours} hrs/week
                </span>
              )}
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-zinc-700 text-zinc-300">
                <Target className="w-3 h-3" /> {overall}% done
              </span>
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => downloadPng(milestones, meta, months)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-[11px] font-medium text-zinc-200 transition cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" /> PNG
        </button>
      </div>
      {meta?.rationale && <p className="mt-3 text-xs text-zinc-300 leading-relaxed">{meta.rationale}</p>}

      {/* Timeline */}
      <div className="mt-4 overflow-x-auto">
        <div className="min-w-[560px]">
          <div className="grid grid-cols-4 gap-1">
            {milestones.map((x, q) => (
              <div key={x.quarter} className="h-2 rounded-full overflow-hidden" style={{ background: `${QUARTER_TINT[q]}33` }}>
                <div className="h-full rounded-full transition-all duration-500" style={{ width: `${pctOf(x)}%`, background: QUARTER_TINT[q] }} />
              </div>
            ))}
          </div>
          <div className="relative grid grid-cols-12 mt-2">
            {months.map((mo, i) => {
              const here = pins.filter((p) => p.date.slice(0, 7) === mo.key);
              return (
                <div key={mo.key} className="relative flex flex-col items-center gap-1">
                  <span className={`text-[10px] ${i === todayIdx ? "text-white font-semibold" : "text-zinc-500"}`}>{mo.label}</span>
                  <div className="flex gap-0.5 h-3 items-center">
                    {here.map((p) => (
                      <span
                        key={p.label}
                        title={`${p.label} — ${mo.label} ${mo.year}`}
                        className={`block rounded-full ${p.kind === "exam" ? "w-2.5 h-2.5 bg-emerald-500" : "w-1.5 h-1.5 bg-zinc-500"}`}
                      />
                    ))}
                  </div>
                  {i === todayIdx && <span className="absolute -top-3 text-[9px] font-semibold uppercase tracking-wider text-coral-300">Today</span>}
                </div>
              );
            })}
          </div>
          {pins.some((p) => p.kind === "exam") && (
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-zinc-400">
              <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-500" />Exam window (typical)</span>
              <span className="inline-flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-zinc-500" />Quarterly review</span>
              {pins
                .filter((p) => p.kind === "exam")
                .slice(0, 4)
                .map((p) => (
                  <span key={p.label + p.date} className="text-zinc-300">{p.label.replace(" (typical window)", "")} · {MONTHS[Number(p.date.slice(5, 7)) - 1]}</span>
                ))}
            </div>
          )}
        </div>
      </div>

      {/* Quarter tabs */}
      <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2" role="tablist">
        {milestones.map((x, q) => {
          const sel = q === active;
          const pct = pctOf(x);
          return (
            <button
              key={x.quarter}
              type="button"
              role="tab"
              aria-selected={sel}
              onClick={() => setActive(q)}
              className={`text-left p-3 rounded-xl border transition cursor-pointer ${sel ? "bg-zinc-900 border-zinc-600" : "bg-zinc-950 border-zinc-800 hover:border-zinc-700"}`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold" style={{ color: QUARTER_TINT[q] }}>{x.quarter}</span>
                {x.status === "done" || pct === 100 ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-teal-400" />
                ) : x.status === "blocked" ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-red-400" />
                ) : (
                  <span className="text-[10px] tabular-nums text-zinc-500">{pct}%</span>
                )}
              </div>
              <div className="mt-1 text-xs font-medium text-white leading-snug line-clamp-2">{x.title}</div>
              <div className="mt-1 text-[10px] text-zinc-500">{x.timeframe.replace(/^Months \d+–\d+ \(|\)$/g, "")}</div>
            </button>
          );
        })}
      </div>

      {/* Selected quarter */}
      <div className="mt-3 rounded-xl border border-zinc-800 bg-black/40 p-4 animate-fade-up" key={m.quarter}>
        <div className="text-[11px] font-semibold" style={{ color: QUARTER_TINT[active] }}>
          {m.quarter} · {m.timeframe}
        </div>
        <h4 className="mt-1 text-base font-semibold text-white">{m.title}</h4>
        <p className="mt-0.5 text-xs text-zinc-400">{m.focus}</p>
        <ul className="mt-3 space-y-2">
          {m.tasks.map((t, ti) => {
            const done = m.status === "done" || Boolean(m.tasksDone?.includes(ti));
            const Icon = done ? CheckCircle2 : Circle;
            return (
              <li key={ti}>
                <button
                  type="button"
                  disabled={!onToggleTask || m.status === "done"}
                  onClick={() => onToggleTask?.(m.quarter, ti)}
                  className={`w-full text-left flex items-start gap-2.5 rounded-lg px-1.5 py-1 transition ${onToggleTask ? "hover:bg-zinc-900 cursor-pointer" : "cursor-default"}`}
                >
                  <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${done ? "text-teal-400" : "text-zinc-600"}`} />
                  <span className={`text-[13px] leading-relaxed ${done ? "text-zinc-500 line-through" : "text-zinc-200"}`}>{t}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-2">
            <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-emerald-300"><Flag className="w-3 h-3" /> KPI</div>
            <div className="mt-0.5 text-xs text-zinc-100">{m.kpi}</div>
          </div>
          {m.risk && (
            <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 px-3 py-2">
              <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-amber-300"><AlertTriangle className="w-3 h-3" /> Watch out</div>
              <div className="mt-0.5 text-xs text-zinc-100">{m.risk}</div>
            </div>
          )}
        </div>
        {onToggleTask && <p className="mt-2 text-[10px] text-zinc-500">Tick tasks as you finish them — progress feeds your quarterly review.</p>}
      </div>
    </div>
  );
}
