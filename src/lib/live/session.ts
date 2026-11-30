"use client";

import type { LiveServerMessage, Session } from "@google/genai";
import { MicCapture, MicPermissionError, Player } from "./audio";
import { LiveLang, LiveTurn, LiveVoiceId, foreignShare } from "../live-voices";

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
  startContext: () => { sessionState?: unknown; screen?: string; memoryEnabled?: boolean };
  onEnded?: (reason: string) => void;
}

const SILENCE_END_MS = 6 * 60_000; // nobody spoke for 6 minutes → end politely
const MAX_SESSION_MS = 90 * 60_000;
const GOODBYE_USER = /\b(bye|goodbye|good night|see you|that'?s all|i'?m done|talk (to you )?later|end (the )?(call|conversation))\b/i;
const GOODBYE_AI = /\b(bye|goodbye|take care|see you|good night|talk soon)\b/i;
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
  private session: Session | null = null;
  private handle: string | null = null;
  /** key+model routes refused for quota in this conversation; the server picks another */
  private skipRoutes: string[] = [];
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
  private onlineHandler = () => this.state === "reconnecting" && this.reconnect("network back");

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
    this.cb.onTurns(this.turns.filter((t) => !t.ignored));
  }

  /** the current input is in another language than the call's: its reply is not played or shown */
  private suppress = false;

  /** Start: microphone permission, audio graph, then the live connection. Must be called from a user gesture. */
  async start() {
    for (const other of [...ALIVE]) if (other !== this) other.end("restart");
    ALIVE.add(this);
    this.closing = false;
    this.set("connecting");
    this.cb.onError(null);
    let mic: MicCapture | null = null;
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AC({ latencyHint: "interactive" });
      if (this.ctx.state === "suspended") await this.ctx.resume();
      this.player = new Player(this.ctx);
      this.player.onStart = () => {
        if (!this.closing) this.set("speaking");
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
    this.timers.push(
      setInterval(() => {
        if (this.closing) return;
        const idle = Date.now() - this.lastActivity;
        if (idle > SILENCE_END_MS) this.end("No one spoke for a while, so the conversation was ended.");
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
    await this.connect();
  }

  private async fetchToken(): Promise<{ token: string; model: string }> {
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
      // replay what the learner said while we were reconnecting (only the last few seconds matter)
      const backlog = this.pendingAudio.splice(0);
      const voiced = this.greeted && backlog.length > 0;
      if (voiced) for (const b of backlog) session.sendRealtimeInput({ audio: { data: b, mimeType: "audio/pcm;rate=16000" } });
      this.cb.onConn("connected", model);
      this.cb.onError(null);
      if (!this.greeted) {
        this.greeted = true;
        this.set("processing");
        session.sendClientContent({
          turns: [{ role: "user", parts: [{ text: "(The learner just opened a live voice conversation. Greet them warmly and briefly, by first name if you know it, and let them know they can ask you anything at all. Do not mention careers, studies or the app. One or two short sentences.)" }] }],
          turnComplete: true,
        });
      } else if (!this.player?.playing) {
        this.set("listening");
      }
    } catch (e) {
      const status = (e as Error & { status?: number }).status;
      if (status === 401) return this.fail("Please log in again to use live voice.");
      if (gen !== this.generation) return; // a newer attempt already took over
      this.noteRefusal((e as Error)?.message || "");
      if (status === 429) return this.scheduleReconnect((e as Error).message);
      if (status === 503 && this.retry >= 1) return this.fail((e as Error).message);
      this.scheduleReconnect((e as Error)?.message || "Couldn't connect.");
    } finally {
      this.connecting = false;
    }
  }

  /** Quota refusals are per model: skip this route next time so the conversation moves to another model/key. */
  private noteRefusal(reason: string, code?: number) {
    const c = code ?? Number(/\(code (\d{4})\)/.exec(reason)?.[1] || 0);
    // 1011 = quota for this model; 1007 = this model rejects part of the config → both mean "use another route"
    if (this.route && (c === 1011 || c === 1007 || /quota|exceeded|exhaust|resource|rate|not supported/i.test(reason))) {
      if (!this.skipRoutes.includes(this.route)) this.skipRoutes.push(this.route);
      this.handle = null;
      this.retry = Math.max(0, this.retry - 1); // switching model isn't a failing connection
    }
  }

  private onDrop(reason: string, code?: number) {
    if (this.closing) return;
    this.session = null;
    this.ready = false;
    this.noteRefusal(reason, code);
    // 1008 = policy (bad/expired token / handle) → the handle can't be reused; start fresh with the transcript
    if (code === 1008 || /handle|resum/i.test(reason)) this.handle = null;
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

  /** Microphone audio captured while (re)connecting: replayed once the new connection is ready, so words said
   *  during a network blip aren't lost. ~6 s max. */
  private pendingAudio: string[] = [];

  private sendAudio(b64: string) {
    if (this.closing) return;
    if (!this.socketOpen() || !this.ready) {
      if (this.state === "reconnecting" || this.state === "connecting" || this.connecting) {
        this.pendingAudio.push(b64);
        if (this.pendingAudio.length > 190) this.pendingAudio.shift();
      }
      return;
    }
    try {
      this.session?.sendRealtimeInput({ audio: { data: b64, mimeType: "audio/pcm;rate=16000" } });
    } catch {
      // socket closing; the reconnect path takes over
    }
  }

  private onLocalSpeech(speaking: boolean) {
    this.userSpeaking = speaking;
    this.cb.onUserSpeaking?.(speaking);
    if (speaking) {
      this.lastActivity = Date.now();
      // The learner talks over the counsellor: lower its voice at once; the server confirms the interruption.
      if (this.player?.playing) {
        this.player.setDucked(true);
        if (this.duckTimer) clearTimeout(this.duckTimer);
        this.duckTimer = setTimeout(() => this.player?.setDucked(false), 1500);
      }
    } else if (this.state === "listening" && this.userTurn) {
      // they paused: the model is about to answer
      setTimeout(() => {
        if (this.state === "listening" && !this.userSpeaking && this.userTurn) this.set("processing");
      }, 450);
    }
  }

  private onMessage(m: LiveServerMessage) {
    if (m.sessionResumptionUpdate?.resumable && m.sessionResumptionUpdate.newHandle) this.handle = m.sessionResumptionUpdate.newHandle;
    if (m.goAway) {
      // the server is about to close this connection: move to a fresh one now, keeping the context
      setTimeout(() => this.reconnect("goAway"), 50);
    }
    if (m.toolCall?.functionCalls?.length) void this.handleTools(m.toolCall.functionCalls);
    if (m.toolCallCancellation?.ids) m.toolCallCancellation.ids.forEach((id) => this.pendingTools.delete(id));

    const sc = m.serverContent;
    if (!sc) return;
    if (sc.interrupted) {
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
    const heard = sc.inputTranscription?.text;
    if (heard) {
      this.lastActivity = Date.now();
      if (!this.userTurn) {
        this.userTurn = { id: uid(), role: "user", text: "", at: Date.now() };
        this.turns.push(this.userTurn);
        // a new learner turn ends the previous counsellor turn
        this.aiTurn = null;
      }
      this.userTurn.text = (this.userTurn.text + heard).replace(/\s+/g, " ");
      // Telugu speech is sometimes written in the parallel Kannada block: shift it back to Telugu letters
      if (this.lang === "te") this.userTurn.text = this.userTurn.text.replace(/[\u0C80-\u0CFF]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x80));
      // strict language mode: speech that isn't in the call's language (or English) is not for Nova
      const letters = this.userTurn.text.replace(/[^\p{L}]/gu, "").length;
      if (letters >= 3 && foreignShare(this.userTurn.text, this.lang) >= 0.8) {
        if (!this.userTurn.ignored) {
          this.userTurn.ignored = true;
          this.suppress = true;
          this.player?.flush();
          if (this.aiTurn) {
            this.aiTurn.ignored = true;
            this.aiTurn = null;
          }
        }
      } else if (this.userTurn.ignored && foreignShare(this.userTurn.text, this.lang) < 0.5) {
        this.userTurn.ignored = false;
        this.suppress = false;
      }
      this.emitTurns();
    }
    for (const p of sc.modelTurn?.parts || []) {
      if (p.inlineData?.data && p.inlineData.mimeType?.startsWith("audio") && !this.suppress) {
        const rate = Number(/rate=(\d+)/.exec(p.inlineData.mimeType)?.[1]) || 24000;
        this.player?.enqueue(p.inlineData.data, rate);
        this.userTurn = null;
      }
    }
    const said = this.suppress ? "" : sc.outputTranscription?.text;
    if (said) {
      this.userTurn = null;
      if (!this.aiTurn) {
        this.aiTurn = { id: uid(), role: "assistant", text: "", at: Date.now() };
        this.turns.push(this.aiTurn);
      }
      this.aiTurn.text = (this.aiTurn.text + said).replace(/\*\*|__|`|#+ /g, "").replace(/\s+/g, " ");
      this.emitTurns();
    }
    if (sc.turnComplete && this.suppress) {
      this.suppress = false;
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

  private async handleTools(calls: { id?: string; name?: string; args?: Record<string, unknown> }[]) {
    this.set("processing");
    const responses = await Promise.all(
      calls.map(async (c) => {
        const id = c.id || uid();
        this.pendingTools.add(id);
        let response: Record<string, unknown>;
        try {
          response = await Promise.race([
            this.cb.runTool(c.name || "", c.args || {}),
            new Promise<Record<string, unknown>>((r) =>
              setTimeout(() => r({ status: "timeout", note: "That took too long; tell them briefly and offer another way." }), /^run_/.test(c.name || "") ? 150_000 : 45_000)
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
    if (m && this.socketOpen()) {
      try {
        this.session?.sendRealtimeInput({ audioStreamEnd: true });
      } catch {
        // ignore
      }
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

  /** Learner pressed the avatar / "stop talking": cut the current answer. */
  interrupt() {
    if (!this.player?.playing) return;
    this.player.flush();
    if (this.aiTurn) this.aiTurn.interrupted = true;
    this.aiTurn = null;
    this.emitTurns();
    this.set("listening");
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
        body: JSON.stringify({ action: "end", seconds, turns: this.turns.length, reconnects: this.reconnects }),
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
    window.removeEventListener("online", this.onlineHandler);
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
