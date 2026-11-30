"use client";

import React, { memo, useState } from "react";
import ReactMarkdown, { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, ExternalLink, Flag, Loader2 } from "lucide-react";

/**
 * Renders an assistant answer. Besides normal markdown, the agent can emit fenced JSON blocks that
 * render as visuals when they suit the question:
 *   ```roadmap   {"title","steps":[{"when","title","detail","tag"}]}
 *   ```decision  {"question","options":[{"name","pros":[],"cons":[],"fit"}],"recommendation"}
 *   ```stats     {"items":[{"label","value","note"}]}
 *   ```checklist {"title","items":["..."]}
 * While a block is still streaming (incomplete JSON) a quiet placeholder is shown.
 */

type RoadmapStep = { when?: string; title: string; detail?: string; tag?: string };
type Roadmap = { title?: string; steps: RoadmapStep[] };
type Decision = { question?: string; options: { name: string; pros?: string[]; cons?: string[]; fit?: string }[]; recommendation?: string };
type Stats = { items: { label: string; value: string; note?: string }[] };
type Checklist = { title?: string; items: string[] };

const TAG_LABEL: Record<string, string> = { exam: "Exam", apply: "Apply", prep: "Prepare", decide: "Decide", milestone: "Milestone", docs: "Documents", fund: "Funding" };

