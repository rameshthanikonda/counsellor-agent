/**
 * Voice mode language layer (runs entirely in the browser, no API calls):
 *  - website commands ("open new chat", "जर्नी खोलो", "జర్నీ తెరువు") vs questions for the counsellor,
 *  - spoken answers to assessment questions ("four", "option B", "strongly agree", "तीन", "రెండు"),
 *  - web requests ("search for NEET cut-off", "open the JEE Main website and read it"),
 *  - the short phrases the voice says, in English, Hindi and Telugu.
 */

export type VoiceLang = "en" | "hi" | "te";
export const VOICE_LANGS: { id: VoiceLang; label: string; native: string; recognition: string; chatLanguage: string }[] = [
  { id: "en", label: "English", native: "English", recognition: "en-IN", chatLanguage: "English" },
  { id: "hi", label: "Hindi", native: "हिंदी", recognition: "hi-IN", chatLanguage: "Hindi" },
  { id: "te", label: "Telugu", native: "తెలుగు", recognition: "te-IN", chatLanguage: "Telugu" },
];
export const langInfo = (l: VoiceLang) => VOICE_LANGS.find((x) => x.id === l) ?? VOICE_LANGS[0];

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
  | { type: "help" }
  | { type: "language"; lang: VoiceLang }
  | { type: "web"; query: string; open: boolean; url?: string; title?: string };

