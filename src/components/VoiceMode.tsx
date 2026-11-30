"use client";

/**
 * Voice mode: a hands-free conversation with the counsellor, like ChatGPT / Claude voice.
 *
 *  - Talk in English, Hindi or Telugu; answers come back spoken in the same language.
 *  - Interrupt any time by just talking (barge-in) — or tap the orb.
 *  - Drives the website: new chat, journey, settings, light/dark mode, previous chat, …
 *  - Takes the assessment by voice: reads each question, understands "four", "option B",
 *    "strongly agree", "तीन", "రెండు", and fills the card on screen.
 *  - "Search for …" / "open the … website and read it": the counsellor searches, reads the page and the
 *    site opens in a new tab.
 *
 * Listening, commands and the assessment run in the browser (no API calls). Each question is one chat
 * request; the natural voice uses the speech API and falls back to the device voice automatically.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, MicOff, X, Hand, RotateCcw, Maximize2, ExternalLink, Gauge, Sparkles } from "lucide-react";
import {
  isBargeIn,
  isNoiseUtterance,
  langInfo,
  parseAssessmentReply,
  parseVoiceCommand,
  phrase,
  speechPieces,
  toSpokenReply,
  VOICE_EXAMPLES,
  VOICE_LANGS,
  webPrompt,
  type VoiceCommand,
  type VoiceLang,
} from "@/lib/voice-commands";
import { activeAssessment, waitForAssessment, type AssessmentController } from "@/lib/assessment-bridge";
import { getBestHumanFemaleVoices } from "@/lib/voice-reader";
import type { OpenLink } from "@/lib/types";

type Phase = "starting" | "listening" | "thinking" | "speaking" | "paused" | "error" | "unsupported";
type Engine = "natural" | "device";

interface RecResult {
  isFinal: boolean;
  0: { transcript: string; confidence?: number };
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
  onspeechstart?: (() => void) | null;
  onspeechend?: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecCtor = new () => Rec;

export interface VoiceAnswer {
  text: string | null;
  links?: OpenLink[];
}

const SILENCE_PAUSE_MS = 120_000; // stop listening after 2 minutes of silence
const SPEEDS = [0.9, 1, 1.15, 1.3];
const STATUS: Record<Phase, string> = {
  starting: "Starting…",
  listening: "Listening",
  thinking: "Thinking",
  speaking: "Speaking",
  paused: "Paused",
  error: "Voice stopped",
  unsupported: "Voice not available",
};
const OPEN_INTENT = /\b(open|visit|website|site|portal|show me)\b|खोल|वेबसाइट|తెరువు|వెబ్‌సైట్|వెబ్సైట్|ఓపెన్/;

const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    // ignore
  }
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Record "now" in a ref (kept outside the component so it is never part of rendering). */
const stamp = (r: { current: number }) => {
  r.current = Date.now();
};

/**
 * Phones and tablets (Android, iPhone, iPad) give the microphone to one user at a time: if the page keeps its own
 * microphone stream open (for the level meter), speech recognition hears nothing. There we only ask permission.
 */
function isMobileDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1);
}

function recognitionCtor(): RecCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecCtor; webkitSpeechRecognition?: RecCtor };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

/** The most natural installed voice for a language (Google / Microsoft "Natural" voices first). */
function deviceVoice(lang: VoiceLang): SpeechSynthesisVoice | undefined {
  if (typeof window === "undefined" || !window.speechSynthesis) return undefined;
  if (lang === "en") return getBestHumanFemaleVoices()[0];
  const voices = window.speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().replace("_", "-").startsWith(lang));
  const score = (v: SpeechSynthesisVoice) => (/natural|neural|online/i.test(v.name) ? 3 : 0) + (/google/i.test(v.name) ? 2 : 0) + (/female|swara|shruti|kalpana|heera/i.test(v.name) ? 1 : 0);
  return voices.sort((a, b) => score(b) - score(a))[0];
}

