import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { CounsellingReport } from "./types";

const NAVY: [number, number, number] = [6, 44, 34];
const CRIMSON: [number, number, number] = [5, 150, 105];
const SLATE_600: [number, number, number] = [71, 85, 105];
const SLATE_200: [number, number, number] = [226, 232, 240];
const SLATE_50: [number, number, number] = [248, 250, 252];
const EMERALD: [number, number, number] = [5, 150, 105];
const AMBER: [number, number, number] = [217, 119, 6];

function addSectionHeader(doc: jsPDF, title: string, subtitle: string, y: number): number {
  doc.setFillColor(...CRIMSON);
  doc.rect(14, y, 3, 10, "F");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...NAVY);
  doc.text(title, 20, y + 4.5);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...SLATE_600);
  doc.text(subtitle, 20, y + 9);

  return y + 14;
}

function checkPageBreak(doc: jsPDF, currentY: number, neededHeight: number): number {
  const pageHeight = doc.internal.pageSize.getHeight();
  if (currentY + neededHeight > pageHeight - 20) {
    doc.addPage();
    return 20;
  }
  return currentY;
}

export function downloadCounsellingReportPDF(report: CounsellingReport) {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();

  // ==================== HEADER BANNER ====================
  doc.setFillColor(...NAVY);
  doc.rect(0, 0, pageWidth, 38, "F");

  // Green top accent strip
  doc.setFillColor(...CRIMSON);
  doc.rect(0, 0, pageWidth, 2.5, "F");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(110, 231, 183);
  doc.text("CAREER COUNSELLOR AGENT  •  PERSONALISED DOSSIER", 14, 12);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(19);
  doc.setTextColor(255, 255, 255);
  doc.text("Career & Course Counselling Report", 14, 21.5);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(203, 213, 225);
  const formattedDate = new Date(report.generatedAt).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  doc.text(
    `Report ID: ${report.reportId}   |   Generated: ${formattedDate}   |   Confidential`,
    14,
    29.5
  );

  // Holland Code Pill on Top Right
  doc.setFillColor(12, 62, 48);
  doc.roundedRect(pageWidth - 52, 11, 38, 17, 2, 2, "F");
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(148, 163, 184);
  doc.text("HOLLAND CODE", pageWidth - 33, 17, { align: "center" });
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(255, 255, 255);
  doc.text(report.psychometricScores.topHollandCode || "I-A-E", pageWidth - 33, 24, {
    align: "center",
  });

  let y = 46;

  // ==================== EXECUTIVE SUMMARY ====================
  doc.setFillColor(...SLATE_50);
  doc.setDrawColor(...SLATE_200);
  doc.roundedRect(14, y, pageWidth - 28, 22, 2, 2, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(...NAVY);
  doc.text("EXECUTIVE SYNTHESIS", 18, y + 6);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(...SLATE_600);
  const summaryLines = doc.splitTextToSize(report.counsellorSummary, pageWidth - 36);
  doc.text(summaryLines.slice(0, 3), 18, y + 11.5);

  y += 29;

  // ==================== 01. LEARNER PROFILE ====================
  y = addSectionHeader(doc, "01. Learner Profile", "Verified data captured during intake", y);

  const p = report.learnerProfile;
  const learnerTypeLabel =
    p.learnerType === "UG_STUDENT"
      ? "Undergraduate (UG) Aspirant"
      : p.learnerType === "PG_STUDENT"
      ? "Postgraduate (PG) Aspirant"
      : p.learnerType === "WORKING_PROFESSIONAL"
      ? "Working Professional"
      : "Learner";

  autoTable(doc, {
    startY: y,
    margin: { left: 14, right: 14 },
    theme: "grid",
    styles: { fontSize: 8.5, cellPadding: 3, lineColor: SLATE_200, textColor: NAVY },
    columnStyles: {
      0: { fontStyle: "bold", fillColor: SLATE_50, cellWidth: 38 },
      1: { cellWidth: 53 },
      2: { fontStyle: "bold", fillColor: SLATE_50, cellWidth: 38 },
      3: { cellWidth: 53 },
    },
    body: [
      [
        "Learner Name",
        p.name || "Not specified",
        "Profile Track",
        learnerTypeLabel,
      ],
      [
        "Education / Role",
        p.currentEducation || p.streamOrRole || "Not specified",
        "Grades / Exp.",
        p.gradesOrExperience || "Not specified",
      ],
      [
        "Budget Limit",
        p.budgetInrLakhs ? `INR ${p.budgetInrLakhs} Lakhs` : "Flexible / Not set",
        "Preferred Location",
        p.preferredLocation || "India / Open",
      ],
      [
        "Key Interests",
        (p.interests && p.interests.length > 0 ? p.interests.join(", ") : "General Exploration"),
        "Primary Goal",
        p.goals || "Structured career alignment",
      ],
    ],
  });

  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10;

  // ==================== 02. PSYCHOMETRIC PROFILE ====================
  y = checkPageBreak(doc, y, 65);
  y = addSectionHeader(
    doc,
    "02. Psychometric Assessment Profile",
    "Quantitative Interest (RIASEC) & Aptitude Distribution (0–100 scale)",
    y
  );

  const riasecEntries = Object.entries(report.psychometricScores.riasec);
  const aptEntries = Object.entries(report.psychometricScores.aptitude);

  const barStartY = y;
  const colLeftX = 14;
  const colRightX = pageWidth / 2 + 4;
  const barWidth = 42;

  // Left column: RIASEC
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(...NAVY);
  doc.text("Career Interests (RIASEC)", colLeftX, barStartY);

  riasecEntries.forEach(([label, val], idx) => {
    const rowY = barStartY + 6 + idx * 7;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...SLATE_600);
    doc.text(label, colLeftX, rowY);

    doc.setFillColor(...SLATE_200);
    doc.roundedRect(colLeftX + 28, rowY - 3, barWidth, 3.5, 1, 1, "F");

    doc.setFillColor(...NAVY);
    doc.roundedRect(colLeftX + 28, rowY - 3, (val / 100) * barWidth, 3.5, 1, 1, "F");

    doc.setFont("helvetica", "bold");
    doc.setTextColor(...NAVY);
    doc.text(`${val}`, colLeftX + 73, rowY);
  });

  // Right column: Aptitude
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(...NAVY);
  doc.text("Cognitive & Functional Aptitude", colRightX, barStartY);

  aptEntries.forEach(([label, val], idx) => {
    const rowY = barStartY + 6 + idx * 7;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...SLATE_600);
    const cleanLabel = label === "SpatialTechnical" ? "Technical/Spatial" : label;
    doc.text(cleanLabel, colRightX, rowY);

    doc.setFillColor(...SLATE_200);
    doc.roundedRect(colRightX + 30, rowY - 3, barWidth, 3.5, 1, 1, "F");

    doc.setFillColor(...CRIMSON);
    doc.roundedRect(colRightX + 30, rowY - 3, (val / 100) * barWidth, 3.5, 1, 1, "F");

    doc.setFont("helvetica", "bold");
    doc.setTextColor(...NAVY);
    doc.text(`${val}`, colRightX + 75, rowY);
  });

  y = barStartY + Math.max(riasecEntries.length, aptEntries.length) * 7 + 12;

  // ==================== 03. SHORTLISTED COMPARISON ====================
  y = checkPageBreak(doc, y, 60);
  y = addSectionHeader(
    doc,
    "03. Shortlisted Courses & Career Paths",
    "Ranked by cosine-similarity fit, eligibility, and budget alignment",
    y
  );

  autoTable(doc, {
    startY: y,
    margin: { left: 14, right: 14 },
    headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontSize: 8, fontStyle: "bold" },
    styles: { fontSize: 8, cellPadding: 3, lineColor: SLATE_200, valign: "top" },
    alternateRowStyles: { fillColor: SLATE_50 },
    head: [["Option / Track", "Match", "Duration & Fees", "Eligibility & Exams", "Outcome Range"]],
    body: report.shortlistedOptions.map((opt) => [
      `${opt.title}\n(${opt.domain})`,
      `${opt.matchScore}%\n[${opt.affordabilityStatus}]`,
      `${opt.duration}\n${opt.feesDisplay}`,
      `${opt.eligibility}\nExams: ${opt.entranceExams}`,
      `${opt.medianOutcomeSalaryLpa}\n${opt.growthOutlook}`,
    ]),
    didParseCell: (data) => {
      if (data.section === "body" && data.column.index === 1) {
        const text = String(data.cell.raw || "");
        if (text.includes("Within Budget")) {
          data.cell.styles.textColor = EMERALD;
          data.cell.styles.fontStyle = "bold";
        } else if (text.includes("Stretch")) {
          data.cell.styles.textColor = AMBER;
          data.cell.styles.fontStyle = "bold";
        }
      }
    },
  });

  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10;

  // ==================== 04. 12-MONTH ACTION PLAN ====================
  y = checkPageBreak(doc, y, 65);
  y = addSectionHeader(
    doc,
    "04. 12-Month Action Plan & Quarterly Milestones",
    "Structured execution roadmap with quarterly review checkpoints",
    y
  );

  autoTable(doc, {
    startY: y,
    margin: { left: 14, right: 14 },
    headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontSize: 8, fontStyle: "bold" },
    styles: { fontSize: 8, cellPadding: 3, lineColor: SLATE_200, valign: "top" },
    alternateRowStyles: { fillColor: SLATE_50 },
    columnStyles: {
      0: { cellWidth: 22, fontStyle: "bold" },
      1: { cellWidth: 36, fontStyle: "bold" },
      2: { cellWidth: 80 },
      3: { cellWidth: 44 },
    },
    head: [["Quarter", "Milestone Focus", "Actionable Tasks", "Target KPI"]],
    body: report.actionPlan.map((m) => [
      `${m.quarter}\n(${m.timeframe})`,
      `${m.title}\n${m.focus}`,
      m.tasks.map((t) => `• ${t}`).join("\n"),
      m.kpi,
    ]),
  });

  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10;

  // ==================== 05. GUARDRAILS & HUMAN CHECKPOINT ====================
  y = checkPageBreak(doc, y, 38);
  doc.setFillColor(254, 242, 242);
  doc.setDrawColor(252, 165, 165);
  doc.roundedRect(14, y, pageWidth - 28, 30, 2, 2, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(...CRIMSON);
  doc.text("GUARDRAILS & HUMAN COUNSELLOR CHECKPOINT", 18, y + 6);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(...NAVY);
  report.guardrails.forEach((g, idx) => {
    doc.text(`• ${g}`, 18, y + 11.5 + idx * 4.5);
  });

  doc.setFont("helvetica", "bold");
  doc.text(`Checkpoint Status: ${report.humanCheckpointStatus}`, 18, y + 26.5);

  // ==================== FOOTER ON ALL PAGES ====================
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    const pageH = doc.internal.pageSize.getHeight();
    doc.setDrawColor(...SLATE_200);
    doc.line(14, pageH - 12, pageWidth - 14, pageH - 12);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(...SLATE_600);
    doc.text("Career Counsellor Agent  •  Data-Driven Guidance Dossier", 14, pageH - 7);
    doc.text(`Page ${i} of ${pageCount}`, pageWidth - 14, pageH - 7, { align: "right" });
  }

  const safeName = (report.learnerProfile.name || "Learner").replace(/[^a-zA-Z0-9_-]/g, "_");
  doc.save(`Career_Counselling_Report_${safeName}.pdf`);
}