function RoadmapBlock({ data }: { data: Roadmap }) {
  return (
    <div className="not-prose my-5 rounded-2xl border border-zinc-800 bg-zinc-950 p-5">
      {data.title && <div className="font-display text-[17px] text-zinc-50 mb-4">{data.title}</div>}
      <ol className="relative">
        {data.steps.map((s, i) => {
          const last = i === data.steps.length - 1;
          return (
            <li key={i} className="relative grid grid-cols-[88px_20px_1fr] gap-x-3 pb-5 last:pb-0">
              <div className="pt-0.5 text-right text-xs font-medium text-zinc-400 tabular-nums leading-5">{s.when || ""}</div>
              <div className="relative flex justify-center">
                <span className={`relative z-10 mt-1 w-3 h-3 rounded-full border-2 ${i === 0 ? "bg-zinc-100 border-zinc-100" : "bg-zinc-950 border-zinc-500"}`} />
                {!last && <span className="absolute top-4 bottom-[-4px] w-px bg-zinc-800" />}
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-sans text-[15px] font-semibold text-zinc-100 leading-5">{s.title}</span>
                  {s.tag && (
                    <span className="font-sans text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded-md border border-zinc-700 text-zinc-400">{TAG_LABEL[s.tag] || s.tag}</span>
                  )}
                </div>
                {s.detail && <p className="mt-1 font-sans text-sm text-zinc-400 leading-relaxed">{s.detail}</p>}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function DecisionBlock({ data }: { data: Decision }) {
  return (
    <div className="not-prose my-5">
      {data.question && <div className="font-sans text-xs uppercase tracking-wider text-zinc-500 mb-2">{data.question}</div>}
      <div className={`grid gap-3 ${data.options.length >= 3 ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
        {data.options.map((o) => (
          <div key={o.name} className="rounded-2xl border border-zinc-800 bg-zinc-950 p-4 font-sans">
            <div className="flex items-start justify-between gap-2">
              <div className="text-[15px] font-semibold text-zinc-100">{o.name}</div>
              {o.fit && <span className="shrink-0 text-[11px] px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300">{o.fit}</span>}
            </div>
            {!!o.pros?.length && (
              <ul className="mt-3 space-y-1.5">
                {o.pros.map((p) => (
                  <li key={p} className="flex gap-2 text-[13px] text-zinc-300 leading-snug">
                    <span className="mt-[3px] text-zinc-100">+</span>
                    {p}
                  </li>
                ))}
              </ul>
            )}
            {!!o.cons?.length && (
              <ul className="mt-2 space-y-1.5">
                {o.cons.map((p) => (
                  <li key={p} className="flex gap-2 text-[13px] text-zinc-500 leading-snug">
                    <span className="mt-[3px]">−</span>
                    {p}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
      {data.recommendation && (
        <div className="mt-3 flex gap-2.5 rounded-xl bg-zinc-900 px-4 py-3 font-sans text-sm text-zinc-200">
          <Flag className="w-4 h-4 mt-0.5 shrink-0 text-zinc-400" />
          <span>{data.recommendation}</span>
        </div>
      )}
    </div>
  );
}

function StatsBlock({ data }: { data: Stats }) {
  return (
    <div className={`not-prose my-5 grid gap-3 grid-cols-2 ${data.items.length >= 3 ? "sm:grid-cols-3" : ""}`}>
      {data.items.slice(0, 6).map((s) => (
        <div key={s.label} className="rounded-2xl border border-zinc-800 bg-zinc-950 px-4 py-3.5">
          <div className="font-sans text-xs text-zinc-500">{s.label}</div>
          <div className="mt-1 font-display text-[22px] leading-tight text-zinc-50">{s.value}</div>
          {s.note && <div className="mt-1 font-sans text-xs text-zinc-500 leading-snug">{s.note}</div>}
        </div>
      ))}
    </div>
  );
}

function ChecklistBlock({ data }: { data: Checklist }) {
  const [done, setDone] = useState<number[]>([]);
  return (
    <div className="not-prose my-5 rounded-2xl border border-zinc-800 bg-zinc-950 p-4 font-sans">
      <div className="flex items-center justify-between mb-2">
        <div className="text-sm font-semibold text-zinc-100">{data.title || "Checklist"}</div>
        <div className="text-xs text-zinc-500 tabular-nums">
          {done.length}/{data.items.length}
        </div>
      </div>
      <ul className="space-y-1">
        {data.items.map((it, i) => {
          const on = done.includes(i);
          return (
            <li key={i}>
              <button
                type="button"
                onClick={() => setDone((d) => (on ? d.filter((x) => x !== i) : [...d, i]))}
                className="w-full flex items-start gap-3 px-2 py-1.5 rounded-lg text-left hover:bg-zinc-900 transition cursor-pointer"
              >
                <span className={`mt-0.5 w-4 h-4 shrink-0 rounded border flex items-center justify-center ${on ? "bg-zinc-100 border-zinc-100 text-zinc-950" : "border-zinc-600"}`}>
                  {on && <Check className="w-3 h-3" strokeWidth={3} />}
                </span>
                <span className={`text-sm leading-relaxed ${on ? "text-zinc-500 line-through" : "text-zinc-200"}`}>{it}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function parse<T>(raw: string, ok: (v: T) => boolean): T | null {
  try {
    const v = JSON.parse(raw) as T;
    return ok(v) ? v : null;
  } catch {
    return null;
  }
}

const BLOCKS: Record<string, (raw: string) => React.ReactNode | null> = {
  roadmap: (raw) => {
    const d = parse<Roadmap>(raw, (v) => Array.isArray(v?.steps) && v.steps.length > 0);
    return d && <RoadmapBlock data={d} />;
  },
  decision: (raw) => {
    const d = parse<Decision>(raw, (v) => Array.isArray(v?.options) && v.options.length > 0);
    return d && <DecisionBlock data={d} />;
  },
  stats: (raw) => {
    const d = parse<Stats>(raw, (v) => Array.isArray(v?.items) && v.items.length > 0);
    return d && <StatsBlock data={d} />;
  },
  checklist: (raw) => {
    const d = parse<Checklist>(raw, (v) => Array.isArray(v?.items) && v.items.length > 0);
    return d && <ChecklistBlock data={d} />;
  },
};

const components: Components = {
  pre: ({ children }) => <>{children}</>,
  code: ({ className, children }) => {
    const lang = /language-(\w+)/.exec(className || "")?.[1];
    const raw = String(children ?? "").trim();
    if (lang && BLOCKS[lang]) {
      const node = BLOCKS[lang](raw);
      if (node) return <>{node}</>;
      return (
        <span className="not-prose my-4 flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-3 font-sans text-xs text-zinc-500">
          <Loader2 className="w-3.5 h-3.5 animate-spin" /> Drawing your {lang}…
        </span>
      );
    }
    if (lang) {
      return (
        <pre>
          <code className={className}>{children}</code>
        </pre>
      );
    }
    return <code>{children}</code>;
  },
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-baseline gap-0.5">
      {children}
      <ExternalLink className="inline w-3 h-3 self-center opacity-60" />
    </a>
  ),
};

/** Memoised: re-parsed only when its text changes (not on every keystroke or streamed word elsewhere). */
export default memo(function RichAnswer({ text }: { text: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
      {text}
    </ReactMarkdown>
  );
});
