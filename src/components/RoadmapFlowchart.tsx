"use client";

import React, { useState } from "react";
import { CheckCircle2, Download, Layers, Map } from "lucide-react";
import { ActionMilestone } from "@/lib/types";

interface RoadmapFlowchartProps {
  milestones: ActionMilestone[];
  title?: string;
}

const PHASE_ACCENTS = [
  { dot: "#10b981", soft: "rgba(16, 185, 129, 0.14)", text: "#34d399", glow: "rgba(16, 185, 129, 0.35)" },
  { dot: "#14b8a6", soft: "rgba(20, 184, 166, 0.14)", text: "#2dd4bf", glow: "rgba(20, 184, 166, 0.35)" },
  { dot: "#06b6d4", soft: "rgba(6, 182, 212, 0.14)", text: "#22d3ee", glow: "rgba(6, 182, 212, 0.35)" },
  { dot: "#22c55e", soft: "rgba(34, 197, 94, 0.14)", text: "#4ade80", glow: "rgba(34, 197, 94, 0.35)" },
];

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(" ");
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function downloadExecutiveRoadmapPng(milestones: ActionMilestone[], title: string) {
  const canvas = document.createElement("canvas");
  const width = 1600;
  const height = 760;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.fillStyle = "#050507";
  ctx.fillRect(0, 0, width, height);

  const grad = ctx.createLinearGradient(0, 0, width, 0);
  grad.addColorStop(0, "rgba(16, 185, 129, 0.08)");
  grad.addColorStop(0.5, "rgba(20, 184, 166, 0.04)");
  grad.addColorStop(1, "rgba(6, 182, 212, 0.08)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, 130);

  ctx.fillStyle = "#10b981";
  ctx.font = "bold 13px system-ui, -apple-system, sans-serif";
  ctx.fillText("CAREER COUNSELLOR AGENT  •  STRATEGIC EXECUTION ROADMAP", 64, 52);

  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 32px system-ui, -apple-system, sans-serif";
  ctx.fillText(title, 64, 94);

  const spineY = 178;
  ctx.strokeStyle = "#27272a";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(140, spineY);
  ctx.lineTo(width - 140, spineY);
  ctx.stroke();

  const cardW = 335;
  const cardH = 440;
  const gap = 38;
  const startX = 64;
  const cardY = 228;

  milestones.slice(0, 4).forEach((m, idx) => {
    const x = startX + idx * (cardW + gap);
    const centerX = x + cardW / 2;
    const accent = PHASE_ACCENTS[idx % PHASE_ACCENTS.length];

    ctx.fillStyle = "#060608";
    ctx.strokeStyle = accent.dot;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(centerX, spineY, 20, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 13px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`0${idx + 1}`, centerX, spineY + 5);
    ctx.textAlign = "left";

    ctx.strokeStyle = "#27272a";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(centerX, spineY + 20);
    ctx.lineTo(centerX, cardY);
    ctx.stroke();

    ctx.fillStyle = "#0c0c0f";
    ctx.strokeStyle = "#27272a";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(x, cardY, cardW, cardH, 18);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = accent.soft;
    ctx.beginPath();
    ctx.roundRect(x + 24, cardY + 24, 170, 28, 14);
    ctx.fill();

    ctx.fillStyle = accent.text;
    ctx.font = "bold 12px system-ui, -apple-system, sans-serif";
    ctx.fillText(`${m.quarter}  •  ${m.timeframe}`, x + 38, cardY + 42);

    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 20px system-ui, -apple-system, sans-serif";
    const titleLines = wrapText(ctx, m.title, cardW - 48);
    let y = cardY + 86;
    titleLines.slice(0, 2).forEach((line) => {
      ctx.fillText(line, x + 24, y);
      y += 26;
    });

    ctx.fillStyle = "#a1a1aa";
    ctx.font = "14px system-ui, -apple-system, sans-serif";
    const focusLines = wrapText(ctx, m.focus, cardW - 48);
    y += 8;
    focusLines.slice(0, 3).forEach((line) => {
      ctx.fillText(line, x + 24, y);
      y += 20;
    });

    y += 12;
    ctx.strokeStyle = "#18181b";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + 24, y);
    ctx.lineTo(x + cardW - 24, y);
    ctx.stroke();
    y += 24;

    ctx.fillStyle = "#e4e4e7";
    ctx.font = "13.5px system-ui, -apple-system, sans-serif";
    m.tasks.slice(0, 3).forEach((task) => {
      const taskLines = wrapText(ctx, `•  ${task}`, cardW - 48);
      taskLines.slice(0, 2).forEach((line) => {
        if (y < cardY + cardH - 72) {
          ctx.fillText(line, x + 24, y);
          y += 20;
        }
      });
      y += 8;
    });

    ctx.fillStyle = "#121216";
    ctx.beginPath();
    ctx.roundRect(x + 20, cardY + cardH - 60, cardW - 40, 40, 10);
    ctx.fill();

    ctx.fillStyle = accent.text;
    ctx.font = "bold 12px system-ui, -apple-system, sans-serif";
    const kpiLine = wrapText(ctx, `KPI: ${m.kpi}`, cardW - 60)[0] || "";
    ctx.fillText(kpiLine, x + 32, cardY + cardH - 36);
  });

  ctx.fillStyle = "#52525b";
  ctx.font = "12px system-ui, -apple-system, sans-serif";
  ctx.fillText("© 2026 Career Counsellor Agent • Strategic Plan", 64, height - 28);

  const link = document.createElement("a");
  link.download = "career-roadmap.png";
  link.href = canvas.toDataURL("image/png");
  link.click();
}