/** Lower-case, drop punctuation and polite openers/closers; keeps Hindi (Devanagari) and Telugu letters. */
export function normalizeUtterance(raw: string): string {
  let s = raw
    .toLowerCase()
    .normalize("NFC")
    .replace(/[‌‍]/g, "")
    .replace(/counselor/g, "counsellor")
    .replace(/[-_/]/g, " ")
    .replace(/[^a-z0-9'ऀ-ॿఀ-౿ ]+/g, " ")
    .replace(/[।॥]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const prefixes = [
    /^(hey|hi|hello|ok|okay|so|um|uh|now)( there)?( counsellor| assistant)?\s+/,
    /^(please|kindly|just)\s+/,
    /^(can|could|would|will) you( please)?\s+/,
    /^(i want to|i would like to|i'd like to|i wanna|let's|lets|let me)\s+/,
    /^(कृपया|प्लीज़|प्लीज|ज़रा|जरा|దయచేసి|ప్లీజ్)\s+/,
  ];
  for (let i = 0; i < 3; i++) for (const p of prefixes) s = s.replace(p, "");
  s = s
    .replace(/\s+(please|for me|now|right now|thanks|thank you|प्लीज़|प्लीज|ज़रा|जरा|दीजिए|ప్లీజ్)$/g, "")
    .replace(/\s+(please|for me|now)$/g, "");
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
  [
    new RegExp(`^(?:${OPEN}|start|take|begin|do|run|continue|resume)? ?${THE}(?:assessment|psychometric(?: test| assessment)?|career test|aptitude test|quiz|test)(?: by voice| with me)?$`),
    { type: "assessment" },
  ],
  [new RegExp(`^(?:${OPEN}|build|create|make|generate|give me)? ?${THE}(?:12 month |twelve month |one year |career )?(?:plan|roadmap)$`), { type: "roadmap" }],
  [new RegExp(`^(?:${OPEN}|create|make|generate|build|prepare|download)? ?${THE}(?:career )?report$`), { type: "report" }],
  [/^(?:switch|change|turn on|enable|use|go|set)?(?: it)?(?: to)? ?(?:the )?(dark|light|night|day) ?(?:mode|theme)$/, (m) => ({ type: "theme", mode: m[1] === "light" || m[1] === "day" ? "light" : "dark" })],
  [/^(dark|light)$/, (m) => ({ type: "theme", mode: m[1] as "dark" | "light" })],
  [/^(?:open|show|expand) (?:the )?(?:sidebar|side bar|menu|history|chat history)$/, { type: "sidebar", open: true }],
  [/^(?:close|hide|collapse) (?:the )?(?:sidebar|side bar|menu|history|chat history)$/, { type: "sidebar", open: false }],
  [/^(?:scroll|go|jump) (?:to )?(?:the )?(top|bottom|up|down)$/, (m) => ({ type: "scroll", to: m[1] as "top" | "bottom" | "up" | "down" })],
  [new RegExp(`^(?:${OPEN}|go back to|return to|switch to) ${THE}(?:previous|last|old|earlier) (?:chat|conversation|session)$`), { type: "previousChat" }],
  [/^(?:speak|talk|reply|answer|switch|change)(?: to| in)? (english|hindi|telugu)(?: please)?$/, (m) => ({ type: "language", lang: ({ english: "en", hindi: "hi", telugu: "te" } as const)[m[1] as "english" | "hindi" | "telugu"] })],
  [/^(?:repeat|repeat that|say that again|say it again|come again|pardon)$/, { type: "repeat" }],
  [/^(?:stop|stop talking|stop speaking|be quiet|quiet|silence|shut up|pause|cancel|enough|ok stop|wait)$/, { type: "stop" }],
  [/^(?:exit|end|close|stop|quit|leave|turn off) (?:the )?voice(?: mode| chat| assistant)?$/, { type: "exit" }],
  [/^(?:goodbye|bye|bye bye|good bye|that's all|thats all|i'm done|im done|end call|hang up)$/, { type: "exit" }],
  [/^(?:close|hide|dismiss|go back)(?: (?:this|the|it))?(?: (?:window|panel|popup|pop up|dialog|page|tab))?$/, { type: "close" }],
  [/^(?:help|commands|what can you do|what can i say|what commands are there|show commands)$/, { type: "help" }],
];

/** Hindi and Telugu commands (native script or romanised); matched on short phrases only. */
const NATIVE: Array<[RegExp, VoiceCommand]> = [
  [/(नई|नया|न्यू|nayi|nai|naya) ?(चैट|बातचीत|chat)|(కొత్త|న్యూ|kotha|kottha) ?(చాట్|chat)/, { type: "newChat" }],
  [/(पिछली|पुरानी|pichli) ?(चैट|chat)|(పాత|ముందటి) ?చాట్/, { type: "previousChat" }],
  [/जर्नी|प्रगति|प्रोग्रेस|जर्नि|జర్నీ|ప్రోగ్రెస్|ప్రగతి|journey/, { type: "open", panel: "journey" }],
  [/फ़ॉलो ?अप|फॉलो ?अप|रिमाइंडर|ఫాలో ?అప్|రిమైండర్/, { type: "open", panel: "followups" }],
  [/सेटिंग|సెట్టింగ్/, { type: "open", panel: "settings" }],
  [/प्रोफ़ाइल|प्रोफाइल|ప్రొఫైల్/, { type: "open", panel: "profile" }],
  [/लैब|ల్యాబ్/, { type: "open", panel: "lab" }],
  [/असेसमेंट|मूल्यांकन|टेस्ट|అసెస్మెంట్|అసెస్‌మెంట్|టెస్ట్|పరీక్ష/, { type: "assessment" }],
  [/रोडमैप|प्लान|రోడ్ ?మ్యాప్|ప్లాన్/, { type: "roadmap" }],
  [/रिपोर्ट|రిపోర్ట్/, { type: "report" }],
  [/लाइट ?मोड|లైట్ ?మోడ్/, { type: "theme", mode: "light" }],
  [/डार्क ?मोड|డార్క్ ?మోడ్/, { type: "theme", mode: "dark" }],
  [/अंग्रेज़ी|अंग्रेजी|इंग्लिश|ఇంగ్లీష్|ఇంగ్లిష్/, { type: "language", lang: "en" }],
  [/हिंदी|हिन्दी|హిందీ/, { type: "language", lang: "hi" }],
  [/तेलुगु|తెలుగు/, { type: "language", lang: "te" }],
  [/^(बाय|अलविदा|बाय बाय|బై|బై బై|వెళ్తాను|ఇక చాలు)$/, { type: "exit" }],
  [/^(रुको|रुकिए|रुक जाओ|बस|चुप|ఆగు|ఆపు|ఆగండి|ఆపండి|చాలు)$/, { type: "stop" }],
  [/फिर से (बोलो|बोलिए|कहो)|दोहराओ|दोबारा|మళ్ళీ చెప్పు|మళ్లీ చెప్పు|మళ్ళీ చెప్పండి/, { type: "repeat" }],
  [/^(मदद|हेल्प|సహాయం|హెల్ప్)$/, { type: "help" }],
  [/^(बंद करो|बंद कर दो|మూసేయి|మూసివేయి|క్లోజ్)$/, { type: "close" }],
];

const WEB_RULES: Array<[RegExp, (m: RegExpMatchArray) => VoiceCommand]> = [
  [/^(?:open|visit|go to|take me to|launch|show me)(?: the)? (.+?) (?:official )?(?:website|site|web site|portal|home page|page)(?: and (?:read|check|tell me)(?: .*)?)?$/, (m) => ({ type: "web", query: m[1], open: true })],
  [/^(?:search|google|look up|find|check)(?: (?:the web|online|on google|on the internet|the internet))?(?: for| about)? (.{3,})$/, (m) => ({ type: "web", query: m[1], open: false })],
  [/^(.+?) (?:website|site|वेबसाइट|వెబ్‌సైట్|వెబ్సైట్) ?(?:खोलो|खोल दो|ओपन करो|kholo|open karo|తెరువు|ఓపెన్ చెయ్యి|ఓపెన్ చేయి|open cheyyi)$/, (m) => ({ type: "web", query: m[1], open: true })],
  [/^(.+?) (?:सर्च करो|खोजो|ढूंढो|search karo|వెతుకు|సెర్చ్ చెయ్యి|సెర్చ్ చేయి|search cheyyi)$/, (m) => ({ type: "web", query: m[1], open: false })],
];

/** Well-known sites the voice opens directly (no AI call). */
const KNOWN_SITES: Record<string, [string, string]> = {
  youtube: ["https://www.youtube.com", "YouTube"],
  google: ["https://www.google.com", "Google"],
  gmail: ["https://mail.google.com", "Gmail"],
  wikipedia: ["https://www.wikipedia.org", "Wikipedia"],
  linkedin: ["https://www.linkedin.com", "LinkedIn"],
  naukri: ["https://www.naukri.com", "Naukri"],
  indeed: ["https://www.indeed.com", "Indeed"],
  internshala: ["https://internshala.com", "Internshala"],
  coursera: ["https://www.coursera.org", "Coursera"],
  udemy: ["https://www.udemy.com", "Udemy"],
  nptel: ["https://nptel.ac.in", "NPTEL"],
  swayam: ["https://swayam.gov.in", "SWAYAM"],
  "khan academy": ["https://www.khanacademy.org", "Khan Academy"],
  github: ["https://github.com", "GitHub"],
  leetcode: ["https://leetcode.com", "LeetCode"],
  "jee main": ["https://jeemain.nta.nic.in", "JEE Main"],
  jee: ["https://jeemain.nta.nic.in", "JEE Main"],
  "jee advanced": ["https://jeeadv.ac.in", "JEE Advanced"],
  neet: ["https://neet.nta.nic.in", "NEET"],
  nta: ["https://nta.ac.in", "National Testing Agency"],
  cuet: ["https://cuet.nta.nic.in", "CUET"],
  nirf: ["https://www.nirfindia.org", "NIRF"],
  josaa: ["https://josaa.nic.in", "JoSAA"],
  ugc: ["https://www.ugc.gov.in", "UGC"],
  aicte: ["https://www.aicte-india.org", "AICTE"],
  "national scholarship portal": ["https://scholarships.gov.in", "National Scholarship Portal"],
  nsp: ["https://scholarships.gov.in", "National Scholarship Portal"],
  "scholarship portal": ["https://scholarships.gov.in", "National Scholarship Portal"],
  digilocker: ["https://www.digilocker.gov.in", "DigiLocker"],
  cbse: ["https://www.cbse.gov.in", "CBSE"],
  upsc: ["https://upsc.gov.in", "UPSC"],
  ssc: ["https://ssc.gov.in", "SSC"],
  "career india": ["https://www.careerindia.com", "Careers360"],
  shiksha: ["https://www.shiksha.com", "Shiksha"],
  "national career service": ["https://www.ncs.gov.in", "National Career Service"],
  ncs: ["https://www.ncs.gov.in", "National Career Service"],
};
const NATIVE_SITE_NAMES: Record<string, string> = {
  यूट्यूब: "youtube", गूगल: "google", लिंक्डइन: "linkedin", नौकरी: "naukri",
  యూట్యూబ్: "youtube", గూగుల్: "google", లింక్డ్ఇన్: "linkedin",
};

/** "youtube", "the NEET", "nptel.ac.in", "youtube dot com" → a URL to open directly, or null. */
export function siteFor(raw: string): { url: string; title: string } | null {
  let t = raw.trim().replace(/^(?:the|my)\s+/, "").replace(/\s+dot\s+/g, ".").replace(/\s+(?:website|site|web site|app|page|portal|home page)$/, "").trim();
  t = NATIVE_SITE_NAMES[t] || t;
  const known = KNOWN_SITES[t];
  if (known) return { url: known[0], title: known[1] };
  const d = t.replace(/\s+(ac|gov|nic|co|edu|org)\s+in$/, ".$1.in").replace(/\s+(com|in|org|net|edu|io|ai|co|info)$/, ".$1").replace(/\s+/g, "");
  if (/^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|in|org|net|edu|gov|io|ai|co|info)$/.test(d)) return { url: `https://${d}`, title: d.replace(/^www\./, "") };
  return null;
}

/** Panel names as people say them, incl. common speech-recognition spellings ("journy", "setting page"). */
const PANEL_WORDS: [RegExp, VoicePanel][] = [
  [/\b(journey|journeys|journy|jurney|journee|progress|progress tracker|dashboard|my journey)\b/, "journey"],
  [/\b(follow ?ups?|followups?|reminders?|automations?)\b/, "followups"],
  [/\b(settings?|preferences)\b/, "settings"],
  [/\b(profile|account|personali[sz]ation)\b/, "profile"],
  [/\b(scenario ?lab|what if lab|lab|scenarios?)\b/, "lab"],
  [/\b(plugins?|connectors?|integrations?)\b/, "plugins"],
  [/\b(counsell?or review|human review|human counsell?or|human support)\b/, "humanSupport"],
];
const NAV_VERB = /\b(open|opening|show|go|goto|take|navigate|display|launch|bring|view|see|check|visit|switch|move|jump|load)\b/;

/** Returns the command a phrase asks for, or null when it is a question for the counsellor. */
export function parseVoiceCommand(raw: string): VoiceCommand | null {
  const s0 = normalizeUtterance(raw);
  if (!s0) return null;
  // "open the journey page / screen / tab / section" → "open the journey"
  const s = s0.replace(/\s+(page|screen|tab|section|panel|window|view|option|menu|area|part)$/, "");
  const words = s.split(" ").length;
  if (words <= 9) {
    // The phrase as said first ("hide the menu"), then without a trailing "page/screen/…" word.
    for (const text of s === s0 ? [s0] : [s0, s]) {
      for (const [re, out] of RULES) {
        const m = text.match(re);
        if (m) return typeof out === "function" ? out(m) : out;
      }
    }
  }
  // Any short "open / show / go to … <panel>" in other words ("can you take me to my journey page now").
  if (words <= 9 && NAV_VERB.test(s) && !/\b(website|site|youtube|google|\.com)\b/.test(s)) {
    for (const [re, panel] of PANEL_WORDS) if (re.test(s)) return { type: "open", panel };
  }
  if (words <= 14) {
    for (const [re, fn] of WEB_RULES) {
      const m = s.match(re);
      // Voice never opens other websites: a request to open one is answered about it instead.
      if (m && !/^(my|the|a|for|about)$/.test(m[1])) return { ...(fn(m) as { type: "web"; query: string }), open: false };
    }
  }
  if (words <= 5 && /[ऀ-ॿఀ-౿]|\b(nayi|naya|kotha|kholo|journey)\b/.test(s)) {
    for (const [re, out] of NATIVE) if (re.test(s)) return out;
  }
  return null;
}

/** The question sent to the counsellor for a web request (it searches, opens and reads the page with its tools). */
export function webPrompt(cmd: { query: string; open: boolean }): string {
  return `Search the web for "${cmd.query}" and tell me what you find from official or reliable sources, in a few sentences. Don't open any website.`;
}

/* ------------------------------------------------------------------ assessment answers */

export type AssessmentReply =
  | { kind: "answer"; value: number }
  | { kind: "back" }
  | { kind: "repeat" }
  | { kind: "skip" }
  | { kind: "pause" }
  | { kind: "submit" };

const NUMBER_WORDS: Array<[number, RegExp]> = [
  [1, /^(1|one|won|first|ek|एक|पहला|पहली|okati|okkati|ఒకటి|ఒకటో|మొదటి|మొదటిది)$/],
  [2, /^(2|two|too|to|second|do|दो|दूसरा|दूसरी|rendu|రెండు|రెండో|రెండవది)$/],
  [3, /^(3|three|tree|third|teen|तीन|तीसरा|तीसरी|moodu|mudu|మూడు|మూడో|మూడవది)$/],
  [4, /^(4|four|for|fourth|char|chaar|चार|चौथा|चौथी|nalugu|నాలుగు|నాలుగో|నాలుగవది)$/],
  [5, /^(5|five|fifth|paanch|panch|पांच|पाँच|पांचवा|पाँचवाँ|aidu|ఐదు|ఐదో|ఐదవది)$/],
];
const LETTERS: Array<[number, RegExp]> = [
  [0, /^(a|ay|eh|ए|ఎ|ఏ)$/],
  [1, /^(b|bee|be|बी|బి|బీ)$/],
  [2, /^(c|see|sea|si|सी|సి|సీ)$/],
  [3, /^(d|dee|the|डी|డి|డీ)$/],
];

/**
 * Understand a spoken answer to the current assessment question.
 * Likert answers are 1..5; multiple-choice answers are the 0-based option index.
 */
export function parseAssessmentReply(raw: string, q: { likert: boolean; options: string[] }): AssessmentReply | null {
  const s = normalizeUtterance(raw)
    .replace(/^(?:my answer is|answer is|answer|i choose|i pick|i'd say|i would say|it's|its|option|number|choice|उत्तर|जवाब|ऑप्शन|నా సమాధానం|ఆప్షన్)\s+/, "")
    .replace(/\s+(?:option|number|नंबर|నంబర్)$/, "")
    .trim();
  if (!s) return null;
  if (/^(?:go back|back|previous|previous question|last question|पिछला|पीछे|वापस|వెనక్కి|ముందటి ప్రశ్న)$/.test(s)) return { kind: "back" };
  if (/^(?:repeat|repeat that|again|say again|repeat the question|फिर से|दोबारा|मళ్ళీ|మళ్ళీ|మళ్లీ|మళ్ళీ చెప్పు)$/.test(s)) return { kind: "repeat" };
  if (/^(?:skip|next|skip it|pass|छोड़ो|अगला|తర్వాతి|స్కిప్)$/.test(s)) return { kind: "skip" };
  if (/^(?:pause|stop|stop the assessment|pause the assessment|pause assessment|stop assessment|later|असेसमेंट रोको|रोको|बाद में|అసెస్మెంట్ ఆపు|ఆపు|తర్వాత)$/.test(s)) return { kind: "pause" };
  if (/^(?:submit|submit it|submit the assessment|done|finish|सबमिट|सबमिट करो|జమ|సబ్మిట్|సబ్మిట్ చెయ్యి)$/.test(s)) return { kind: "submit" };

  const words = s.split(" ");
  // Option text ("strongly agree", "slightly enjoy", "bus"): the longest option contained in the reply wins.
  const norm = (x: string) => normalizeUtterance(x);
  let best = -1;
  let bestLen = 0;
  q.options.forEach((opt, i) => {
    const o = norm(opt);
    if (o && (s === o || ` ${s} `.includes(` ${o} `)) && o.length > bestLen) {
      best = i;
      bestLen = o.length;
    }
  });
  if (best >= 0) return { kind: "answer", value: q.likert ? best + 1 : best };

  if (words.length <= 3) {
    for (const w of [words[words.length - 1], words[0]]) {
      if (!q.likert) {
        for (const [idx, re] of LETTERS) if (re.test(w) && idx < q.options.length) return { kind: "answer", value: idx };
      }
      for (const [n, re] of NUMBER_WORDS) {
        if (!re.test(w)) continue;
        if (q.likert && n <= 5) return { kind: "answer", value: n };
        if (!q.likert && n <= q.options.length) return { kind: "answer", value: n - 1 };
      }
    }
  }
  return null;
}

/* ------------------------------------------------------------------ what the voice says */

type PhraseKey =
  | "greeting" | "newChat" | "journey" | "followups" | "lab" | "human" | "settings" | "profile" | "plugins"
  | "roadmap" | "report" | "light" | "dark" | "sidebarOpen" | "sidebarClose" | "scrollUp" | "scrollDown" | "nothingToScroll"
  | "previousChat" | "noPrevious" | "closed" | "nothingOpen" | "busy" | "ok" | "goodbye" | "nothingToRepeat" | "noAnswer"
  | "fullOnScreen" | "help" | "linkOpened" | "linkBlocked" | "langSwitched" | "searching" | "opening"
  | "assessIntro" | "assessResume" | "questionOf" | "likertScale" | "mcScale" | "sayNumber" | "sayLetter" | "assessDone"
  | "assessPaused" | "unanswered" | "submitting" | "assessLoading" | "assessFail" | "gotIt" | "englishQuestions";

const PHRASES: Record<PhraseKey, Record<VoiceLang, string>> = {
  greeting: {
    en: "Hey{name}! I'm all ears. Ask me anything about your career, or tell me what to open.",
    hi: "नमस्ते{name}! मैं सुन रही हूँ। करियर के बारे में कुछ भी पूछिए, या बताइए क्या खोलूँ।",
    te: "హాయ్{name}! నేను వింటున్నాను. మీ కెరీర్ గురించి ఏదైనా అడగండి, లేదా ఏం తెరవాలో చెప్పండి.",
  },
  newChat: { en: "Done! Fresh new chat.", hi: "नई चैट शुरू कर दी।", te: "కొత్త చాట్ మొదలుపెట్టాను." },
  journey: { en: "Here's your journey.", hi: "यह रही आपकी जर्नी।", te: "ఇదిగో మీ జర్నీ." },
  followups: { en: "Here are your follow-ups.", hi: "आपके फ़ॉलो-अप खोल दिए।", te: "మీ ఫాలో-అప్‌లు తెరిచాను." },
  lab: { en: "Opened the Scenario Lab.", hi: "सिनेरियो लैब खोल दी।", te: "సినారియో ల్యాబ్ తెరిచాను." },
  human: { en: "Opened human counsellor review.", hi: "काउंसलर रिव्यू खोल दिया।", te: "కౌన్సెలర్ రివ్యూ తెరిచాను." },
  settings: { en: "Opened settings.", hi: "सेटिंग्स खोल दीं।", te: "సెట్టింగ్స్ తెరిచాను." },
  profile: { en: "Here's your profile.", hi: "आपकी प्रोफ़ाइल खोल दी।", te: "మీ ప్రొఫైల్ తెరిచాను." },
  plugins: { en: "Opened connectors.", hi: "कनेक्टर्स खोल दिए।", te: "కనెక్టర్లు తెరిచాను." },
  roadmap: { en: "On it! Building your 12-month plan, it'll show up in the chat.", hi: "आपका 12 महीने का प्लान बना रही हूँ, यह चैट में दिखेगा।", te: "మీ 12 నెలల ప్లాన్ తయారు చేస్తున్నాను, అది చాట్‌లో కనిపిస్తుంది." },
  report: { en: "Sure! Creating your report now, it'll appear in the chat.", hi: "आपकी रिपोर्ट बना रही हूँ, यह चैट में दिखेगी।", te: "మీ రిపోర్ట్ తయారు చేస్తున్నాను, అది చాట్‌లో కనిపిస్తుంది." },
  light: { en: "Switched to light mode.", hi: "लाइट मोड चालू कर दिया।", te: "లైట్ మోడ్ ఆన్ చేశాను." },
  dark: { en: "Switched to dark mode.", hi: "डार्क मोड चालू कर दिया।", te: "డార్క్ మోడ్ ఆన్ చేశాను." },
  sidebarOpen: { en: "Opened the sidebar.", hi: "साइडबार खोल दिया।", te: "సైడ్‌బార్ తెరిచాను." },
  sidebarClose: { en: "Closed the sidebar.", hi: "साइडबार बंद कर दिया।", te: "సైడ్‌బార్ మూసేశాను." },
  scrollUp: { en: "Scrolled up.", hi: "ऊपर कर दिया।", te: "పైకి జరిపాను." },
  scrollDown: { en: "Scrolled down.", hi: "नीचे कर दिया।", te: "కిందికి జరిపాను." },
  nothingToScroll: { en: "There's nothing to scroll yet.", hi: "अभी स्क्रॉल करने को कुछ नहीं है।", te: "ఇంకా స్క్రోల్ చేయడానికి ఏమీ లేదు." },
  previousChat: { en: "Here's your previous chat: {title}.", hi: "आपकी पिछली चैट खोल दी: {title}।", te: "మీ పాత చాట్ తెరిచాను: {title}." },
  noPrevious: { en: "You don't have an earlier chat yet.", hi: "अभी कोई पिछली चैट नहीं है।", te: "ఇంకా పాత చాట్ ఏదీ లేదు." },
  closed: { en: "Closed.", hi: "बंद कर दिया।", te: "మూసేశాను." },
  nothingOpen: { en: "Nothing's open right now.", hi: "अभी कुछ खुला नहीं है।", te: "ఇప్పుడు ఏదీ తెరిచి లేదు." },
  busy: { en: "Give me a second, I'm still finishing the last answer.", hi: "एक सेकंड, पिछला जवाब पूरा कर रही हूँ।", te: "ఒక్క క్షణం, ముందటి సమాధానం పూర్తి చేస్తున్నాను." },
  ok: { en: "Okay!", hi: "ठीक है!", te: "సరే!" },
  goodbye: { en: "Bye for now! Talk soon, and good luck.", hi: "अलविदा! फिर मिलते हैं, ऑल द बेस्ट।", te: "బై! మళ్ళీ మాట్లాడుకుందాం, ఆల్ ది బెస్ట్." },
  nothingToRepeat: { en: "Nothing to repeat yet.", hi: "अभी दोहराने को कुछ नहीं है।", te: "మళ్ళీ చెప్పడానికి ఇంకా ఏమీ లేదు." },
  noAnswer: { en: "Hmm, I couldn't get an answer just now. Could you ask me again?", hi: "माफ़ कीजिए, अभी जवाब नहीं मिल पाया। फिर से पूछेंगे?", te: "క్షమించండి, ఇప్పుడు సమాధానం రాలేదు. మళ్ళీ అడుగుతారా?" },
  fullOnScreen: { en: "The full answer is on your screen.", hi: "पूरा जवाब आपकी स्क्रीन पर है।", te: "పూర్తి సమాధానం మీ స్క్రీన్‌పై ఉంది." },
  help: {
    en: "Ask me any career question. You can also say: new chat, open journey, start the assessment, search for something, open a website, switch to Hindi or Telugu, light mode, repeat, stop, or bye.",
    hi: "करियर से जुड़ा कोई भी सवाल पूछिए। आप यह भी कह सकते हैं: नई चैट, जर्नी खोलो, असेसमेंट शुरू करो, कोई वेबसाइट खोलो, इंग्लिश या तेलुगु, लाइट मोड, दोहराओ, रुको, या बाय।",
    te: "కెరీర్ గురించి ఏ ప్రశ్న అయినా అడగండి. ఇలా కూడా చెప్పవచ్చు: కొత్త చాట్, జర్నీ తెరువు, అసెస్‌మెంట్ మొదలుపెట్టు, ఏదైనా వెబ్‌సైట్ తెరువు, ఇంగ్లీష్ లేదా హిందీ, లైట్ మోడ్, మళ్ళీ చెప్పు, ఆపు, లేదా బై.",
  },
  linkOpened: { en: "I've opened {title} in a new tab.", hi: "{title} नए टैब में खोल दिया।", te: "{title} కొత్త ట్యాబ్‌లో తెరిచాను." },
  linkBlocked: {
    en: "It's on your screen, just tap Open. Tip: allow pop-ups for this site and I'll open pages for you directly.",
    hi: "लिंक आपकी स्क्रीन पर है, बस ओपन दबाइए। इस साइट के लिए पॉप-अप चालू कर दें, तो मैं पेज सीधे खोल दूँगी।",
    te: "లింక్ మీ స్క్రీన్‌పై ఉంది, ఓపెన్ నొక్కండి. ఈ సైట్‌కి పాప్-అప్‌లు అనుమతిస్తే, నేను పేజీలు నేరుగా తెరుస్తాను.",
  },
  opening: { en: "Opening {title}.", hi: "{title} खोल रही हूँ।", te: "{title} తెరుస్తున్నాను." },
  langSwitched: { en: "Sure, let's talk in English.", hi: "ज़रूर, अब हिंदी में बात करते हैं।", te: "సరే, ఇప్పుడు తెలుగులో మాట్లాడుకుందాం." },
  searching: { en: "Let me look that up.", hi: "एक मिनट, देखती हूँ।", te: "ఒక్క నిమిషం, చూస్తాను." },
  assessIntro: {
    en: "Let's do your assessment by voice! There are {n} quick questions. Just say a number, or the answer itself. Say pause any time.",
    hi: "चलिए आवाज़ से असेसमेंट करते हैं! कुल {n} छोटे सवाल हैं। बस एक नंबर या जवाब बोलिए। रुकना हो तो 'रोको' कहिए।",
    te: "వాయిస్‌తో అసెస్‌మెంట్ చేద్దాం! మొత్తం {n} చిన్న ప్రశ్నలు ఉన్నాయి. ఒక నంబర్ లేదా సమాధానం చెప్పండి. ఆపాలంటే 'ఆపు' అని చెప్పండి.",
  },
  assessResume: { en: "Welcome back! Let's pick up where you left off.", hi: "वापसी पर स्वागत है! वहीं से शुरू करते हैं।", te: "మళ్ళీ స్వాగతం! ఆపిన చోటు నుండి కొనసాగిద్దాం." },
  questionOf: { en: "Question {i} of {n}.", hi: "सवाल {i}, कुल {n} में से।", te: "{n} లో ప్రశ్న {i}." },
  likertScale: { en: "Say 1 to 5:", hi: "1 से 5 तक बोलिए:", te: "1 నుండి 5 వరకు చెప్పండి:" },
  mcScale: { en: "Say A, B, C or D:", hi: "A, B, C या D बोलिए:", te: "A, B, C లేదా D చెప్పండి:" },
  sayNumber: { en: "Sorry, I didn't catch that. Just say a number from 1 to 5.", hi: "माफ़ कीजिए, समझ नहीं पाई। 1 से 5 तक कोई नंबर बोलिए।", te: "క్షమించండి, అర్థం కాలేదు. 1 నుండి 5 వరకు ఒక నంబర్ చెప్పండి." },
  sayLetter: { en: "Sorry, I didn't catch that. Say A, B, C or D.", hi: "माफ़ कीजिए, समझ नहीं पाई। A, B, C या D बोलिए।", te: "క్షమించండి, అర్థం కాలేదు. A, B, C లేదా D చెప్పండి." },
  assessDone: { en: "Woohoo, all {n} answered! Say submit to see your results.", hi: "बहुत बढ़िया, सभी {n} सवाल हो गए! नतीजे देखने के लिए 'सबमिट' कहिए।", te: "అద్భుతం, మొత్తం {n} ప్రశ్నలు అయిపోయాయి! ఫలితాలు చూడటానికి 'సబ్మిట్' అని చెప్పండి." },
  assessPaused: { en: "Paused. Your answers are saved. Say start the assessment whenever you're ready.", hi: "रोक दिया। आपके जवाब सेव हैं। जब चाहें 'असेसमेंट शुरू करो' कहिए।", te: "ఆపాను. మీ సమాధానాలు సేవ్ అయ్యాయి. సిద్ధంగా ఉన్నప్పుడు 'అసెస్‌మెంట్ మొదలుపెట్టు' అని చెప్పండి." },
  unanswered: { en: "{k} questions are still unanswered. Let's do those.", hi: "{k} सवाल बाकी हैं। उन्हें करते हैं।", te: "ఇంకా {k} ప్రశ్నలు మిగిలి ఉన్నాయి. వాటిని చేద్దాం." },
  submitting: { en: "Submitting your answers. Give me a moment to work out your results.", hi: "आपके जवाब जमा कर रही हूँ। नतीजे निकालने में एक पल लगेगा।", te: "మీ సమాధానాలు సబ్మిట్ చేస్తున్నాను. ఫలితాలకు ఒక్క క్షణం." },
  assessLoading: { en: "Opening the assessment.", hi: "असेसमेंट खोल रही हूँ।", te: "అసెస్‌మెంట్ తెరుస్తున్నాను." },
  assessFail: { en: "Hmm, the assessment didn't open. Please try again in a moment.", hi: "असेसमेंट अभी नहीं खुल पाया। थोड़ी देर में फिर कोशिश कीजिए।", te: "అసెస్‌మెంట్ ఇప్పుడు తెరవలేకపోయాను. కాసేపటి తర్వాత మళ్ళీ ప్రయత్నించండి." },
  gotIt: { en: "Got it.", hi: "ठीक है।", te: "సరే." },
  englishQuestions: { en: "", hi: "सवाल अंग्रेज़ी में पढ़ूँगी।", te: "ప్రశ్నలు ఇంగ్లీష్‌లో చదువుతాను." },
};

/** Extra ways of saying common lines, so the voice doesn't sound scripted. */
const VARIANTS: Partial<Record<PhraseKey, Record<VoiceLang, string[]>>> = {
  greeting: {
    en: ["Hi{name}! Lovely to hear from you. What's on your mind today?", "Hello{name}! I'm here. Ask me anything, career, college, exams, whatever's on your mind."],
    hi: ["हाय{name}! बताइए, आज किस बारे में बात करें?", "नमस्ते{name}! मैं यहाँ हूँ। करियर, कॉलेज या एग्ज़ाम, कुछ भी पूछिए।"],
    te: ["హలో{name}! ఈరోజు దేని గురించి మాట్లాడుకుందాం?", "నమస్తే{name}! నేను ఇక్కడే ఉన్నాను. కెరీర్, కాలేజ్, పరీక్షలు, ఏదైనా అడగండి."],
  },
  ok: { en: ["Sure.", "Alright!", "No problem."], hi: ["ज़रूर।", "ठीक है।"], te: ["సరే.", "అలాగే."] },
  newChat: { en: ["Fresh start! New chat's ready.", "Okay, clean slate. New chat."], hi: ["नई चैट तैयार है।"], te: ["కొత్త చాట్ రెడీ."] },
  journey: { en: ["Here you go, your journey.", "Opening your journey now."], hi: ["आपकी जर्नी खोल दी।"], te: ["మీ జర్నీ తెరిచాను."] },
  closed: { en: ["Done, closed it.", "Closed!"], hi: ["बंद कर दिया।"], te: ["మూసేశాను."] },
  searching: { en: ["Let me check that for you.", "Give me a sec, looking it up."], hi: ["एक सेकंड, देखती हूँ।"], te: ["ఒక్క క్షణం, చూస్తాను."] },
};

/** The line to say; pass `pick` (e.g. Math.random()) to vary the wording among natural alternatives. */
export function phrase(key: PhraseKey, lang: VoiceLang, vars: Record<string, string | number> = {}, pick?: number): string {
  const alts = pick === undefined ? [] : VARIANTS[key]?.[lang] ?? [];
  const pool = [PHRASES[key][lang] ?? PHRASES[key].en, ...alts];
  let s = pool[pick === undefined ? 0 : Math.floor(pick * pool.length) % pool.length];
  for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s.replace(/\{name\}/g, "");
}

export const VOICE_EXAMPLES: Record<VoiceLang, string[]> = {
  en: ["Open journey", "Start the assessment", "Search for NEET cut-off", "Switch to Hindi", "New chat"],
  hi: ["जर्नी खोलो", "असेसमेंट शुरू करो", "नई चैट", "इंग्लिश में बोलो", "रुको"],
  te: ["జర్నీ తెరువు", "అసెస్‌మెంట్ మొదలుపెట్టు", "కొత్త చాట్", "ఇంగ్లీష్‌లో మాట్లాడు", "ఆపు"],
};

/** Words that interrupt the voice immediately, even as a single word. */
export const INTERRUPT_WORDS = /\b(stop|wait|hold on|pause|enough|excuse me|sorry)\b|रुको|रुकिए|सुनो|एक मिनट|ఆగు|ఆపు|ఆగండి|వినండి|ఒక్క నిమిషం/;

/**
 * Is what the microphone heard while we were talking the learner (barge-in) or just our own voice echoing?
 * Echo = most recognised words also appear in what we are saying.
 */
/** Sounds that aren't a request: fillers, noises and stray syllables the microphone picks up. */
const FILLERS = new Set([
  "uh", "um", "umm", "uhh", "hmm", "hm", "mm", "mmm", "ah", "aah", "oh", "ooh", "eh", "er", "erm", "huh", "ha", "haha", "hehe",
  "a", "an", "the", "i", "so", "and", "but", "is", "it", "to", "of", "you", "yeah", "yes", "no", "okay", "ok", "hey", "hi", "hello",
  "अं", "उम्", "हम्म", "हाँ", "हां", "आ", "ओ", "अच्छा", "ఆ", "ఓ", "హా", "అవును", "ఉమ్", "హ్మ్",
]);

/**
 * True when what was heard is just noise or a filler ("uh", "hmm", a cough read as "the"), so the voice should
 * keep listening instead of answering. Real commands and assessment answers are never noise (checked by the caller).
 */
export function isNoiseUtterance(heard: string): boolean {
  const h = normalizeUtterance(heard);
  if (!h) return true;
  const words = h.split(" ").filter(Boolean);
  const real = words.filter((w) => !FILLERS.has(w));
  if (real.length === 0) return true;
  // One very short stray word ("ta", "ka") is almost always noise.
  return real.length === 1 && words.length <= 2 && real[0].length <= 2 && !/^\d+$/.test(real[0]);
}

/**
 * Is what the microphone heard while we were talking the learner (barge-in) or just our own voice / background noise?
 * A barge-in needs a clear stop word, or at least three real words that mostly aren't in what we're saying.
 */
export function isBargeIn(heard: string, speaking: string): boolean {
  const h = normalizeUtterance(heard);
  if (!h) return false;
  if (INTERRUPT_WORDS.test(h)) return true;
  const words = h.split(" ").filter((w) => w.length > 1 && !FILLERS.has(w));
  if (words.length < 3) return false;
  const said = new Set(normalizeUtterance(speaking).split(" "));
  const fresh = words.filter((w) => !said.has(w)).length;
  return fresh / words.length >= 0.6;
}

/**
 * Turn an answer into short spoken text: markdown, tables and code are removed, and long answers are
 * cut to the first few sentences (the full answer stays on screen).
 */
export function toSpokenReply(markdown: string, maxChars = 520): { text: string; truncated: boolean } {
  const plain = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/^\s*\|.*\|\s*$/gm, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^#{1,6}\s+(.*)$/gm, "$1.")
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, "")
    .replace(/[*_~>#|]/g, "")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
    .replace(/₹\s*/g, "rupees ")
    .replace(/\bLPA\b/g, "lakhs per annum")
    .replace(/\s*\n+\s*/g, " ")
    .replace(/\.{2,}/g, ".")
    .replace(/\s+([.,!?।])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= maxChars) return { text: plain, truncated: false };
  const sentences = plain.match(/[^.!?।]+[.!?।]+(\s|$)/g) ?? [plain];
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
  const sentences = text.match(/[^.!?।]+[.!?।]*/g) ?? [text];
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
  return out.filter((p) => /[a-z0-9ऀ-ॿఀ-౿]/i.test(p));
}
