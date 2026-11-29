"use client";

import React, { useCallback, useEffect, useState } from "react";
import { privateStore } from "@/lib/private-storage";
import { Download, FileCheck2, RefreshCw, Send, UserCheck } from "lucide-react";
import { CounsellingReport, SessionState } from "@/lib/types";
import { downloadCounsellingReportPDF } from "@/lib/pdf-report";

interface ReportPreviewCardProps {
  report: CounsellingReport;
  sessionId: string;
  sessionState: SessionState;
  /** Called when the review status or counsellor-approved content changes. */
  onReportUpdated?: (report: CounsellingReport) => void;
}

const TOKENS_KEY = "cc_review_tokens";

export function getReviewToken(reportId: string): string | null {
  try {
    return (JSON.parse(privateStore.get(TOKENS_KEY) || "{}") as Record<string, string>)[reportId] || null;
  } catch {
    return null;
  }
}

function setReviewToken(reportId: string, token: string) {
  try {
    const map = JSON.parse(privateStore.get(TOKENS_KEY) || "{}") as Record<string, string>;
    map[reportId] = token;
    privateStore.set(TOKENS_KEY, JSON.stringify(map));
  } catch {
    // storage unavailable
  }
}

/** Fetch the latest review status for a report; returns the updated report or null. */
export async function fetchReviewUpdate(report: CounsellingReport): Promise<CounsellingReport | null> {
  const token = getReviewToken(report.reportId);
  if (!token) return null;
  const res = await fetch(`/api/reviews?id=${encodeURIComponent(report.reportId)}&token=${encodeURIComponent(token)}`);
  if (!res.ok) return null;
  const { review } = await res.json();
  if (!review) return null;
  if (review.report) return { ...review.report };
  return review.status !== report.reviewStatus ? { ...report, reviewStatus: review.status } : null;
}

const STATUS_STYLE: Record<string, { label: string; cls: string }> = {
  DRAFT: { label: "Draft · not yet reviewed", cls: "text-amber-400 bg-amber-500/10 border-amber-500/25" },
  PENDING_REVIEW: { label: "With counsellor for review", cls: "text-amber-300 bg-amber-500/10 border-amber-500/25" },
  APPROVED: { label: "Approved by counsellor", cls: "text-emerald-400 bg-emerald-500/10 border-emerald-500/25" },
  CHANGES_REQUESTED: { label: "Changes requested", cls: "text-red-400 bg-red-500/10 border-red-500/25" },
};

export default function ReportPreviewCard({ report, sessionId, sessionState, onReportUpdated }: ReportPreviewCardProps) {
  const topMatch = report.shortlistedOptions[0];
  const status = report.reviewStatus || "DRAFT";
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [showNote, setShowNote] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const updated = await fetchReviewUpdate(report);
      if (updated) onReportUpdated?.(updated);
    } catch {
      setError("Could not check the review status. Try again shortly.");
    }
  }, [report, onReportUpdated]);

  // Check once when a submitted report is shown again (e.g. after reload).
  useEffect(() => {
    if (status === "PENDING_REVIEW") queueMicrotask(() => void refresh());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submitForReview = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/reviews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ report, sessionId, sessionState, learnerNote: note.trim() || undefined }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message || "Could not submit for review.");
        return;
      }
      setReviewToken(report.reportId, data.token);
      setShowNote(false);
      onReportUpdated?.({ ...report, reviewStatus: "PENDING_REVIEW", humanCheckpointStatus: "Submitted for human counsellor review." });
    } catch {
      setError("Network error while submitting. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-report-card className="my-3 rounded-2xl border border-emerald-500/25 bg-zinc-950 px-4 py-3.5 shadow-sm">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-emerald-400">
            <FileCheck2 className="w-3.5 h-3.5 shrink-0" />
            <span>{report.reportId}</span>
            <span className={`ml-1 px-1.5 py-0.5 rounded-md border text-[10px] ${STATUS_STYLE[status].cls}`}>{STATUS_STYLE[status].label}</span>
          </div>
          <h3 className="text-sm font-semibold text-white mt-1 truncate">
            {report.learnerProfile.name ? `${report.learnerProfile.name}'s Counselling Report` : "Your Counselling Report"}
          </h3>
          <p className="text-xs text-zinc-400 mt-0.5 truncate">
            {report.psychometricScores ? `Holland code ${report.psychometricScores.topHollandCode}` : "No assessment"}
            {report.targetOptionTitle ? ` · Target: ${report.targetOptionTitle}` : topMatch ? ` · Top option: ${topMatch.title}` : ""}
          </p>
        </div>

        <div className="flex flex-wrap gap-2 shrink-0">
          <button
            type="button"
            onClick={() => downloadCounsellingReportPDF(report)}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-full bg-zinc-50 hover:bg-zinc-50 active:scale-95 text-black text-xs font-semibold transition cursor-pointer shadow-sm"
          >
            <Download className="w-3.5 h-3.5" />
            {status === "APPROVED" ? "Download PDF" : "Download draft"}
          </button>
          {(status === "DRAFT" || status === "CHANGES_REQUESTED") && (
            <button
              type="button"
              disabled={busy}
              onClick={() => setShowNote((v) => !v)}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold transition cursor-pointer disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              Send for counsellor review
            </button>
          )}
          {status === "PENDING_REVIEW" && (
            <button
              type="button"
              onClick={() => void refresh()}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-zinc-800 bg-zinc-950 hover:bg-zinc-900 text-zinc-300 text-xs transition cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Check status
            </button>
          )}
        </div>
      </div>

      {showNote && (
        <div className="mt-3 space-y-2">
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            maxLength={1000}
            placeholder="Optional: anything the counsellor should know (deadlines, family constraints, questions)"
            className="w-full rounded-xl border border-zinc-800 bg-black px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-zinc-600"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => void submitForReview()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200 transition cursor-pointer disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" /> {busy ? "Submitting…" : "Submit for review"}
          </button>
        </div>
      )}

      {report.reviewerNotes && (
        <div className="mt-3 p-2.5 rounded-xl border border-zinc-800 bg-black/60 text-xs text-zinc-300">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-white mb-1">
            <UserCheck className="w-3.5 h-3.5 text-emerald-400" /> Note from {report.reviewerName || "your counsellor"}
          </div>
          {report.reviewerNotes}
        </div>
      )}
      {error && <p className="mt-2 text-[11px] text-red-400">{error}</p>}
    </div>
  );
}
