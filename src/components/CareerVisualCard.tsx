"use client";

import React, { useEffect, useRef } from "react";
import { Download } from "lucide-react";
import { CareerVisualData } from "@/lib/types";

interface CareerVisualCardProps {
  data: CareerVisualData;
}

function drawIsometricCube(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  topColor: string,
  leftColor: string,
  rightColor: string
) {
  const h = size * 0.58;
  // Top face
  ctx.beginPath();
  ctx.moveTo(cx, cy - size);
  ctx.lineTo(cx + size, cy - h);
  ctx.lineTo(cx, cy - h * 0.25);
  ctx.lineTo(cx - size, cy - h);
  ctx.closePath();
  ctx.fillStyle = topColor;
  ctx.fill();

  // Left face
  ctx.beginPath();
  ctx.moveTo(cx - size, cy - h);
  ctx.lineTo(cx, cy - h * 0.25);
  ctx.lineTo(cx, cy + size * 0.65);
  ctx.lineTo(cx - size, cy + size * 0.15);
  ctx.closePath();
  ctx.fillStyle = leftColor;
  ctx.fill();

  // Right face
  ctx.beginPath();
  ctx.moveTo(cx + size, cy - h);
  ctx.lineTo(cx, cy - h * 0.25);
  ctx.lineTo(cx, cy + size * 0.65);
  ctx.lineTo(cx + size, cy + size * 0.15);
  ctx.closePath();
  ctx.fillStyle = rightColor;
  ctx.fill();
}

export default function CareerVisualCard({ data }: CareerVisualCardProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const w = 1200;
    const h = 620;
    canvas.width = w;
    canvas.height = h;

    // Background
    ctx.fillStyle = "#060608";
    ctx.fillRect(0, 0, w, h);

    // Subtle 3D grid floor
    ctx.strokeStyle = "rgba(255,255,255,0.04)";
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 60) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y < h; y += 60) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Left panel text
    ctx.fillStyle = data.accentColor || "#10b981";
    ctx.font = "bold 14px system-ui, -apple-system, sans-serif";
    ctx.fillText("CAREER BLUEPRINT  •  3D VISUAL OVERVIEW", 56, 62);

    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 42px system-ui, -apple-system, sans-serif";
    ctx.fillText(data.title, 56, 114);

    ctx.fillStyle = "#a1a1aa";
    ctx.font = "18px system-ui, -apple-system, sans-serif";
    ctx.fillText(data.subtitle, 56, 150);

    // Core Skills Pills
    ctx.fillStyle = "#71717a";
    ctx.font = "bold 12px system-ui, -apple-system, sans-serif";
    ctx.fillText("CORE SKILLS", 56, 210);

    let px = 56;
    let py = 230;
    ctx.font = "600 14px system-ui, -apple-system, sans-serif";
    data.skills.slice(0, 5).forEach((skill) => {
      const tw = ctx.measureText(skill).width + 32;
      if (px + tw > 660) {
        px = 56;
        py += 44;
      }
      ctx.fillStyle = "#111115";
      ctx.strokeStyle = "#27272a";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(px, py, tw, 34, 17);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#e4e4e7";
      ctx.fillText(skill, px + 16, py + 22);
      px += tw + 10;
    });

    // Tools
    const toolsY = py + 78;
    ctx.fillStyle = "#71717a";
    ctx.font = "bold 12px system-ui, -apple-system, sans-serif";
    ctx.fillText("KEY TOOLS & STACK", 56, toolsY);

    ctx.fillStyle = "#d4d4d8";
    ctx.font = "16px system-ui, -apple-system, sans-serif";
    ctx.fillText(data.tools.join("  •  "), 56, toolsY + 28);

    // Metrics bottom row
    ctx.fillStyle = "#0e0e12";
    ctx.strokeStyle = "#27272a";
    ctx.beginPath();
    ctx.roundRect(56, 470, 290, 92, 16);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#71717a";
    ctx.font = "bold 11px system-ui, -apple-system, sans-serif";
    ctx.fillText("TYPICAL COMPENSATION", 78, 500);
    ctx.fillStyle = data.accentColor || "#10b981";
    ctx.font = "bold 22px system-ui, -apple-system, sans-serif";
    ctx.fillText(data.salaryRange, 78, 536);

    ctx.fillStyle = "#0e0e12";
    ctx.strokeStyle = "#27272a";
    ctx.beginPath();
    ctx.roundRect(366, 470, 290, 92, 16);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#71717a";
    ctx.font = "bold 11px system-ui, -apple-system, sans-serif";
    ctx.fillText("MARKET OUTLOOK", 388, 500);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 18px system-ui, -apple-system, sans-serif";
    ctx.fillText(data.growthOutlook, 388, 536);

    // Right side 3D isometric stacked architecture
    const baseCx = 930;
    const baseCy = 390;
    drawIsometricCube(ctx, baseCx, baseCy, 120, "#10b981", "#047857", "#065f46");
    drawIsometricCube(ctx, baseCx - 85, baseCy - 95, 72, "#2dd4bf", "#0f766e", "#115e59");
    drawIsometricCube(ctx, baseCx + 95, baseCy - 85, 68, "#38bdf8", "#0369a1", "#075985");
    drawIsometricCube(ctx, baseCx, baseCy - 185, 58, "#34d399", "#059669", "#047857");

    // 3D floating nodes
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 13px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(data.skills[0] || "Core", baseCx, baseCy - 255);
    ctx.textAlign = "left";
  }, [data]);

  const handleDownload = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const link = document.createElement("a");
    link.download = `${data.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-3d.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
  };

  return (
    <div className="my-4 rounded-2xl border border-zinc-800 bg-zinc-950 p-3 sm:p-4">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div>
          <h4 className="text-sm font-semibold text-white">{data.title}</h4>
          <p className="text-[11px] text-zinc-500">{data.subtitle}</p>
        </div>
        <button
          type="button"
          onClick={handleDownload}
          className="p-2 rounded-xl border border-zinc-800 bg-black hover:bg-zinc-900 text-zinc-300 hover:text-white transition cursor-pointer"
          title="Download image"
          aria-label="Download image"
        >
          <Download className="w-4 h-4" />
        </button>
      </div>

      <canvas
        ref={canvasRef}
        className="w-full h-auto rounded-xl border border-zinc-900 block"
      />
    </div>
  );
}
