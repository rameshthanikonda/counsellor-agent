export interface SpokenSegment {
  text: string;
  kind: "heading" | "sentence" | "bullet";
  pauseAfterMs: number;
}

const NATURAL_FEMALE_PRIORITY = [
  "natural",
  "online",
  "google uk english female",
  "microsoft aria",
  "microsoft jenny",
  "microsoft neerja",
  "microsoft sonia",
  "microsoft libby",
  "samantha",
  "karen",
  "victoria",
  "microsoft zira",
  "google us english",
  "veena",
];

export function getBestHumanFemaleVoices(): SpeechSynthesisVoice[] {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return [];
  const voices = window.speechSynthesis.getVoices();
  const english = voices.filter((v) => v.lang.toLowerCase().startsWith("en"));
  const pool = english.length > 0 ? english : voices;

  return [...pool].sort((a, b) => {
    const scoreVoice = (v: SpeechSynthesisVoice) => {
      const name = v.name.toLowerCase();
      let score = 0;
      NATURAL_FEMALE_PRIORITY.forEach((kw, idx) => {
        if (name.includes(kw)) score += 100 - idx * 5;
      });
      if (/(female|woman|aria|jenny|zira|samantha|neerja|sonia|heera)/i.test(name)) {
        score += 30;
      }
      if (!v.localService) score += 20; // Neural cloud voices in Edge/Chrome
      return score;
    };
    return scoreVoice(b) - scoreVoice(a);
  });
}

function normalizeForNaturalSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_~>|]/g, " ")
    .replace(/₹\s*(\d+(?:\.\d+)?)\s*L\s*[–-]\s*₹?\s*(\d+(?:\.\d+)?)\s*L/gi, "$1 to $2 lakhs rupees")
    .replace(/₹\s*(\d+(?:\.\d+)?)\s*L\b/gi, "$1 lakhs rupees")
    .replace(/₹/g, "rupees ")
    .replace(/\bLPA\b/g, "lakhs per annum")
    .replace(/\bQ([1-4])\s*[–-]\s*Q([1-4])\b/g, "Quarter $1 to Quarter $2")
    .replace(/\bQ([1-4])\b/g, "Quarter $1")
    .replace(/\bB\.Tech\b/gi, "B Tech")
    .replace(/\bM\.Tech\b/gi, "M Tech")
    .replace(/\bB\.Des\b/gi, "B Des")
    .replace(/\bM\.Des\b/gi, "M Des")
    .replace(/\bB\.Sc\b/gi, "B Sc")
    .replace(/\bM\.Sc\b/gi, "M Sc")
    .replace(/\bB\.Com\b/gi, "B Com")
    .replace(/\bUG\b/g, "undergraduate")
    .replace(/\bPG\b/g, "postgraduate")
    .replace(/•/g, ", ")
    .replace(/\s+/g, " ")
    .trim();
}

export function buildSpokenSegments(markdown: string): SpokenSegment[] {
  const lines = markdown.split(/\r?\n/);
  const segments: SpokenSegment[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || /^\|?[-:\s|]+\|?$/.test(trimmed)) continue;

    // Markdown table rows -> natural phrase
    if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
      const cells = trimmed
        .split("|")
        .map((c) => normalizeForNaturalSpeech(c))
        .filter(Boolean);
      if (cells.length > 0) {
        segments.push({
          text: cells.join(", "),
          kind: "bullet",
          pauseAfterMs: 260,
        });
      }
      continue;
    }

    const isHeading = /^#{1,6}\s+/.test(trimmed);
    const isBullet = /^([-*•]|\d+\.)\s+/.test(trimmed);
    const cleanLine = normalizeForNaturalSpeech(
      trimmed.replace(/^#{1,6}\s+/, "").replace(/^([-*•]|\d+\.)\s+/, "")
    );

    if (!cleanLine) continue;

    if (isHeading) {
      segments.push({ text: cleanLine, kind: "heading", pauseAfterMs: 360 });
      continue;
    }

    // Split long paragraphs into natural sentence chunks
    const sentences = cleanLine.match(/[^.!?]+[.!?]*/g) || [cleanLine];
    sentences.forEach((s, idx) => {
      const sentence = s.trim();
      if (!sentence) return;
      segments.push({
        text: sentence,
        kind: isBullet ? "bullet" : "sentence",
        pauseAfterMs: idx === sentences.length - 1 ? 260 : 170,
      });
    });
  }

  return segments;
}
