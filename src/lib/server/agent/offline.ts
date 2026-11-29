/**
 * Limited mode: used only when no language model is reachable (quota exhausted / outage).
 * It never pretends to be the AI counsellor and never invents content. It runs the real tools
 * (assessment interpretation, matching, comparison, plan, report, skills) and says clearly what
 * it cannot do until the model is back.
 */
import "server-only";
import { resolveOption } from "../knowledge";
import { MatchedOption, PsychometricScores, SessionState } from "../../types";
import { executeTool, ToolContext } from "./tools";

const NOTE =
  "_The AI counsellor is temporarily unavailable (model quota or outage), so this answer comes from the built-in counselling tools. Open questions will work again shortly._";

export function describeAssessment(s: PsychometricScores): string {
  const top = s.topHollandCode.split("-").map((c, i) => `- **${c}** — ${s.topHollandMeanings?.[i] || c}`).join("\n");
  const apt = (Object.keys(s.aptitude) as (keyof typeof s.aptitude)[])
    .map((k) => {
      const raw = s.aptitudeRaw?.[k];
      return `| ${k === "SpatialTechnical" ? "Spatial / Technical" : k} | ${raw && raw.total ? `${raw.correct}/${raw.total} correct` : "self-rated"} | ${s.aptitude[k]}/100 |`;
    })
    .join("\n");
  const pers = Object.entries(s.personality)
    .map(([k, v]) => `${k === "EmotionalStability" ? "Emotional stability" : k} ${v}`)
    .join(" · ");
  const quality = s.quality?.notes?.length ? `\n\n**Note on reliability:** ${s.quality.notes.join(" ")}` : "";
  return `### Your profile: Holland code **${s.topHollandCode}**\n${top}\n\n| Aptitude area | Result | Score |\n| :--- | :--- | :--- |\n${apt}\n\n**Work style (Big Five, 0–100):** ${pers}${quality}\n\n_These results come from an indicative guidance tool, not a licensed clinical test. Use them to start a discussion, not as a final verdict._`;
}

export function shortlistTable(options: MatchedOption[]): string {
  const rows = options
    .map((o) => `| **${o.title}** | ${o.matchScore}% | ${o.feesDisplay} | ${o.duration} | ${o.eligibilityStatus || "—"} | ${o.medianOutcomeSalaryLpa} |`)
    .join("\n");
  return `| Option | Fit | Typical fees | Duration | Eligibility | Typical outcomes |\n| :--- | :--- | :--- | :--- | :--- | :--- |\n${rows}`;
}

type Payload = { reply: string };

