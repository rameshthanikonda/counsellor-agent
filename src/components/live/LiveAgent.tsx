"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { LiveConversation, LiveState, ConnState } from "@/lib/live/session";
import { LipSync, SILENT } from "@/lib/live/lipsync";
import { DEFAULT_LIVE_VOICE, LIVE_VOICES, LiveTurn, LiveVoiceId, isLiveVoice } from "@/lib/live-voices";
import type { AvatarDrive } from "./Avatar3D";
import type { ScreenSnapshot } from "@/lib/screen-context";
import type { UiAction } from "@/lib/types";

const Avatar3D = dynamic(() => import("./Avatar3D"), { ssr: false, loading: () => <div className="absolute inset-0" /> });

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
  min: "M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7",
  max: "M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7",
  x: "M18 6L6 18M6 6l12 12",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  clock: "M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z",
  gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  vol: "M11 5L6 9H2v6h4l5 4V5zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14",
  trash: "M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6",
  play: "M5 3l14 9-14 9V3z",
};

export default function LiveAgent(props: LiveAgentProps) {
  const { userKey, firstName, onClose, getSessionState, getScreenName, getScreen, onUiActions, memoryEnabled, onClassicVoice } = props;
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
      });
    } catch {
      // defaults
    }
  }, [histKey, prefKey]);
  useEffect(() => {
    try {
      localStorage.setItem(prefKey, JSON.stringify({ voice, volume, sensitivity }));
    } catch {
      // ignore
    }
  }, [prefKey, voice, volume, sensitivity]);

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
          runTool,
          startContext: () => ({ sessionState: getSessionState(), screen: getScreenName() || undefined, memoryEnabled }),
          onEnded: (reason) => {
            const c = convRef.current;
            if (c) persist(c.turns, c.durationMs);
            if (reason !== "ended" && reason !== "restart" && reason !== "goodbye" && reason !== "closed") setEndNote(reason);
          },
        },
        { voice, history: initial }
      );
      conv.setSensitivity(sensitivity);
      convRef.current = conv;
      setMuted(false);
      await conv.start();
      conv.setVolume(volume);
    },
    [getScreenName, getSessionState, memoryEnabled, persist, runTool, sensitivity, voice, volume]
  );

  const end = useCallback(() => {
    convRef.current?.end("ended");
  }, []);

  const close = useCallback(() => {
    convRef.current?.end("closed");
    onClose();
  }, [onClose]);

  // always release the microphone and socket when this unmounts (logout, navigation)
  useEffect(
    () => () => {
      const c = convRef.current;
      if (c && c.state !== "ended") c.end("closed");
    },
    []
  );

  // live duration
  const active = !["idle", "ended", "error"].includes(state);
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

  const label = state === "listening" && userSpeaking ? "Hearing you…" : muted && active ? "Microphone muted" : STATE_LABEL[state];
  const dot =
    conn === "connected" ? "bg-emerald-400" : conn === "offline" ? "bg-zinc-500" : "bg-amber-400 animate-pulse";
  const connText = conn === "connected" ? "Connected" : conn === "connecting" ? "Connecting" : conn === "reconnecting" ? "Reconnecting" : "Offline";

  const voiceOptions = (
    <select
      aria-label="Voice"
      value={voice}
      onChange={(e) => isLiveVoice(e.target.value) && setVoice(e.target.value)}
      className="lv-input w-full"
    >
      {LIVE_VOICES.map((v) => (
        <option key={v.id} value={v.id}>
          {v.label} — {v.tone}
        </option>
      ))}
    </select>
  );

  /* ---------------------------- minimised card ---------------------------- */
  const rootClass = minimized
    ? "fixed z-[75] bottom-24 sm:bottom-6 left-1/2 -translate-x-1/2 sm:left-auto sm:translate-x-0 sm:right-6 w-[min(94vw,360px)] rounded-3xl lv-glass lv-mini-enter"
    : "fixed inset-0 z-[80] lv-stage flex flex-col";

  return (
    <div className={rootClass} role="dialog" aria-label="Live voice counsellor" data-testid="live-agent" data-state={state} data-minimized={minimized ? "1" : "0"}>
      {/* the avatar stays mounted in both layouts so the conversation and animation never restart */}
      <div className={minimized ? "absolute left-3 top-1/2 -translate-y-1/2 w-16 h-16 rounded-2xl overflow-hidden lv-mini-avatar" : "absolute inset-0"}>
        <Avatar3D drive={drive} compact={minimized} className="absolute inset-0" />
      </div>

      {minimized ? (
        <div className="relative flex items-center gap-2 pl-[5.25rem] pr-3 py-3 min-h-[5.5rem]">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] text-sky-200/80">
              <span className={`w-1.5 h-1.5 rounded-full ${dot}`} />
              <span data-testid="live-state-label">{label}</span>
              {active && <span className="ml-auto tabular-nums text-white/50">{fmt(elapsed)}</span>}
            </div>
            <p className="mt-0.5 text-[13px] leading-snug text-white/90 line-clamp-2" data-testid="live-mini-caption">
              {caption || (active ? "Ask me about anything on your screen." : "Tap to start talking.")}
            </p>
          </div>
          {active ? (
            <>
              <button type="button" onClick={toggleMute} aria-label={muted ? "Unmute microphone" : "Mute microphone"} className={`lv-icon-btn ${muted ? "lv-danger-soft" : ""}`}>
                <Icon d={muted ? I.micOff : I.mic} />
              </button>
              <button type="button" onClick={end} aria-label="End conversation" className="lv-icon-btn lv-danger">
                <Icon d={I.phone} className="w-5 h-5 rotate-[135deg]" />
              </button>
            </>
          ) : (
            <button type="button" onClick={() => void start()} aria-label="Start conversation" className="lv-icon-btn lv-primary">
              <Icon d={I.play} />
            </button>
          )}
          <button type="button" onClick={() => setMinimized(false)} aria-label="Expand voice" className="lv-icon-btn">
            <Icon d={I.max} />
          </button>
        </div>
      ) : (
        <>
          {/* top bar */}
          <header className="relative z-10 flex items-center gap-2 px-3 sm:px-6 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl lv-logo grid place-items-center text-[13px] font-semibold text-white">N</div>
              <div className="min-w-0">
                <div className="text-[15px] font-semibold text-white leading-tight">Nova</div>
                <div className="text-[11px] text-sky-200/70 leading-tight truncate">Live career counsellor · English</div>
              </div>
            </div>
            <div className="hidden sm:flex items-center gap-2 ml-4 px-2.5 py-1 rounded-full lv-chip text-[11px] text-white/80" data-testid="live-conn" title={model ? `Model: ${model}` : undefined}>
              <span className={`w-1.5 h-1.5 rounded-full ${dot}`} />
              {connText}
            </div>
            <div className="flex-1 text-center">
              {active && (
                <span className="tabular-nums text-sm text-white/80 px-3 py-1 rounded-full lv-chip" data-testid="live-timer">
                  {fmt(elapsed)}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => setPanel(panel === "transcript" ? null : "transcript")} aria-label="Transcript" aria-pressed={panel === "transcript"} className="lv-icon-btn">
                <Icon d={I.list} />
              </button>
              <button type="button" onClick={() => setPanel(panel === "history" ? null : "history")} aria-label="Conversation history" aria-pressed={panel === "history"} className="lv-icon-btn">
                <Icon d={I.clock} />
              </button>
              <button type="button" onClick={() => setPanel(panel === "settings" ? null : "settings")} aria-label="Voice settings" aria-pressed={panel === "settings"} className="lv-icon-btn">
                <Icon d={I.gear} />
              </button>
              <button type="button" onClick={() => setMinimized(true)} aria-label="Minimize voice" className="lv-icon-btn">
                <Icon d={I.min} />
              </button>
              <button type="button" onClick={close} aria-label="Close voice" className="lv-icon-btn">
                <Icon d={I.x} />
              </button>
            </div>
          </header>

          {/* stage: state + caption over the avatar */}
          <div className="relative z-10 flex-1 min-h-0 flex flex-col justify-end items-center px-4 pointer-events-none">
            <div className="mb-3 flex items-center gap-2 px-3 py-1.5 rounded-full lv-chip text-[13px] text-white/90" data-testid="live-state-label" aria-live="polite">
              <span className={`lv-state-dot lv-${state}`} />
              {label}
            </div>
            <p
              className={`lv-caption max-w-2xl text-center text-[15px] sm:text-lg leading-relaxed min-h-[3.5rem] line-clamp-3 ${captionRole === "user" ? "text-sky-200/90 italic" : "text-white/95"}`}
              data-testid="live-caption"
            >
              {caption || (state === "idle" ? `Hi${firstName ? ` ${firstName}` : ""} — press start and just talk. You can interrupt me any time.` : "")}
            </p>
            {error && (
              <div className="pointer-events-auto mt-2 max-w-md text-center text-[13px] text-amber-200 bg-amber-500/10 border border-amber-400/30 rounded-2xl px-4 py-2" role="alert" data-testid="live-error">
                {error}
                {state === "error" && onClassicVoice && (
                  <button type="button" onClick={onClassicVoice} className="block mx-auto mt-1 underline text-amber-100">
                    Use the classic voice mode instead
                  </button>
                )}
              </div>
            )}
            {endNote && !active && <div className="mt-2 text-[13px] text-white/60">{endNote}</div>}
          </div>

          {/* control dock */}
          <div className="relative z-10 flex justify-center px-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3">
            <div className="flex items-center gap-2 sm:gap-3 px-3 sm:px-4 py-2.5 rounded-[1.75rem] lv-glass">
              {active ? (
                <>
                  <button type="button" onClick={toggleMute} aria-label={muted ? "Unmute microphone" : "Mute microphone"} aria-pressed={muted} className={`relative lv-round-btn ${muted ? "lv-danger-soft" : ""}`} data-testid="live-mute">
                    {!muted && <span ref={micRingRef} className="absolute inset-0 rounded-full lv-mic-ring" />}
                    <Icon d={muted ? I.micOff : I.mic} className="w-6 h-6 relative" />
                  </button>
                  <button type="button" onClick={end} className="lv-end-btn" data-testid="live-end">
                    <Icon d={I.phone} className="w-5 h-5 rotate-[135deg]" />
                    <span>End</span>
                  </button>
                </>
              ) : (
                <button type="button" onClick={() => void start(continueFrom.current || undefined)} className="lv-start-btn" data-testid="live-start">
                  <Icon d={I.mic} className="w-5 h-5" />
                  <span>{state === "ended" || state === "error" ? "Start again" : "Start conversation"}</span>
                </button>
              )}
              <div className="hidden sm:flex items-center gap-2 pl-2 border-l border-white/10">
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
                  <label className="block">
                    <span className="block mb-1.5 text-white/60 text-[12px]">Voice{active ? " (switches instantly, keeps the conversation)" : ""}</span>
                    {voiceOptions}
                  </label>
                  <label className="block">
                    <span className="block mb-1.5 text-white/60 text-[12px]">Volume — {Math.round(volume * 100)}%</span>
                    <input type="range" min={0} max={1} step={0.05} value={volume} onChange={(e) => setVolume(Number(e.target.value))} className="lv-range w-full" aria-label="Volume level" />
                  </label>
                  <fieldset>
                    <legend className="mb-1.5 text-white/60 text-[12px]">Interrupting Nova</legend>
                    <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Interruption sensitivity">
                      {[
                        { v: 0.25, l: "Harder" },
                        { v: 0.6, l: "Normal" },
                        { v: 0.9, l: "Easier" },
                      ].map((o) => (
                        <button key={o.l} type="button" role="radio" aria-checked={Math.abs(sensitivity - o.v) < 0.05} onClick={() => setSensitivity(o.v)} className={`px-2 py-2 rounded-xl text-[12px] border ${Math.abs(sensitivity - o.v) < 0.05 ? "bg-sky-400/20 border-sky-300/50 text-white" : "border-white/10 text-white/70 hover:bg-white/5"}`}>
                          {o.l}
                        </button>
                      ))}
                    </div>
                    <p className="mt-1.5 text-[11px] text-white/45">Use “Harder” on speakers in a noisy room, “Easier” with headphones.</p>
                  </fieldset>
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
                        <div className={`max-w-[88%] rounded-2xl px-3 py-2 text-[13.5px] leading-relaxed ${t.role === "user" ? "bg-sky-400/15 text-sky-50 rounded-br-md" : "bg-white/[0.06] text-white/90 rounded-bl-md"}`} data-role={t.role}>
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
