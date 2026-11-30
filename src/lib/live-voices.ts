/** Voices of the live (speech-to-speech) assistant. Shared by the server (validation) and the UI (picker). */
export const LIVE_VOICES = [
  { id: "Aoede", label: "Aoede", gender: "female", tone: "Warm and easy-going" },
  { id: "Kore", label: "Kore", gender: "female", tone: "Calm and clear" },
  { id: "Leda", label: "Leda", gender: "female", tone: "Young and friendly" },
  { id: "Zephyr", label: "Zephyr", gender: "female", tone: "Bright and encouraging" },
  { id: "Charon", label: "Charon", gender: "male", tone: "Deep and informative" },
  { id: "Orus", label: "Orus", gender: "male", tone: "Steady and confident" },
  { id: "Puck", label: "Puck", gender: "male", tone: "Upbeat and lively" },
  { id: "Fenrir", label: "Fenrir", gender: "male", tone: "Energetic" },
] as const;

export type LiveVoiceId = (typeof LIVE_VOICES)[number]["id"];
export type LiveGender = "female" | "male";
export const DEFAULT_LIVE_VOICE: LiveVoiceId = "Aoede";
export const DEFAULT_MALE_VOICE: LiveVoiceId = "Charon";
export const isLiveVoice = (v: unknown): v is LiveVoiceId => LIVE_VOICES.some((x) => x.id === v);
export const voiceGender = (v: LiveVoiceId): LiveGender => LIVE_VOICES.find((x) => x.id === v)?.gender ?? "female";

/** Each language is its own mode: the speech model listens and transcribes in that language only. */
export const LIVE_LANGS = [
  { id: "en", label: "English", native: "English", asr: ["en-IN"] },
  { id: "hi", label: "Hindi", native: "हिन्दी", asr: ["hi-IN"] },
  { id: "te", label: "Telugu", native: "తెలుగు", asr: ["te-IN"] },
] as const;
export type LiveLang = (typeof LIVE_LANGS)[number]["id"];
export const isLiveLang = (v: unknown): v is LiveLang => LIVE_LANGS.some((x) => x.id === v);

/** One line of the conversation transcript. */
export interface LiveTurn {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: number;
  interrupted?: boolean;
  /** speech in another language than the call's (not shown, not answered) */
  ignored?: boolean;
}

/** Share (0..1) of the letters in `text` that are not in the call language's script (Latin is fine in every mode). */
export function foreignShare(text: string, lang: LiveLang): number {
  const latin = (text.match(/[A-Za-z]/g) || []).length;
  const deva = (text.match(/[\u0900-\u097F]/g) || []).length;
  // speech recognition sometimes writes Telugu in the look-alike Kannada script: count it as Telugu
  const telugu = (text.match(/[\u0C00-\u0CFF]/g) || []).length;
  const other = (text.match(/[\u0600-\u06FF\u0980-\u0BFF\u0D00-\u0DFF\u0E00-\u0FFF\u3040-\u9FFF\uAC00-\uD7AF]/g) || []).length;
  const ok = latin + (lang === "hi" ? deva : 0) + (lang === "te" ? telugu : 0);
  const bad = other + (lang === "hi" ? 0 : deva) + (lang === "te" ? 0 : telugu);
  return ok + bad === 0 ? 0 : bad / (ok + bad);
}

/** Drop words written in a script the call language doesn't use (e.g. stray Devanagari in an English call). */
export function cleanForLang(text: string, lang: LiveLang): string {
  const allowed = lang === "hi" ? /[\u0900-\u097F]/ : lang === "te" ? /[\u0C00-\u0C7F]/ : null;
  return text
    .split(/(\s+)/)
    .filter((w) => {
      if (/^\s+$/.test(w) || !w) return true;
      const foreign = /[\u0370-\u1FFF\u3040-\u9FFF\uAC00-\uD7AF]/.test(w) && !(allowed && allowed.test(w));
      return !foreign;
    })
    .join("")
    .replace(/\s{2,}/g, " ");
}
