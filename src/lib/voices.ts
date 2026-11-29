/** Counsellor reader voices (Gemini prebuilt voices). Shared by the settings UI and the TTS route. */
export const READER_VOICES = [
  { id: "Sulafat", label: "Warm", desc: "Calm, caring counsellor (female)" },
  { id: "Achird", label: "Friendly", desc: "Approachable mentor (male)" },
  { id: "Charon", label: "Clear", desc: "Steady, informative (male)" },
  { id: "Aoede", label: "Bright", desc: "Light and encouraging (female)" },
] as const;

export const READER_SPEEDS = [0.9, 1, 1.15, 1.3] as const;
export const DEFAULT_VOICE = "Sulafat";
export const isReaderVoice = (v: unknown): v is string => typeof v === "string" && READER_VOICES.some((x) => x.id === v);