export default function RoadmapFlowchart({
  milestones,
  title = "12-Month Career Roadmap",
}: RoadmapFlowchartProps) {
  const [selectedIdx, setSelectedIdx] = useState(0);

  if (!milestones || milestones.length === 0) return null;
  const activeMilestone = milestones[selectedIdx] || milestones[0];
  const activeAccent = PHASE_ACCENTS[selectedIdx % PHASE_ACCENTS.length];

  return (
    <div className="my-4 rounded-2xl border border-zinc-800 bg-zinc-950 p-5 sm:p-6">
      {/* Header */}
      <div className="flex items-center justify-between gap-4 pb-4 border-b border-zinc-900">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-xl bg-zinc-900 border border-zinc-800 text-emerald-400 flex items-center justify-center">
            <Map className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white">{title}</h3>
            <p className="text-[11px] text-zinc-500">Q1–Q4 Milestones</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => downloadExecutiveRoadmapPng(milestones, title)}
          className="p-2 rounded-xl border border-zinc-800 bg-zinc-900/80 hover:bg-zinc-800 text-zinc-300 hover:text-white active:scale-95 transition cursor-pointer"
          title="Download roadmap image"
          aria-label="Download roadmap image"
        >
          <Download className="w-4 h-4" />
        </button>
      </div>

      {/* Quarter Selector Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 my-5">
        {milestones.map((m, idx) => {
          const accent = PHASE_ACCENTS[idx % PHASE_ACCENTS.length];
          const isSelected = idx === selectedIdx;
          return (
            <button
              key={m.quarter}
              type="button"
              onClick={() => setSelectedIdx(idx)}
              style={{ animationDelay: `${idx * 60}ms` }}
              className={`animate-fade-up text-left rounded-2xl p-3.5 border transition-all duration-150 cursor-pointer ${
                isSelected
                  ? "bg-zinc-900 border-zinc-600"
                  : "bg-black border-zinc-800/80 hover:border-zinc-700 hover:bg-zinc-900/50"
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-2">
                <span
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold"
                  style={{ backgroundColor: accent.soft, color: accent.text }}
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full"
                    style={{ backgroundColor: accent.dot }}
                  />
                  {m.quarter}
                </span>
                <span className="text-[10px] text-zinc-500">0{idx + 1}</span>
              </div>

              <div className="text-xs font-semibold text-white line-clamp-2 leading-snug">
                {m.title}
              </div>
              <div className="text-[11px] text-zinc-500 mt-1">{m.timeframe}</div>
            </button>
          );
        })}
      </div>

      {/* Selected Quarter Details */}
      <div
        key={activeMilestone.quarter}
        className="animate-fade-up rounded-2xl border border-zinc-800 bg-black p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4" style={{ color: activeAccent.text }} />
            <span className="text-xs font-semibold" style={{ color: activeAccent.text }}>
              {activeMilestone.quarter} • {activeMilestone.timeframe}
            </span>
          </div>
        </div>

        <h4 className="text-base font-semibold text-white">{activeMilestone.title}</h4>
        <p className="text-xs text-zinc-400 mt-1 leading-relaxed">{activeMilestone.focus}</p>

        <ul className="mt-3.5 space-y-2">
          {activeMilestone.tasks.map((task, tIdx) => (
            <li
              key={tIdx}
              className="flex items-start gap-2 text-xs text-zinc-200 leading-relaxed"
            >
              <CheckCircle2
                className="w-3.5 h-3.5 shrink-0 mt-0.5"
                style={{ color: activeAccent.dot }}
              />
              <span>{task}</span>
            </li>
          ))}
        </ul>

        <div className="mt-4 pt-3 border-t border-zinc-900 flex items-center justify-between text-xs">
          <span className="text-zinc-500 font-medium">Target KPI</span>
          <span className="font-medium text-zinc-200 text-right">{activeMilestone.kpi}</span>
        </div>
      </div>
    </div>
  );
}
