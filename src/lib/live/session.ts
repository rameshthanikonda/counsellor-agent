"use client";

import type { LiveServerMessage, Session } from "@google/genai";
import { MicCapture, MicPermissionError, Player } from "./audio";
import { LiveLang, LiveTurn, LiveVoiceId, cleanForLang, foreignShare } from "../live-voices";

/**
 * One continuous live voice conversation.
 *
 * Browser mic ──16 kHz PCM──▶ Gemini Live (WebSocket, single-use token) ──24 kHz PCM──▶ Player ──▶ speakers
 *                                     │  server VAD, interruptions, transcripts, tool calls
 *                                     ▼
 *                              state machine ▶ UI + avatar
 *
 * Long talks: the server sends resumption handles; when a connection is about to end (goAway) or drops, we reconnect
 * with the latest handle so the model keeps the whole context. If a handle can't be used, the next session is seeded
 * with the transcript (and a rolling summary of older turns, built on the server).
 */

export type LiveState = "idle" | "connecting" | "listening" | "processing" | "speaking" | "interrupted" | "reconnecting" | "error" | "ended";
export type ConnState = "offline" | "connecting" | "connected" | "reconnecting";

export interface LiveCallbacks {
  onState: (s: LiveState) => void;
  onConn: (c: ConnState, model?: string) => void;
  onTurns: (turns: LiveTurn[]) => void;
  onMicLevel?: (l: number) => void;
  onUserSpeaking?: (s: boolean) => void;
  onError: (message: string | null) => void;
  /** Run a tool the counsellor called; resolves with the result sent back to the model. */
  runTool: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  /** Extra context for the server when a session starts (learner state, open panel). */
  startContext: () => { sessionState?: unknown; screen?: string; memoryEnabled?: boolean; desktopClient?: { workspace: string; platform: string } };
  onEnded?: (reason: string) => void;
  /** time from the end of the person's speech to the first sound of the reply */
  onLatency?: (ms: number) => void;
  /** a reply finished: what the person had said, and whether any tool was used for it */
  onTurnDone?: (userText: string, usedTools: boolean) => void;
  /** Work out a hard question (maths, code, plans…) with the thinking model; resolves with the spoken answer. */
  think?: (question: string, detail: boolean) => Promise<{ answer: string; written: boolean } | null>;
  /** every live route is out of quota / unavailable: the app switches to the standard voice pipeline */
  onUnavailable?: () => void;
}

/** Speech while Nova is talking must last this long to interrupt it; shorter = "hmm", "okay", "right", a cough. */
const BARGE_MS = 850;

const SILENCE_END_MS = 10 * 60_000; // nobody spoke for 10 minutes → end politely
const MAX_SESSION_MS = 90 * 60_000;
const GOODBYE_USER = /\b(bye|goodbye|good night|see you|that'?s all|i'?m done|talk (to you )?later|end (the )?(call|conversation))\b/i;
const GOODBYE_AI = /\b(bye|goodbye|take care|see you|good night|talk soon)\b/i;
const SKIP_KEY = "cc_live_skip";
function loadSkips(): string[] {
  try {
    const m = JSON.parse(localStorage.getItem(SKIP_KEY) || "{}") as Record<string, number>;
    return Object.entries(m)
      .filter(([, until]) => until > Date.now())
      .map(([r]) => r);
  } catch {
    return [];
  }
}
/** Gemini's daily quotas reset at midnight Pacific time (08:00 UTC): a refused model is skipped until then. */
function nextQuotaReset(): number {
  const d = new Date();
  const reset = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 8, 5);
  return reset > Date.now() ? reset : reset + 24 * 3600_000;
}
function saveSkip(route: string) {
  try {
    const m = JSON.parse(localStorage.getItem(SKIP_KEY) || "{}") as Record<string, number>;
    m[route] = nextQuotaReset();
    localStorage.setItem(SKIP_KEY, JSON.stringify(m));
  } catch {
    // storage blocked
  }
}

/* ---------- token prefetch: Start connects immediately ---------- */
type TokenResult = { token: string; model: string; route?: string };
let prefetched: { key: string; at: number; promise: Promise<TokenResult | null> } | null = null;
const PREFETCH_TTL = 85_000; // tokens accept a new connection for 2 minutes

/** Fetch a token for the next conversation in advance (while the voice screen is open but not started). */
export function prefetchLiveToken(body: { voice: string; lang: string; [k: string]: unknown }) {
  const key = `${body.voice}|${body.lang}`;
  if (prefetched && prefetched.key === key && Date.now() - prefetched.at < PREFETCH_TTL) return;
  const skips = loadSkips();
  const promise = fetch("/api/live/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "start", prefetch: true, ...body, skip: skips.length ? skips : undefined }),
  })
    .then((r) => (r.ok ? r.json() : null))
    .then((j: { token?: string; model?: string; route?: string } | null) => (j?.token && j.model ? { token: j.token, model: j.model, route: j.route } : null))
    .catch(() => null);
  prefetched = { key, at: Date.now(), promise };
}
function takePrefetched(key: string): Promise<TokenResult | null> | null {
  if (!prefetched || prefetched.key !== key || Date.now() - prefetched.at > PREFETCH_TTL) return null;
  const p = prefetched.promise;
  prefetched = null; // single use
  return p;
}

/** Questions worth working out with the thinking model first (code, maths, comparisons, plans, analysis). */
const NEEDS_THINKING =
  /\b(code|program|algorithm|implement|function|class|script|query|sql|regex|debug|calculate|compute|how much will|how much would|interest|compound|percent|percentage|emi|loan|compare|comparison|difference between|pros and cons|versus|vs\.?|which is better|plan|roadmap|schedule|timetable|step by step|in detail|analy[sz]e|analysis|prove|solve|equation|derivative|integral|probability|statistics|red[- ]black|binary tree|linked list|dijkstra|sort(ing)?)\b|\d+\s*[x×*/^]\s*\d+|\d{3,}.*\d{2,}/i;

/** They want a long, complete explanation (spoken in full, not deferred to the chat). */
const WANTS_DETAIL = /\b(in detail|detailed|step by step|step-by-step|elaborate|tell me everything|everything about|walk me through|in depth|in-depth|deep dive|thoroughly|full explanation|fully explain|explain fully|long explanation|teach me)\b/i;

const uid = () => Math.random().toString(36).slice(2, 10);

/** Every conversation that is still alive in this tab. Closing the call ends all of them, so no voice can
 *  ever keep playing after the window is gone (a late connect, a double start, a navigation). */
const ALIVE = new Set<LiveConversation>();
export function endAllLiveConversations(reason = "closed") {
  for (const c of [...ALIVE]) c.end(reason);
}
if (typeof window !== "undefined") window.addEventListener("pagehide", () => endAllLiveConversations("closed"));

export class LiveConversation {
  state: LiveState = "idle";
  turns: LiveTurn[] = [];
  model = "";
  startedAt = 0;
  reconnects = 0;
  player: Player | null = null;

