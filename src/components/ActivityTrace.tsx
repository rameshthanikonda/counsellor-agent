"use client";

import React, { useState } from "react";
import { Check, ChevronRight, CircleAlert, Loader2 } from "lucide-react";

export interface ActivityStep {
  id?: string;
  label: string;
  status?: "start" | "done" | "error";
  ms?: number;
  ok?: boolean;
}

/**
 * Real agent activity (tool calls, memory recall, verification) — streamed live while the agent works,
 * then collapsed into a one-line summary that can be expanded, like ChatGPT's reasoning disclosure.
 */
export default function ActivityTrace({ steps, live, durationMs }: { steps: ActivityStep[]; live?: boolean; durationMs?: number }) {
  const [open, setOpen] = useState(false);
  if (!steps.length && !live) return null;
  const expanded = live || open;
  const seconds = durationMs ? (durationMs / 1000).toFixed(1) : null;

  return (
    <div className="mb-2.5">
      {live ? (
        <div className="flex items-center gap-2 text-sm text-zinc-400">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span className="animate-pulse">{steps.find((s) => s.status === "start")?.label || steps[steps.length - 1]?.label || "Thinking"}…</span>
        </div>
      ) : (
        <button type="button" onClick={() => setOpen((v) => !v)} className="inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-300 cursor-pointer">
          <span>{seconds ? `Worked for ${seconds}s` : "Activity"} · {steps.length} step{steps.length === 1 ? "" : "s"}</span>
          <ChevronRight className={`w-3.5 h-3.5 transition-transform ${open ? "rotate-90" : ""}`} />
        </button>
      )}
      {expanded && steps.length > 0 && (
        <ol className="mt-2 ml-1.5 pl-3.5 border-l border-zinc-800 space-y-1.5">
          {steps.map((s, i) => {
            const state = s.status || (s.ok === false ? "error" : "done");
            return (
              <li key={s.id || `${s.label}-${i}`} className="flex items-center gap-2 text-xs">
                {state === "start" ? (
                  <Loader2 className="w-3 h-3 text-zinc-400 animate-spin shrink-0" />
                ) : state === "error" ? (
                  <CircleAlert className="w-3 h-3 text-amber-400 shrink-0" />
                ) : (
                  <Check className="w-3 h-3 text-zinc-500 shrink-0" />
                )}
                <span className={state === "start" ? "text-zinc-200" : "text-zinc-400"}>{s.label}</span>
                {typeof s.ms === "number" && s.ms > 0 && state !== "start" && <span className="text-zinc-600 tabular-nums">{(s.ms / 1000).toFixed(1)}s</span>}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
