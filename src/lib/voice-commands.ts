/**
 * Voice commands for hands-free control of the website.
 *
 * Parsing runs entirely in the browser (no API call): a spoken phrase is either a website command
 * ("open new chat", "open journey", "switch to light mode") or a question for the counsellor.
 * Only short, command-shaped phrases match, so a real question such as
 * "how do I build a roadmap for data science?" is still sent to the counsellor.
 */

export type VoicePanel = "journey" | "followups" | "settings" | "profile" | "lab" | "plugins" | "humanSupport";

export type VoiceCommand =
  | { type: "newChat" }
  | { type: "open"; panel: VoicePanel }
  | { type: "assessment" }
  | { type: "roadmap" }
  | { type: "report" }
  | { type: "theme"; mode: "dark" | "light" }
  | { type: "sidebar"; open: boolean }
  | { type: "scroll"; to: "top" | "bottom" | "up" | "down" }
  | { type: "previousChat" }
  | { type: "close" }
  | { type: "repeat" }
  | { type: "stop" }
  | { type: "exit" }
  | { type: "help" };

/** Lower-case, drop punctuation, polite openers and closers: "Hey counsellor, could you please open my journey?" -> "open my journey". */
export function normalizeUtterance(raw: string): string {
  let s = raw
    .toLowerCase()
    .replace(/counselor/g, "counsellor")
    .replace(/[-_/]/g, " ")
    .replace(/[^a-z0-9' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const prefixes = [
    /^(hey|hi|hello|ok|okay|so|um|uh|now)( there)?( counsellor| assistant)?\s+/,
    /^(please|kindly|just)\s+/,
    /^(can|could|would|will) you( please)?\s+/,
    /^(i want to|i would like to|i'd like to|i wanna|let's|lets|let me)\s+/,
  ];
  for (let i = 0; i < 3; i++) for (const p of prefixes) s = s.replace(p, "");
  s = s.replace(/\s+(please|for me|now|right now|thanks|thank you)$/g, "").replace(/\s+(please|for me|now)$/g, "");
  return s.trim();
}

const THE = "(?:the |my |a |an |this )?";
const OPEN = "(?:open|show|show me|view|go to|take me to|bring up|launch|display|see)";

const RULES: Array<[RegExp, VoiceCommand | ((m: RegExpMatchArray) => VoiceCommand)]> = [
  [new RegExp(`^(?:${OPEN}|start|begin|create|make)? ?${THE}(?:new|fresh|another) (?:chat|conversation|session|thread)$`), { type: "newChat" }],
  [/^(?:new chat|start over|clear (?:the )?chat|reset (?:the )?chat)$/, { type: "newChat" }],
  [new RegExp(`^(?:${OPEN} )?${THE}(?:journey|progress|progress tracker|career journey|dashboard)$`), { type: "open", panel: "journey" }],
  [new RegExp(`^(?:${OPEN} )?${THE}(?:follow ?ups?|reminders|automations)$`), { type: "open", panel: "followups" }],
  [new RegExp(`^(?:${OPEN} )?${THE}settings$`), { type: "open", panel: "settings" }],
  [new RegExp(`^(?:${OPEN} )?${THE}(?:profile|account|personali[sz]ation)$`), { type: "open", panel: "profile" }],
  [new RegExp(`^(?:${OPEN} )?${THE}(?:scenario lab|what if lab|lab|scenarios)$`), { type: "open", panel: "lab" }],
  [new RegExp(`^(?:${OPEN} )?${THE}(?:plugins|connectors|capabilities|integrations)$`), { type: "open", panel: "plugins" }],
  [
    new RegExp(`^(?:${OPEN}|talk to|speak to|speak with|contact|connect me to|connect me with) ${THE}(?:human |real )?(?:counsellor|human|person)(?: review| support)?$`),
    { type: "open", panel: "humanSupport" },
  ],
  [/^(?:human|counsellor) (?:review|support)$/, { type: "open", panel: "humanSupport" }],
  [new RegExp(`^(?:${OPEN}|start|take|begin|do|run)? ?${THE}(?:assessment|psychometric(?: test| assessment)?|career test|aptitude test|quiz|test)$`), { type: "assessment" }],
  [new RegExp(`^(?:${OPEN}|build|create|make|generate|give me)? ?${THE}(?:12 month |twelve month |one year |career )?(?:plan|roadmap)$`), { type: "roadmap" }],
  [new RegExp(`^(?:${OPEN}|create|make|generate|build|prepare|download)? ?${THE}(?:career )?report$`), { type: "report" }],
  [/^(?:switch|change|turn on|enable|use|go|set)?(?: it)?(?: to)? ?(?:the )?(dark|light|night|day) ?(?:mode|theme)?$/, (m) => ({ type: "theme", mode: m[1] === "light" || m[1] === "day" ? "light" : "dark" })],
  [/^(?:open|show|expand) (?:the )?(?:sidebar|side bar|menu|history|chat history)$/, { type: "sidebar", open: true }],
  [/^(?:close|hide|collapse) (?:the )?(?:sidebar|side bar|menu|history|chat history)$/, { type: "sidebar", open: false }],
  [/^(?:scroll|go|jump) (?:to )?(?:the )?(top|bottom|up|down)$/, (m) => ({ type: "scroll", to: m[1] as "top" | "bottom" | "up" | "down" })],
  [new RegExp(`^(?:${OPEN}|go back to|return to|switch to) ${THE}(?:previous|last|old|earlier) (?:chat|conversation|session)$`), { type: "previousChat" }],
  [/^(?:repeat|repeat that|say that again|say it again|come again|pardon)$/, { type: "repeat" }],
  [/^(?:stop|stop talking|stop speaking|be quiet|quiet|silence|shut up|pause|cancel|enough|ok stop)$/, { type: "stop" }],
  [/^(?:exit|end|close|stop|quit|leave|turn off) (?:the )?voice(?: mode| chat| assistant)?$/, { type: "exit" }],
  [/^(?:goodbye|bye|bye bye|good bye|that's all|thats all|i'm done|im done|end call|hang up)$/, { type: "exit" }],
  [/^(?:close|hide|dismiss|go back)(?: (?:this|the|it))?(?: (?:window|panel|popup|pop up|dialog|page|tab))?$/, { type: "close" }],
  [/^(?:help|commands|what can you do|what can i say|what commands are there|show commands)$/, { type: "help" }],
];

/** Returns the command a phrase asks for, or null when it is a question for the counsellor. */
export function parseVoiceCommand(raw: string): VoiceCommand | null {
  const s = normalizeUtterance(raw);
  if (!s || s.split(" ").length > 9) return null;
  for (const [re, out] of RULES) {
    const m = s.match(re);
    if (m) return typeof out === "function" ? out(m) : out;
  }
  return null;
}

export const VOICE_HELP =
  "You can ask me any career question. You can also say: new chat, open journey, open follow-ups, open settings, " +
  "start the assessment, build my plan, create my report, switch to light mode, open the sidebar, repeat, stop, or end voice.";

export const VOICE_EXAMPLES = ["New chat", "Open journey", "Start the assessment", "Switch to light mode", "End voice"];

/**
 * Turn an answer into short spoken English: markdown, tables and code are removed, and long answers are
 * cut to the first few sentences (the full answer stays on screen).
 */
export function toSpokenReply(markdown: string, maxChars = 520): { text: string; truncated: boolean } {
  const plain = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/^\s*\|.*\|\s*$/gm, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^#{1,6}\s+(.*)$/gm, "$1.")
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, "")
    .replace(/[*_~>#|]/g, "")
    .replace(/₹\s*/g, "rupees ")
    .replace(/\bLPA\b/g, "lakhs per annum")
    .replace(/\s*\n+\s*/g, " ")
    .replace(/\.{2,}/g, ".")
    .replace(/\s+([.,!?])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= maxChars) return { text: plain, truncated: false };
  const sentences = plain.match(/[^.!?]+[.!?]+(\s|$)/g) ?? [plain];
  let out = "";
  for (const s of sentences) {
    if ((out + s).length > maxChars && out) break;
    out += s;
  }
  if (!out) out = plain.slice(0, maxChars);
  return { text: out.trim(), truncated: true };
}

/** Split text into sentence-sized pieces (Chrome stops a single long utterance after about 15 s). */
export function speechPieces(text: string, max = 180): string[] {
  const sentences = text.match(/[^.!?]+[.!?]*/g) ?? [text];
  const out: string[] = [];
  for (const raw of sentences) {
    let s = raw.trim();
    while (s.length > max) {
      const cut = s.lastIndexOf(",", max) > 40 ? s.lastIndexOf(",", max) + 1 : s.lastIndexOf(" ", max);
      out.push(s.slice(0, cut > 0 ? cut : max).trim());
      s = s.slice(cut > 0 ? cut : max).trim();
    }
    if (s) out.push(s);
  }
  return out.filter((p) => /[a-z0-9]/i.test(p));
}
