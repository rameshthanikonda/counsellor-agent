/** Voices of the live (speech-to-speech) counsellor. Shared by the server (validation) and the UI (picker). */
export const LIVE_VOICES = [
  { id: "Aoede", label: "Aoede", tone: "Warm and easy-going" },
  { id: "Kore", label: "Kore", tone: "Calm and clear" },
  { id: "Puck", label: "Puck", tone: "Upbeat and lively" },
  { id: "Charon", label: "Charon", tone: "Deep and informative" },
  { id: "Leda", label: "Leda", tone: "Young and friendly" },
  { id: "Orus", label: "Orus", tone: "Steady and confident" },
  { id: "Zephyr", label: "Zephyr", tone: "Bright and encouraging" },
  { id: "Fenrir", label: "Fenrir", tone: "Energetic" },
] as const;

export type LiveVoiceId = (typeof LIVE_VOICES)[number]["id"];
export const DEFAULT_LIVE_VOICE: LiveVoiceId = "Aoede";
export const isLiveVoice = (v: unknown): v is LiveVoiceId => LIVE_VOICES.some((x) => x.id === v);

/** One line of the conversation transcript. */
export interface LiveTurn {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: number;
  interrupted?: boolean;
}
