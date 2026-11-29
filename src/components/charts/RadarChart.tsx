"use client";

import React, { useState } from "react";

export interface RadarSeries {
  name: string;
  values: number[]; // 0-100, same order as axes
  color: string;
  /** Secondary encoding so series stay distinct without relying on hue. */
  dashed?: boolean;
}

export const RADAR_COLORS = { learner: "var(--color-zinc-100)", compare: "var(--color-zinc-500)" }; // monochrome: identity also carried by line style (comparison is dashed) and the legend

export default function RadarChart({ axes, series, size = 240 }: { axes: string[]; series: RadarSeries[]; size?: number }) {
  const [hover, setHover] = useState<{ axis: number } | null>(null);
  const pad = 58;
  const c = size / 2;
  const r = c - pad;
  const n = axes.length;
  const angle = (i: number) => -Math.PI / 2 + (i * 2 * Math.PI) / n;
  const pt = (i: number, v: number) => [c + Math.cos(angle(i)) * r * (v / 100), c + Math.sin(angle(i)) * r * (v / 100)];

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${size} ${size}`} width="100%" style={{ maxWidth: size, overflow: "visible" }} className="mx-auto" role="img" aria-label={`Radar chart: ${series.map((s) => s.name).join(" vs ")}`}>
        {[25, 50, 75, 100].map((g) => (
          <polygon
            key={g}
            points={axes.map((_, i) => pt(i, g).join(",")).join(" ")}
            fill="none"
            stroke="var(--color-zinc-700)"
            strokeOpacity={g === 100 ? 0.9 : 0.5}
            strokeWidth={1}
          />
        ))}
        {axes.map((a, i) => {
          const [x, y] = pt(i, 100);
          const [lx, ly] = pt(i, 122);
          return (
            <g key={a}>
              <line x1={c} y1={c} x2={x} y2={y} stroke="var(--color-zinc-700)" strokeOpacity={0.5} />
              <text
                x={lx}
                y={ly}
                textAnchor={Math.abs(lx - c) < 4 ? "middle" : lx > c ? "start" : "end"}
                dominantBaseline="middle"
                fontSize={10.5}
                fill={hover?.axis === i ? "var(--color-white)" : "var(--color-zinc-400)"}
                fontWeight={hover?.axis === i ? 600 : 400}
              >
                {a}
              </text>
              {/* generous invisible hit target per axis */}
              <circle cx={x} cy={y} r={18} fill="transparent" onMouseEnter={() => setHover({ axis: i })} onMouseLeave={() => setHover(null)} />
            </g>
          );
        })}
        {series.map((s) => (
          <g key={s.name}>
            <polygon
              points={s.values.map((v, i) => pt(i, v).join(",")).join(" ")}
              fill={s.color}
              fillOpacity={s.dashed ? 0.04 : 0.14}
              stroke={s.color}
              strokeWidth={2}
              strokeDasharray={s.dashed ? "5 4" : undefined}
              strokeLinejoin="round"
            />
            {s.values.map((v, i) => {
              const [x, y] = pt(i, v);
              return <circle key={i} cx={x} cy={y} r={hover?.axis === i ? 4.5 : 3} fill={s.color} stroke="var(--color-zinc-900)" strokeWidth={2} />;
            })}
          </g>
        ))}
      </svg>
      {hover && (
        <div className="pointer-events-none absolute left-1/2 top-1 -translate-x-1/2 rounded-lg border border-zinc-700 bg-zinc-950/95 px-2.5 py-1.5 text-[11px] shadow-xl">
          <div className="font-semibold text-white">{axes[hover.axis]}</div>
          {series.map((s) => (
            <div key={s.name} className="flex items-center gap-1.5 text-zinc-300">
              <span className="inline-block w-2 h-2 rounded-full" style={{ background: s.color }} />
              {s.name}: <span className="tabular-nums text-white">{Math.round(s.values[hover.axis])}</span>
            </div>
          ))}
        </div>
      )}
      {series.length > 1 && (
        <div className="mt-1 flex flex-wrap justify-center gap-3 text-[11px] text-zinc-300">
          {series.map((s) => (
            <span key={s.name} className="inline-flex items-center gap-1.5">
              <svg width="18" height="6" aria-hidden>
                <line x1="1" y1="3" x2="17" y2="3" stroke={s.color} strokeWidth="2" strokeDasharray={s.dashed ? "4 3" : undefined} strokeLinecap="round" />
              </svg>
              <span className="max-w-[180px] truncate">{s.name}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Single-value progress ring (stat tile with a ring — no legend needed). */
export function ProgressRing({ value, size = 76, label }: { value: number; size?: number; label?: string }) {
  const stroke = 7;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, value));
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${label || "Progress"} ${v}%`}>
      <defs>
        <linearGradient id="ringGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--color-zinc-100)" />
          <stop offset="1" stopColor="var(--color-zinc-200)" />
        </linearGradient>
      </defs>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-zinc-800)" strokeWidth={stroke} />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="url(#ringGrad)"
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={`${(circ * v) / 100} ${circ}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
        style={{ transition: "stroke-dasharray 600ms cubic-bezier(.16,1,.3,1)" }}
      />
      <text x="50%" y="50%" textAnchor="middle" dominantBaseline="central" fontSize={size * 0.23} fontWeight={700} fill="var(--color-white)">
        {Math.round(v)}%
      </text>
    </svg>
  );
}