  private ctx: AudioContext | null = null;
  private mic: MicCapture | null = null;
  /** live microphone signal (for the waveform) */
  get micAnalyser() {
    return this.mic?.analyser ?? null;
  }
  /** Silero speech probability of the latest frame (-1 = loudness fallback) */
  get speechProb() {
    return this.mic?.speechProb ?? -1;
  }
  private session: Session | null = null;
  private handle: string | null = null;
  /** key+model routes refused for quota; remembered until the daily quota reset so new conversations skip them */
  private skipRoutes: string[] = loadSkips();
  private route = "";
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  /** setup finished on the current connection */
  private ready = false;
  private voice: LiveVoiceId;
  private lang: LiveLang;
  private closing = false;
  private connecting = false;
  private greeted = false;
  private retry = 0;
  private lastActivity = Date.now();
  private timers: ReturnType<typeof setInterval>[] = [];
  private pendingTools = new Set<string>();
  private userTurn: LiveTurn | null = null;
  private aiTurn: LiveTurn | null = null;
  private interruptTimer: ReturnType<typeof setTimeout> | null = null;
  private duckTimer: ReturnType<typeof setTimeout> | null = null;
  private generation = 0;
  private userSpeaking = false;
  private speechStartAt = 0;
  private speechEndAt = 0;
  /** person started talking over Nova: their audio is held until it's clearly an interruption (not "hmm") */
  private bargePending = false;
  private bargeGapTimer: ReturnType<typeof setTimeout> | null = null;
  private bargeBuf: string[] = [];
  /** the reply that was interrupted may still be streaming from the server: drop it until that turn ends */
  private cutoff = false;
  /** the server is still streaming the current reply (between its first part and turnComplete) */
  private generating = false;
  latencies: number[] = [];
  private onlineHandler = () => this.state === "reconnecting" && this.reconnect("network back");
  /** back to the tab: if the connection died while it was hidden, restore it */
  private visibleHandler = () => {
    if (document.visibilityState === "visible" && !this.closing && this.startedAt && !this.socketOpen() && !this.connecting) this.reconnect("tab visible");
  };

  constructor(
    private cb: LiveCallbacks,
    opts: { voice: LiveVoiceId; lang?: LiveLang; history?: LiveTurn[] }
  ) {
    this.voice = opts.voice;
    this.lang = opts.lang || "en";
    if (opts.history?.length) {
      this.turns = opts.history.slice(-200);
      this.greeted = true;
    }
  }

  private set(s: LiveState) {
    if (this.state === s) return;
    this.state = s;
    this.cb.onState(s);
  }

  private emitTurns() {
    // show only words in the call's language (raw text is kept for the language check)
    this.cb.onTurns(this.turns.filter((t) => !t.ignored).map((t) => ({ ...t, text: cleanForLang(t.text, this.lang) })));
  }

  /** the current input is in another language than the call's: its reply is not played or shown */
  private suppress = false;
  /** we have the person's words for the turn being answered (so its language can be checked) */
  private heardThisTurn = false;
  private lastTurnDoneAt = 0;
  /** the first audio of a reply waits (≤ 1.5 s) until the words it answers are known to be in the call's language */
  private held: { data: string; rate: number }[] = [];
  private holdTimer: ReturnType<typeof setTimeout> | null = null;
  /** English mode: the reply waits (≤ 1.2 s) for Whisper to confirm the person actually spoke English */
  private gateOpen = true;
  private gateTimer: ReturnType<typeof setTimeout> | null = null;
  private openGate() {
    if (this.gateTimer) clearTimeout(this.gateTimer);
    this.gateTimer = null;
    this.gateOpen = true;
    if (this.held.length) this.releaseHeld();
  }
  private rejectTurn(startedAt: number) {
    // they spoke another language: nothing of this turn is answered or shown
    if (this.gateTimer) clearTimeout(this.gateTimer);
    this.gateTimer = null;
    this.gateOpen = true;
    this.suppress = true;
    this.held = [];
    this.player?.flush();
    // only the turn that was checked (never an earlier, answered question)
    for (const t of this.turns) if (t.role === "user" && t.at >= startedAt - 1000) t.ignored = true;
    for (const t of this.turns) if (t.role === "assistant" && t.at > this.lastTurnDoneAt) t.ignored = true;
    this.aiTurn = null;
    this.emitTurns();
  }
  private releaseHeld() {
    if (!this.gateOpen) return; // still waiting for the language check
    if (this.holdTimer) clearTimeout(this.holdTimer);
    this.holdTimer = null;
    const chunks = this.held.splice(0);
    if (this.suppress) return;
    for (const c of chunks) this.player?.enqueue(c.data, c.rate);
  }

