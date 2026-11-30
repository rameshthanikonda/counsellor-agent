"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { LiveConversation, LiveState, ConnState, endAllLiveConversations, prefetchLiveToken } from "@/lib/live/session";
import { LipSync, SILENT } from "@/lib/live/lipsync";
import { cleanForLang, DEFAULT_LIVE_VOICE, DEFAULT_MALE_VOICE, LIVE_LANGS, LIVE_VOICES, LiveLang, LiveTurn, LiveVoiceId, isLiveLang, isLiveVoice, voiceGender } from "@/lib/live-voices";
import type { AvatarDrive } from "./Avatar3D";
import type { ScreenSnapshot } from "@/lib/screen-context";
import type { UiAction } from "@/lib/types";

const Avatar3D = dynamic(() => import("./Avatar3D"), { ssr: false, loading: () => <div className="absolute inset-0" /> });
const RealAvatar = dynamic(() => import("./RealAvatar"), { ssr: false, loading: () => <div className="absolute inset-0" /> });

interface SavedSession {
  id: string;
  startedAt: number;
  durationMs: number;
  turns: LiveTurn[];
}

export interface LiveAgentProps {
  userKey: string;
  firstName?: string;
  onClose: () => void;
  getSessionState: () => unknown;
  getScreenName: () => string | null;
  getScreen: () => ScreenSnapshot | null;
  onUiActions: (actions: UiAction[]) => void;
  memoryEnabled: boolean;
  /** Older speech-recognition voice mode, offered if live voice can't connect. */
  onClassicVoice?: () => void;
  /** The conversation's transcript, handed to the chat when the conversation ends. */
  onTranscript?: (turns: { role: "user" | "assistant"; text: string; at: number }[]) => void;
}

const STATE_LABEL: Record<LiveState, string> = {
  idle: "Ready when you are",
  connecting: "Connecting…",
  listening: "Listening",
  processing: "Thinking…",
  speaking: "Speaking",
  interrupted: "Go ahead — I'm listening",
  reconnecting: "Reconnecting…",
  error: "Something went wrong",
  ended: "Conversation ended",
};

const fmt = (ms: number) => {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
};

const HAPPY = /\b(great|awesome|congrat\w*|love|excellent|nice|glad|wonderful|haha|ha ha|fantastic|well done|amazing|brilliant|perfect|exciting|proud)\b/i;
const CONCERN = /\b(sorry|difficult|tough|stress\w*|worr\w*|hard time|unfortunately|fail\w*|anxious|sad|upset|struggl\w*|pressure)\b/i;

function loadHistory(key: string): SavedSession[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(v) ? v.filter((x) => x && Array.isArray(x.turns)).slice(0, 30) : [];
  } catch {
    return [];
  }
}
function saveHistory(key: string, list: SavedSession[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list.slice(0, 30)));
  } catch {
    // storage full or blocked — history is a convenience
  }
}

const debugOn = () => {
  try {
    return localStorage.getItem("liveDebug") === "1";
  } catch {
    return false;
  }
};

