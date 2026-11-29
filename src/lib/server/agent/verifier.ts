import "server-only";

/**
 * Post-generation verifier. Runs on every final answer before it is committed.
 * Deterministic and cheap; a rewrite pass is requested only when a hard policy is violated.
 */

const GUARANTEE_PATTERNS: RegExp[] = [
  /\b(you\s+(will|'ll)\s+(definitely|surely|certainly)\s+(get|crack|clear|secure|land))\b/i,
  /\bguarantee[sd]?\s+(you\s+)?(a\s+)?(seat|admission|placement|job|selection|rank|salary|package)\b/i,
  /\b(100\s?%|hundred percent)\s+(placement|selection|admission|success|job)\b/i,
  /\bassured\s+(placement|admission|job|selection)\b/i,
  /पक्का\s+(सीट|एडमिशन|नौकरी|सिलेक्शन)/,
];

const SECRET_PATTERNS: { re: RegExp; label: string }[] = [
  { re: /AIza[0-9A-Za-z_-]{30,}/g, label: "Google API key" },
  { re: /AQ\.[0-9A-Za-z_-]{30,}/g, label: "Google access key" },
  { re: /sk-[A-Za-z0-9_-]{20,}/g, label: "API key" },
  { re: /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, label: "token" },
  { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]+?-----END [A-Z ]*PRIVATE KEY-----/g, label: "private key" },
];

const SCRIPT_RANGES: Record<string, RegExp> = {
  Hindi: /[ऀ-ॿ]/g,
  Marathi: /[ऀ-ॿ]/g,
  Bengali: /[ঀ-৿]/g,
  Gujarati: /[઀-૿]/g,
  Tamil: /[஀-௿]/g,
  Telugu: /[ఀ-౿]/g,
  Kannada: /[ಀ-೿]/g,
  Malayalam: /[ഀ-ൿ]/g,
};

export interface VerifyResult {
  text: string;
  flags: string[];
  /** Hard policy violation: ask the model to rewrite once. */
  needsRewrite: boolean;
  rewriteInstruction?: string;
}

export function verifyAnswer(text: string, opts: { language: string; groundingText: string }): VerifyResult {
  const flags: string[] = [];
  let out = text;

  for (const { re, label } of SECRET_PATTERNS) {
    if (re.test(out)) {
      flags.push(`redacted:${label}`);
      out = out.replace(re, "[redacted]");
    }
  }

  const guarantee = GUARANTEE_PATTERNS.find((re) => re.test(out));
  if (guarantee) flags.push("outcome-guarantee");

  // Grounding: rupee/LPA figures should appear in tool results or the conversation.
  const figures = Array.from(new Set(out.match(/₹\s?\d[\d,.]*\s?(?:L|lakh|lakhs|Cr|crore|LPA)?/gi) || []));
  const grounding = opts.groundingText.replace(/,/g, "");
  // Compare the numbers themselves ("₹10 lakh" is grounded by "10 lakh" or "feesInrLakhs":10).
  const ungrounded = figures.filter((f) => {
    const n = f.replace(/[^\d.]/g, "").replace(/\.$/, "");
    return n && !new RegExp(`(^|[^\\d.])${n.replace(".", "\\.")}([^\\d]|$)`).test(grounding);
  });
  if (ungrounded.length >= 3) flags.push(`ungrounded-figures:${ungrounded.length}`);

  // Language: answers requested in an Indian language should mostly be in that script.
  const re = SCRIPT_RANGES[opts.language];
  if (re) {
    const letters = (out.match(/\p{L}/gu) || []).length || 1;
    const native = (out.match(re) || []).length;
    if (native / letters < 0.3) flags.push("language-mismatch");
  }

  const needsRewrite = flags.includes("outcome-guarantee") || flags.includes("language-mismatch");
  const instructions: string[] = [];
  if (flags.includes("outcome-guarantee")) instructions.push("remove every promise or guarantee of admission, placement, rank or salary and describe outcomes as indicative ranges");
  if (flags.includes("language-mismatch")) instructions.push(`write the entire answer in ${opts.language} (course and exam names may stay in English)`);
  if (ungrounded.length >= 3) instructions.push("present any figures not from the tools as approximate and suggest verifying on official sites");

  return { text: out, flags, needsRewrite, rewriteInstruction: instructions.length ? `Rewrite your previous answer: ${instructions.join("; ")}. Keep the structure, facts and next step. Output only the rewritten answer.` : undefined };
}