  /** Start: microphone permission, audio graph, then the live connection. Must be called from a user gesture. */
  async start() {
    for (const other of [...ALIVE]) if (other !== this) other.end("restart");
    ALIVE.add(this);
    this.closing = false;
    this.set("connecting");
    this.cb.onError(null);
    let mic: MicCapture | null = null;
    // connect while the microphone starts (they don't depend on each other): Start feels instant
    const connecting = this.connect();
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AC({ latencyHint: "interactive" });
      if (this.ctx.state === "suspended") await this.ctx.resume();
      this.player = new Player(this.ctx);
      this.player.onStart = () => {
        if (this.closing) return;
        this.set("speaking");
        if (this.speechEndAt && !this.userSpeaking) {
          const ms = Math.round(performance.now() - this.speechEndAt);
          if (ms < 20_000) {
            this.latencies.push(ms);
            if (this.latencies.length > 50) this.latencies.shift();
            this.cb.onLatency?.(ms);
          }
          this.speechEndAt = 0;
        }
      };
      this.player.onDrained = () => {
        if (this.closing) return;
        if (this.state === "speaking") this.set(this.pendingTools.size ? "processing" : "listening");
      };
      mic = this.mic = new MicCapture({
        onChunk: (b64) => this.sendAudio(b64),
        onLevel: (l) => this.cb.onMicLevel?.(l),
        onSpeech: (s) => this.onLocalSpeech(s),
        outputLevel: () => this.player?.level() ?? 0,
      });
      await mic.start(this.ctx);
      if (this.closing) {
        // closed while the microphone prompt was open: release the mic we just got
        mic.stop();
        return;
      }
    } catch (e) {
      if (this.closing) {
        mic?.stop();
        return;
      }
      console.warn("[live] audio start failed:", e);
      this.fail(e instanceof MicPermissionError ? e.message : "Audio couldn't start on this device. Please try again.");
      return;
    }
    this.startedAt = Date.now();
    this.lastActivity = Date.now();
    window.addEventListener("online", this.onlineHandler);
    document.addEventListener("visibilitychange", this.visibleHandler);
    void import("@google/genai");
    this.timers.push(
      setInterval(() => {
        if (this.closing) return;
        const idle = Date.now() - this.lastActivity;
        if (idle > SILENCE_END_MS) this.end("No one spoke for a while, so the conversation was ended.");
        // watchdog: a question got no answer at all in 12 s (and no tool is running): reconnect and ask again
        else if (this.awaitingSince && !this.pendingTools.size && Date.now() - this.awaitingSince > 12_000 && this.watchdogTries < 2) {
          this.watchdogTries++;
          this.awaitingSince = Date.now();
          this.reasked = ""; // allow the re-ask on the fresh connection
          this.handle = null;
          console.warn("[live] no answer in 12 s: reconnecting and asking again");
          this.reconnect("no answer");
        }
        // nothing came back for a turn that looked finished (e.g. it was only noise): go back to listening
        else if (this.state === "processing" && !this.pendingTools.size && !this.player?.playing && idle > 9000) this.set("listening");
        else if (Date.now() - this.startedAt > MAX_SESSION_MS) this.end("The conversation reached its 90-minute limit.");
      }, 3000)
    );
    try {
      if (localStorage.getItem("liveDebug") === "1") (window as unknown as { __liveConv: LiveConversation }).__liveConv = this;
    } catch {
      // storage blocked
    }
    await connecting;
  }

  private async fetchToken(): Promise<{ token: string; model: string }> {
    // a fresh conversation can use the token fetched while the screen was open: no wait at all
    if (!this.handle && !this.turns.some((t) => t.text.trim())) {
      const early = takePrefetched(`${this.voice}|${this.lang}`);
      const r = early ? await early : null;
      if (r && !this.skipRoutes.includes(r.route || "")) {
        this.route = r.route || "";
        return { token: r.token, model: r.model };
      }
    }
    const extra = this.cb.startContext();
    const res = await fetch("/api/live/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "start",
        voice: this.voice,
        lang: this.lang,
        resumeHandle: this.handle || undefined,
        skip: this.skipRoutes.length ? this.skipRoutes : undefined,
        history: this.handle ? undefined : this.turns.filter((t) => t.text.trim()).slice(-80).map((t) => ({ role: t.role, text: t.text.slice(0, 2000) })),
        ...extra,
      }),
    });
    const j = (await res.json().catch(() => ({}))) as { token?: string; model?: string; route?: string; message?: string };
    if (!res.ok || !j.token || !j.model) {
      const err = new Error(j.message || "Live voice can't connect right now.");
      (err as Error & { status?: number }).status = res.status;
      throw err;
    }
    if (this.route && j.route && j.route !== this.route) this.handle = null; // a handle only works on its own model
    this.route = j.route || "";
    return { token: j.token, model: j.model };
  }

  private async connect(): Promise<void> {
    if (this.connecting || this.closing) return;
    this.connecting = true;
    this.ready = false;
    const gen = ++this.generation;
    this.cb.onConn(this.turns.length || this.handle ? "reconnecting" : "connecting");
    try {
      const { token, model } = await this.fetchToken();
      if (this.closing || gen !== this.generation) return;
      const { GoogleGenAI } = await import("@google/genai");
      const ai = new GoogleGenAI({ apiKey: token, httpOptions: { apiVersion: "v1alpha" } });
      let opened!: () => void;
      const setupDone = new Promise<void>((r) => (opened = r));
      const session = await ai.live.connect({
        model,
        config: {},
        callbacks: {
          onmessage: (m: LiveServerMessage) => {
            if (gen !== this.generation) return;
            if (m.setupComplete) opened();
            this.onMessage(m);
          },
          onerror: () => {
            if (gen === this.generation) this.onDrop("connection error");
          },
          onclose: (e: CloseEvent) => {
            if (gen === this.generation) this.onDrop(e?.reason || `closed ${e?.code ?? ""}`, e?.code);
          },
        },
      });
      if (gen !== this.generation || this.closing) {
        session.close();
        return;
      }
      this.session = session;
      await Promise.race([setupDone, new Promise((_, rej) => setTimeout(() => rej(new Error("setup timeout")), 12_000))]);
      this.model = model;
      this.retry = 0;
      this.ready = true;
      this.bargePending = false;
      this.spokeWhileDown = false;
      const voiced = false;
      this.cb.onConn("connected", model);
      this.cb.onError(null);
      if (!this.greeted) {
        this.greeted = true;
        this.set("processing");
        session.sendClientContent({
          turns: [{ role: "user", parts: [{ text: "(The learner just opened a live voice conversation. Greet them warmly and briefly, by first name if you know it, and let them know they can ask you anything at all. Do not mention careers, studies or the app. One or two short sentences.)" }] }],
          turnComplete: true,
        });
      } else {
        // the connection dropped before the last question was answered: ask it again on the new connection
        const last = [...this.turns].reverse().find((t) => !t.ignored && t.text.trim());
        if (this.pendingQuestion) {
          // they finished a question while the connection was down: ask it now
          const q = this.pendingQuestion;
          this.pendingQuestion = "";
          this.set("processing");
          this.askModel(q);
        } else if (this.lastAsked && !this.lastAskAnswered && !this.lastAskResent && Date.now() - this.lastAskedAt < 90_000) {
          // the connection dropped before any answer arrived: send exactly the same request again (once)
          const q = this.lastAsked;
          this.set("processing");
          this.askModel(q);
          this.lastAskResent = true;
        } else if (last && last.role === "user" && !voiced && Date.now() - last.at < 60_000 && this.reasked !== last.id) {
          this.reasked = last.id; // once per question: never a loop
          this.set("processing");
          const results = this.lastToolResults && this.lastToolResults.at >= last.at ? this.lastToolResults.items : null;
          this.lastToolResults = null;
          const text = results
            ? `${last.text.trim()}\n\n(The connection dropped after your tools had already finished. Their results — use them, don't call the tools again: ${JSON.stringify(results).slice(0, 3000)}. Now answer them directly and naturally.)`
            : last.text.trim();
          session.sendRealtimeInput({ text });
        } else if (!this.player?.playing) this.set("listening");
      }
    } catch (e) {
      const status = (e as Error & { status?: number }).status;
      if (status === 401) return this.fail("Please log in again to use live voice.");
      if (gen !== this.generation) return; // a newer attempt already took over
      this.noteRefusal((e as Error)?.message || "");
      if (status === 429) return this.scheduleReconnect((e as Error).message);
      if (status === 503 && this.retry >= 1) {
        this.fail("Live voice has reached today's free limit — switching to standard voice…");
        this.cb.onUnavailable?.();
        return;
      }
      this.scheduleReconnect((e as Error)?.message || "Couldn't connect.");
    } finally {
      this.connecting = false;
    }
  }

  /** Quota refusals are per model: skip this route next time so the conversation moves to another model/key. */
  private noteRefusal(reason: string, code?: number) {
    const c = code ?? Number(/\(code (\d{4})\)/.exec(reason)?.[1] || 0);
    // out of quota (remembered until the daily reset) or this model rejects the config: use another route.
    // A plain "internal error" (also 1011) is a one-off on Google's side: reconnect to the same model.
    const quota = /quota|exceeded|exhaust|billing|resource_exhausted/i.test(reason);
    const unsupported = c === 1007 || /not supported/i.test(reason);
    if (this.route && (quota || unsupported)) {
      if (!this.skipRoutes.includes(this.route)) this.skipRoutes.push(this.route);
      if (quota) saveSkip(this.route);
      this.handle = null;
      this.retry = Math.max(0, this.retry - 1); // switching model isn't a failing connection
    }
  }

  private onDrop(reason: string, code?: number) {
    if (this.closing) return;
    console.warn(`[live] connection closed (${code ?? "?"}): ${reason}`);
    this.session = null;
    this.ready = false;
    this.noteRefusal(reason, code);
    // 1008 = policy (bad/expired token / handle) → the handle can't be reused; start fresh with the transcript.
    // An internal error usually comes from a tool round-trip: resuming would restore that broken state and fail
    // again, so the next session starts fresh with the transcript too.
    if (code === 1008 || /handle|resum|internal/i.test(reason)) this.handle = null;
    this.scheduleReconnect(reason);
  }

  private scheduleReconnect(reason: string) {
    if (this.closing || this.reconnectTimer) return;
    this.player?.flush();
    this.retry++;
    if (this.retry > 6) return this.fail("The connection keeps dropping. Check your internet and start again.");
    this.reconnects++;
    this.set("reconnecting");
    this.cb.onConn("reconnecting");
    if (this.retry > 2) this.cb.onError(`Reconnecting… (${reason.slice(0, 80)})`);
    const wait = this.retry <= 1 ? 150 : Math.min(8000, 400 * 2 ** (this.retry - 1));
    const go = () => {
      if (this.connecting) {
        this.reconnectTimer = setTimeout(go, 100); // the failed attempt is still unwinding
        return;
      }
      this.reconnectTimer = null;
      if (!this.closing && (navigator.onLine !== false || this.retry > 4)) void this.connect();
    };
    this.reconnectTimer = setTimeout(go, wait);
  }

  private reconnect(why: string) {
    if (this.closing) return;
    const old = this.session;
    this.session = null;
    this.ready = false;
    this.generation++;
    try {
      old?.close();
    } catch {
      // already closed
    }
    void why;
    this.retry = 0;
    void this.connect();
  }

  /** True only while the socket is OPEN (sending to a closing socket makes the browser log an error). */
  private socketOpen(): boolean {
    const ws = (this.session as unknown as { conn?: { ws?: WebSocket } } | null)?.conn?.ws;
    return Boolean(this.session) && (!ws || ws.readyState === 1);
  }


  /**
   * LISTENING (the person's side). The microphone is never streamed to the voice model. Instead:
   *   Silero VAD (browser) decides when they speak and pause  →  each pause, the turn's audio goes to our server,
   *   which asks Deepgram Nova-3 (Groq Whisper as fallback) what was said  →  if the words sound finished, the
   *   confirmed text is sent to Gemini Live as the person's turn (it thinks, speaks and acts); if they trail off
   *   ("what is the…"), we wait a little longer for the rest.
   * So the model always answers exactly what was said, the transcript is accurate, and noise never becomes a turn.
   */
  private sendAudio(b64: string) {
    if (this.closing) return;
    this.recent.push(b64);
    if (this.recent.length > 30) this.recent.shift();
    if (this.bargePending) {
      this.bargeBuf.push(b64);
      if (this.bargeBuf.length > 90) this.bargeBuf.shift();
      // not sure yet (or in a gap between words): Nova keeps talking (ducked)
      if (!this.userSpeaking || performance.now() - this.speechStartAt < BARGE_MS) return;
      // a real interruption: Nova stops at once and we start capturing what they say
      this.bargePending = false;
      if (this.bargeGapTimer) clearTimeout(this.bargeGapTimer);
      this.bargeGapTimer = null;
      this.stopSpeaking(true);
      this.openActivity(this.bargeBuf.splice(0));
      return;
    }
    if (this.activityOpen && this.turnPcm.length < 1880) {
      this.turnPcm.push(b64); // ≤ 60 s per turn
      // no pause for 6 s (a fan or hum can keep the detector "on"): check what was said anyway
      if (this.userSpeaking && performance.now() - this.lastHearAt > 6000 && this.turnPcm.length > 60) {
        this.lastHearAt = performance.now();
        this.pausedAt = performance.now();
        this.hearSeq++;
        this.hear(this.hearSeq, true);
      }
    }
  }

  /* ---------- turn-taking ---------- */
  /** the person's turn is being captured */
  private activityOpen = false;
  private endpointTimer: ReturnType<typeof setTimeout> | null = null;
  /** the last ~1 s of microphone audio, so the first syllable of a turn is never lost */
  private recent: string[] = [];
  /** the person's audio for the current turn */
  private turnPcm: string[] = [];
  private turnStartedAt = 0;
  /** bumps whenever the turn changes (new speech, finalised, cancelled): stale transcriptions are ignored */
  private hearSeq = 0;
  private pausedAt = 0;
  private lastHeard: { seq: number; text: string; confidence: number; spoken?: string; spokenConfidence?: number; level?: number } | null = null;
  /** how loud this person usually is when talking to Nova (learned from their accepted turns) */
  private voiceLevel = 0;
  private acceptedTurns = 0;

  /** Loudness of the speech in the current turn (the louder half of its voiced frames). */
  private turnLevel(): number {
    const levels: number[] = [];
    for (const c of this.turnPcm) {
      const b = Uint8Array.from(atob(c), (ch) => ch.charCodeAt(0));
      const v = new Int16Array(b.buffer, b.byteOffset, b.byteLength >> 1);
      let sum = 0;
      for (let i = 0; i < v.length; i++) sum += (v[i] / 32768) ** 2;
      const rms = Math.sqrt(sum / Math.max(1, v.length));
      if (rms > 0.008) levels.push(rms);
    }
    if (levels.length < 5) return 0;
    levels.sort((a, b) => b - a);
    const top = levels.slice(0, Math.ceil(levels.length / 2));
    return top.reduce((a, b) => a + b, 0) / top.length;
  }

  private openActivity(lead?: string[]) {
    if (this.activityOpen) return;
    this.activityOpen = true;
    this.turnStartedAt = Date.now();
    this.turnPcm = (lead && lead.length ? lead : this.recent.slice(-26)).slice();
    this.lastHeard = null;
    this.hearSeq++;
    this.lastHearAt = performance.now();
  }

  private pcmBytes(chunks: string[]): Uint8Array {
    const parts = chunks.map((c) => Uint8Array.from(atob(c), (ch) => ch.charCodeAt(0)));
    const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) {
      all.set(p, o);
      o += p.length;
    }
    return all;
  }

  /** What did they say so far? (Deepgram, Whisper fallback) — called at every pause. */
  private lastHearAt = 0;
  private hear(seq: number, forced = false) {
    this.lastHearAt = performance.now();
    const audio = this.pcmBytes(this.turnPcm);
    const gen = this.generation;
    void fetch(`/api/live/hear?lang=${this.lang}`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: audio as BodyInit })
      .then((r) => r.json())
      .then((j: { text?: string | null; confidence?: number; engine?: string | null; ms?: number; spoken?: string; spokenConfidence?: number }) => {
        if (this.closing || gen !== this.generation || seq !== this.hearSeq || !this.activityOpen) return;
        let text = (j.text || "").replace(/\s+/g, " ").trim();
        if (this.lang === "te")
          text = text.replace(/[ಀ-೿]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x80)).replace(/[ऀ-ॿ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x300));
        this.lastHeard = { seq, text, confidence: Number(j.confidence || 0), spoken: j.spoken, spokenConfidence: Number(j.spokenConfidence || 0), level: this.turnLevel() };
        try {
          if (localStorage.getItem("liveDebug") === "1") ((window as unknown as { __liveHear: unknown[] }).__liveHear ||= []).push({ text, conf: j.confidence, engine: j.engine, ms: j.ms });
        } catch {
          // storage blocked
        }
        // show what we heard so far, live
        if (text) {
          if (!this.userTurn) {
            this.userTurn = { id: uid(), role: "user", text: "", at: this.turnStartedAt };
            this.turns.push(this.userTurn);
          }
          this.userTurn.text = " " + text;
          this.emitTurns();
        }
        // they're talking again: wait for the next pause (unless the detector never pauses and the sentence is done)
        if (this.userSpeaking && !(forced && /[.?!।]$/.test(text))) return;
        const sinceStop = performance.now() - this.pausedAt;
        const wait = Math.max(0, this.endpointWait(text) - sinceStop);
        if (this.endpointTimer) clearTimeout(this.endpointTimer);
        this.endpointTimer = setTimeout(() => {
          this.endpointTimer = null;
          if ((!this.userSpeaking || forced) && seq === this.hearSeq) this.finishTurn();
        }, wait);
      })
      .catch(() => {
        if (seq === this.hearSeq && !this.userSpeaking) this.finishTurn();
      });
  }

  /** The turn is over: hand the confirmed words to the voice model (or drop them if they're noise / another language). */
  private finishTurn() {
    if (this.endpointTimer) clearTimeout(this.endpointTimer);
    this.endpointTimer = null;
    if (!this.activityOpen) return;
    this.activityOpen = false;
    this.hearSeq++;
    const heard = this.lastHeard;
    this.turnPcm = [];
    const text = (heard?.text || "").trim();
    const turn = this.userTurn;
    const letters = text.replace(/[^\p{L}]/gu, "").length;
    const foreign = letters >= 3 && foreignShare(text, this.lang) >= (this.lang === "en" ? 0.5 : 0.8);
    // Deepgram is very sure about real speech in the chosen language; noise, mumbles and other languages score low
    const unsure = !text || letters < 2 || (heard?.confidence ?? 0) < (this.lang === "en" ? 0.5 : 0.35);
    // which language was really spoken (strict modes): English mode ignores non-English, Hindi/Telugu ignore English
    const spoken = (heard?.spoken || "").toLowerCase();
    const sure = (heard?.spokenConfidence ?? 0) >= 0.75;
    // (in English mode, a confident English transcript always wins: Indian-accented English is still English)
    const otherLanguage =
      sure && spoken && (this.lang === "en" ? !spoken.startsWith("en") && (heard?.confidence ?? 0) < 0.85 : spoken.startsWith("en"));
    // a voice much quieter than theirs is someone/something else in the room (TV, other people)
    const level = heard?.level ?? 0;
    // "mm-hmm", "okay", "right"… on their own are listening noises, not questions
    const backchannel = /^(m+-?h?m+|hmm+|uh-?huh|ok(ay)?|right|yeah|yes|yep|sure|i see|got it|alright|accha|haan|avunu)[.!?, ]*$/i.test(text);
    const drop = (why: Record<string, unknown>) => {
      try {
        if (localStorage.getItem("liveDebug") === "1") ((window as unknown as { __liveDropped: unknown[] }).__liveDropped ||= []).push({ text, level, voiceLevel: this.voiceLevel, ...why });
      } catch {
        // storage blocked
      }
      if (turn) {
        turn.ignored = true;
        if (this.userTurn === turn) this.userTurn = null;
        this.emitTurns();
      }
      this.player?.setDucked(false);
      if (this.state === "processing" || this.state === "interrupted") this.set("listening");
    };
    if (foreign || unsure || otherLanguage || backchannel) return drop({ foreign, unsure, otherLanguage, backchannel });
    // Unusually quiet compared with how they normally talk: could be them speaking softly, or a TV / other people.
    // Volume can't tell those apart, so a fast language model judges whether it was said to Nova.
    const quiet = this.acceptedTurns >= 1 && this.voiceLevel > 0 && level > 0 && level < this.voiceLevel * 0.55;
    if (quiet) {
      // answer straight away (no waiting), and check in parallel; if it was background, the reply is withdrawn —
      // usually before a word of it is played
      const accepted = this.acceptTurn(text, turn, 0); // a quiet turn doesn't lower what "their voice" means
      const lastAi = [...this.turns].reverse().find((x) => x.role === "assistant" && !x.ignored && x.at < (accepted?.at ?? Date.now()))?.text || "";
      void fetch("/api/live/addressed", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, last: lastAi.slice(-300) }) })
        .then((r) => r.json())
        .catch(() => ({ addressed: true }))
        .then((j: { addressed?: boolean }) => {
          if (this.closing || j.addressed !== false || !accepted || accepted.ignored) return;
          accepted.ignored = true;
          for (const x of this.turns) if (x.role === "assistant" && x.at >= accepted.at) x.ignored = true;
          this.player?.flush();
          this.cutoff = this.generating;
          this.aiTurn = null;
          this.lastAskAnswered = true; // nothing to re-send
          this.acceptedTurns = Math.max(0, this.acceptedTurns - 1);
          if (this.lastAccepted?.turn === accepted) this.lastAccepted = null;
          this.emitTurns();
          try {
            if (localStorage.getItem("liveDebug") === "1") ((window as unknown as { __liveDropped: unknown[] }).__liveDropped ||= []).push({ text, background: true, withdrawn: true });
          } catch {
            // storage blocked
          }
          if (this.state !== "listening") this.set("listening");
        });
      return;
    }
    this.acceptTurn(text, turn, level);
  }

  /** remembered so a late continuation ("… for gold?") can be joined to the question it finishes */
  private lastAccepted: { turn: LiveTurn; text: string; at: number } | null = null;

  private acceptTurn(heardText: string, turn: LiveTurn | null, level: number): LiveTurn {
    let text = heardText;
    if (this.player?.playing) this.stopSpeaking(true); // they said something real over Nova: it stops and listens
    if (level > 0) this.voiceLevel = this.voiceLevel ? this.voiceLevel * 0.7 + level * 0.3 : level;
    this.acceptedTurns++;
    let t = turn || { id: uid(), role: "user" as const, text: "", at: this.turnStartedAt };
    if (!turn) this.turns.push(t);
    // A pause cut the question in two ("What is the chemical symbol" … "for gold?"): join them and ask the whole
    // question (it replaces the answer to the first half).
    const prev = this.lastAccepted;
    const continuation = /^(for|of|in|on|to|and|or|with|from|about|but|than|that|which|who|whose|where|when|because|so|then|at|by|into|like|as)\b/i;
    if (prev && Date.now() - prev.at < 8000 && continuation.test(text) && !prev.turn.ignored) {
      text = `${prev.text.replace(/[.?!।]+$/, "")} ${text.charAt(0).toLowerCase()}${text.slice(1)}`;
      t.ignored = true;
      t = prev.turn;
      this.stopSpeaking(false);
    }
    t.text = " " + text;
    this.lastAccepted = { turn: t, text, at: Date.now() };
    this.userTurn = null;
    this.aiTurn = null;
    this.heardThisTurn = true;
    this.speechEndAt = this.pausedAt; // latency counts from when they stopped talking
    this.lastActivity = Date.now();
    this.emitTurns();
    this.set("processing");
    // a short follow-up right after a worked-out answer ("and what about after 20 years?") is worked out too
    const followUp = Date.now() - this.lastThinkingAt < 120_000 && /^(and\b|what about|what if|how about|instead|then\b|for \d|with \d|same\b|if it|if i|now\b)/i.test(text.trim());
    if (this.cb.think && (NEEDS_THINKING.test(text) || WANTS_DETAIL.test(text) || followUp)) void this.askWithThinking(text);
    else this.askModel(text);
    return t;
  }

  /**
   * Hard questions are worked out BEFORE the voice model is involved: it says a short filler at once, the thinking
   * model (Gemini text → Groq) computes the answer, then the voice model just says that answer. No tool round-trip
   * with the voice model (that round-trip is where Google's live service most often drops the connection).
   */
  private lastThinkingAt = 0;
  private async askWithThinking(text: string) {
    this.lastThinkingAt = Date.now();
    const gen = this.generation;
    this.askModel(`${text}\n\n(Say only a very short, natural filler such as "Let me think that through." — nothing else, and do not call any tool; the full answer follows in a moment.)`);
    const detail = WANTS_DETAIL.test(text);
    let result: { answer: string; written: boolean } | null = null;
    try {
      result = await Promise.race([this.cb.think!(text, detail), new Promise<null>((r) => setTimeout(() => r(null), 45_000))]);
    } catch {
      result = null;
    }
    const answer = result?.answer || null;
    const inChat = Boolean(result?.written);
    const sayIt = (a: string) =>
      `(Your thinking already worked out the answer to "${text.slice(0, 300)}". Now say ${detail ? "ALL of it — the complete explanation, every step, without shortening" : "it naturally"}, keeping every number exactly as given.${inChat ? " A written version is in the chat — mention that in a few words." : " Don't mention the chat."} Answer: ${a})`;
    if (this.closing || gen !== this.generation) {
      if (answer) this.pendingQuestion = sayIt(answer);
      return;
    }
    // wait for the filler to finish so the answer isn't cut into it
    for (let i = 0; i < 40 && (this.player?.playing || this.generating); i++) await new Promise((r) => setTimeout(r, 150));
    if (this.closing) return;
    this.askModel(answer ? sayIt(answer) : `${text}\n\n(Answer this carefully and completely yourself now${detail ? ", step by step, in full" : ""}.)`);
  }

  /** Send the person's words to the voice model; a new turn interrupts whatever it was still saying. */
  /** when the last question was sent (0 = answered); the watchdog re-asks if nothing comes back */
  private awaitingSince = 0;
  private watchdogTries = 0;
  /** the last thing sent to the voice model and whether any answer to it has arrived (re-sent after a drop) */
  private lastAsked = "";
  private lastAskedAt = 0;
  private lastAskAnswered = true;
  private lastAskResent = false;
  private askModel(text: string) {
    this.awaitingSince = Date.now();
    this.watchdogTries = 0;
    this.lastAsked = text;
    this.lastAskedAt = Date.now();
    this.lastAskAnswered = false;
    this.lastAskResent = false;
    if (!this.socketOpen() || !this.ready) {
      this.pendingQuestion = text; // sent as soon as the connection is back
      return;
    }
    try {
      this.session?.sendRealtimeInput({ text });
    } catch {
      this.pendingQuestion = text;
    }
  }
  private pendingQuestion = "";

  /**
   * How long to wait after they stop before answering: short when the sentence sounds finished, longer when it
   * trails off ("what is the…", "and", "um") — a thinking pause, not the end of the turn.
   */
  private endpointWait(heard?: string): number {
    const text = (heard ?? this.userTurn?.text ?? "").trim().toLowerCase();
    if (!text) return 300;
    if (/(\b(the|a|an|of|to|and|or|but|in|on|at|for|with|is|are|was|were|be|what's|whats|what|which|who|how|my|your|um+|uh+|er+|like|so|because|if|when|that|about|from|than|then|tell me|i want|i need|can you|could you)|,)$/.test(text)) return 1600;
    if (/[.?!।]$/.test(text)) return text.split(/\s+/).length <= 4 ? 700 : 350; // punctuated; very short ones may still continue
    // Hindi/Telugu transcripts often come without punctuation: give them a little longer
    const extra = this.lang === "en" ? 0 : 300;
    return (text.split(/\s+/).length <= 2 ? 1300 : 750) + extra; // no full stop: probably not done yet
  }

  private closeActivity() {
    // muted / reset: drop the half-captured turn
    if (this.endpointTimer) clearTimeout(this.endpointTimer);
    this.endpointTimer = null;
    this.activityOpen = false;
    this.hearSeq++;
    this.turnPcm = [];
  }

  /** Stop Nova's current reply right now: silence, keep only what was actually heard in the transcript. */
  private stopSpeaking(byVoice: boolean) {
    const frac = this.player?.playedFraction() ?? 1;
    this.player?.flush();
    this.held = [];
    if (this.aiTurn) {
      const words = this.aiTurn.text.trim().split(/\s+/);
      const keep = Math.max(1, Math.ceil(words.length * frac));
      if (keep < words.length) this.aiTurn.text = words.slice(0, keep).join(" ") + "…";
      this.aiTurn.interrupted = true;
      this.aiTurn = null;
      this.emitTurns();
    }
    this.cutoff = this.generating;
    this.set(byVoice ? "interrupted" : "listening");
    if (byVoice) {
      if (this.interruptTimer) clearTimeout(this.interruptTimer);
      this.interruptTimer = setTimeout(() => this.state === "interrupted" && this.set("listening"), 900);
    }
  }

  private onLocalSpeech(speaking: boolean) {
    this.userSpeaking = speaking;
    this.cb.onUserSpeaking?.(speaking);
    if (speaking) {
      this.lastActivity = Date.now();
      const replyPending = this.state === "processing" && this.speechEndAt > 0;
      if (this.endpointTimer) {
        // they carried on after a pause: same turn
        clearTimeout(this.endpointTimer);
        this.endpointTimer = null;
      }
      if (this.activityOpen) {
        this.hearSeq++; // the transcription of the pause is out of date now
        return;
      }
      if (this.bargePending && this.bargeGapTimer) {
        // talking over Nova with small gaps between words ("for … gold"): it all counts as one stretch of speech
        clearTimeout(this.bargeGapTimer);
        this.bargeGapTimer = null;
        return;
      }
      this.speechEndAt = 0;
      this.speechStartAt = performance.now();
      // Nova is busy (speaking, streaming, running a tool, or about to answer): duck its voice and hold their
      // audio until it's clearly an interruption — a "hmm", "okay" or cough shouldn't stop it
      if (this.player?.playing || this.generating || this.pendingTools.size > 0 || replyPending) {
        this.bargePending = true;
        this.bargeBuf = this.recent.slice(-26);
        this.player?.setDucked(true);
        if (this.duckTimer) clearTimeout(this.duckTimer);
        this.duckTimer = setTimeout(() => this.player?.setDucked(false), 1500);
      } else {
        this.openActivity();
      }
    } else if (this.bargePending) {
      // they stopped: if they don't carry on within ~0.6 s it was only a short acknowledgement ("mm-hmm", a cough)
      // and Nova carries on at full volume
      if (this.bargeGapTimer) clearTimeout(this.bargeGapTimer);
      this.bargeGapTimer = setTimeout(() => {
        this.bargeGapTimer = null;
        if (!this.bargePending || this.userSpeaking) return;
        this.bargePending = false;
        const buf = this.bargeBuf.splice(0);
        if (buf.length < 34) {
          // too short to be words (a click, breath): Nova carries on at full volume
          if (this.duckTimer) clearTimeout(this.duckTimer);
          this.player?.setDucked(false);
          return;
        }
        // short speech over Nova: judge by WHAT was said, not how long — "mm-hmm" / "okay" are ignored (Nova
        // carries on), real words ("for gold?", "no", "stop") interrupt and are answered
        if (this.duckTimer) clearTimeout(this.duckTimer);
        this.player?.setDucked(true);
        this.openActivity(buf);
        this.pausedAt = performance.now();
        this.hearSeq++;
        this.hear(this.hearSeq);
      }, 500);
    } else if (this.activityOpen) {
      // a pause: find out what they've said so far, then decide whether the turn is over
      this.pausedAt = performance.now();
      this.hearSeq++;
      this.hear(this.hearSeq);
    }
  }

  private onMessage(m: LiveServerMessage) {
    if (m.sessionResumptionUpdate?.resumable && m.sessionResumptionUpdate.newHandle) this.handle = m.sessionResumptionUpdate.newHandle;
    if (m.goAway) {
      // the server is about to close this connection: move to a fresh one now, keeping the context
      setTimeout(() => this.reconnect("goAway"), 50);
    }
    if (m.toolCall?.functionCalls?.length || m.serverContent?.modelTurn || m.serverContent?.outputTranscription) {
      this.awaitingSince = 0; // it's answering
      if (!this.cutoff) this.lastAskAnswered = true;
    }
    if (m.toolCall?.functionCalls?.length) void this.handleTools(m.toolCall.functionCalls);
    if (m.toolCallCancellation?.ids) m.toolCallCancellation.ids.forEach((id) => this.pendingTools.delete(id));

    const sc = m.serverContent;
    if (!sc) return;
    if (sc.interrupted) {
      this.cutoff = false; // the server stopped the old reply; what comes next answers the new question
      // its tool calls were cancelled with it: answering them later makes the server drop the connection
      this.pendingTools.clear();
      this.held = [];
      this.player?.flush();
      if (this.aiTurn) {
        this.aiTurn.interrupted = true;
        this.aiTurn = null;
        this.emitTurns();
      }
      this.set("interrupted");
      if (this.interruptTimer) clearTimeout(this.interruptTimer);
      this.interruptTimer = setTimeout(() => this.state === "interrupted" && this.set("listening"), 900);
    }
    // (the person's words come from Deepgram now; the model's own input transcription isn't used)
    const heard = "" as string;
    if (heard) {
      this.lastActivity = Date.now();
      if (!this.userTurn) {
        this.userTurn = { id: uid(), role: "user", text: "", at: Date.now() };
        this.turns.push(this.userTurn);
        // a new learner turn ends the previous counsellor turn
        this.aiTurn = null;
      }
      // once Whisper's fuller transcript has replaced the line, the quick transcript's late fragments are ignored
      if (!this.userTurn.refined) this.userTurn.text = (this.userTurn.text + heard).replace(/\s+/g, " ");
      // Telugu speech is sometimes written in Kannada or Devanagari letters: shift it back to Telugu letters
      // (Indian scripts sit at parallel code points, so Devanagari and Kannada map straight onto Telugu letters)
      if (this.lang === "te")
        this.userTurn.text = this.userTurn.text
          .replace(/[\u0C80-\u0CFF]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x80))
          .replace(/[\u0900-\u097F]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x300));
      // strict language mode: speech that isn't in the call's language (or English) is not for Nova
      const letters = this.userTurn.text.replace(/[^\p{L}]/gu, "").length;
      if (letters >= (this.lang === "en" ? 6 : 3) && foreignShare(this.userTurn.text, this.lang) >= 0.8) {
        if (!this.userTurn.ignored) {
          this.userTurn.ignored = true;
          this.suppress = true;
          this.held = [];
          this.player?.flush();
          // a reply that already started for this speech is withdrawn too
          // …only the reply still in progress (started after the last finished turn) belongs to this speech
          for (const t of this.turns) if (t.role === "assistant" && t.at > this.lastTurnDoneAt) t.ignored = true;
          this.aiTurn = null;
        }
      } else if (this.userTurn.ignored && foreignShare(this.userTurn.text, this.lang) < 0.5) {
        this.userTurn.ignored = false;
        this.suppress = false;
      }
      if (letters >= 2 && !this.userTurn.ignored) {
        this.heardThisTurn = true;
        if (this.held.length) this.releaseHeld();
      }
      this.emitTurns();
    }
    if (sc.modelTurn?.parts?.length || sc.outputTranscription?.text) this.generating = true;
    if (sc.turnComplete || sc.interrupted) this.generating = false;
    for (const p of sc.modelTurn?.parts || []) {
      if (p.inlineData?.data && p.inlineData.mimeType?.startsWith("audio") && !this.suppress && !this.cutoff) {
        const rate = Number(/rate=(\d+)/.exec(p.inlineData.mimeType)?.[1]) || 24000;
        const answering = this.turns.some((t) => t.role === "user");
        if (this.held.length || !this.gateOpen || (answering && !this.heardThisTurn && !this.player?.playing)) {
          // hold the start of this reply until we know what it answers is in the call's language
          this.held.push({ data: p.inlineData.data, rate });
          if (!this.holdTimer) this.holdTimer = setTimeout(() => this.releaseHeld(), 1500);
        } else this.player?.enqueue(p.inlineData.data, rate);
        this.userTurn = null;
      }
    }
    const said = this.suppress || this.cutoff ? "" : sc.outputTranscription?.text;
    if (said) {
      this.userTurn = null;
      if (!this.aiTurn) {
        this.aiTurn = { id: uid(), role: "assistant", text: "", at: Date.now() };
        this.turns.push(this.aiTurn);
        if (!this.player?.playing) this.player?.markResponse();
      }
      this.aiTurn.text = (this.aiTurn.text + said).replace(/\*\*|__|`|#+ /g, "").replace(/\s+/g, " ");
      this.emitTurns();
    }
    if (sc.turnComplete && this.cutoff) {
      // the end of the reply that was cut off: nothing of it is shown or played
      this.cutoff = false;
      this.aiTurn = null;
      if (!this.player?.playing && this.state !== "interrupted") this.set(this.userTurn ? "processing" : "listening");
      return;
    }
    if (sc.turnComplete) {
      const lastUser = [...this.turns].reverse().find((t) => t.role === "user" && !t.ignored);
      if (lastUser && this.aiTurn) this.cb.onTurnDone?.(lastUser.text, this.toolsThisTurn || this.pendingTools.size > 0);
      this.toolsThisTurn = false;
      this.heardThisTurn = false;
      this.lastTurnDoneAt = Date.now();
      if (this.held.length && !this.suppress) this.releaseHeld();
    }
    if (sc.turnComplete && this.suppress) {
      this.suppress = false;
      this.held = [];
      this.aiTurn = null;
      this.userTurn = null;
      if (!this.player?.playing && this.state !== "interrupted") this.set("listening");
      return;
    }
    if (sc.turnComplete) {
      // Backup for the end_conversation tool: the learner said goodbye and the counsellor said goodbye back.
      // (the last two things they said, within the last 30 s: "that's all for now" … "thanks, bye")
      const recentUser = this.turns.filter((t) => t.role === "user" && Date.now() - t.at < 30_000).slice(-2);
      if (this.aiTurn && recentUser.some((t) => GOODBYE_USER.test(t.text)) && GOODBYE_AI.test(this.aiTurn.text)) this.endAfterSpeech();
      this.aiTurn = null;
      this.userTurn = null;
      this.lastActivity = Date.now();
      if (!this.player?.playing && this.state !== "interrupted") this.set(this.pendingTools.size ? "processing" : "listening");
    }
  }

  private toolsThisTurn = false;
  private spokeWhileDown = false;
  private reasked = "";
  private lastToolResults: { at: number; items: { name: string; response: Record<string, unknown> }[] } | null = null;
  private async handleTools(calls: { id?: string; name?: string; args?: Record<string, unknown> }[]) {
    this.toolsThisTurn = true;
    this.set("processing");
    try {
      if (localStorage.getItem("liveDebug") === "1") ((window as unknown as { __liveCalls: unknown[] }).__liveCalls ||= []).push(...calls.map((c) => ({ name: c.name, at: Date.now() })));
    } catch {
      // storage blocked
    }
    const responses = await Promise.all(
      calls.map(async (c) => {
        const id = c.id || uid();
        this.pendingTools.add(id);
        let response: Record<string, unknown>;
        try {
          response = await Promise.race([
            this.cb.runTool(c.name || "", c.args || {}),
            new Promise<Record<string, unknown>>((r) =>
              setTimeout(() => r({ status: "timeout", note: "That took too long; tell them briefly and offer another way." }), /^run_/.test(c.name || "") ? 150_000 : c.name === "think_deeply" ? 60_000 : 45_000)
            ),
          ]);
        } catch {
          response = { status: "error", note: "That action failed; tell the learner briefly." };
        }
        const cancelled = !this.pendingTools.has(id);
        this.pendingTools.delete(id);
        return cancelled ? null : { id, name: c.name, response };
      })
    );
    const ok = responses.filter(Boolean) as { id: string; name?: string; response: Record<string, unknown> }[];
    // kept briefly: if the server drops the connection while taking these results (it sometimes does), the new
    // connection is given the results directly instead of running the tools again
    if (ok.length) this.lastToolResults = { at: Date.now(), items: ok.map((o) => ({ name: o.name || "", response: o.response })) };
    if (ok.length && this.socketOpen() && !this.closing) {
      try {
        this.session?.sendToolResponse({ functionResponses: ok });
      } catch {
        // connection dropped; reconnect will continue the conversation
      }
    }
  }

  private endingSoon = false;
  /** End once the counsellor has finished speaking (goodbye). */
  endAfterSpeech(maxWaitMs = 12_000) {
    if (this.endingSoon || this.closing) return;
    this.endingSoon = true;
    const started = Date.now();
    const tick = () => {
      if (this.closing) return;
      if (this.userSpeaking) {
        // they kept talking: don't hang up on them
        this.endingSoon = false;
        return;
      }
      if ((this.player?.playing || Date.now() - started < 1800) && Date.now() - started < maxWaitMs) setTimeout(tick, 250);
      else setTimeout(() => !this.closing && this.end("goodbye"), 400);
    };
    setTimeout(tick, 300);
  }

  setMuted(m: boolean) {
    this.mic?.setMuted(m);
    if (m) {
      this.bargePending = false;
      this.closeActivity();
    }
  }

  setVolume(v: number) {
    this.player?.setVolume(v);
  }

  setSensitivity(s: number) {
    if (this.mic) this.mic.sensitivity = s;
  }

  /** Change the counsellor's voice mid-conversation: reconnects with the same context. */
  setVoice(v: LiveVoiceId) {
    if (v === this.voice) return;
    this.voice = v;
    if (this.state !== "idle" && this.state !== "ended" && this.state !== "error") {
      this.player?.flush();
      this.reconnect("voice change");
    }
  }

  /** Switch the call language: reconnects with the conversation so far. */
  setLang(l: LiveLang) {
    if (l === this.lang) return;
    this.lang = l;
    this.handle = null; // the language lives in the session config, so start a fresh session with the transcript
    if (this.state !== "idle" && this.state !== "ended" && this.state !== "error") {
      this.player?.flush();
      this.reconnect("language change");
    }
  }

  /** The person pressed "Interrupt": cut the current answer now (and drop the rest still streaming in). */
  interrupt() {
    if (!this.player?.playing && this.state !== "speaking") return;
    this.bargePending = false;
    this.stopSpeaking(false);
  }

  get durationMs() {
    return this.startedAt ? Date.now() - this.startedAt : 0;
  }

  private fail(message: string) {
    this.cb.onError(message);
    this.set("error");
    this.cb.onConn("offline");
    this.teardown();
  }

  end(reason = "ended") {
    if (this.closing && this.state === "ended") return;
    const seconds = this.durationMs / 1000;
    this.teardown();
    this.set("ended");
    this.cb.onConn("offline");
    if (seconds > 0) {
      void fetch("/api/live/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "end",
          seconds,
          turns: this.turns.length,
          reconnects: this.reconnects,
          lang: this.lang,
          memoryEnabled: this.cb.startContext().memoryEnabled !== false,
          // what was said, for the summary kept in long-term memory (only what they actually heard)
          transcript: this.turns
            .filter((t) => !t.ignored && t.text.trim())
            .slice(-60)
            .map((t) => ({ role: t.role, text: cleanForLang(t.text, this.lang).slice(0, 600) })),
        }),
        keepalive: true,
      }).catch(() => undefined);
    }
    this.cb.onEnded?.(reason);
  }

  private teardown() {
    this.closing = true;
    ALIVE.delete(this);
    this.generation++;
    this.timers.forEach(clearInterval);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.timers = [];
    if (this.interruptTimer) clearTimeout(this.interruptTimer);
    if (this.duckTimer) clearTimeout(this.duckTimer);
    if (this.holdTimer) clearTimeout(this.holdTimer);
    if (this.gateTimer) clearTimeout(this.gateTimer);
    if (this.endpointTimer) clearTimeout(this.endpointTimer);
    this.held = [];
    window.removeEventListener("online", this.onlineHandler);
    document.removeEventListener("visibilitychange", this.visibleHandler);
    const sess = this.session;
    this.session = null;
    try {
      sess?.close();
    } catch {
      // ignore
    }
    this.player?.kill();
    this.mic?.stop();
    this.mic = null;
    const ctx = this.ctx;
    this.ctx = null;
    if (ctx && ctx.state !== "closed") void ctx.close().catch(() => undefined);
  }
}