export default function VoiceMode({
  onClose,
  onAsk,
  onCommand,
  onStartAssessment,
  onCancel,
  messageCount,
  waitForReply,
  firstName,
}: {
  onClose: () => void;
  /** Sends a question to the counsellor (in `lang`); resolves with the answer text and any links it opened. */
  onAsk: (text: string, lang: VoiceLang, onPartial?: (text: string) => void) => Promise<VoiceAnswer>;
  /** Stops the answer being generated (the learner talked over it). */
  onCancel?: () => void;
  /** Runs a website command; returns the short spoken confirmation in `lang`. */
  onCommand: (cmd: VoiceCommand, lang: VoiceLang) => string;
  /** Puts the assessment card on screen (no AI call). */
  onStartAssessment: () => void;
  messageCount: () => number;
  /** Waits for the counsellor's reply that follows message number `before` (e.g. after submitting the assessment). */
  waitForReply: (before: number) => Promise<string | null>;
  firstName?: string;
}) {
  const [phase, setPhase] = useState<Phase>("starting");
  const [heard, setHeard] = useState("");
  const [reply, setReply] = useState("");
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const [turns, setTurns] = useState<{ who: "you" | "ai"; text: string }[]>([]);
  const [compact, setCompact] = useState(false);
  const [lang, setLangState] = useState<VoiceLang>(() => {
    const v = read("cc_voice_lang");
    return v === "hi" || v === "te" ? v : "en";
  });
  const [engine, setEngineState] = useState<Engine>(() => (read("cc_voice_engine") === "device" ? "device" : "natural"));
  const [rate, setRateState] = useState(() => {
    const v = Number(read("cc_voice_rate"));
    return SPEEDS.includes(v) ? v : 1;
  });
  const [assessing, setAssessing] = useState(false);
  const [link, setLink] = useState<OpenLink | null>(null);

  const phaseRef = useRef<Phase>("starting");
  const langRef = useRef(lang);
  const engineRef = useRef(engine);
  const rateRef = useRef(rate);
  const compactRef = useRef(false);
  const recRef = useRef<Rec | null>(null);
  const runRef = useRef(0); // bumps on every interrupt so stale callbacks do nothing
  const lastSpeechAt = useRef(0);
  const lastReply = useRef("");
  const closedRef = useRef(false);
  const orbRef = useRef<HTMLDivElement>(null);
  const levelRef = useRef(0);
  const speechActive = useRef(false); // phones: the recogniser says when someone is talking (no level meter)
  const naturalDownUntil = useRef(0);
  const stopAudioRef = useRef<() => void>(() => {});
  const assess = useRef<{ active: boolean; ctl: AssessmentController | null; lastSection: string }>({ active: false, ctl: null, lastSection: "" });
  const audio = useRef<{ ctx?: AudioContext; analyser?: AnalyserNode; outAnalyser?: AnalyserNode; stream?: MediaStream; raf?: number }>({});
  const listenRef = useRef<() => void>(() => {});
  const bargeRef = useRef<(speaking: string, onBarge: () => void) => void>(() => {});
  const handleRef = useRef<(text: string) => void>(() => {});
  const askingRef = useRef(false);

  useEffect(() => {
    langRef.current = lang;
    engineRef.current = engine;
    rateRef.current = rate;
    compactRef.current = compact;
  }, [lang, engine, rate, compact]);

  const go = useCallback((p: Phase) => {
    phaseRef.current = p;
    setPhase(p);
  }, []);
  const addTurn = (who: "you" | "ai", text: string) => text && setTurns((t) => [...t.slice(-11), { who, text }]);

  /* ---------- earcons: tiny soft tones so you know when it's your turn ---------- */
  const chime = useCallback((kind: "listen" | "interrupt") => {
    const ctx = audio.current.ctx;
    if (!ctx || ctx.state !== "running") return;
    try {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      const t = ctx.currentTime;
      o.frequency.setValueAtTime(kind === "listen" ? 660 : 520, t);
      o.frequency.exponentialRampToValueAtTime(kind === "listen" ? 880 : 390, t + 0.12);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.05, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 0.2);
    } catch {
      // ignore
    }
  }, []);

  /* ---------- orb animation: mic level while listening, the real voice level while speaking ---------- */
  useEffect(() => {
    const data = new Uint8Array(256);
    let t = 0;
    const rms = (an: AnalyserNode) => {
      an.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) {
        const v = (data[i] - 128) / 128;
        sum += v * v;
      }
      return Math.sqrt(sum / data.length);
    };
    const frame = () => {
      t += 1;
      let target = 0;
      const p = phaseRef.current;
      const a = audio.current;
      if (p === "listening" && a.analyser) target = Math.min(1, rms(a.analyser) * 6);
      else if (p === "listening") target = speechActive.current ? 0.45 + 0.25 * Math.sin(t / 3.1) : 0.08 + 0.05 * Math.sin(t / 12);
      else if (p === "speaking") {
        const real = a.outAnalyser ? rms(a.outAnalyser) * 5 : 0;
        target = real > 0.02 ? Math.min(1, real) : 0.35 + 0.25 * Math.sin(t / 4.2) * Math.sin(t / 9.7) + 0.15 * Math.sin(t / 2.3);
      } else if (p === "thinking") target = 0.12 + 0.08 * Math.sin(t / 10);
      levelRef.current += (Math.max(0, target) - levelRef.current) * 0.25;
      orbRef.current?.style.setProperty("--vm-level", levelRef.current.toFixed(3));
      a.raf = requestAnimationFrame(frame);
    };
    audio.current.raf = requestAnimationFrame(frame);
    const a = audio.current;
    return () => {
      if (a.raf) cancelAnimationFrame(a.raf);
    };
  }, []);

  const lastAbortAt = useRef(0);
  const stopRecognition = () => {
    const r = recRef.current;
    recRef.current = null;
    if (!r) return;
    lastAbortAt.current = Date.now();
    r.onresult = null;
    r.onerror = null;
    r.onend = null;
    try {
      r.abort();
    } catch {
      // ignore
    }
  };

  /* ---------- barge-in: while we talk, keep listening; if it's the learner (not our echo), stop and listen ---------- */
  const startBargeListener = useCallback((speaking: string, onBarge: () => void) => {
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    let run = runRef.current;
    stopRecognition();
    const rec = new Ctor();
    rec.lang = langInfo(langRef.current).recognition;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    let barged = false;
    let from = 0;
    let lastText = "";
    let silence: ReturnType<typeof setTimeout> | undefined;
    const textFrom = (e: RecEvent, i0: number) => {
      let s = "";
      for (let i = i0; i < e.results.length; i++) s += e.results[i][0].transcript;
      return s.trim();
    };
    rec.onresult = (e) => {
      if (run !== runRef.current) return;
      if (!barged) {
        if (!isBargeIn(textFrom(e, e.resultIndex), speaking)) return;
        barged = true;
        from = e.resultIndex;
        onBarge();
        run = runRef.current; // onBarge may start a new turn
      }
      lastText = textFrom(e, from);
      lastSpeechAt.current = Date.now();
      setHeard(lastText);
      if (silence) clearTimeout(silence);
      silence = setTimeout(() => {
        try {
          rec.stop();
        } catch {
          // ignore
        }
      }, 1100);
    };
    rec.onerror = () => {
      // errors while we talk are harmless: the normal listener takes over after speaking
    };
    rec.onend = () => {
      if (silence) clearTimeout(silence);
      if (recRef.current === rec) recRef.current = null;
      if (closedRef.current || run !== runRef.current) return;
      if (barged) {
        const said = lastText.trim();
        if (said.length >= 1) handleRef.current(said);
        else listenRef.current();
      } else if (phaseRef.current === "speaking") {
        setTimeout(() => {
          if (run === runRef.current && phaseRef.current === "speaking" && !recRef.current) bargeRef.current(speaking, onBarge);
        }, 120);
      }
    };
    try {
      recRef.current = rec;
      rec.start();
    } catch {
      // barge-in unavailable: tap to interrupt still works
    }
  }, []);

  /* ---------- speaking: natural AI voice (with fallback) or the device voice ---------- */
  const speakDevice = useCallback((text: string, run: number) => {
    return new Promise<boolean>((resolve) => {
      const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
      const pieces = speechPieces(text);
      const voice = deviceVoice(langRef.current);
      if (!synth || !pieces.length || (!voice && langRef.current !== "en")) return resolve(false);
      try {
        synth.cancel();
      } catch {
        // ignore
      }
      let i = 0;
      let timer: ReturnType<typeof setTimeout> | undefined;
      stopAudioRef.current = () => {
        if (timer) clearTimeout(timer);
        try {
          synth.cancel();
        } catch {
          // ignore
        }
        resolve(true);
      };
      const next = () => {
        if (timer) clearTimeout(timer);
        if (run !== runRef.current || closedRef.current || i >= pieces.length) return resolve(true);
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
          u.lang = voice?.lang || langInfo(langRef.current).recognition;
          u.rate = rateRef.current;
          u.pitch = 1.05;
          u.onend = finish;
          u.onerror = finish;
          synth.speak(u);
        } catch {
          return finish();
        }
        // Safety net: some browsers never fire onend; never let the conversation hang.
        timer = setTimeout(finish, 2500 + (piece.length * 85) / rateRef.current);
      };
      next();
    });
  }, []);

  const speakNatural = useCallback(
    async (text: string, run: number): Promise<boolean> => {
      if (Date.now() < naturalDownUntil.current) return false;
      // First sentence on its own so the voice starts quickly; the rest in one or two larger pieces.
      const sentences = speechPieces(text, 240);
      if (!sentences.length) return false;
      const chunks: string[] = [sentences[0]];
      for (const s of sentences.slice(1)) {
        const last = chunks.length > 1 ? chunks[chunks.length - 1] : "";
        if (chunks.length > 1 && `${last} ${s}`.length <= 420) chunks[chunks.length - 1] = `${last} ${s}`;
        else chunks.push(s);
      }
      const fetchAudio = async (t: string) => {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 9000);
        try {
          const r = await fetch("/api/tts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: t }), signal: ctl.signal });
          if (!r.ok) return null;
          return URL.createObjectURL(await r.blob());
        } catch {
          return null;
        } finally {
          clearTimeout(timer);
        }
      };
      let pending = fetchAudio(chunks[0]);
      for (let i = 0; i < chunks.length; i++) {
        const url = await pending;
        if (run !== runRef.current || closedRef.current) return true;
        if (!url) {
          if (i === 0) {
            naturalDownUntil.current = Date.now() + 10 * 60_000; // use the device voice for a while
            return false;
          }
          return (await speakDevice(chunks.slice(i).join(" "), run)) || true;
        }
        if (i + 1 < chunks.length) pending = fetchAudio(chunks[i + 1]);
        const ok = await new Promise<boolean>((resolve) => {
          const el = new Audio(url);
          el.playbackRate = rateRef.current;
          const a = audio.current;
          try {
            if (a.ctx) {
              const src = a.ctx.createMediaElementSource(el);
              const an = a.ctx.createAnalyser();
              an.fftSize = 512;
              src.connect(an);
              an.connect(a.ctx.destination);
              a.outAnalyser = an;
            }
          } catch {
            // level meter unavailable; audio still plays
          }
          let ended = false;
          const end = (v: boolean) => {
            if (ended) return;
            ended = true;
            a.outAnalyser = undefined;
            URL.revokeObjectURL(url);
            resolve(v);
          };
          stopAudioRef.current = () => {
            el.pause();
            end(true);
          };
          el.onended = () => end(true);
          el.onerror = () => end(false);
          el.play().catch(() => end(false));
        });
        if (!ok) return i > 0 || (await speakDevice(chunks.join(" "), run));
        if (run !== runRef.current) return true;
      }
      return true;
    },
    [speakDevice]
  );

  /** Speak `text`; resolves "done" when finished or "interrupted" if the learner barged in / tapped. */
  const speak = useCallback(
    async (text: string, opts: { bargeIn?: boolean } = {}): Promise<"done" | "interrupted"> => {
      const run = runRef.current;
      if (!text.trim()) return "done";
      stopRecognition();
      go("speaking");
      setReply(text);
      setNotice("");
      let interrupted = false;
      if (opts.bargeIn !== false) {
        startBargeListener(text, () => {
          interrupted = true;
          if (askingRef.current) onCancel?.();
          chime("interrupt");
          stopAudioRef.current();
          try {
            window.speechSynthesis?.cancel();
          } catch {
            // ignore
          }
          go("listening");
        });
      }
      let ok = false;
      if (engineRef.current === "natural") ok = await speakNatural(text, run);
      if (!ok && !interrupted && run === runRef.current) ok = await speakDevice(text, run);
      if (!ok && !interrupted && run === runRef.current) {
        setNotice(`No ${langInfo(langRef.current).label} voice on this device — reading on screen instead.`);
        await sleep(Math.min(6000, 1200 + text.length * 35));
      }
      if (interrupted || run !== runRef.current) return "interrupted";
      if (recRef.current) stopRecognition();
      return "done";
    },
    [chime, go, onCancel, speakDevice, speakNatural, startBargeListener]
  );

  /** Speak, then go back to listening (unless the learner interrupted — then their words are handled). */
  const say = useCallback(
    async (text: string) => {
      const run = runRef.current;
      const r = await speak(text);
      if (r === "done" && run === runRef.current && !closedRef.current) {
        lastSpeechAt.current = Date.now();
        listenRef.current();
      }
    },
    [speak]
  );

  /* ---------- listening ---------- */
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
    // Browsers need a moment after stopping one recogniser before starting the next (else it silently fails).
    const sinceAbort = Date.now() - lastAbortAt.current;
    if (sinceAbort < 300) {
      go("listening");
      setTimeout(() => run === runRef.current && !closedRef.current && listenRef.current(), 300 - sinceAbort);
      return;
    }
    const rec = new Ctor();
    rec.lang = langInfo(langRef.current).recognition;
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    let finalText = "";
    let confidence = 1;
    let failed = false;
    rec.onspeechstart = () => {
      speechActive.current = true;
    };
    rec.onspeechend = () => {
      speechActive.current = false;
    };
    rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) {
          finalText += r[0].transcript;
          if (typeof r[0].confidence === "number" && r[0].confidence > 0) confidence = Math.min(confidence, r[0].confidence);
        } else interim += r[0].transcript;
      }
      lastSpeechAt.current = Date.now();
      setHeard((finalText + " " + interim).trim());
    };
    rec.onerror = (e) => {
      if (e.error === "no-speech" || e.error === "aborted") return;
      failed = true;
      setProblem(
        e.error === "not-allowed" || e.error === "service-not-allowed"
          ? "Microphone access is blocked. Allow the microphone in your browser's address bar, then press Try again."
          : e.error === "audio-capture"
            ? "No microphone was found. Connect one, then press Try again."
            : e.error === "network"
              ? "Speech recognition needs an internet connection. Check your connection, then press Try again."
              : e.error === "language-not-supported"
                ? `This browser can't understand ${langInfo(langRef.current).label} speech yet. Switch the language, or use Google Chrome.`
                : "The microphone stopped unexpectedly. Press Try again."
      );
      go("error");
    };
    rec.onend = () => {
      if (recRef.current === rec) recRef.current = null;
      if (failed || run !== runRef.current || closedRef.current || phaseRef.current !== "listening") return;
      speechActive.current = false;
      const said = finalText.trim();
      // Coughs, "hmm", background chatter: keep listening. Commands and assessment answers always count.
      const meaningful =
        said.length > 0 &&
        (parseVoiceCommand(said) !== null ||
          (assess.current.active && (() => {
            const snap = assess.current.ctl?.snapshot();
            return snap ? parseAssessmentReply(said, { likert: snap.likert, options: snap.options }) !== null : false;
          })()) ||
          (!isNoiseUtterance(said) && confidence >= 0.3));
      if (meaningful) handleRef.current(said);
      else {
        if (said) setHeard("");
        setTimeout(() => run === runRef.current && phaseRef.current === "listening" && listenRef.current(), 150);
      }
    };
    recRef.current = rec;
    go("listening");
    chime("listen");
    const tryStart = (attempt: number) => {
      try {
        rec.start();
      } catch {
        if (attempt < 4 && run === runRef.current && recRef.current === rec) setTimeout(() => tryStart(attempt + 1), 350);
        else if (run === runRef.current) {
          setProblem("The microphone could not start. Press Try again.");
          go("error");
        }
      }
    };
    tryStart(1);
  }, [chime, go]);

  useEffect(() => {
    listenRef.current = listen;
    bargeRef.current = startBargeListener;
  }, [listen, startBargeListener]);

  /* ---------- assessment by voice ---------- */
  const askQuestionRef = useRef<(prefix?: string) => Promise<void>>(async () => {});
  const askQuestion = useCallback(
    async (prefix = ""): Promise<void> => {
      const ctl = assess.current.ctl;
      const snap = ctl?.snapshot();
      const L = langRef.current;
      if (!ctl || !snap) {
        assess.current.active = false;
        setAssessing(false);
        return say(prefix || phrase("ok", L));
      }
      ctl.reveal();
      if (snap.phase === "review") {
        if (snap.answered >= snap.total) return say(`${prefix} ${phrase("assessDone", L, { n: snap.total })}`.trim());
        ctl.goTo(snap.firstUnanswered);
        await sleep(150);
        return askQuestionRef.current(`${prefix} ${phrase("unanswered", L, { k: snap.total - snap.answered })}`.trim());
      }
      if (snap.phase === "intro") {
        ctl.start();
        await sleep(200);
        return askQuestionRef.current(prefix);
      }
      const newSection = snap.section !== assess.current.lastSection;
      assess.current.lastSection = snap.section;
      const opts = snap.likert
        ? newSection
          ? `${phrase("likertScale", L)} ${snap.options.map((o, i) => `${i + 1}, ${o}`).join(". ")}.`
          : ""
        : `${phrase("mcScale", L)} ${snap.options.map((o, i) => `${String.fromCharCode(65 + i)}, ${o}`).join(". ")}.`;
      const end = (x: string) => (/[.?!।]$/.test(x.trim()) ? x.trim() : `${x.trim()}.`);
      const text = [prefix, phrase("questionOf", L, { i: snap.index + 1, n: snap.total }), newSection ? `${snap.section}. ${end(snap.prompt)}` : "", end(snap.text), opts]
        .filter(Boolean)
        .join(" ");
      return say(text);
    },
    [say]
  );
  useEffect(() => {
    askQuestionRef.current = askQuestion;
  }, [askQuestion]);

  const startAssessment = useCallback(async () => {
    const L = langRef.current;
    let ctl = activeAssessment();
    if (!ctl) {
      setCompact(true);
      void speak(phrase("assessLoading", L), { bargeIn: false });
      onStartAssessment();
      ctl = await waitForAssessment(45_000);
    }
    let snap = ctl?.snapshot() ?? null;
    for (let i = 0; ctl && !snap && i < 30; i++) {
      await sleep(300);
      snap = ctl.snapshot();
    }
    if (!ctl || !snap) return say(phrase("assessFail", L));
    assess.current = { active: true, ctl, lastSection: "" };
    setAssessing(true);
    setCompact(true);
    const intro =
      snap.phase === "intro" && snap.answered === 0
        ? `${phrase("assessIntro", L, { n: snap.total })} ${phrase("englishQuestions", L)}`
        : phrase("assessResume", L);
    return askQuestion(intro.trim());
  }, [askQuestion, onStartAssessment, say, speak]);

  const handleAssessmentReply = useCallback(
    async (text: string): Promise<boolean> => {
      const ctl = assess.current.ctl;
      const snap = ctl?.snapshot();
      const L = langRef.current;
      if (!ctl || !snap) {
        assess.current.active = false;
        setAssessing(false);
        return false;
      }
      const r = parseAssessmentReply(text, { likert: snap.likert, options: snap.options });
      if (!r) {
        const cmd = parseVoiceCommand(text);
        if (cmd?.type === "repeat") {
          assess.current.lastSection = "";
          await askQuestion();
          return true;
        }
        if (cmd && cmd.type !== "assessment") {
          assess.current.active = false; // a website command: handle it normally
          setAssessing(false);
          return false;
        }
        await say(snap.likert ? phrase("sayNumber", L) : phrase("sayLetter", L));
        return true;
      }
      switch (r.kind) {
        case "answer":
          if (snap.phase === "question") {
            ctl.answer(r.value);
            await sleep(380);
          }
          await askQuestion();
          return true;
        case "back":
          ctl.back();
          await sleep(200);
          assess.current.lastSection = "";
          await askQuestion();
          return true;
        case "repeat":
          assess.current.lastSection = "";
          await askQuestion();
          return true;
        case "skip":
          ctl.goTo(snap.index + 1);
          await sleep(200);
          await askQuestion();
          return true;
        case "pause":
          assess.current.active = false;
          setAssessing(false);
          await say(phrase("assessPaused", L));
          return true;
        case "submit": {
          const before = messageCount();
          if (!ctl.submit()) {
            await askQuestion();
            return true;
          }
          assess.current.active = false;
          setAssessing(false);
          await speak(phrase("submitting", L), { bargeIn: false });
          go("thinking");
          const answer = await waitForReply(before);
          const spoken = answer ? toSpokenReply(answer) : null;
          const out = spoken ? spoken.text + (spoken.truncated ? ` ${phrase("fullOnScreen", L)}` : "") : phrase("noAnswer", L);
          lastReply.current = out;
          setTurns((t) => [...t.slice(-11), { who: "ai", text: out }]);
          await say(out);
          return true;
        }
      }
    },
    [askQuestion, go, messageCount, say, speak, waitForReply]
  );

  /* ---------- one spoken turn ---------- */
  /** Open a site in a new tab; if the browser blocks it, show an Open button. Returns what to say. */
  const tryOpen = useCallback((links: OpenLink[] | undefined, wanted: boolean, direct = false): string => {
    const L = langRef.current;
    const first = links?.find((l) => /^https?:\/\//.test(l.url));
    if (!first || !wanted) return "";
    let win: Window | null = null;
    try {
      win = window.open(first.url, "_blank");
      if (win) win.opener = null;
    } catch {
      win = null;
    }
    const title = first.title || "the site";
    if (win) return direct ? phrase("opening", L, { title }) : ` ${phrase("linkOpened", L, { title })}`;
    setLink(first);
    return direct ? `${phrase("opening", L, { title })} ${phrase("linkBlocked", L)}` : ` ${phrase("linkBlocked", L)}`;
  }, []);

  const handleUtterance = useCallback(
    async (text: string) => {
      const run = runRef.current;
      const L = langRef.current;
      setHeard(text);
      addTurn("you", text);
      lastSpeechAt.current = Date.now();
      setLink(null);

      if (assess.current.active && (await handleAssessmentReply(text))) return;

      const cmd = parseVoiceCommand(text);
      if (cmd?.type === "stop") return say(phrase("ok", L, {}, Math.random()));
      if (cmd?.type === "repeat") return say(lastReply.current || phrase("nothingToRepeat", L));
      if (cmd?.type === "help") {
        lastReply.current = phrase("help", L);
        return say(lastReply.current);
      }
      if (cmd?.type === "exit") {
        await speak(phrase("goodbye", L), { bargeIn: false });
        if (run === runRef.current) onClose();
        return;
      }
      if (cmd?.type === "language") {
        setLangState(cmd.lang);
        langRef.current = cmd.lang;
        write("cc_voice_lang", cmd.lang);
        return say(phrase("langSwitched", cmd.lang));
      }
      if (cmd?.type === "assessment") return startAssessment();

      let out: string;
      if (cmd?.type === "web" && cmd.url) {
        out = tryOpen([{ url: cmd.url, title: cmd.title || cmd.query, reason: "" }], true, true);
        setCompact(true);
      } else if (cmd && cmd.type !== "web") {
        out = onCommand(cmd, L);
        // Shrink only when the command opened something to look at; otherwise stay full screen (like ChatGPT).
        if (["open", "sidebar", "scroll", "previousChat", "roadmap", "report"].includes(cmd.type)) setCompact(true);
      } else {
        const question = cmd?.type === "web" ? webPrompt(cmd) : text;
        go("thinking");
        setReply("");
        // Start talking as soon as the first sentence is ready, while the rest is still being written.
        let first: { text: string; done: Promise<"done" | "interrupted"> } | null = null;
        const onPartial = (md: string) => {
          if (first || run !== runRef.current || closedRef.current) return;
          const fences = (md.match(/```/g) || []).length;
          const safe = fences % 2 ? md.slice(0, md.lastIndexOf("```")) : md;
          const plain = toSpokenReply(safe, 4000).text;
          const m = plain.match(/^(.{20,240}?[.!?।])\s+\S/);
          if (m) first = { text: m[1], done: speak(m[1]) };
        };
        // While it's thinking you can already talk: that cancels this question and asks the new one.
        startBargeListener("", () => {
          runRef.current++;
          onCancel?.();
          chime("interrupt");
          go("listening");
        });
        let answer: VoiceAnswer = { text: null };
        askingRef.current = true;
        try {
          answer = await onAsk(question, L, onPartial);
        } catch {
          answer = { text: null };
        } finally {
          askingRef.current = false;
        }
        if (run !== runRef.current || closedRef.current) return;
        if (!answer.text) out = phrase("noAnswer", L);
        else {
          const spoken = toSpokenReply(answer.text);
          out = spoken.text + (spoken.truncated ? ` ${phrase("fullOnScreen", L)}` : "");
          const wantOpen = cmd?.type === "web" ? cmd.open : OPEN_INTENT.test(text);
          // If the counsellor didn't attach a link, open a search for the site instead of nothing.
          const links = answer.links?.length
            ? answer.links
            : wantOpen && cmd?.type === "web"
              ? [{ url: `https://www.google.com/search?q=${encodeURIComponent(`${cmd.query} official website`)}`, title: cmd.query, reason: "" }]
              : undefined;
          out += tryOpen(links, wantOpen);
        }
        const started = first as { text: string; done: Promise<"done" | "interrupted"> } | null;
        if (started) {
          lastReply.current = out;
          addTurn("ai", out);
          if ((await started.done) === "interrupted" || run !== runRef.current || closedRef.current) return;
          const rest = out.startsWith(started.text) ? out.slice(started.text.length).trim() : out;
          if (rest) return say(rest);
          stamp(lastSpeechAt);
          return listenRef.current();
        }
      }
      lastReply.current = out;
      addTurn("ai", out);
      await say(out);
    },
    [chime, go, handleAssessmentReply, onAsk, onCancel, onClose, onCommand, say, speak, startAssessment, startBargeListener, tryOpen]
  );

  useEffect(() => {
    handleRef.current = (t: string) => void handleUtterance(t);
  }, [handleUtterance]);

  /* ---------- start / stop ---------- */
  useEffect(() => {
    closedRef.current = false;
    const a = audio.current;
    const start = async () => {
      if (!recognitionCtor()) return go("unsupported");
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
        if (closedRef.current) return stream.getTracks().forEach((t) => t.stop());
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        const ctx = Ctx ? new Ctx() : undefined;
        if (ctx) {
          void ctx.resume().catch(() => {});
          a.ctx = ctx;
        }
        if (isMobileDevice()) {
          // Phones: permission granted; hand the microphone to speech recognition (it can't share it).
          stream.getTracks().forEach((t) => t.stop());
        } else {
          if (ctx) {
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 512;
            ctx.createMediaStreamSource(stream).connect(analyser);
            a.analyser = analyser;
          }
          a.stream = stream;
        }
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
      const greeting = phrase("greeting", langRef.current, { name: firstName ? ` ${firstName}` : "" }, Math.random());
      lastReply.current = greeting;
      await say(greeting);
    };
    void start();
    return () => {
      closedRef.current = true;
      // eslint-disable-next-line react-hooks/exhaustive-deps -- a counter, not a DOM ref: bumping it cancels pending callbacks
      runRef.current++;
      stopRecognition();
      stopAudioRef.current();
      try {
        window.speechSynthesis?.cancel();
      } catch {
        // ignore
      }
      a.stream?.getTracks().forEach((t) => t.stop());
      void a.ctx?.close().catch(() => {});
      a.stream = undefined;
      a.analyser = undefined;
      a.ctx = undefined;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hush = () => {
    stopAudioRef.current();
    try {
      window.speechSynthesis?.cancel();
    } catch {
      // ignore
    }
    stopRecognition();
  };

  /** Tap the orb: stop talking / stop waiting and listen; or resume after a pause. */
  const interrupt = () => {
    runRef.current++;
    hush();
    stamp(lastSpeechAt);
    setProblem("");
    void audio.current.ctx?.resume().catch(() => {});
    listenRef.current();
  };

  const toggleMute = () => {
    // While it talks or thinks, the mic button means "let me speak" (never a silent pause).
    if (["paused", "error", "speaking", "thinking"].includes(phaseRef.current)) return interrupt();
    runRef.current++;
    hush();
    go("paused");
  };

  const pickLang = (l: VoiceLang) => {
    if (l === langRef.current) return;
    setLangState(l);
    langRef.current = l;
    write("cc_voice_lang", l);
    runRef.current++;
    hush();
    void say(phrase("langSwitched", l));
  };
  const toggleEngine = () => {
    const e: Engine = engine === "natural" ? "device" : "natural";
    setEngineState(e);
    engineRef.current = e;
    naturalDownUntil.current = 0;
    write("cc_voice_engine", e);
  };
  const cycleRate = () => {
    const r = SPEEDS[(SPEEDS.indexOf(rate) + 1) % SPEEDS.length];
    setRateState(r);
    rateRef.current = r;
    write("cc_voice_rate", String(r));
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
      ? assessing
        ? "Say your answer: a number, a letter, or the option itself"
        : "Speak now. Pause when you're done."
      : phase === "speaking"
        ? "Just start talking to interrupt, or tap the orb"
        : phase === "thinking"
          ? "Thinking… you can talk to ask something else, or tap the orb"
          : phase === "paused"
            ? "Tap the orb or the mic to continue"
            : "";

  const orb = (
    <div ref={orbRef} className="vm-orb absolute inset-0" style={{ ["--vm-level" as string]: 0 }}>
      <span className="vm-glow" />
      <span className="vm-ripple" />
      <span className="vm-ripple vm-ripple-2" />
      <span className="vm-core">
        <span className="vm-cloud vm-cloud-1" />
        <span className="vm-cloud vm-cloud-2" />
        <span className="vm-cloud vm-cloud-3" />
      </span>
      <span className="vm-sheen" />
    </div>
  );

  const linkButton = link && (
    <a
      href={link.url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => setLink(null)}
      className="inline-flex items-center gap-1.5 rounded-full bg-sky-500 text-white px-3 py-1.5 text-xs font-medium hover:bg-sky-600 transition"
      data-testid="voice-open-link"
    >
      <ExternalLink className="w-3.5 h-3.5" /> Open {link.title || "site"}
    </a>
  );

  if (compact) {
    const line = phase === "error" || phase === "unsupported" ? problem || STATUS[phase] : phase === "listening" ? heard || "Listening…" : reply || heard;
    return (
      <div
        role="region"
        aria-label="Voice mode"
        data-voice-phase={phase}
        data-voice-compact="true"
        data-voice-lang={lang}
        className="fixed left-1/2 -translate-x-1/2 bottom-[10.5rem] sm:bottom-40 z-[70] w-[min(92vw,480px)] rounded-[28px] border border-zinc-800 bg-zinc-900/95 backdrop-blur-xl shadow-[0_12px_40px_rgba(0,0,0,0.45)] pl-2 pr-1.5 py-1.5 text-zinc-100 animate-[fadeUp_.2s_ease-out]"
      >
        <div className="flex items-center gap-3">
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
              {assessing && <span className="rounded-full bg-sky-500/15 text-sky-400 px-1.5 py-px text-[10px]">Assessment</span>}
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
              aria-label={phase === "paused" ? "Unmute microphone" : phase === "speaking" || phase === "thinking" ? "Interrupt and listen" : "Mute microphone"}
              title={phase === "paused" ? "Unmute" : phase === "speaking" || phase === "thinking" ? "Interrupt" : "Mute"}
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
        {linkButton && <div className="pl-12 pt-1.5 pb-1">{linkButton}</div>}
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Voice mode"
      data-voice-phase={phase}
      data-voice-lang={lang}
      className="vm-backdrop fixed inset-0 z-[70] flex flex-col text-zinc-100 animate-[fadeUp_.25s_ease-out]"
    >
      <div className="flex items-center justify-between gap-2 px-3 sm:px-6 h-14 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-medium text-sm hidden sm:inline">Voice</span>
          <div className="flex rounded-full border border-zinc-800 bg-zinc-900/60 p-0.5" role="radiogroup" aria-label="Voice language">
            {VOICE_LANGS.map((l) => (
              <button
                key={l.id}
                type="button"
                role="radio"
                aria-checked={lang === l.id}
                onClick={() => pickLang(l.id)}
                className={`px-2.5 py-1 rounded-full text-xs transition cursor-pointer ${lang === l.id ? "bg-zinc-100 text-zinc-950 font-medium" : "text-zinc-400 hover:text-zinc-100"}`}
                data-testid={`voice-lang-${l.id}`}
              >
                {l.native}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={toggleEngine}
            title={engine === "natural" ? "Natural AI voice (tap for the device voice)" : "Device voice (tap for the natural AI voice)"}
            className="h-8 px-2.5 rounded-full border border-zinc-800 text-xs text-zinc-300 hover:text-zinc-100 hover:bg-zinc-800 flex items-center gap-1 cursor-pointer"
            data-testid="voice-engine"
          >
            <Sparkles className="w-3.5 h-3.5" /> <span className="hidden sm:inline">{engine === "natural" ? "Natural" : "Device"}</span>
          </button>
          <button type="button" onClick={cycleRate} title="Speaking speed" className="h-8 px-2.5 rounded-full border border-zinc-800 text-xs text-zinc-300 hover:text-zinc-100 hover:bg-zinc-800 flex items-center gap-1 cursor-pointer tabular-nums">
            <Gauge className="w-3.5 h-3.5" /> {rate}×
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close voice mode"
            className="w-9 h-9 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      <div className="flex-1 flex flex-col items-center justify-center px-4 gap-7 min-h-0">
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
            {assessing && <span className="rounded-full bg-sky-500/15 text-sky-400 px-2 py-0.5 text-[11px]">Assessment</span>}
          </div>
          {hint && <div className="text-xs text-zinc-500 text-center">{hint}</div>}
        </div>

        <div className="w-full max-w-xl text-center space-y-3 min-h-[96px]">
          {turns.length > 2 && (
            <div className="max-h-28 overflow-y-auto space-y-1.5 text-left px-1" data-testid="voice-transcript">
              {turns.slice(-7, -2).map((t, i) => (
                <p key={i} className={`text-xs leading-relaxed ${t.who === "you" ? "text-zinc-500" : "text-zinc-400"}`}>
                  <span className="font-medium">{t.who === "you" ? "You" : "Counsellor"}: </span>
                  {t.text}
                </p>
              ))}
            </div>
          )}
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
          {notice && <p className="text-xs text-amber-400" data-testid="voice-notice">{notice}</p>}
          {linkButton && <div>{linkButton}</div>}
          {(phase === "error" || phase === "unsupported") && (
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 px-4 py-3 text-sm text-zinc-300" role="alert" data-testid="voice-problem">
              {phase === "unsupported"
                ? "Voice mode needs a browser with built-in speech recognition: Google Chrome, Microsoft Edge or Safari. You can keep typing in the chat."
                : problem}
            </div>
          )}
          {turns.length <= 1 && (phase === "listening" || phase === "starting" || phase === "speaking") && (
            <div className="flex flex-wrap justify-center gap-2 pt-2">
              {VOICE_EXAMPLES[lang].map((x) => (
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
            aria-label={phase === "paused" ? "Unmute microphone" : phase === "speaking" || phase === "thinking" ? "Interrupt and listen" : "Mute microphone"}
            title={phase === "paused" ? "Unmute" : phase === "speaking" || phase === "thinking" ? "Interrupt" : "Mute"}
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
