"use client";

import React, { useState } from "react";
import { AlertTriangle, ArrowUpRight, Check, ChevronDown, FileCheck2, Globe, Repeat, Zap } from "lucide-react";
import { AutomationCard, DocumentFacts, OpenLink, WebSource } from "@/lib/types";
import { relativeTime } from "@/lib/automation-schedule";

/** Initial tile instead of third-party favicons (no external requests, CSP-friendly). */
function DomainTile({ domain }: { domain: string }) {
  return (
    <span className="w-5 h-5 shrink-0 rounded-md bg-zinc-800 text-[10px] font-semibold uppercase text-zinc-300 flex items-center justify-center">
      {domain.replace(/^www\./, "").charAt(0)}
    </span>
  );
}

export function SourcesStrip({ sources }: { sources: WebSource[] }) {
  const [open, setOpen] = useState(false);
  const read = sources.filter((s) => s.kind === "read").length;
  return (
    <div className="mt-4 font-sans">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-2 pl-1.5 pr-3 py-1.5 rounded-full border border-zinc-800 hover:bg-zinc-900 transition cursor-pointer"
        aria-expanded={open}
      >
        <span className="flex -space-x-1.5">
          {sources.slice(0, 4).map((s) => (
            <span key={s.url} className="ring-2 ring-black rounded-md">
              <DomainTile domain={s.domain} />
            </span>
          ))}
        </span>
        <span className="text-xs text-zinc-300">
          {read ? `Read ${read} page${read === 1 ? "" : "s"}` : `${sources.length} source${sources.length === 1 ? "" : "s"}`}
        </span>
        <ChevronDown className={`w-3.5 h-3.5 text-zinc-500 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <ul className="mt-2 grid gap-1.5 sm:grid-cols-2 animate-fade-up">
          {sources.map((s) => (
            <li key={s.url}>
              <a
                href={s.url}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="flex items-center gap-2.5 px-3 py-2 rounded-xl border border-zinc-800 hover:bg-zinc-900 transition"
              >
                <DomainTile domain={s.domain} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] text-zinc-200 truncate">{s.title}</span>
                  <span className="block text-[11px] text-zinc-500 truncate">
                    {s.domain} · {s.kind === "read" ? "read by the agent" : "search result"}
                  </span>
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function OpenLinkCards({ links }: { links: OpenLink[] }) {
  return (
    <div className="my-4 grid gap-2 font-sans">
      {links.map((l) => (
        <div key={l.url} className="flex items-center gap-3 rounded-2xl border border-zinc-800 bg-zinc-950 px-4 py-3">
          <span className="w-9 h-9 shrink-0 rounded-xl bg-zinc-900 flex items-center justify-center text-zinc-300">
            <Globe className="w-4 h-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium text-zinc-100 truncate">{l.title}</span>
            <span className="block text-xs text-zinc-500 leading-snug">{l.reason}</span>
          </span>
          <a
            href={l.url}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="shrink-0 inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full bg-zinc-50 text-black text-xs font-medium hover:bg-zinc-200 transition"
          >
            Open <ArrowUpRight className="w-3.5 h-3.5" />
          </a>
        </div>
      ))}
    </div>
  );
}

export function AutomationConfirm({ card, onManage }: { card: AutomationCard; onManage: () => void }) {
  return (
    <div className="my-4 flex items-center gap-3 rounded-2xl border border-zinc-800 bg-zinc-950 px-4 py-3 font-sans">
      <span className="w-9 h-9 shrink-0 rounded-xl bg-zinc-900 flex items-center justify-center text-zinc-200">
        <Zap className="w-4 h-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-zinc-100 truncate">{card.title}</span>
        <span className="flex items-center gap-1.5 text-xs text-zinc-500">
          <Repeat className="w-3 h-3" /> {card.schedule}
          {card.nextRunAt && <span>· next {relativeTime(card.nextRunAt)}</span>}
        </span>
      </span>
      <button type="button" onClick={onManage} className="shrink-0 px-3.5 py-1.5 rounded-full border border-zinc-700 text-xs text-zinc-200 hover:bg-zinc-800 transition cursor-pointer">
        Manage
      </button>
    </div>
  );
}

const DOC_LABEL: Record<string, string> = {
  marksheet: "Marksheet",
  transcript: "Transcript",
  cv_resume: "CV / résumé",
  certificate: "Certificate",
  admit_card_or_scorecard: "Scorecard",
  offer_or_experience_letter: "Experience letter",
  id_document: "ID document",
  other: "Document",
};

/** What the document reader extracted from each upload, what was saved, and anything to check. */
export function DocumentFactsCard({ facts }: { facts: DocumentFacts[] }) {
  return (
    <div className="my-4 space-y-2 font-sans">
      {facts.map((f) => {
        const rows: [string, string | undefined][] = [
          ["Name", f.personName],
          ["Qualification", [f.qualification, f.stream && `(${f.stream})`].filter(Boolean).join(" ") || undefined],
          ["Board / institution", f.institutionOrBoard],
          ["Year", f.year],
          ["Overall", f.overall],
          ["Exam score", f.examScore],
          ["Experience", f.experience],
        ];
        return (
          <div key={f.fileName} className="rounded-2xl border border-zinc-800 bg-zinc-950 overflow-hidden">
            <div className="flex items-center gap-3 px-4 py-3 border-b border-zinc-800">
              <span className="w-9 h-9 shrink-0 rounded-xl bg-zinc-900 flex items-center justify-center text-zinc-300">
                <FileCheck2 className="w-4 h-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-zinc-100 truncate">Read from {f.fileName}</span>
                <span className="block text-xs text-zinc-500">
                  {DOC_LABEL[f.documentType] || "Document"} · {f.readable ? `${f.confidence} confidence` : "not readable"}
                </span>
              </span>
              {f.saved.length > 0 && (
                <span className="shrink-0 inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-full bg-zinc-100 text-zinc-950 font-medium">
                  <Check className="w-3 h-3" strokeWidth={3} /> Saved to profile
                </span>
              )}
            </div>
            <div className="px-4 py-3 grid gap-x-6 gap-y-1.5 sm:grid-cols-2 text-[13px]">
              {rows
                .filter(([, v]) => v)
                .map(([k, v]) => (
                  <div key={k} className="flex gap-2 min-w-0">
                    <span className="w-32 shrink-0 text-zinc-500">{k}</span>
                    <span className="text-zinc-200 truncate" title={v}>
                      {v}
                    </span>
                  </div>
                ))}
            </div>
            {!!f.subjects?.length && (
              <div className="px-4 pb-3">
                <div className="text-xs text-zinc-500 mb-1.5">Subjects</div>
                <div className="flex flex-wrap gap-1.5">
                  {f.subjects.map((s) => (
                    <span key={s.name} className="text-xs px-2 py-1 rounded-lg bg-zinc-900 text-zinc-300">
                      {s.name} <span className="text-zinc-100 font-medium tabular-nums">{s.marks}</span>
                    </span>
                  ))}
                </div>
              </div>
            )}
            {!!f.skills?.length && (
              <div className="px-4 pb-3 flex flex-wrap gap-1.5">
                {f.skills.map((s) => (
                  <span key={s} className="text-xs px-2 py-1 rounded-lg bg-zinc-900 text-zinc-300">
                    {s}
                  </span>
                ))}
              </div>
            )}
            {(f.conflicts.length > 0 || (f.notes?.length || 0) > 0) && (
              <div className="mx-4 mb-3 rounded-xl border border-amber-500/25 bg-amber-500/5 px-3 py-2 text-xs text-amber-200 space-y-1">
                {[...f.conflicts, ...(f.notes || [])].map((n) => (
                  <div key={n} className="flex gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 mt-px shrink-0" />
                    {n}
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
