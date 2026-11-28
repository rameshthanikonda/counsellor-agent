"use client";

import React from "react";
import { Download, FileCheck2 } from "lucide-react";
import { CounsellingReport } from "@/lib/types";
import { downloadCounsellingReportPDF } from "@/lib/pdf-report";

interface ReportPreviewCardProps {
  report: CounsellingReport;
}

export default function ReportPreviewCard({ report }: ReportPreviewCardProps) {
  const topMatch = report.shortlistedOptions[0];

  return (
    <div className="my-3 rounded-2xl border border-emerald-500/25 bg-zinc-950 px-4 py-3.5 shadow-sm">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-400">
            <FileCheck2 className="w-3.5 h-3.5 shrink-0" />
            <span>Report Ready • {report.reportId}</span>
          </div>
          <h3 className="text-sm font-semibold text-white mt-0.5 truncate">
            {report.learnerProfile.name
              ? `${report.learnerProfile.name}'s Career Counselling Report`
              : "Personalised Career Counselling Report"}
          </h3>
          <p className="text-xs text-zinc-400 mt-0.5 truncate">
            {report.psychometricScores.topHollandCode}
            {topMatch ? ` • Top match: ${topMatch.title} (${topMatch.matchScore}% fit)` : ""}
          </p>
        </div>

        <button
          type="button"
          onClick={() => downloadCounsellingReportPDF(report)}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white text-xs font-semibold transition cursor-pointer shrink-0 shadow-sm"
        >
          <Download className="w-3.5 h-3.5" />
          Download PDF
        </button>
      </div>
    </div>
  );
}
