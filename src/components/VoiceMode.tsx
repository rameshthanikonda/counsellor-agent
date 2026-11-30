"use client";

/**
 * Voice mode: a hands-free, English-only conversation with the counsellor, built on the browser's own
 * speech engines (SpeechRecognition to listen, speechSynthesis to talk), so listening and speaking cost
 * no API calls. Website commands ("new chat", "open journey", "switch to light mode") are recognised
 * locally; only real questions go to the counsellor, one request per question.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, MicOff, X, Hand, RotateCcw, Maximize2 } from "lucide-react";
import {
  parseVoiceCommand,
  speechPieces,
  toSpokenReply,
  VOICE_EXAMPLES,
  VOICE_HELP,
  type VoiceCommand,
} from "@/lib/voice-commands";
import { getBestHumanFemaleVoices } from "@/lib/voice-reader";

type Phase = "starting" | "listening" | "thinking" | "speaking" | "paused" | "error" | "unsupported";

interface RecResult {
  isFinal: boolean;
  0: { transcript: string };
}
interface RecEvent {
  resultIndex: number;
  results: ArrayLike<RecResult>;
}
interface Rec {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onresult: ((e: RecEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecCtor = new () => Rec;

const SILENCE_PAUSE_MS = 120_000; // stop listening after 2 minutes of silence (saves battery and the mic)
const LANG = "en-IN"; // English (India): English only, tuned for the learners' accent

const STATUS: Record<Phase, string> = {
  starting: "Starting…",
  listening: "Listening",
  thinking: "Thinking",
  speaking: "Speaking",
  paused: "Paused",
  error: "Voice stopped",
  unsupported: "Voice not available",
};

function recognitionCtor(): RecCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecCtor; webkitSpeechRecognition?: RecCtor };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export default function VoiceMode({
  onClose,
  onAsk,
  onCommand,
  rate = 1,
  firstName,
}: {
  onClose: () => void;
  /** Sends a question to the counsellor; resolves with the answer text (null if there was none). */
  onAsk: (text: string) => Promise<string | null>;
  /** Runs a website command; returns a short spoken confirmation. */
  onCommand: (cmd: VoiceCommand) => string;
  rate?: number;
  firstName?: string;
}) {
  const [phase, setPhase] = useState<Phase>("starting");
  const [heard, setHeard] = useState("");
  const [reply, setReply] = useState("");
  const [problem, setProblem] = useState("");
  const [turns, setTurns] = useState(0);
  /** Compact = a floating pill, so the page a command opened (or the answer in the chat) stays visible. */
  const [compact, setCompact] = useState(false);
  const compactRef = useRef(false);
  useEffect(() => {
    compactRef.current = compact;
  }, [compact]);

  const phaseRef = useRef<Phase>("starting");
  const recRef = useRef<Rec | null>(null);
  const runRef = useRef(0); // bumps on every interrupt so stale callbacks do nothing
  const lastSpeechAt = useRef(0); // set when voice mode starts
  const lastReply = useRef("");
  const closedRef = useRef(false);
  const orbRef = useRef<HTMLDivElement>(null);
  const levelRef = useRef(0);
  const audio = useRef<{ ctx?: AudioContext; analyser?: AnalyserNode; stream?: MediaStream; raf?: number }>({});
  const listenRef = useRef<() => void>(() => {});

  const go = useCallback((p: Phase) => {
    phaseRef.current = p;
    setPhase(p);
  }, []);

  /* ---------- orb animation: real mic level while listening, a speech-like wave while speaking ---------- */
  useEffect(() => {
    const data = new Uint8Array(256);
    let t = 0;
    const frame = () => {
      t += 1;
      let target = 0;
      const p = phaseRef.current;
      const an = audio.current.analyser;
      if (p === "listening" && an) {
        an.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        target = Math.min(1, Math.sqrt(sum / data.length) * 6);
      } else if (p === "speaking") {
        target = 0.35 + 0.25 * Math.sin(t / 4.2) * Math.sin(t / 9.7) + 0.15 * Math.sin(t / 2.3);
      } else if (p === "thinking") {
        target = 0.12 + 0.08 * Math.sin(t / 10);
      }
      levelRef.current += (Math.max(0, target) - levelRef.current) * 0.25;
      const el = orbRef.current;
      if (el) el.style.setProperty("--vm-level", levelRef.current.toFixed(3));
      audio.current.raf = requestAnimationFrame(frame);
    };
    audio.current.raf = requestAnimationFrame(frame);
    const a = audio.current;
    return () => {
      if (a.raf) cancelAnimationFrame(a.raf);
    };
  }, []);

  /* ---------- speaking (browser voice, no API) ---------- */
  const speak = useCallback(
    (text: string) =>
      new Promise<void>((resolve) => {
        const run = runRef.current;
        const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
        const pieces = speechPieces(text);
        if (!synth || pieces.length === 0) return resolve();
        try {
          synth.cancel();
        } catch {
          // ignore
        }
        go("speaking");
        const voice = getBestHumanFemaleVoices()[0];
        let i = 0;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const next = () => {
          if (timer) clearTimeout(timer);
          if (run !== runRef.current || closedRef.current) return resolve();
          if (i >= pieces.length) return resolve();
          const piece = pieces[i++];
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            next();
          };
          try {
            const u = new SpeechSynthesisUtterance(piece);
            if (voice) u.voice = voice;
            u.lang = voice?.lang || "en-IN";
            u.rate = Math.min(1.4, Math.max(0.8, rate));
            u.onend = finish;
            u.onerror = finish;
            synth.speak(u);
          } catch {
            finish();
            return;
          }
          // Safety net: some browsers never fire onend; never let the conversation hang.
          timer = setTimeout(finish, 2500 + (piece.length * 85) / Math.max(0.8, rate));
        };
        next();
      }),
    [go, rate]
  );

  const stopSpeaking = () => {
    try {
      window.speechSynthesis?.cancel();
    } catch {
      // ignore
    }
  };

  const stopRecognition = () => {
    const r = recRef.current;
    recRef.current = null;
    if (!r) return;
    r.onresult = null;
    r.onerror = null;
    r.onend = null;
    try {
      r.abort();
    } catch {
      // ignore
    }
  };

  /* ---------- one spoken turn ---------- */
  const handleUtterance = useCallback(
    async (text: string) => {
      const run = runRef.current;
      setHeard(text);
      const cmd = parseVoiceCommand(text);
      let say = "";
      if (cmd?.type === "stop") say = "Okay.";
      else if (cmd?.type === "repeat") say = lastReply.current || "There's nothing to repeat yet.";
      else if (cmd?.type === "help") say = VOICE_HELP;
      else if (cmd?.type === "exit") {
        await speak("Goodbye. Talk soon.");
        if (run === runRef.current) onClose();
        return;
      } else if (cmd) {
        say = onCommand(cmd);
        setCompact(true);
      }
      else {
        go("thinking");
        setReply("");
        let answer: string | null = null;
        try {
          answer = await onAsk(text);
        } catch {
          answer = null;
        }
        if (run !== runRef.current || closedRef.current) return;
        if (!answer) say = "Sorry, I couldn't get an answer just now. Please ask again.";
        else {
          const spoken = toSpokenReply(answer);
          say = spoken.text + (spoken.truncated ? " The full answer is on your screen." : "");
        }
        lastReply.current = say;
        setTurns((n) => n + 1);
        if (answer) setCompact(true);
      }
      setReply(say);
      if (cmd?.type === "help") lastReply.current = say;
      await speak(say);
      lastSpeechAt.current = Date.now(); // silence is counted from the end of our reply
      if (run === runRef.current && !closedRef.current) listenRef.current();
    },
    [go, onAsk, onClose, onCommand, speak]
  );

  /* ---------- listening (browser speech recognition, no API) ---------- */
  const listen = useCallback(() => {
    if (closedRef.current) return;
    const Ctor = recognitionCtor();
    if (!Ctor) return go("unsupported");
    stopRecognition();
    if (Date.now() - lastSpeechAt.current > SILENCE_PAUSE_MS) {
      setProblem("");
      return go("paused");
    }
    const run = runRef.current;
    const rec = new Ctor();
    rec.lang = LANG;
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    let finalText = "";
    let failed = false;
    rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript;
        else interim += r[0].transcript;
      }
      lastSpeechAt.current = Date.now();
      setHeard((finalText + " " + interim).trim());
    };
    rec.onerror = (e) => {
      if (e.error === "no-speech" || e.error === "aborted") return; // normal: restart on end
      failed = true;
      const msg =
        e.error === "not-allowed" || e.error === "service-not-allowed"
          ? "Microphone access is blocked. Allow the microphone in your browser's address bar, then press Try again."
          : e.error === "audio-capture"
            ? "No microphone was found. Connect one, then press Try again."
            : e.error === "network"
              ? "Speech recognition needs an internet connection. Check your connection, then press Try again."
              : "The microphone stopped unexpectedly. Press Try again.";
      setProblem(msg);
      go("error");
    };
    rec.onend = () => {
      if (recRef.current === rec) recRef.current = null;
      if (failed || run !== runRef.current || closedRef.current || phaseRef.current !== "listening") return;
      const said = finalText.trim();
      if (said.length >= 2) void handleUtterance(said);
      else setTimeout(() => run === runRef.current && phaseRef.current === "listening" && listenRef.current(), 150);
    };
    try {
      recRef.current = rec;
      go("listening");
      rec.start();
    } catch {
      setProblem("The microphone could not start. Press Try again.");
      go("error");
    }
  }, [go, handleUtterance]);

  useEffect(() => {
    listenRef.current = listen;
  }, [listen]);

  /* ---------- start / stop ---------- */
  useEffect(() => {
    closedRef.current = false;
    const a = audio.current;
    const start = async () => {
      if (!recognitionCtor()) return go("unsupported");
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        if (closedRef.current) return stream.getTracks().forEach((t) => t.stop());
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (Ctx) {
          const ctx = new Ctx();
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 512;
          ctx.createMediaStreamSource(stream).connect(analyser);
          a.ctx = ctx;
          a.analyser = analyser;
        }
        a.stream = stream;
      } catch (err) {
        const name = (err as { name?: string })?.name;
        if (name === "NotAllowedError" || name === "SecurityError") {
          setProblem("Microphone access is blocked. Allow the microphone in your browser's address bar, then press Try again.");
          return go("error");
        }
        if (name === "NotFoundError") {
          setProblem("No microphone was found. Connect one, then press Try again.");
          return go("error");
        }
        // Level meter unavailable: voice still works, the orb just breathes.
      }
      lastSpeechAt.current = Date.now();
      const hello = `Hi${firstName ? ` ${firstName}` : ""}, I'm listening. Ask me anything about your career, or say a command like open journey.`;
      setReply(hello);
      await speak(hello);
      listenRef.current();
    };
    void start();
    return () => {
      closedRef.current = true;
      // eslint-disable-next-line react-hooks/exhaustive-deps -- a counter, not a DOM ref: bumping it cancels pending callbacks
      runRef.current++;
      stopRecognition();
      stopSpeaking();
      a.stream?.getTracks().forEach((t) => t.stop());
      void a.ctx?.close().catch(() => {});
      a.stream = undefined;
      a.analyser = undefined;
      a.ctx = undefined;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Tap the orb: stop talking / stop waiting and listen; or resume after a pause. */
  const interrupt = () => {
    runRef.current++;
    stopSpeaking();
    stopRecognition();
    lastSpeechAt.current = Date.now();
    setProblem("");
    listenRef.current();
  };

  const toggleMute = () => {
    if (phaseRef.current === "paused" || phaseRef.current === "error") return interrupt();
    runRef.current++;
    stopSpeaking();
    stopRecognition();
    go("paused");
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (compactRef.current) return; // the page underneath owns the keyboard
      if (e.key === "Escape") onClose();
      if (e.key === " " && e.target === document.body) {
        e.preventDefault();
        interrupt();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onClose]);

  const canTap = phase === "speaking" || phase === "thinking" || phase === "paused";
  const hint =
    phase === "listening"
      ? "Speak now. Pause when you're done."
      : phase === "speaking"
        ? "Tap the orb to interrupt"
        : phase === "thinking"
          ? "Tap the orb to stop waiting. The answer will still appear in the chat."
          : phase === "paused"
            ? "Tap the orb or the mic to continue"
            : "";

  const orb = (
    <div ref={orbRef} className="vm-orb absolute inset-0" style={{ ["--vm-level" as string]: 0 }}>
      <span className="vm-ripple" />
      <span className="vm-ripple vm-ripple-2" />
      <span className="vm-core" />
      <span className="vm-sheen" />
    </div>
  );

  if (compact) {
    const line = phase === "error" || phase === "unsupported" ? problem || STATUS[phase] : phase === "listening" ? heard || "Listening…" : reply || heard;
    return (
      <div
        role="region"
        aria-label="Voice mode"
        data-voice-phase={phase}
        data-voice-compact="true"
        className="fixed left-1/2 -translate-x-1/2 bottom-[10.5rem] sm:bottom-40 z-[70] w-[min(92vw,460px)] rounded-full border border-zinc-800 bg-zinc-900/95 backdrop-blur-xl shadow-[0_12px_40px_rgba(0,0,0,0.45)] pl-2 pr-1.5 py-1.5 flex items-center gap-3 text-zinc-100 animate-[fadeUp_.2s_ease-out]"
      >
        <button
          type="button"
          onClick={canTap ? interrupt : () => setCompact(false)}
          aria-label={canTap ? (phase === "paused" ? "Resume listening" : "Interrupt and listen") : "Expand voice mode"}
          className="vm-orb-wrap relative w-10 h-10 shrink-0 rounded-full cursor-pointer"
          data-phase={phase}
        >
          {orb}
        </button>
        <div className="flex-1 min-w-0" aria-live="polite">
          <div className="text-xs font-medium text-zinc-200 flex items-center gap-1.5" data-testid="voice-status">
            {phase === "listening" && <span className="vm-dot" />}
            {STATUS[phase]}
          </div>
          <div className="text-xs text-zinc-400 truncate" data-testid="voice-line">{line}</div>
        </div>
        {phase === "error" ? (
          <button type="button" onClick={interrupt} aria-label="Try again" title="Try again" className="w-9 h-9 rounded-full bg-zinc-800 hover:bg-zinc-700 flex items-center justify-center cursor-pointer">
            <RotateCcw className="w-4 h-4" />
          </button>
        ) : phase !== "unsupported" ? (
          <button
            type="button"
            onClick={toggleMute}
            aria-label={phase === "paused" ? "Unmute microphone" : "Mute microphone"}
            title={phase === "paused" ? "Unmute" : "Mute"}
            className={`w-9 h-9 rounded-full flex items-center justify-center cursor-pointer transition ${phase === "paused" ? "bg-zinc-100 text-zinc-950" : "bg-zinc-800 hover:bg-zinc-700"}`}
          >
            {phase === "paused" ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>
        ) : null}
        <button type="button" onClick={() => setCompact(false)} aria-label="Expand voice mode" title="Expand" className="w-9 h-9 rounded-full bg-zinc-800 hover:bg-zinc-700 flex items-center justify-center cursor-pointer">
          <Maximize2 className="w-4 h-4" />
        </button>
        <button type="button" onClick={onClose} aria-label="End voice mode" title="End" className="w-9 h-9 rounded-full bg-red-500 text-white hover:bg-red-600 flex items-center justify-center cursor-pointer">
          <X className="w-4 h-4" />
        </button>
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Voice mode"
      data-voice-phase={phase}
      className="fixed inset-0 z-[70] flex flex-col bg-zinc-950/95 backdrop-blur-xl text-zinc-100 animate-[fadeUp_.25s_ease-out]"
    >
      <div className="flex items-center justify-between px-4 sm:px-6 h-14 shrink-0">
        <div className="flex items-center gap-2 text-sm">
          <span className="font-medium">Voice mode</span>
          <span className="rounded-full border border-zinc-800 px-2 py-0.5 text-[11px] text-zinc-400">English</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close voice mode"
          className="w-9 h-9 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="flex-1 flex flex-col items-center justify-center px-4 gap-8 min-h-0">
        <button
          type="button"
          onClick={canTap ? interrupt : undefined}
          aria-label={canTap ? (phase === "paused" ? "Resume listening" : "Interrupt and listen") : STATUS[phase]}
          className={`vm-orb-wrap relative w-52 h-52 sm:w-60 sm:h-60 rounded-full ${canTap ? "cursor-pointer" : "cursor-default"} focus-visible:outline-none`}
          data-phase={phase}
        >
          {orb}
        </button>

        <div className="flex flex-col items-center gap-2 min-h-[24px]" aria-live="polite">
          <div className="flex items-center gap-2 text-sm font-medium text-zinc-200" data-testid="voice-status">
            {phase === "listening" && <span className="vm-dot" />}
            {STATUS[phase]}
            {phase === "thinking" && (
              <span className="vm-dots" aria-hidden>
                <i />
                <i />
                <i />
              </span>
            )}
          </div>
          {hint && <div className="text-xs text-zinc-500 text-center">{hint}</div>}
        </div>

        <div className="w-full max-w-xl text-center space-y-3 min-h-[96px]">
          {heard && (
            <p className="text-sm text-zinc-400 line-clamp-2" data-testid="voice-heard">
              <span className="text-zinc-500">You: </span>
              {heard}
            </p>
          )}
          {reply && phase !== "error" && (
            <p className="text-[15px] leading-relaxed text-zinc-100 line-clamp-4" data-testid="voice-reply">
              {reply}
            </p>
          )}
          {(phase === "error" || phase === "unsupported") && (
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 px-4 py-3 text-sm text-zinc-300" role="alert" data-testid="voice-problem">
              {phase === "unsupported"
                ? "Voice mode needs a browser with built-in speech recognition: Google Chrome, Microsoft Edge or Safari. You can keep typing in the chat."
                : problem}
            </div>
          )}
          {turns === 0 && (phase === "listening" || phase === "starting") && (
            <div className="flex flex-wrap justify-center gap-2 pt-2">
              {VOICE_EXAMPLES.map((x) => (
                <span key={x} className="rounded-full border border-zinc-800 px-3 py-1 text-xs text-zinc-400">
                  “{x}”
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="shrink-0 pb-8 pt-4 flex items-center justify-center gap-5">
        {phase === "error" ? (
          <button
            type="button"
            onClick={interrupt}
            className="h-12 px-5 rounded-full bg-zinc-800 text-zinc-100 hover:bg-zinc-700 flex items-center gap-2 text-sm transition cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" /> Try again
          </button>
        ) : phase !== "unsupported" ? (
          <button
            type="button"
            onClick={toggleMute}
            aria-label={phase === "paused" ? "Unmute microphone" : "Mute microphone"}
            title={phase === "paused" ? "Unmute" : "Mute"}
            className={`w-14 h-14 rounded-full flex items-center justify-center transition cursor-pointer ${
              phase === "paused" ? "bg-zinc-100 text-zinc-950" : "bg-zinc-800 text-zinc-100 hover:bg-zinc-700"
            }`}
          >
            {phase === "paused" ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
          </button>
        ) : null}
        {(phase === "speaking" || phase === "thinking") && (
          <button
            type="button"
            onClick={interrupt}
            aria-label="Interrupt"
            title="Interrupt"
            className="w-14 h-14 rounded-full bg-zinc-800 text-zinc-100 hover:bg-zinc-700 flex items-center justify-center transition cursor-pointer"
          >
            <Hand className="w-5 h-5" />
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label="End voice mode"
          title="End"
          className="w-14 h-14 rounded-full bg-red-500 text-white hover:bg-red-600 flex items-center justify-center transition cursor-pointer"
        >
          <X className="w-6 h-6" />
        </button>
      </div>
    </div>
  );
}