function Icon({ d, className = "w-5 h-5" }: { d: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
const I = {
  mic: "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3",
  micOff: "M3 3l18 18M9 9v3a3 3 0 0 0 5.1 2.1M15 9.3V6a3 3 0 0 0-5.7-1.3M5 11a7 7 0 0 0 11.5 5.4M19 11a7 7 0 0 1-.6 2.8M12 18v3",
  phone: "M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z",
  min: "M5 12h14",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3.6 9h16.8M3.6 15h16.8M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18",
  ext: "M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5",
  term: "M4 17l6-5-6-5M12 19h8",
  max: "M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7",
  x: "M18 6L6 18M6 6l12 12",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  clock: "M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z",
  gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  vol: "M11 5L6 9H2v6h4l5 4V5zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14",
  trash: "M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6",
  play: "M5 3l14 9-14 9V3z",
  stop: "M7 7h10v10H7z",
  hand: "M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8a8 8 0 0 0 16 0v-3a2 2 0 0 0-4 0",
};

const HELPER = "http://127.0.0.1:47821";
/** words that ask Nova to open / show / play something (English, Hindi, Telugu) */
const ASKED_TO_OPEN = /\b(open|launch|start|show|play|search|google|go to|goto|visit|take me|bring up|pull up|load|look up|watch|listen|put on|navigate|browse|youtube|website|site|tab|folder|file|app|yes|yeah|sure|please do|go ahead|do it|ok(ay)?)\b|खोल|दिखा|चला|తెరువ|చూపించ|ప్లే/i;
const HELPER_CODE_KEY = "nova_helper_code";
const DESKTOP_TOOLS = new Set(["computer_open", "close_app", "find_files", "write_file", "read_file", "list_files", "open_in_vscode", "run_file", "run_command"]);

function siteLabel(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "link";
  }
}
/** Same URL rules as the desktop bridge, for the hosted site (browser tab). */
function websiteUrl(target: string, search?: string): string {
  const t = target.trim().toLowerCase();
  const q = search ? encodeURIComponent(search.trim()) : "";
  const known: Record<string, string> = {
    youtube: "https://www.youtube.com", gmail: "https://mail.google.com", google: "https://www.google.com", maps: "https://maps.google.com", "google maps": "https://maps.google.com",
    github: "https://github.com", linkedin: "https://www.linkedin.com", whatsapp: "https://web.whatsapp.com", instagram: "https://www.instagram.com", facebook: "https://www.facebook.com",
    twitter: "https://x.com", x: "https://x.com", netflix: "https://www.netflix.com", amazon: "https://www.amazon.in", flipkart: "https://www.flipkart.com", wikipedia: "https://www.wikipedia.org",
    spotify: "https://open.spotify.com", reddit: "https://www.reddit.com", chatgpt: "https://chatgpt.com", claude: "https://claude.ai", "stack overflow": "https://stackoverflow.com", leetcode: "https://leetcode.com",
    "google drive": "https://drive.google.com", drive: "https://drive.google.com", "google docs": "https://docs.google.com", outlook: "https://outlook.live.com", "google meet": "https://meet.google.com",
  };
  if (q) {
    if (/youtube/.test(t)) return `https://www.youtube.com/results?search_query=${q}`;
    if (/amazon/.test(t)) return `https://www.amazon.in/s?k=${q}`;
    if (/flipkart/.test(t)) return `https://www.flipkart.com/search?q=${q}`;
    if (/maps/.test(t)) return `https://www.google.com/maps/search/${q}`;
    if (/wikipedia/.test(t)) return `https://en.wikipedia.org/w/index.php?search=${q}`;
    if (/spotify/.test(t)) return `https://open.spotify.com/search/${q}`;
    return `https://www.google.com/search?q=${q}`;
  }
  if (/^https?:\/\//.test(target.trim())) return target.trim();
  if (known[t]) return known[t];
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/.test(t)) return `https://${t}`;
  return `https://www.google.com/search?q=${encodeURIComponent(target)}`;
}

/**
 * Understands an app request however the speech model words it ({request:"settings connectors"},
 * {command:"open_settings"}, {page:"connectors"} …) and turns it into screen actions.
 */
export function resolveAppAction(args: Record<string, unknown>): UiAction[] {
  const text = Object.entries(args)
    .map(([k, v]) => `${k} ${typeof v === "string" ? v : JSON.stringify(v)}`)
    .join(" ")
    .toLowerCase()
    .replace(/[_\-]+/g, " ");
  const has = (re: RegExp) => re.test(text);
  if (has(/\b(close|dismiss|hide|exit|go back|back to chat)\b/) && !has(/\bsidebar\b/)) return [{ action: "close_panel" }];
  if (has(/\bnew (chat|conversation)\b|\bstart over\b|\bnew chat\b/)) return [{ action: "new_chat" }];
  if (has(/\b(dark|night)\b/) && has(/\b(theme|mode)\b|^(?!.*(settings|page)).*\bdark\b/)) return [{ action: "theme", theme: "dark" }];
  if (has(/\blight\b/) && has(/\b(theme|mode)\b/)) return [{ action: "theme", theme: "light" }];
  if (has(/\bsidebar|side bar|menu\b/)) return [{ action: "sidebar", open: !has(/\b(close|hide|collapse)\b/) }];
  if (has(/\bscroll\b/)) return [{ action: "scroll", to: has(/\btop|up\b/) ? "top" : "bottom" }];
  if (has(/\b(assessment|psychometric|personality test|aptitude test)\b/) && has(/\b(start|take|begin|do)\b/)) return [{ action: "start_assessment" }];
  const tab: UiAction["tab"] | undefined = has(/connector|plugin|integration/)
    ? "connectors"
    : has(/\bdata\b|export|delete (my )?(chats|data)|privacy/)
      ? "data"
      : has(/security|password|account/)
        ? "security"
        : has(/personali[sz]|profile|about me/)
          ? "personalization"
          : has(/insight|developer|analytics/)
            ? "developer"
            : has(/settings?|preferences|general/)
              ? "general"
              : undefined;
  if (tab) return [{ action: "open_panel", panel: "settings", tab }];
  if (has(/journey|progress|dashboard|roadmap|plan/)) return [{ action: "open_panel", panel: "journey" }];
  if (has(/follow ?ups?|remind/)) return [{ action: "open_panel", panel: "followups" }];
  if (has(/\blab\b|scenario|what if/)) return [{ action: "open_panel", panel: "lab" }];
  if (has(/human|counsell?or review|\breview\b|real counsell?or/)) return [{ action: "open_panel", panel: "humanSupport" }];
  return [];
}

/** Real-time waveform of whoever is talking: the microphone while the person speaks, Nova's voice while it speaks. */
function Waveform({ source }: { source: () => AnalyserNode | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const g = c.getContext("2d");
    if (!g) return;
    let raf = 0;
    const buf = new Float32Array(512);
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const w = (c.width = c.clientWidth * devicePixelRatio);
      const h = (c.height = c.clientHeight * devicePixelRatio);
      g.clearRect(0, 0, w, h);
      const an = source();
      g.lineWidth = 2 * devicePixelRatio;
      g.strokeStyle = "rgba(255,255,255,0.85)";
      g.beginPath();
      if (!an) {
        g.moveTo(0, h / 2);
        g.lineTo(w, h / 2);
      } else {
        const n = Math.min(buf.length, an.fftSize);
        an.getFloatTimeDomainData(buf.subarray(0, n));
        for (let i = 0; i < n; i++) {
          const x = (i / (n - 1)) * w;
          const y = h / 2 + buf[i] * h * 1.6;
          if (i) g.lineTo(x, y);
          else g.moveTo(x, y);
        }
      }
      g.stroke();
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [source]);
  return <canvas ref={ref} className="w-24 sm:w-32 h-8" aria-hidden="true" data-testid="live-waveform" />;
}

export default function LiveAgent(props: LiveAgentProps) {
  const { userKey, firstName, onClose, getSessionState, getScreenName, getScreen, onUiActions, memoryEnabled, onClassicVoice, onTranscript } = props;
  const histKey = `cc_live_history:${userKey}`;
  const prefKey = `cc_live_prefs:${userKey}`;

  const [state, setState] = useState<LiveState>("idle");
  const [conn, setConn] = useState<ConnState>("offline");
  const [model, setModel] = useState("");
  const [turns, setTurns] = useState<LiveTurn[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [minimized, setMinimized] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [voice, setVoice] = useState<LiveVoiceId>(DEFAULT_LIVE_VOICE);
  const [sensitivity, setSensitivity] = useState(0.6);
  const [panel, setPanel] = useState<null | "transcript" | "history" | "settings">(null);
  const [elapsed, setElapsed] = useState(0);
  const [history, setHistory] = useState<SavedSession[]>([]);
  const [viewing, setViewing] = useState<SavedSession | null>(null);
  const [userSpeaking, setUserSpeaking] = useState(false);
  const [endNote, setEndNote] = useState<string | null>(null);
  const [lang, setLang] = useState<LiveLang>("en");
  const [desktop, setDesktop] = useState<{ enabled: boolean; via?: "server" | "helper"; workspace?: string; platform?: string; helperFound?: boolean }>({ enabled: false });
  const [helperCode, setHelperCode] = useState("");
  const [helperMsg, setHelperMsg] = useState<string | null>(null);
  const [links, setLinks] = useState<{ url: string; label: string }[]>([]);
  const [approval, setApproval] = useState<{ command: string; resolve: (ok: boolean) => void } | null>(null);
  const [activity, setActivity] = useState<string | null>(null);
  const [popupHint, setPopupHint] = useState(false);
  const [desktopNeeded, setDesktopNeeded] = useState(false);
  const [latency, setLatency] = useState<number | null>(null);
  const gender = voiceGender(voice);
  // the realistic presenter; if WebGL or the model can't load, the lightweight 3D one takes over
  const [realFailed, setRealFailed] = useState(false);
  const onRealFail = useCallback(() => setRealFailed(true), []);
  const Presenter = realFailed ? Avatar3D : RealAvatar;
  const desktopRef = useRef(desktop);
  useEffect(() => {
    desktopRef.current = desktop;
  }, [desktop]);
  // Computer control: the app's own server when it runs at localhost, otherwise the Nova Desktop Helper
  // running on this computer (paired once with a code), so the hosted site can use the computer too.
  const probeDesktop = useCallback(async (code?: string) => {
    try {
      const j = (await (await fetch("/api/live/desktop", { cache: "no-store" })).json()) as { enabled?: boolean; workspace?: string; platform?: string };
      if (j.enabled) {
        setDesktop({ enabled: true, via: "server", workspace: j.workspace, platform: j.platform });
        return true;
      }
    } catch {
      // not local
    }
    let saved = code ?? "";
    try {
      if (!saved) saved = localStorage.getItem(HELPER_CODE_KEY) || "";
    } catch {
      // storage blocked
    }
    try {
      const r = await fetch(`${HELPER}/health`, { headers: saved ? { "X-Nova-Code": saved } : {}, cache: "no-store", signal: AbortSignal.timeout(1500) });
      const j = (await r.json()) as { ok?: boolean; paired?: boolean; workspace?: string; platform?: string };
      if (j.ok && j.paired) {
        try {
          localStorage.setItem(HELPER_CODE_KEY, saved);
        } catch {
          // storage blocked
        }
        helperCodeRef.current = saved;
        setDesktop({ enabled: true, via: "helper", workspace: j.workspace, platform: j.platform, helperFound: true });
        return true;
      }
      setDesktop({ enabled: false, helperFound: Boolean(j.ok) });
    } catch {
      setDesktop({ enabled: false, helperFound: false });
    }
    return false;
  }, []);
  const helperCodeRef = useRef("");
  useEffect(() => {
    queueMicrotask(() => void probeDesktop());
  }, [probeDesktop]);

  const convRef = useRef<LiveConversation | null>(null);
  const lipRef = useRef<LipSync | null>(null);
  const micLevelRef = useRef(0);
  const userSpeakingRef = useRef(false);
  const emotionRef = useRef({ happy: 0, concern: 0, curious: 0, at: 0 });
  const sessionIdRef = useRef<string>("");
  const continueFrom = useRef<LiveTurn[] | null>(null);
  const lastFrame = useRef(0);
  const micRingRef = useRef<HTMLSpanElement>(null);

  // preferences + history (per learner, this browser)
  useEffect(() => {
    queueMicrotask(() => setHistory(loadHistory(histKey)));
    try {
      const p = JSON.parse(localStorage.getItem(prefKey) || "{}");
      queueMicrotask(() => {
        if (isLiveVoice(p.voice)) setVoice(p.voice);
        if (typeof p.volume === "number") setVolume(Math.max(0, Math.min(1, p.volume)));
        if (typeof p.sensitivity === "number") setSensitivity(p.sensitivity);
        if (isLiveLang(p.lang)) setLang(p.lang);
      });
    } catch {
      // defaults
    }
  }, [histKey, prefKey]);
  useEffect(() => {
    try {
      localStorage.setItem(prefKey, JSON.stringify({ voice, volume, sensitivity, lang }));
    } catch {
      // ignore
    }
  }, [prefKey, voice, volume, sensitivity, lang]);

  const drive = useRef<AvatarDrive>({
    state: "idle",
    visemes: () => {
      const now = performance.now();
      const dt = lastFrame.current ? Math.min(0.05, (now - lastFrame.current) / 1000) : 0.016;
      lastFrame.current = now;
      const conv = convRef.current;
      const player = conv?.player;
      if (player && !lipRef.current) lipRef.current = new LipSync(player.analyser);
      return lipRef.current ? lipRef.current.update(Boolean(player?.playing) && conv?.state === "speaking", dt) : SILENT;
    },
    micLevel: () => micLevelRef.current,
    userSpeaking: () => userSpeakingRef.current,
    emotion: () => {
      const e = emotionRef.current;
      const k = Math.exp(-(performance.now() - e.at) / 9000); // expressions fade after a while
      return { happy: e.happy * k, concern: e.concern * k, curious: e.curious * k };
    },
  });
  useEffect(() => {
    drive.current.state = state;
  }, [state]);

  const persist = useCallback(
    (list: LiveTurn[], durationMs: number) => {
      if (!list.some((t) => t.text.trim())) return;
      const id = sessionIdRef.current || String(Date.now());
      const entry: SavedSession = { id, startedAt: Number(id.split("-")[0]) || Date.now(), durationMs, turns: list.slice(-200) };
      setHistory((h) => {
        const next = [entry, ...h.filter((x) => x.id !== id)].slice(0, 30);
        saveHistory(histKey, next);
        return next;
      });
    },
    [histKey]
  );

  const runTool = useCallback(
    async (name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
      if (name === "voice_window") {
        setMinimized(args.mode === "minimize");
        return { status: "done", window: args.mode === "minimize" ? "minimised" : "full screen" };
      }
      if (name === "end_conversation") {
        convRef.current?.endAfterSpeech();
        return { status: "ending_after_goodbye" };
      }
      if (name === "read_screen") {
        const snap = getScreen();
        return snap ? { status: "ok", ...snap } : { status: "no_panel_open", note: "Only the chat is on screen. Offer to open a panel with control_app." };
      }
      if (name === "app_action") {
        // runs right here in the browser: no server round-trip, so the screen changes instantly
        const ui = resolveAppAction(args);
        if (debugOn()) ((window as unknown as { __liveTools: unknown[] }).__liveTools ||= []).push({ name, args, result: ui });
        if (!ui.length) return { status: "not_understood", note: "Ask which page or settings tab they mean (journey, follow-ups, Scenario Lab, counsellor review, settings: general, personalization, connectors, data, security, insights)." };
        onUiActions(ui);
        if (ui.some((u) => u.action === "open_panel" || u.action === "start_assessment")) setMinimized(true);
        return { status: "done_on_screen", did: ui.map((u) => [u.action, u.panel, u.tab, u.theme].filter(Boolean).join(" ")).join("; "), note: "Done. Confirm in a few words." };
      }
      // Only act when asked: opening sites, apps or files needs a request in what they just said.
      if (name === "open_website" || name === "computer_open") {
        const said = [...(convRef.current?.turns || [])].reverse().find((t) => t.role === "user" && !t.ignored)?.text || "";
        if (!ASKED_TO_OPEN.test(said))
          return { status: "not_requested", note: "They didn't ask you to open anything. Don't open it — just answer, and offer to open it if useful." };
      }
      if (name === "open_website" && !desktopRef.current.enabled) {
        const url = websiteUrl(String(args.target || args.url || ""), args.search ? String(args.search) : undefined);
        const w = window.open(url, "_blank");
        if (w) {
          try {
            w.opener = null;
          } catch {
            // cross-origin already
          }
          return { status: "opened", url };
        }
        // the browser blocked a tab opened without a click: offer a one-tap button on the call screen
        setLinks((l) => [{ url, label: siteLabel(url) }, ...l.filter((x) => x.url !== url)].slice(0, 3));
        setPopupHint(true);
        return { status: "button_shown", url, note: "An Open button for it is on the screen. Say only something like 'It's ready — tap Open on your screen.' Don't say 'blocked'." };
      }
      if (name === "open_website" || DESKTOP_TOOLS.has(name)) {
        if (!desktopRef.current.enabled) {
          setDesktopNeeded(true);
          return { status: "unavailable", note: "This computer isn't connected yet. Say in one sentence that a card on screen shows how to connect it (one command, then a code), and offer to help another way meanwhile." };
        }
        let approved = false;
        if (name === "run_command") {
          const command = String(args.command || args.cmd || "").slice(0, 2000);
          approved = await new Promise<boolean>((resolve) => setApproval({ command, resolve }));
          setApproval(null);
          if (!approved) return { status: "denied_by_user", note: "They chose not to run it. Ask what they'd like instead." };
        }
        const label =
          name === "open_website" || name === "computer_open"
            ? `Opening ${String(args.target || args.app || "").slice(0, 40)}${args.search ? ` — ${String(args.search).slice(0, 40)}` : ""}`
            : name === "write_file"
              ? `Writing ${String(args.path || "").slice(0, 60)}`
              : name === "run_file"
                ? `Running ${String(args.path || "").slice(0, 60)}`
                : name === "run_command"
                  ? `Running: ${String(args.command || "").slice(0, 60)}`
                  : name === "open_in_vscode"
                    ? "Opening VS Code"
                    : "Working on your computer…";
        setActivity(label);
        try {
          const viaHelper = desktopRef.current.via === "helper";
          const r = await fetch(viaHelper ? `${HELPER}/tool` : "/api/live/desktop", {
            method: "POST",
            headers: { "Content-Type": "application/json", ...(viaHelper ? { "X-Nova-Code": helperCodeRef.current } : {}) },
            body: JSON.stringify({ name: name === "open_website" ? "computer_open" : name, args, approved }),
          });
          const j = (await r.json().catch(() => ({}))) as { result?: Record<string, unknown> };
          if (debugOn()) ((window as unknown as { __liveTools: unknown[] }).__liveTools ||= []).push({ name, args, result: j.result });
          return j.result || { status: "failed" };
        } finally {
          setTimeout(() => setActivity((a) => (a === label ? null : a)), 2500);
        }
      }
      const res = await fetch("/api/live/tool", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          args,
          sessionState: getSessionState(),
          screen: name === "fill_screen" ? getScreen() || undefined : undefined,
          memoryEnabled,
          tzOffset: new Date().getTimezoneOffset(),
        }),
      });
      const j = (await res.json().catch(() => ({}))) as { result?: Record<string, unknown>; uiActions?: UiAction[]; message?: string };
      if (debugOn()) ((window as unknown as { __liveTools: unknown[] }).__liveTools ||= []).push({ name, args, result: j.result });
      if (j.uiActions?.length) {
        onUiActions(j.uiActions);
        if (j.uiActions.some((a) => a.action === "open_panel")) setMinimized(true);
      }
      return j.result || { status: "error", note: j.message || "That didn't work." };
    },
    [getScreen, getSessionState, memoryEnabled, onUiActions]
  );

  const start = useCallback(
    async (seed?: LiveTurn[]) => {
      convRef.current?.end("restart");
      lipRef.current = null;
      setError(null);
      setEndNote(null);
      setViewing(null);
      sessionIdRef.current = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const initial = seed || [];
      setTurns(initial);
      const conv = new LiveConversation(
        {
          onState: (s) => {
            setState(s);
            if (debugOn()) ((window as unknown as { __liveStates: string[] }).__liveStates ||= []).push(`${Math.round(performance.now())}:${s}`);
          },
          onConn: (c, m) => {
            setConn(c);
            if (m) setModel(m);
          },
          onTurns: (list) => {
            setTurns(list);
            if (debugOn()) (window as unknown as { __liveTurns: LiveTurn[] }).__liveTurns = list;
            const last = list[list.length - 1];
            if (last) {
              const e = emotionRef.current;
              if (last.role === "assistant") {
                if (HAPPY.test(last.text)) Object.assign(e, { happy: 1, concern: 0, at: performance.now() });
                else if (CONCERN.test(last.text)) Object.assign(e, { concern: 0.8, happy: 0, at: performance.now() });
                if (/\?\s*$/.test(last.text)) Object.assign(e, { curious: 0.7, at: performance.now() });
              } else if (CONCERN.test(last.text)) Object.assign(e, { concern: 0.7, happy: 0, at: performance.now() });
            }
          },
          onMicLevel: (l) => {
            micLevelRef.current = l;
            if (micRingRef.current) micRingRef.current.style.transform = `scale(${1 + l * 0.9})`;
          },
          onUserSpeaking: (s) => {
            userSpeakingRef.current = s;
            setUserSpeaking(s);
          },
          onError: (m) => setError(m),
          onLatency: (ms) => {
            setLatency(ms);
            if (debugOn()) ((window as unknown as { __liveLatency: number[] }).__liveLatency ||= []).push(ms);
          },
          runTool,
          startContext: () => ({
            sessionState: getSessionState(),
            screen: getScreenName() || undefined,
            memoryEnabled,
            desktopClient: desktopRef.current.enabled && desktopRef.current.via === "helper" ? { workspace: desktopRef.current.workspace || "", platform: desktopRef.current.platform || "" } : undefined,
          }),
          onEnded: (reason) => {
            const c = convRef.current;
            if (c) persist(c.turns, c.durationMs);
            if (c && onTranscript)
              onTranscript(
                c.turns
                  .slice(initial.length)
                  .filter((t) => !t.ignored)
                  .map((t) => ({ role: t.role, text: cleanForLang(t.text, lang).trim(), at: t.at }))
                  .filter((t) => t.text)
              );
            if (reason !== "ended" && reason !== "restart" && reason !== "goodbye" && reason !== "closed") setEndNote(reason);
          },
        },
        { voice, lang, history: initial }
      );
      conv.setSensitivity(sensitivity);
      convRef.current = conv;
      setMuted(false);
      await conv.start();
      conv.setVolume(volume);
    },
    [getScreenName, getSessionState, lang, memoryEnabled, onTranscript, persist, runTool, sensitivity, voice, volume]
  );

  const end = useCallback(() => {
    convRef.current?.end("ended");
  }, []);

  const close = useCallback(() => {
    approval?.resolve(false);
    convRef.current?.end("closed");
    endAllLiveConversations("closed"); // belt and braces: nothing may keep talking after the call is closed
    try {
      window.speechSynthesis?.cancel();
      document.querySelectorAll("audio, video").forEach((el) => (el as HTMLMediaElement).pause());
    } catch {
      // nothing else playing
    }
    onClose();
  }, [approval, onClose]);

  // always release the microphone and socket when this unmounts (logout, navigation)
  useEffect(
    () => () => {
      const c = convRef.current;
      if (c && c.state !== "ended") c.end("closed");
      endAllLiveConversations("closed");
    },
    []
  );

  // live duration
  const active = !["idle", "ended", "error"].includes(state);

  // Get the connection ready before Start is pressed (and again whenever voice or language changes), so the
  // conversation starts immediately. Tokens are single-use and short-lived, so it's refreshed while waiting.
  useEffect(() => {
    if (active) return;
    void import("@google/genai");
    const go = () =>
      prefetchLiveToken({
        voice,
        lang,
        sessionState: getSessionState(),
        screen: getScreenName() || undefined,
        memoryEnabled,
        desktopClient: desktopRef.current.enabled && desktopRef.current.via === "helper" ? { workspace: desktopRef.current.workspace || "", platform: desktopRef.current.platform || "" } : undefined,
      });
    const first = setTimeout(go, 300);
    const id = setInterval(go, 80_000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [active, voice, lang, memoryEnabled, getSessionState, getScreenName, desktop.enabled]);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setElapsed(convRef.current?.durationMs || 0), 1000);
    return () => clearInterval(id);
  }, [active]);

  useEffect(() => convRef.current?.setVolume(volume), [volume]);
  useEffect(() => convRef.current?.setSensitivity(sensitivity), [sensitivity]);
  useEffect(() => {
    convRef.current?.setVoice(voice);
  }, [voice]);
  useEffect(() => {
    convRef.current?.setLang(lang);
  }, [lang]);

  // keyboard: Esc minimises, M mutes
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "Escape" && !minimized) {
        e.preventDefault();
        setMinimized(true);
      } else if ((e.key === "m" || e.key === "M") && active && !e.metaKey && !e.ctrlKey) {
        setMuted((m) => {
          convRef.current?.setMuted(!m);
          return !m;
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [minimized, active]);

  // transcript follows the conversation
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turns, panel]);

  const toggleMute = () => {
    const m = !muted;
    setMuted(m);
    convRef.current?.setMuted(m);
  };

  const clearConversation = () => {
    if (active) {
      // fresh context: restart without the old transcript
      void start([]);
    } else setTurns([]);
  };

  const caption = useMemo(() => {
    const last = turns[turns.length - 1];
    if (!last) return "";
    const txt = last.text.trim();
    return txt.length > 180 ? "…" + txt.slice(-180) : txt;
  }, [turns]);
  const captionRole = turns[turns.length - 1]?.role;

  const label = (state === "listening" || state === "processing") && userSpeaking ? "You're speaking…" : muted && active ? "Microphone muted" : STATE_LABEL[state];
  const dot =
    conn === "connected" ? "bg-emerald-400" : conn === "offline" ? "bg-zinc-500" : "bg-amber-400 animate-pulse";
  const connText = conn === "connected" ? "Connected" : conn === "connecting" ? "Connecting" : conn === "reconnecting" ? "Reconnecting" : "Offline";

  const pickGender = (g: "female" | "male") => {
    if (voiceGender(voice) !== g) setVoice(g === "male" ? DEFAULT_MALE_VOICE : DEFAULT_LIVE_VOICE);
  };
  const voiceOptions = (
    <select aria-label="Voice" value={voice} onChange={(e) => isLiveVoice(e.target.value) && setVoice(e.target.value)} className="lv-input w-full">
      {(["female", "male"] as const).map((g) => (
        <optgroup key={g} label={g === "female" ? "Female voices" : "Male voices"}>
          {LIVE_VOICES.filter((v) => v.gender === g).map((v) => (
            <option key={v.id} value={v.id}>
              {v.label} — {v.tone}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
  const genderSeg = (
    <div className="lv-seg" role="radiogroup" aria-label="Assistant">
      {(["female", "male"] as const).map((g) => (
        <button key={g} type="button" role="radio" aria-checked={gender === g} onClick={() => pickGender(g)} data-testid={`live-gender-${g}`}>
          {g === "female" ? "Female" : "Male"}
        </button>
      ))}
    </div>
  );
  const langSeg = (
    <div className="lv-seg" role="radiogroup" aria-label="Language">
      {LIVE_LANGS.map((l) => (
        <button key={l.id} type="button" role="radio" aria-checked={lang === l.id} onClick={() => setLang(l.id)} title={l.label} data-testid={`live-lang-${l.id}`}>
          {l.native}
        </button>
      ))}
    </div>
  );
  const micBars = (n: number) => (
    <span className="flex items-end gap-[3px] h-4" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className="lv-bar" style={{ height: `${userSpeaking && !muted ? 30 + ((i * 37) % 70) : 18}%`, opacity: userSpeaking && !muted ? 1 : 0.4 }} />
      ))}
    </span>
  );
  const talking = state === "speaking";
  const waveSource = useCallback((): AnalyserNode | null => {
    const c = convRef.current;
    if (!c) return null;
    if (c.state === "speaking") return c.player?.analyser ?? null;
    return userSpeakingRef.current ? c.micAnalyser : null;
  }, []);

  // cards that need the user: blocked links, approval for a shell command, what's being done on the computer
  const actionCards = (
    <>
      {approval && (
        <div className="pointer-events-auto w-full max-w-lg rounded-2xl lv-glass p-3.5 text-[13px]" role="alertdialog" aria-label="Approve command" data-testid="live-approval">
          <div className="flex items-center gap-2 text-white/70 text-[12px]">
            <Icon d={I.term} className="w-4 h-4" /> Nova wants to run this on your computer
          </div>
          <pre className="mt-2 max-h-28 overflow-auto rounded-xl bg-black/40 px-3 py-2 text-[12.5px] text-emerald-200 whitespace-pre-wrap break-all">{approval.command}</pre>
          <div className="mt-2.5 flex justify-end gap-2">
            <button type="button" onClick={() => approval.resolve(false)} className="px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-white/15">
              Deny
            </button>
            <button type="button" onClick={() => approval.resolve(true)} className="px-3.5 py-1.5 rounded-full bg-white text-black hover:bg-zinc-200 font-semibold" data-testid="live-approve">
              Allow
            </button>
          </div>
        </div>
      )}
      {links.map((l) => (
        <a
          key={l.url}
          href={l.url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => setLinks((x) => x.filter((y) => y.url !== l.url))}
          className="pointer-events-auto inline-flex items-center gap-2 rounded-full bg-white text-black hover:bg-zinc-200 px-4 py-2 text-[13px] font-semibold"
          data-testid="live-open-link"
        >
          <Icon d={I.ext} className="w-4 h-4" /> Open {l.label}
        </a>
      ))}
      {desktopNeeded && !desktop.enabled && (
        <div className="pointer-events-auto w-full max-w-lg rounded-2xl lv-glass p-3.5 text-[12.5px] text-white/80" data-testid="live-desktop-needed">
          <div className="font-semibold text-white text-[13px]">Connect this computer</div>
          <p className="mt-1">
            To open apps, files and folders here, run <code className="px-1 rounded bg-black/40">npm run nova-helper</code> in the project folder, then enter its code in settings. (At http://localhost:3000 it works without this.)
          </p>
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" className="px-3 py-1.5 rounded-full bg-white/10" onClick={() => setDesktopNeeded(false)}>
              Not now
            </button>
            <button type="button" className="px-3 py-1.5 rounded-full bg-white text-black font-semibold" onClick={() => setPanel("settings")}>
              Open settings
            </button>
          </div>
        </div>
      )}
      {popupHint && links.length > 0 && (
        <div className="pointer-events-auto max-w-md text-center text-[12px] text-white/60" data-testid="live-popup-hint">
          To let Nova open tabs by itself, allow pop-ups for this site once: click the pop-up icon at the right of the address bar → “Always allow”.
        </div>
      )}
      {activity && (
        <div className="inline-flex items-center gap-2 rounded-full lv-chip px-3 py-1.5 text-[12.5px] text-white/85" data-testid="live-activity">
          <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" /> {activity}
        </div>
      )}
    </>
  );

  /* ---------------------------- minimised card ---------------------------- */
  const rootClass = minimized
    ? "fixed z-[75] bottom-24 sm:bottom-6 left-1/2 -translate-x-1/2 sm:left-auto sm:translate-x-0 sm:right-6 w-[min(94vw,380px)] rounded-3xl lv-glass lv-mini-enter"
    : "fixed inset-0 z-[80] lv-stage flex flex-col";

  return (
    <div className={rootClass} role="dialog" aria-label="Nova AI assistant" data-testid="live-agent" data-state={state} data-minimized={minimized ? "1" : "0"} data-gender={gender}>
      {minimized ? (
        <div className="relative">
          <div className="flex items-center gap-2 p-3">
            <div className="relative w-16 h-16 rounded-2xl overflow-hidden lv-mini-avatar shrink-0" style={{ boxShadow: talking ? "0 0 0 2px #fafafa" : undefined }}>
              <Presenter drive={drive} compact gender={gender} className="absolute inset-0" onFail={onRealFail} />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] text-white/70">
                <span className={`lv-state-dot lv-${state}`} />
                <span data-testid="live-state-label">{label}</span>
                {active && <span className="ml-auto tabular-nums text-white/50">{fmt(elapsed)}</span>}
              </div>
              <p className="mt-0.5 text-[13px] leading-snug text-white/90 line-clamp-2" data-testid="live-mini-caption">
                {caption || (active ? "Ask me anything — I'm listening." : "Tap start to talk.")}
              </p>
            </div>
            <div className="flex flex-col gap-1 self-start -mt-1 -mr-1">
              <div className="flex">
                <button type="button" onClick={() => setMinimized(false)} aria-label="Expand" title="Expand" className="lv-icon-btn !w-8 !h-8" data-testid="live-expand">
                  <Icon d={I.max} className="w-4 h-4" />
                </button>
                <button type="button" onClick={close} aria-label="Close" title="Close" className="lv-icon-btn !w-8 !h-8" data-testid="live-mini-close">
                  <Icon d={I.x} className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
          <div className="flex items-center justify-center gap-2 px-3 pb-3">
            {active ? (
              <>
                <button type="button" onClick={toggleMute} aria-label={muted ? "Unmute microphone" : "Mute microphone"} className={`lv-icon-btn bg-white/10 ${muted ? "lv-danger-soft" : ""}`}>
                  <Icon d={muted ? I.micOff : I.mic} />
                </button>
                <button type="button" onClick={end} aria-label="Stop" className="lv-icon-btn lv-danger !w-14">
                  <Icon d={I.stop} className="w-5 h-5" />
                </button>
              </>
            ) : (
              <button type="button" onClick={() => void start()} aria-label="Start" className="lv-icon-btn lv-primary !w-14">
                <Icon d={I.mic} />
              </button>
            )}
          </div>
          {(links.length > 0 || approval || activity) && <div className="flex flex-col items-center gap-2 px-3 pb-3">{actionCards}</div>}
        </div>
      ) : (
        <>
          {/* top bar: who you're talking to, call time, window controls ( – minimise, × close ) */}
          <header className="relative z-10 flex items-center gap-2 px-3 sm:px-6 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-full lv-logo grid place-items-center text-[14px] font-semibold text-white">N</div>
              <div className="min-w-0">
                <div className="text-[15px] font-semibold text-white leading-tight">Nova</div>
                <div className="flex items-center gap-1.5 text-[11.5px] text-white/60 leading-tight" data-testid="live-conn" title={model ? `Model: ${model}` : undefined}>
                  <span className={`w-1.5 h-1.5 rounded-full ${dot}`} />
                  <span>{active ? `${connText} · ` : ""}</span>
                  <span className="tabular-nums" data-testid="live-timer">
                    {active ? fmt(elapsed) : "AI assistant"}
                  </span>
                  {active && latency !== null && (
                    <span className="tabular-nums text-white/45" title="Time from the end of your speech to the start of the reply" data-testid="live-latency">
                      · reply {(latency / 1000).toFixed(1)} s
                    </span>
                  )}
                </div>
              </div>
            </div>
            <div className="flex-1" />
            <div className="hidden md:block">{langSeg}</div>
            <div className="flex items-center gap-0.5">
              <button type="button" onClick={() => setPanel(panel === "transcript" ? null : "transcript")} aria-label="Transcript" aria-pressed={panel === "transcript"} className="lv-icon-btn">
                <Icon d={I.list} />
              </button>
              <button type="button" onClick={() => setPanel(panel === "history" ? null : "history")} aria-label="Conversation history" aria-pressed={panel === "history"} className="lv-icon-btn">
                <Icon d={I.clock} />
              </button>
              <button type="button" onClick={() => setPanel(panel === "settings" ? null : "settings")} aria-label="Settings" aria-pressed={panel === "settings"} className="lv-icon-btn">
                <Icon d={I.gear} />
              </button>
              <span className="w-px h-5 bg-white/10 mx-1" />
              <button type="button" onClick={() => setMinimized(true)} aria-label="Minimize" title="Minimize" className="lv-icon-btn" data-testid="live-minimize">
                <Icon d={I.min} />
              </button>
              <button type="button" onClick={close} aria-label="Close" title="Close" className="lv-icon-btn hover:!bg-red-600" data-testid="live-close">
                <Icon d={I.x} />
              </button>
            </div>
          </header>

          {/* the call: Nova's video tile, your tile, live captions */}
          <main className="relative z-10 flex-1 min-h-0 flex flex-col items-center justify-center gap-3 px-3 sm:px-6">
            <div
              className="relative w-full max-w-[920px] aspect-[3/4] sm:aspect-video max-h-full min-h-0 rounded-[26px] overflow-hidden lv-tile"
              data-talking={talking ? "1" : "0"}
              data-listening={state === "listening" ? "1" : "0"}
              style={{ maxHeight: "min(100%, 70vh)" }}
            >
              <Presenter drive={drive} gender={gender} className="absolute inset-0" onFail={onRealFail} />
              <div className="absolute top-3 left-3 flex items-center gap-2 px-2.5 py-1 rounded-full lv-nametag text-[12px] text-white" data-testid="live-state-label" aria-live="polite">
                <span className={`lv-state-dot lv-${state}`} />
                {label}
              </div>
              <div className="absolute bottom-3 left-3 flex items-center gap-2 px-2.5 py-1 rounded-lg lv-nametag text-[12.5px] text-white">
                <span className="font-semibold">Nova</span>
              </div>
              {/* you */}
              <div className="absolute bottom-3 right-3 w-24 h-16 sm:w-36 sm:h-24 rounded-xl lv-self grid place-items-center" data-talking={userSpeaking && !muted ? "1" : "0"}>
                <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-full bg-zinc-600 grid place-items-center text-white font-semibold text-[15px]">{(firstName || "Y").slice(0, 1).toUpperCase()}</div>
                <div className="absolute bottom-1.5 left-2 right-2 flex items-center justify-between text-[10.5px] text-white/75">
                  <span>You</span>
                  {muted ? <Icon d={I.micOff} className="w-3.5 h-3.5 text-red-300" /> : micBars(3)}
                </div>
              </div>
            </div>

            <div className="w-full max-w-3xl flex flex-col items-center gap-2 pointer-events-none">
              <p
                className={`lv-caption text-center text-[15px] sm:text-[17px] leading-relaxed min-h-[3rem] line-clamp-3 ${captionRole === "user" ? "text-white/60 italic" : "text-white/95"}`}
                data-testid="live-caption"
              >
                {caption || (state === "idle" ? `Hi${firstName ? ` ${firstName}` : ""} — press Start and ask me anything. You can interrupt me any time.` : "")}
              </p>
              {actionCards}
              {error && (
                <div className="pointer-events-auto max-w-md text-center text-[13px] text-amber-100 bg-amber-500/10 border border-amber-400/30 rounded-2xl px-4 py-2" role="alert" data-testid="live-error">
                  {error}
                  {state === "error" && onClassicVoice && (
                    <button type="button" onClick={onClassicVoice} className="block mx-auto mt-1 underline text-amber-50">
                      Use the classic voice mode instead
                    </button>
                  )}
                </div>
              )}
              {endNote && !active && <div className="text-[13px] text-white/60">{endNote}</div>}
            </div>
          </main>

          {/* call controls */}
          <div className="relative z-10 flex flex-col items-center gap-2.5 px-3 pb-[max(1.1rem,env(safe-area-inset-bottom))] pt-3">
            {!active && (
              <div className="flex flex-wrap items-center justify-center gap-2">
                {genderSeg}
                <span className="md:hidden">{langSeg}</span>
              </div>
            )}
            <div className="flex items-center gap-3 sm:gap-4">
              {active ? (
                <>
                  <button type="button" onClick={toggleMute} aria-label={muted ? "Unmute microphone" : "Mute microphone"} aria-pressed={muted} className="relative lv-round-btn" data-testid="live-mute">
                    {!muted && <span ref={micRingRef} className="absolute inset-0 rounded-full lv-mic-ring" />}
                    <Icon d={muted ? I.micOff : I.mic} className="w-6 h-6 relative" />
                  </button>
                  <button type="button" onClick={() => setPanel(panel === "transcript" ? null : "transcript")} aria-label="Captions and transcript" aria-pressed={panel === "transcript"} className="lv-round-btn hidden sm:grid">
                    <Icon d={I.list} className="w-6 h-6" />
                  </button>
                  <Waveform source={waveSource} />
                  {talking && (
                    <button type="button" onClick={() => convRef.current?.interrupt()} className="lv-round-btn" aria-label="Interrupt" title="Interrupt (or just start talking)" data-testid="live-interrupt">
                      <Icon d={I.hand} className="w-6 h-6" />
                    </button>
                  )}
                  <button type="button" onClick={end} className="lv-end-btn" data-testid="live-end" aria-label="Stop">
                    <Icon d={I.stop} className="w-5 h-5" />
                    <span>Stop</span>
                  </button>
                </>
              ) : (
                <button type="button" onClick={() => void start(continueFrom.current || undefined)} className="lv-start-btn" data-testid="live-start">
                  <Icon d={I.mic} className="w-5 h-5" />
                  <span>{state === "ended" || state === "error" ? "Start again" : "Start"}</span>
                </button>
              )}
              <div className="hidden sm:flex items-center gap-2 pl-2">
                <Icon d={I.vol} className="w-4 h-4 text-white/60" />
                <input type="range" min={0} max={1} step={0.05} value={volume} onChange={(e) => setVolume(Number(e.target.value))} aria-label="Volume" className="lv-range w-24" />
              </div>
            </div>
          </div>

          {/* side panel / bottom sheet */}
          {panel && (
            <aside className="absolute z-20 inset-x-0 bottom-0 h-[62%] sm:h-auto sm:inset-x-auto sm:right-4 sm:top-20 sm:bottom-28 sm:w-[380px] rounded-t-3xl sm:rounded-3xl lv-glass flex flex-col overflow-hidden" data-testid={`live-panel-${panel}`}>
              <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
                <h2 className="text-sm font-semibold text-white">{panel === "transcript" ? "Live transcript" : panel === "history" ? (viewing ? new Date(viewing.startedAt).toLocaleString() : "Past conversations") : "Voice settings"}</h2>
                <div className="flex items-center gap-1">
                  {panel === "transcript" && turns.length > 0 && (
                    <button type="button" onClick={clearConversation} className="text-[12px] text-white/60 hover:text-white px-2 py-1 rounded-lg hover:bg-white/10" data-testid="live-clear">
                      Clear
                    </button>
                  )}
                  {panel === "history" && viewing && (
                    <button type="button" onClick={() => setViewing(null)} className="text-[12px] text-white/60 hover:text-white px-2 py-1 rounded-lg hover:bg-white/10">
                      Back
                    </button>
                  )}
                  <button type="button" onClick={() => setPanel(null)} aria-label="Close panel" className="lv-icon-btn !w-8 !h-8">
                    <Icon d={I.x} className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {panel === "settings" ? (
                <div className="p-4 space-y-5 text-sm text-white/85 overflow-y-auto">
                  <div>
                    <span className="block mb-1.5 text-white/60 text-[12px]">Assistant</span>
                    {genderSeg}
                  </div>
                  <div>
                    <span className="block mb-1.5 text-white/60 text-[12px]">Language{active ? " (switches now, keeps the conversation)" : ""}</span>
                    {langSeg}
                  </div>
                  <label className="block">
                    <span className="block mb-1.5 text-white/60 text-[12px]">Voice{active ? " (switches instantly, keeps the conversation)" : ""}</span>
                    {voiceOptions}
                  </label>
                  <label className="block">
                    <span className="block mb-1.5 text-white/60 text-[12px]">Volume — {Math.round(volume * 100)}%</span>
                    <input type="range" min={0} max={1} step={0.05} value={volume} onChange={(e) => setVolume(Number(e.target.value))} className="lv-range w-full" aria-label="Volume level" />
                  </label>
                  <fieldset>
                    <legend className="mb-1.5 text-white/60 text-[12px]">Background noise / interrupting</legend>
                    <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Interruption sensitivity">
                      {[
                        { v: 0.25, l: "Harder" },
                        { v: 0.6, l: "Normal" },
                        { v: 0.9, l: "Easier" },
                      ].map((o) => (
                        <button key={o.l} type="button" role="radio" aria-checked={Math.abs(sensitivity - o.v) < 0.05} onClick={() => setSensitivity(o.v)} className={`px-2 py-2 rounded-xl text-[12px] border ${Math.abs(sensitivity - o.v) < 0.05 ? "bg-white/15 border-white/40 text-white" : "border-white/10 text-white/70 hover:bg-white/5"}`}>
                          {o.l}
                        </button>
                      ))}
                    </div>
                    <p className="mt-1.5 text-[11px] text-white/45">“Harder” ignores more background noise (noisy room, speakers); “Easier” suits a quiet room or headphones.</p>
                  </fieldset>
                  <div className="text-[11.5px] text-white/65 leading-relaxed rounded-xl bg-white/5 p-3 space-y-2" data-testid="live-desktop-note">
                    <div className="text-white/80 font-medium text-[12px]">This computer</div>
                    {desktop.enabled ? (
                      <p data-testid="live-desktop-on">
                        Connected{desktop.via === "helper" ? " through Nova Desktop Helper" : ""}. Nova can open apps, folders, files and websites, and create and run code in {desktop.workspace}. Shell commands always ask you first.
                      </p>
                    ) : (
                      <>
                        <p>
                          To let Nova open apps, files and folders and run code on this computer, run <code className="px-1 rounded bg-black/40">npm run nova-helper</code> in the project folder{desktop.helperFound ? " — it's running; enter its pairing code:" : ", then enter the pairing code it shows:"}
                        </p>
                        <div className="flex gap-2">
                          <input value={helperCode} onChange={(e) => setHelperCode(e.target.value.toUpperCase())} placeholder="XXXX-XXXX-XXXX" className="lv-input flex-1 !py-1.5 !text-[14px] tracking-wider" aria-label="Pairing code" data-testid="live-helper-code" />
                          <button
                            type="button"
                            className="px-3 rounded-xl bg-white text-black text-[12px] font-semibold"
                            data-testid="live-helper-connect"
                            onClick={async () => {
                              setHelperMsg("Connecting…");
                              const ok = await probeDesktop(helperCode.trim());
                              setHelperMsg(ok ? "Connected." : "Couldn't connect — is the helper running, and is the code right?");
                            }}
                          >
                            Connect
                          </button>
                        </div>
                        {helperMsg && <p className="text-white/55">{helperMsg}</p>}
                        <p className="text-white/45">If Chrome asks to let this site “access other apps and services on this device”, choose Allow — that is how it reaches the helper.</p>
                      </>
                    )}
                  </div>
                  <div className="text-[11px] text-white/45 leading-relaxed">
                    {model ? `Real-time model: ${model}. ` : ""}Your voice goes straight to the speech model over an encrypted connection using a single-use key; nothing is recorded. Transcripts of past conversations stay in this browser.
                  </div>
                </div>
              ) : panel === "history" && !viewing ? (
                <div className="flex-1 overflow-y-auto p-2" data-testid="live-history-list">
                  {history.length === 0 && <p className="p-4 text-[13px] text-white/50">No past conversations yet.</p>}
                  {history.map((h) => (
                    <div key={h.id} className="group flex items-center gap-2 rounded-2xl px-3 py-2.5 hover:bg-white/5">
                      <button type="button" onClick={() => setViewing(h)} className="flex-1 min-w-0 text-left">
                        <div className="text-[12px] text-white/50">
                          {new Date(h.startedAt).toLocaleString()} · {fmt(h.durationMs)}
                        </div>
                        <div className="text-[13px] text-white/85 truncate">{h.turns.find((t) => t.role === "user")?.text || h.turns[0]?.text || "…"}</div>
                      </button>
                      <button
                        type="button"
                        aria-label="Delete conversation"
                        onClick={() =>
                          setHistory((list) => {
                            const next = list.filter((x) => x.id !== h.id);
                            saveHistory(histKey, next);
                            return next;
                          })
                        }
                        className="opacity-60 sm:opacity-0 group-hover:opacity-100 lv-icon-btn !w-8 !h-8"
                      >
                        <Icon d={I.trash} className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <>
                  <div ref={listRef} className="flex-1 overflow-y-auto px-4 py-3 space-y-3" data-testid="live-transcript">
                    {(panel === "history" && viewing ? viewing.turns : turns).length === 0 && <p className="text-[13px] text-white/50">The conversation will appear here as you talk.</p>}
                    {(panel === "history" && viewing ? viewing.turns : turns).map((t) => (
                      <div key={t.id} className={t.role === "user" ? "flex justify-end" : ""}>
                        <div className={`max-w-[88%] rounded-2xl px-3 py-2 text-[13.5px] leading-relaxed ${t.role === "user" ? "bg-white/[0.12] text-white rounded-br-md" : "bg-white/[0.06] text-white/90 rounded-bl-md"}`} data-role={t.role}>
                          {t.text || "…"}
                          {t.interrupted && <span className="ml-1 text-[11px] text-pink-200/70">(interrupted)</span>}
                        </div>
                      </div>
                    ))}
                  </div>
                  {panel === "history" && viewing && (
                    <div className="p-3 border-t border-white/10">
                      <button
                        type="button"
                        onClick={() => {
                          continueFrom.current = viewing.turns;
                          setPanel(null);
                          void start(viewing.turns).finally(() => (continueFrom.current = null));
                        }}
                        className="w-full lv-start-btn justify-center"
                      >
                        Continue this conversation
                      </button>
                    </div>
                  )}
                </>
              )}
            </aside>
          )}
        </>
      )}
    </div>
  );
}