export async function runOfflineTurn(text: string, ctx: ToolContext, justScored: boolean): Promise<Payload> {
  const { state } = ctx;
  const lower = text.toLowerCase().trim();

  if (justScored && state.psychometricScores) {
    const r = (await executeTool("match_and_shortlist_options", { limit: 4 }, ctx)) as { missingInputs?: string[] };
    const missing = (r.missingInputs || []).filter((m) => m !== "psychometric assessment");
    return {
      reply: `${describeAssessment(state.psychometricScores)}\n\n### Options that fit your results\n${shortlistTable(state.shortlistedOptions || [])}${
        missing.length ? `\n\nTo sharpen this shortlist, tell me your ${missing.join(", ")}.` : ""
      }\n\n${NOTE}`,
    };
  }

  if (/^\/assess\b|psychometric|assessment|strengths check/.test(lower)) {
    await executeTool("start_psychometric_assessment", {}, ctx);
    return { reply: "The Indicative Career Profiler is below. It has four short sections (interests, aptitude, creative style, work style) and takes about 8–10 minutes. Answer honestly; there are no right answers except in the aptitude section." };
  }

  if (/^\/roadmap\b|roadmap|12[\s-]*month|action plan/.test(lower)) {
    const target = text.replace(/^\/roadmap/i, "").trim();
    const r = (await executeTool("build_12_month_plan", { targetCourseOrRole: target || undefined }, ctx)) as { target?: string };
    return { reply: `Here is your 12-month plan for **${r.target}**. Each quarter has concrete tasks and a KPI so progress can be reviewed every three months.\n\n${NOTE}` };
  }

  if (/^\/report\b|\breport\b|\bpdf\b/.test(lower)) {
    const r = (await executeTool("generate_counselling_report", { counsellorSummary: "" }, ctx)) as { status: string; missing?: string[] };
    if (r.status === "missing_information") {
      return { reply: `Before I can prepare your report I need your ${r.missing?.join(" and ")}. Tell me about your current class/degree (or job) and I will build it.\n\n${NOTE}` };
    }
    return { reply: `Your draft counselling report is ready below. The written summary will be completed by the reviewing counsellor. Click **Send for counsellor review** to get it approved.\n\n${NOTE}` };
  }

  if (/^\/compare\b|\bcompare\b|\bvs\.?\b|versus/.test(lower)) {
    const parts = text.replace(/^\/compare/i, "").split(/\bvs\.?\b|versus|\band\b|,|\bwith\b/i).map((p) => p.trim()).filter((p) => p.length > 1);
    const names: string[] = [];
    for (const p of parts) if (await resolveOption(p)) names.push(p);
    const r = (await executeTool("compare_options", { options: names.length >= 2 ? names : (state.shortlistedOptions || []).slice(0, 3).map((o) => o.id) }, ctx)) as { status: string };
    if (r.status === "comparison_displayed") return { reply: `Here is the side-by-side comparison. Fees and outcomes are indicative ranges; check the official sites before deciding.\n\n${NOTE}` };
    return { reply: `I need at least two specific courses or roles to compare (for example "/compare B.Tech CSE vs BCA").\n\n${NOTE}` };
  }

  const skill: [RegExp, string][] = [
    [/^\/scholarships?\b|scholarship|education loan|funding/, "scholarship_and_loan_matcher"],
    [/^\/skillgap\b|skill gap/, "skill_gap_analyzer"],
    [/^\/exams?\b|entrance exam|exam (date|timeline|plan)/, "exam_and_timeline_planner"],
  ];
  for (const [re, name] of skill) {
    if (re.test(lower)) {
      const target = text.replace(/^\/\w+/, "").trim();
      const r = (await executeTool("run_career_skill", { skillName: name, targetCourseOrRole: target || undefined }, ctx)) as Record<string, unknown>;
      return { reply: `${formatSkill(r)}\n\n${NOTE}` };
    }
  }

  if (/recommend|suggest|shortlist|which (course|degree|career)|best (course|option|career)|options for me/.test(lower)) {
    const r = (await executeTool("match_and_shortlist_options", { limit: 4 }, ctx)) as { basis: string; missingInputs: string[] };
    return {
      reply: `${r.basis === "profile-only" ? "Based on what you have shared so far (no assessment yet):" : "Based on your assessment and profile:"}\n\n${shortlistTable(state.shortlistedOptions || [])}${
        r.missingInputs.length ? `\n\nFor a more reliable shortlist, share your ${r.missingInputs.join(", ")}.` : ""
      }\n\n${NOTE}`,
    };
  }

  return {
    reply: `I can't answer open questions right now because the AI counsellor is temporarily unavailable (model quota or outage). Please try again in a few minutes.\n\nIn the meantime these tools work fully:\n- **/assess** to take the career assessment\n- **/compare** to compare two courses or roles, for example \`/compare MBBS vs B.Sc Nursing\`\n- **/roadmap** to build your 12-month plan\n- **/scholarships**, **/exams** and **/skillgap**\n- **/report** to create your counselling report`,
  };
}

export function formatSkill(r: Record<string, unknown>): string {
  if (r.status === "target_not_found" || r.status === "needs_current_skills") return String(r.note || "I need a little more information for this.");
  if (r.skill === "scholarship_and_loan_matcher") {
    const items = (r.fundingOptions as { name: string; fitFor: string; coverage: string; source: string }[]) || [];
    return `### Scholarships and loans to check\n${items.map((f) => `- **${f.name}** — ${f.coverage}. _For:_ ${f.fitFor}. _Source:_ ${f.source}`).join("\n")}\n\n${r.note || ""}`;
  }
  if (r.skill === "skill_gap_analyzer") {
    return `### Skill gap for ${r.targetOption}\n- **Already aligned:** ${(r.existingAlignedSkills as string[]).join(", ") || "none yet"}\n- **To build:** ${(r.missingSkillsToBuild as string[]).join(", ") || "none"}\n\n${r.recommendedFocus || ""}`;
  }
  if (r.skill === "exam_and_timeline_planner") {
    const w = (r.examWindows as { exam: string; typicalMonths: string; monthsUntilNextWindow: number; officialSite: string }[]) || [];
    return `### Exams for ${r.targetOption}\n**Eligibility:** ${r.eligibility}\n\n| Exam | Typical window | Months away | Official site |\n| :--- | :--- | :--- | :--- |\n${w
      .map((e) => `| ${e.exam} | ${e.typicalMonths} | ~${e.monthsUntilNextWindow} | ${e.officialSite} |`)
      .join("\n")}\n\n**Preparation phases**\n${(r.prepPhases as string[]).map((p) => `- ${p}`).join("\n")}\n\n_${r.note}_`;
  }
  return "Done.";
}

export function stateHasContent(state: SessionState): boolean {
  return Boolean(Object.keys(state.profile || {}).length || state.psychometricScores || state.shortlistedOptions?.length);
}
