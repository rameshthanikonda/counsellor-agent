"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { buildSpokenSegments, getBestHumanFemaleVoices } from "./voice-reader";

export type VoiceStatus = "idle" | "loading" | "playing" | "paused";

type Block = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const list = (v: unknown): Block[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []);

/** Say a visual answer block (roadmap, decision, figures, checklist) the way it looks on screen — never its raw JSON. */
function speakBlock(kind: string, json: string): string {
  let b: Block;
  try {
    b = JSON.parse(json);
  } catch {
    return ""; // incomplete or unknown block: skip it rather than read symbols
  }
  const lines: string[] = [];
  if (kind === "roadmap") {
    if (str(b.title)) lines.push(`${str(b.title)}.`);
    for (const s of list(b.steps)) lines.push(`- ${[str(s.when), str(s.title)].filter(Boolean).join(": ")}. ${str(s.detail)}`);
  } else if (kind === "decision") {
    if (str(b.question)) lines.push(`${str(b.question)}`);
    for (const o of list(b.options)) lines.push(`- ${str(o.name)}. ${str(o.fit)}`);
    if (str(b.recommendation)) lines.push(`My recommendation: ${str(b.recommendation)}`);
  } else if (kind === "stats") {
    for (const i of list(b.items)) lines.push(`- ${str(i.label)}: ${str(i.value)}. ${str(i.note)}`);
  } else if (kind === "checklist") {
    if (str(b.title)) lines.push(`${str(b.title)}.`);
    for (const i of Array.isArray(b.items) ? b.items : []) lines.push(`- ${typeof i === "string" ? i : str((i as Block)?.text ?? (i as Block)?.label)}`);
  }
  return lines.join("\n");
}

/** Markdown exactly as the learner sees it: code fences become their spoken form; other code is skipped. */
export function speakableMarkdown(markdown: string): string {
  return markdown
    .replace(/```(\w*)[^\n]*\n([\s\S]*?)(```|$)/g, (_, kind: string, body: string) => `\n${speakBlock(kind.toLowerCase(), body)}\n`)
    .replace(/<[^>]+>/g, " ");
}

/** Turn markdown into speakable chunks: a short first chunk for a fast start, then ~450-char chunks on sentence boundaries. */
export function toSpeechChunks(markdown: string): string[] {
  const segs = buildSpokenSegments(speakableMarkdown(markdown)).map((s) => {
    const t = s.text.trim();
    return /[.!?:]$/.test(t) ? t : `${t}.`;
  });
  const chunks: string[] = [];
  let cur = "";
  for (const s of segs) {
    const limit = chunks.length === 0 ? 220 : 450;
    if (cur && (cur + " " + s).length > limit) {
      chunks.push(cur);
      cur = s;
    } else {
      cur = cur ? `${cur} ${s}` : s;
    }
  }
  if (cur) chunks.push(cur);
  return chunks;
}

export function useVoiceReader(opts: { neural: boolean; voiceName: string; rate: number; onError?: (msg: string) => void }) {
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [status, setStatus] = useState<VoiceStatus>("idle");
  const [progress, setProgress] = useState({ index: 0, total: 0 });
  const [engine, setEngine] = useState<"neural" | "browser" | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const sessionRef = useRef(0);
  const cacheRef = useRef(new Map<string, Promise<string | null>>());
  const optsRef = useRef(opts);
  useEffect(() => {
    optsRef.current = opts;
  }, [opts]);

  const stop = useCallback(() => {
    sessionRef.current += 1;
    audioRef.current?.pause();
    audioRef.current = null;
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    setSpeakingId(null);
    setStatus("idle");
    setEngine(null);
    setProgress({ index: 0, total: 0 });
  }, []);

  useEffect(() => () => stop(), [stop]);

  const fetchAudio = (text: string): Promise<string | null> => {
    const key = `${optsRef.current.voiceName}|${text}`;
    const hit = cacheRef.current.get(key);
    if (hit) return hit;
    const p = fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, voice: optsRef.current.voiceName }),
    })
      .then(async (r) => (r.ok ? URL.createObjectURL(await r.blob()) : null))
      .catch(() => null);
    cacheRef.current.set(key, p);
    p.then((u) => {
      if (!u) cacheRef.current.delete(key);
    });
    return p;
  };

  const speakBrowser = (chunks: string[], from: number, token: number) => {
    if (!("speechSynthesis" in window)) {
      optsRef.current.onError?.("Read-aloud is not supported in this browser.");
      stop();
      return;
    }
    setEngine("browser");
    const voices = getBestHumanFemaleVoices();
    const sentences = chunks.slice(from).join(" ").match(/[^.!?]+[.!?]*/g) || [];
    let i = 0;
    const next = () => {
      if (sessionRef.current !== token) return;
      if (i >= sentences.length) return stop();
      const u = new SpeechSynthesisUtterance(sentences[i].trim());
      if (voices[0]) u.voice = voices[0];
      u.rate = 0.97 * optsRef.current.rate;
      u.pitch = 1.0;
      u.onend = () => {
        i += 1;
        setProgress({ index: Math.min(chunks.length, from + Math.ceil((i / sentences.length) * (chunks.length - from))), total: chunks.length });
        setTimeout(next, 140);
      };
      u.onerror = () => stop();
      window.speechSynthesis.speak(u);
    };
    setStatus("playing");
    next();
  };

  const speak = useCallback(
    async (id: string, markdown: string) => {
      if (speakingId === id) {
        stop();
        return;
      }
      stop();
      const token = ++sessionRef.current;
      const chunks = toSpeechChunks(markdown);
      if (!chunks.length) return;
      setSpeakingId(id);
      setProgress({ index: 0, total: chunks.length });

      if (!optsRef.current.neural) return speakBrowser(chunks, 0, token);

      setStatus("loading");
      setEngine("neural");
      for (let i = 0; i < chunks.length; i++) {
        if (sessionRef.current !== token) return;
        const url = await fetchAudio(chunks[i]);
        if (sessionRef.current !== token) return;
        if (!url) {
          // Neural voice unavailable (quota/network): continue seamlessly with the browser voice.
          return speakBrowser(chunks, i, token);
        }
        if (i + 1 < chunks.length) void fetchAudio(chunks[i + 1]); // prefetch the next chunk while this one plays
        const audio = new Audio(url);
        audio.playbackRate = optsRef.current.rate;
        audioRef.current = audio;
        setProgress({ index: i, total: chunks.length });
        setStatus("playing");
        const finished = await new Promise<boolean>((resolve) => {
          audio.onended = () => resolve(true);
          audio.onerror = () => resolve(false);
          audio.play().catch(() => resolve(false));
        });
        if (!finished && sessionRef.current === token) return speakBrowser(chunks, i, token);
      }
      if (sessionRef.current === token) stop();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [speakingId, stop]
  );

  const togglePause = useCallback(() => {
    if (engine === "neural" && audioRef.current) {
      if (audioRef.current.paused) {
        void audioRef.current.play();
        setStatus("playing");
      } else {
        audioRef.current.pause();
        setStatus("paused");
      }
    } else if (engine === "browser") {
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
        setStatus("playing");
      } else {
        window.speechSynthesis.pause();
        setStatus("paused");
      }
    }
  }, [engine]);

  return { speak, stop, togglePause, speakingId, status, progress, engine };
}
