import "server-only";
import { inflateRawSync } from "zlib";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { generateWithFallback } from "./llm";
import { ChatAttachment, DocumentFacts, LearnerProfile } from "../types";

/* ------------------------------------------------------------------ */
/* Word (.docx) → text, without third-party parsers                     */
/* ------------------------------------------------------------------ */

/** Read one file out of a ZIP archive via the central directory (handles data descriptors). */
function unzipEntry(buf: Buffer, wanted: string): Buffer | null {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count && p + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) return null;
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    if (name === wanted) {
      const lNameLen = buf.readUInt16LE(localOff + 26);
      const lExtraLen = buf.readUInt16LE(localOff + 28);
      const start = localOff + 30 + lNameLen + lExtraLen;
      const raw = buf.subarray(start, start + compSize);
      if (method === 0) return Buffer.from(raw);
      if (method === 8) return inflateRawSync(raw, { maxOutputLength: 20 * 1024 * 1024 });
      return null;
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

const xmlDecode = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&");

/** Extract readable text (paragraphs, table cells, tabs) from a .docx file given as base64. */
export function docxToText(base64: string): string | null {
  try {
    const xml = unzipEntry(Buffer.from(base64, "base64"), "word/document.xml")?.toString("utf8");
    if (!xml) return null;
    const text = xmlDecode(
      xml
        .replace(/<w:tab\/>/g, "\t")
        .replace(/<w:br\/>/g, "\n")
        .replace(/<\/w:tc>/g, " | ")
        .replace(/<\/w:p>/g, "\n")
        .replace(/<[^>]+>/g, "")
    )
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    return text || null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Structured fact extraction                                           */
/* ------------------------------------------------------------------ */

const FactsSchema = z.object({
  documentType: z.enum(["marksheet", "transcript", "cv_resume", "certificate", "admit_card_or_scorecard", "offer_or_experience_letter", "id_document", "other"]),
  readable: z.boolean().describe("false if the file is blank, too blurry, cut off or not a document"),
  personName: z.string().optional().describe("name of the person the document belongs to, exactly as printed"),
  institutionOrBoard: z.string().optional().describe("board, university, college or employer"),
  qualification: z.string().optional().describe('e.g. "Class 12", "Class 10", "B.Tech (CSE)", "MBA"'),
  stream: z.string().optional().describe('e.g. "PCB", "PCM", "Commerce", "Humanities", or the degree specialisation'),
  year: z.string().optional().describe("year of passing / issue"),
  subjects: z.array(z.object({ name: z.string(), marks: z.string().describe('as printed, e.g. "86/100", "A1", "8.5"') })).max(16).optional(),
  overall: z.string().optional().describe('overall result as printed, e.g. "88.4%", "CGPA 8.2/10", "Rank 12,345"'),
  examScore: z.string().optional().describe("entrance exam name with score/percentile/rank if this is a scorecard"),
  skills: z.array(z.string()).max(15).optional(),
  experience: z.string().optional().describe('total work experience and current role, e.g. "2 years, Data Analyst at X"'),
  certifications: z.array(z.string()).max(10).optional(),
  notes: z.array(z.string()).max(5).optional().describe("anything unclear, partly unreadable, or suspicious (e.g. edited-looking marks)"),
  confidence: z.enum(["high", "medium", "low"]),
});

const SCHEMA = (() => {
  const s = z.toJSONSchema(FactsSchema) as Record<string, unknown>;
  delete s.$schema;
  return s;
})();

const PROMPT = `You are reading a document a student or professional uploaded to their career counsellor.
Extract ONLY what is literally printed. Never guess, infer or fill in missing values; omit a field instead.
Copy marks and results exactly as printed. If the image is blurry, cropped or not a document, set readable=false and explain in notes.
If parts are hard to read, set confidence to medium or low and say which parts in notes.
Personal identifiers other than the name (roll numbers, Aadhaar, phone, address, date of birth) must NOT be extracted.`;

/** Read one uploaded file into structured facts. */
export async function extractFacts(ai: GoogleGenAI, att: ChatAttachment, deadline?: number): Promise<DocumentFacts | null> {
  const parts =
    att.kind === "pdf" || att.kind === "image"
      ? [{ inlineData: { mimeType: att.mimeType, data: att.data } }, { text: PROMPT }]
      : [{ text: `${PROMPT}\n\n--- ${att.name} ---\n${att.data.slice(0, 30_000)}` }];
  try {
    const { response } = await generateWithFallback(
      ai,
      [{ role: "user", parts }],
      { responseMimeType: "application/json", responseJsonSchema: SCHEMA, temperature: 0 },
      { timeoutMs: 30_000, deadline }
    );
    const parsed = FactsSchema.safeParse(JSON.parse(response.text || "{}"));
    if (!parsed.success) return null;
    return { fileName: att.name, ...parsed.data, saved: [], conflicts: [] };
  } catch (err) {
    console.warn("[documents] extraction failed:", err instanceof Error ? err.message : err);
    return null;
  }
}

const norm = (s?: string) => (s || "").toLowerCase().replace(/[^a-z]/g, "");
const titleCase = (s: string) => s.toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase());

/** "Intermediate Public Examinations" / "HSC" / "Senior Secondary" → "Class 12"; SSC → "Class 10". */
function normQualification(q?: string): string | undefined {
  if (!q) return q;
  if (/\b(intermediate|hsc|higher secondary|senior secondary|class\s*xii|12th|class\s*12|\+2|puc)\b/i.test(q)) return "Class 12";
  if (/\b(ssc|secondary school|matric|class\s*x\b|10th|class\s*10)\b/i.test(q)) return "Class 10";
  return q.replace(/\s+/g, " ").trim();
}

/** "BiPC (Botany, Zoology, Physics, Chemistry)" → "BiPC"; "PCM with CS" → "PCM with CS". */
const shortStream = (s?: string) => (s ? s.split("(")[0].replace(/\s+/g, " ").trim() || s : s);

/** Same education described differently ("Class 12 (BiPC)" vs "Intermediate BiPC") is not a conflict. */
function sameEducation(a: string, b: string): boolean {
  const qa = normQualification(a);
  const qb = normQualification(b);
  return qa === qb || norm(a).includes(norm(b)) || norm(b).includes(norm(a));
}

/**
 * Apply extracted facts to the learner profile conservatively:
 *  - fill empty fields; never overwrite what the learner told us (record a conflict instead);
 *  - skip everything when the document seems to belong to someone else or could not be read.
 * Returns the updated profile and mutates `facts.saved` / `facts.conflicts`.
 */
export function applyFacts(profile: LearnerProfile, facts: DocumentFacts): LearnerProfile {
  const next = { ...profile };
  if (!facts.readable || facts.confidence === "low") {
    facts.conflicts.push("Not saved: the document was hard to read. Please confirm the details in chat or upload a clearer copy.");
    facts.rejected = true;
    return next;
  }
  if (facts.personName && profile.name) {
    const a = norm(facts.personName);
    const b = norm(profile.name);
    if (a && b && !a.includes(b) && !b.includes(a) && a.slice(0, 4) !== b.slice(0, 4)) {
      facts.conflicts.push(`The document is in the name "${titleCase(facts.personName)}", not ${profile.name}. Nothing was saved from it — tell me if it is yours.`);
      facts.rejected = true;
      return next;
    }
  }
  const set = <K extends keyof LearnerProfile>(key: K, value: LearnerProfile[K] | undefined, label: string) => {
    if (value === undefined || value === "" || (Array.isArray(value) && !value.length)) return;
    const cur = next[key];
    if (cur === undefined || cur === "" || (Array.isArray(cur) && !cur.length)) {
      next[key] = value;
      facts.saved.push(label);
    } else if (typeof cur === "string" && typeof value === "string" && norm(cur) !== norm(value) && !norm(cur).includes(norm(value)) && !(key === "currentEducation" && sameEducation(cur, value))) {
      facts.conflicts.push(`${label}: you said "${cur}", the document shows "${value}". Kept yours.`);
    }
  };

  if (!profile.name && facts.personName) set("name", titleCase(facts.personName.split(/\s+/).slice(0, 3).join(" ")), "Name");

  const isSchool = /class\s*1[02]|ssc|hsc|12th|10th|board/i.test(`${facts.qualification} ${facts.institutionOrBoard}`);
  if (facts.documentType === "cv_resume" || facts.documentType === "offer_or_experience_letter") {
    set("gradesOrExperience", facts.experience, "Experience");
    if (facts.experience && !profile.learnerType) set("learnerType", "WORKING_PROFESSIONAL", "Learner type");
    set("streamOrRole", facts.experience?.split(/,| at /)[1]?.trim() || undefined, "Current role");
  } else if (facts.qualification) {
    const qual = normQualification(facts.qualification)!;
    const stream = shortStream(facts.stream);
    const edu = stream && isSchool ? `${qual} (${stream})` : stream && !qual.toLowerCase().includes(stream.toLowerCase()) ? `${qual} (${stream})` : qual;
    set("currentEducation", edu, "Education");
    if (stream) set("streamOrRole", stream, "Stream");
    // "496 / 560" → "496/560 (88.6%)" so the percentage is always stored.
    let overall = facts.overall;
    const frac = overall?.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
    if (overall && frac && !/%|cgpa|gpa/i.test(overall) && Number(frac[2]) > 10) overall = `${frac[1]}/${frac[2]} (${((Number(frac[1]) / Number(frac[2])) * 100).toFixed(1)}%)`;
    facts.overall = overall;
    const result = [overall, facts.examScore].filter(Boolean).join("; ");
    set("gradesOrExperience", result ? `${result}${facts.year ? ` (${facts.year})` : ""}` : undefined, "Result");
    if (!profile.learnerType) set("learnerType", isSchool ? "UG_STUDENT" : "PG_STUDENT", "Learner type");
  } else if (facts.examScore) {
    set("gradesOrExperience", facts.examScore, "Exam score");
  }
  if (facts.skills?.length) {
    const merged = Array.from(new Set([...(next.interests || []), ...facts.skills.slice(0, 6).map((s) => s.toLowerCase())])).slice(0, 12);
    if (merged.length !== (next.interests || []).length) {
      next.interests = merged;
      facts.saved.push("Skills");
    }
  }
  return next;
}

/** Compact text the model sees alongside the file, so the answer uses exactly what was extracted. */
export function factsForModel(f: DocumentFacts): string {
  const { saved, conflicts, ...rest } = f;
  if (f.rejected) {
    return `[Document reader — "${f.fileName}" appears to belong to ${f.personName || "someone else"}, not this learner. It was NOT saved. Do not save or use its marks as the learner's own. Ask whether it is theirs (e.g. a name change or typo) before using it. Extracted for reference only: ${JSON.stringify(rest)}]`;
  }
  return `[Document reader — verified extraction from "${f.fileName}" (use these values; do not re-guess): ${JSON.stringify(rest)}. Saved to profile: ${saved.join(", ") || "nothing"}.${conflicts.length ? ` Conflicts to raise with the learner: ${conflicts.join(" ")}` : ""}]`;
}
