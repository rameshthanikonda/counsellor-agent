import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { CounsellingReport } from "./types";

const NAVY: [number, number, number] = [38, 38, 36];
const GREEN: [number, number, number] = [201, 100, 66];
const SLATE_600: [number, number, number] = [71, 85, 105];
const SLATE_200: [number, number, number] = [226, 232, 240];
const SLATE_50: [number, number, number] = [248, 250, 252];
const AMBER: [number, number, number] = [217, 119, 6];
const RED: [number, number, number] = [185, 28, 28];

/** jsPDF's built-in Helvetica only covers WinAnsi; map symbols it cannot draw (₹, ≥, curly quotes…). */
function t(s: string | number | undefined | null): string {
  return String(s ?? "")
    .replace(/₹\s?/g, "INR ")
    .replace(/[–—]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/…/g, "...")
    .replace(/≥/g, ">=")
    .replace(/≤/g, "<=")
    .replace(/≈/g, "~")
    .replace(/×/g, "x")
    .replace(/→/g, "->")
    .replace(/[^\x09\x0A\x0D\x20-\x7E -ÿ•]/g, "");
}

const lastY = (doc: jsPDF) => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

function addSectionHeader(doc: jsPDF, title: string, subtitle: string, y: number): number {
  doc.setFillColor(...GREEN);
  doc.rect(14, y, 3, 10, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...NAVY);
  doc.text(t(title), 20, y + 4.5);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...SLATE_600);
  doc.text(t(subtitle), 20, y + 9);
  return y + 14;
}

function checkPageBreak(doc: jsPDF, currentY: number, neededHeight: number): number {
  if (currentY + neededHeight > doc.internal.pageSize.getHeight() - 20) {
    doc.addPage();
    return 20;
  }
  return currentY;
}

function textBox(doc: jsPDF, y: number, title: string, lines: string[], colors: { fill: [number, number, number]; draw: [number, number, number]; title: [number, number, number] }): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  const wrapped = lines.flatMap((l) => doc.splitTextToSize(t(l), pageWidth - 36) as string[]);
  const h = 10 + wrapped.length * 4.2;
  y = checkPageBreak(doc, y, h + 4);
  doc.setFillColor(...colors.fill);
  doc.setDrawColor(...colors.draw);
  doc.roundedRect(14, y, pageWidth - 28, h, 2, 2, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(...colors.title);
  doc.text(t(title), 18, y + 6);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...NAVY);
  doc.text(wrapped, 18, y + 11);
  return y + h + 8;
}

export function downloadCounsellingReportPDF(report: CounsellingReport) {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const scores = report.psychometricScores?.assessmentCompleted ? report.psychometricScores : undefined;
  const status = report.reviewStatus || "DRAFT";
  const approved = status === "APPROVED";

  // ==================== HEADER ====================
  doc.setFillColor(...NAVY);
  doc.rect(0, 0, pageWidth, 38, "F");
  doc.setFillColor(...GREEN);
  doc.rect(0, 0, pageWidth, 2.5, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(232, 160, 136);
  doc.text("CAREER COUNSELLOR  •  WAECS  •  COUNSELLING REPORT", 14, 12);
  doc.setFontSize(19);
  doc.setTextColor(255, 255, 255);
  doc.text("Career & Course Counselling Report", 14, 21.5);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(203, 213, 225);
  const formattedDate = new Date(report.generatedAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  doc.text(t(`Report ID: ${report.reportId}   |   Generated: ${formattedDate}   |   Confidential`), 14, 29.5);

  doc.setFillColor(62, 61, 57);
  doc.roundedRect(pageWidth - 52, 11, 38, 17, 2, 2, "F");
  doc.setFontSize(7.5);
  doc.setTextColor(148, 163, 184);
  doc.text("HOLLAND CODE", pageWidth - 33, 17, { align: "center" });
  doc.setFont("helvetica", "bold");
  doc.setFontSize(scores ? 12 : 8);
  doc.setTextColor(255, 255, 255);
  doc.text(scores ? scores.topHollandCode : "Not assessed", pageWidth - 33, 24, { align: "center" });

  let y = 44;

  // Review status banner
  const banner =
    status === "APPROVED"
      ? { text: `APPROVED by ${report.reviewerName || "counsellor"}${report.reviewedAt ? ` on ${report.reviewedAt.slice(0, 10)}` : ""}`, color: GREEN }
      : status === "CHANGES_REQUESTED"
      ? { text: "CHANGES REQUESTED by your counsellor - see reviewer notes", color: AMBER }
      : status === "PENDING_REVIEW"
      ? { text: "DRAFT - submitted for human counsellor review (not yet final)", color: AMBER }
      : { text: "DRAFT - not yet reviewed by a human counsellor (not final)", color: RED };
  doc.setFillColor(...banner.color);
  doc.roundedRect(14, y, pageWidth - 28, 8, 1.5, 1.5, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(255, 255, 255);
  doc.text(t(banner.text), pageWidth / 2, y + 5.3, { align: "center" });
  y += 13;

  // ==================== SUMMARY ====================
  y = textBox(doc, y, approved ? "COUNSELLOR SUMMARY" : "SUMMARY (DRAFT)", [report.counsellorSummary || "Summary to be completed by the reviewing counsellor."], {
    fill: SLATE_50,
    draw: SLATE_200,
    title: NAVY,
  });

  if (report.reviewerNotes) {
    y = textBox(doc, y, `REVIEWER NOTES - ${report.reviewerName || "Counsellor"}`, [report.reviewerNotes], { fill: [240, 253, 244], draw: [134, 239, 172], title: GREEN });
  }

  // ==================== 01. PROFILE ====================
  y = checkPageBreak(doc, y, 50);
  y = addSectionHeader(doc, "01. Learner Profile", "Information shared by the learner during counselling", y);
  const p = report.learnerProfile;
  const track =
    p.learnerType === "UG_STUDENT" ? "Choosing an undergraduate course" : p.learnerType === "PG_STUDENT" ? "Choosing postgraduate study / first job" : p.learnerType === "WORKING_PROFESSIONAL" ? "Working professional" : "Not specified";
  const ns = "Not specified";
  autoTable(doc, {
    startY: y,
    margin: { left: 14, right: 14 },
    theme: "grid",
    styles: { fontSize: 8.5, cellPadding: 3, lineColor: SLATE_200, textColor: NAVY },
    columnStyles: { 0: { fontStyle: "bold", fillColor: SLATE_50, cellWidth: 36 }, 1: { cellWidth: 55 }, 2: { fontStyle: "bold", fillColor: SLATE_50, cellWidth: 36 }, 3: { cellWidth: 55 } },
    body: [
      ["Name", t(p.name || ns), "Track", t(track)],
      ["Education / Role", t(p.currentEducation || p.streamOrRole || ns), "Marks / Experience", t(p.gradesOrExperience || ns)],
      ["Budget", typeof p.budgetInrLakhs === "number" ? `INR ${p.budgetInrLakhs} lakh` : ns, "Location", t(p.preferredLocation || ns)],
      ["Interests", t(p.interests?.length ? p.interests.join(", ") : ns), "Goal", t(p.goals || ns)],
    ],
  });
  y = lastY(doc) + 10;

  // ==================== 02. ASSESSMENT ====================
  y = checkPageBreak(doc, y, 70);
  y = addSectionHeader(doc, "02. Assessment Results", scores ? `${scores.instrument?.name || "Indicative Career Profiler"} (scores 0-100)` : "Not completed", y);
  if (!scores) {
    y = textBox(doc, y, "ASSESSMENT NOT COMPLETED", ["The learner did not complete the psychometric assessment. Recommendations below are based on the stated profile only."], {
      fill: [255, 251, 235],
      draw: [253, 230, 138],
      title: AMBER,
    });
  } else {
    const cols: { title: string; entries: [string, number][]; color: [number, number, number] }[] = [
      { title: "Interests (RIASEC)", entries: Object.entries(scores.riasec), color: NAVY },
      { title: "Aptitude", entries: Object.entries(scores.aptitude).map(([k, v]) => [k === "SpatialTechnical" ? "Spatial/Tech" : k, v]), color: GREEN },
      { title: "Work style (Big Five)", entries: Object.entries(scores.personality).map(([k, v]) => [k === "EmotionalStability" ? "Stability" : k === "Conscientiousness" ? "Conscient." : k, v]), color: SLATE_600 },
    ];
    const colW = (pageWidth - 28) / 3;
    const barW = colW - 34;
    cols.forEach((c, ci) => {
      const x = 14 + ci * colW;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.5);
      doc.setTextColor(...NAVY);
      doc.text(c.title, x, y);
      c.entries.forEach(([label, val], idx) => {
        const rowY = y + 6 + idx * 6.5;
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7.5);
        doc.setTextColor(...SLATE_600);
        doc.text(label, x, rowY);
        doc.setFillColor(...SLATE_200);
        doc.roundedRect(x + 21, rowY - 2.8, barW, 3, 1, 1, "F");
        doc.setFillColor(...c.color);
        doc.roundedRect(x + 21, rowY - 2.8, Math.max(0.5, (val / 100) * barW), 3, 1, 1, "F");
        doc.setFont("helvetica", "bold");
        doc.setTextColor(...NAVY);
        doc.text(String(val), x + 23 + barW, rowY);
      });
    });
    y += 6 + 6 * 6.5 + 6;
    const notes = [
      scores.summary,
      ...(scores.quality?.notes || []),
      scores.instrument?.licence || "Indicative guidance only — not a licensed or clinical instrument.",
    ];
    y = textBox(doc, y, "INTERPRETATION NOTES", notes, { fill: SLATE_50, draw: SLATE_200, title: NAVY });
  }

  // ==================== 03. SHORTLIST ====================
  if (report.shortlistedOptions.length) {
    y = checkPageBreak(doc, y, 60);
    const basis = report.shortlistedOptions[0]?.basis === "profile-only" ? "Ranked on stated profile only (no assessment)" : "Ranked by interest & aptitude fit, eligibility and budget";
    y = addSectionHeader(doc, "03. Shortlisted Courses & Career Paths", basis, y);
    autoTable(doc, {
      startY: y,
      margin: { left: 14, right: 14 },
      headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontSize: 8, fontStyle: "bold" },
      styles: { fontSize: 7.8, cellPadding: 2.6, lineColor: SLATE_200, valign: "top" },
      alternateRowStyles: { fillColor: SLATE_50 },
      head: [["Option", "Fit", "Duration & typical fees", "Eligibility & exams", "Typical outcomes (indicative)"]],
      body: report.shortlistedOptions.map((o) => [
        t(`${o.title}\n(${o.domain})`),
        t(`${o.matchScore}%\n${o.affordabilityStatus}${o.eligibilityStatus ? `\n${o.eligibilityStatus}` : ""}`),
        t(`${o.duration}\n${o.feesDisplay}`),
        t(`${o.eligibility}\nExams: ${o.entranceExams}`),
        t(`${o.medianOutcomeSalaryLpa}\n${o.growthOutlook}`),
      ]),
      didParseCell: (data) => {
        if (data.section === "body" && data.column.index === 1) {
          const text = String(data.cell.raw || "");
          if (text.includes("Not Eligible") || text.includes("Above Budget")) data.cell.styles.textColor = RED;
          else if (text.includes("Stretch") || text.includes("Check Eligibility")) data.cell.styles.textColor = AMBER;
          else if (text.includes("Within Budget")) data.cell.styles.textColor = GREEN;
        }
      },
    });
    y = lastY(doc) + 10;
  }

  // ==================== 04. PLAN ====================
  if (report.actionPlan.length) {
    y = checkPageBreak(doc, y, 65);
    y = addSectionHeader(doc, "04. 12-Month Action Plan", report.targetOptionTitle ? `Target: ${report.targetOptionTitle} - reviewed every quarter` : "Reviewed every quarter", y);
    autoTable(doc, {
      startY: y,
      margin: { left: 14, right: 14 },
      headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontSize: 8, fontStyle: "bold" },
      styles: { fontSize: 7.8, cellPadding: 2.6, lineColor: SLATE_200, valign: "top" },
      alternateRowStyles: { fillColor: SLATE_50 },
      columnStyles: { 0: { cellWidth: 30, fontStyle: "bold" }, 1: { cellWidth: 36, fontStyle: "bold" }, 2: { cellWidth: 76 }, 3: { cellWidth: 40 } },
      head: [["Quarter", "Milestone", "Tasks", "KPI / Status"]],
      body: report.actionPlan.map((m) => [
        t(`${m.quarter}\n${m.timeframe}`),
        t(`${m.title}\n${m.focus}`),
        t(m.tasks.map((x) => `• ${x}`).join("\n")),
        t(`${m.kpi}\nStatus: ${(m.status || "not_started").replace("_", " ")}`),
      ]),
    });
    y = lastY(doc) + 10;
  }

  // ==================== 05. GUARDRAILS ====================
  y = textBox(doc, y, "GUARDRAILS & HUMAN COUNSELLOR CHECKPOINT", [...report.guardrails.map((g) => `• ${g}`), `Checkpoint status: ${report.humanCheckpointStatus}`], {
    fill: [254, 242, 242],
    draw: [252, 165, 165],
    title: RED,
  });

  // ==================== FOOTER ====================
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    const pageH = doc.internal.pageSize.getHeight();
    doc.setDrawColor(...SLATE_200);
    doc.line(14, pageH - 12, pageWidth - 14, pageH - 12);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(...SLATE_600);
    doc.text(approved ? "Career Counsellor by WAECS  •  Counsellor-approved report" : "Career Counsellor by WAECS  •  DRAFT - not final until counsellor approval", 14, pageH - 7);
    doc.text(`Page ${i} of ${pageCount}`, pageWidth - 14, pageH - 7, { align: "right" });
  }

  const safeName = (report.learnerProfile.name || "Learner").replace(/[^a-zA-Z0-9_-]/g, "_");
  doc.save(`Career_Counselling_Report_${safeName}${approved ? "" : "_DRAFT"}.pdf`);
}
