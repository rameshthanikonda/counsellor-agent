"use client";

/**
 * Audio for the live voice conversation.
 * - MicCapture: microphone → 16 kHz 16-bit PCM chunks (AudioWorklet), plus a live level for the UI and a local
 *   voice-activity signal. While the counsellor is speaking, quiet frames (its own echo) are sent as silence so it
 *   doesn't interrupt itself, but a real voice gets through and interrupts it.
 * - Player: plays the counsellor's 24 kHz PCM stream gap-free, can be flushed instantly on interruption, and exposes
 *   an analyser that drives the avatar's lip-sync from the sound actually coming out of the speakers.
 */


import { SileroVad } from "./silero";

export function bytesToBase64(buf: ArrayBuffer): string {
  const b = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, Array.from(b.subarray(i, i + 0x8000)));
  return btoa(s);
}

function base64ToInt16(b64: string): Int16Array {
  const bin = atob(b64);
  const out = new Int16Array(bin.length >> 1);
  for (let i = 0; i < out.length; i++) {
    const lo = bin.charCodeAt(i * 2);
    const hi = bin.charCodeAt(i * 2 + 1);
    let v = (hi << 8) | lo;
    if (v >= 0x8000) v -= 0x10000;
    out[i] = v;
  }
  return out;
}

export class MicPermissionError extends Error {}

export interface MicCallbacks {
  /** A 32 ms chunk of 16 kHz PCM, base64. */
  onChunk: (b64: string) => void;
  /** 0..1 smoothed input level. */
  onLevel?: (level: number) => void;
  /** Local voice activity (for instant UI feedback and ducking). */
  onSpeech?: (speaking: boolean) => void;
  /** How loud the counsellor currently is (0..1), for the echo guard. */
  outputLevel?: () => number;
}

export class MicCapture {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: AudioWorkletNode | null = null;
  private src: MediaStreamAudioSourceNode | null = null;
  private muted = false;
  private noise = 0.006;
  private level = 0;
  private speaking = false;
  private voicedMs = 0;
  private quietMs = 0;
  /** the last few frames before speech starts, so the first syllable isn't cut by the noise gate */
  private preroll: ArrayBuffer[] = [];
  /** neural voice-activity detector (Silero); null until loaded or if it can't run here */
  private vad: SileroVad | null = null;
  private stopped = false;
  /** the microphone signal, for the live waveform */
  analyser: AnalyserNode | null = null;
  /** speech probability of the latest frame (Silero), or -1 when only loudness is used */
  get speechProb() {
    return this.vad ? this.vad.prob : -1;
  }

  /** 0 = hard to interrupt, 1 = very easy. */
  sensitivity = 0.6;

  constructor(private cb: MicCallbacks) {}

  async start(ctx: AudioContext) {
    this.ctx = ctx;
    if (!navigator.mediaDevices?.getUserMedia) throw new MicPermissionError("This browser can't use the microphone.");
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
    } catch (e) {
      const name = (e as DOMException)?.name || "";
      throw new MicPermissionError(
        name === "NotAllowedError" || name === "SecurityError"
          ? "Microphone access is blocked. Allow the microphone for this site in your browser, then try again."
          : name === "NotFoundError"
            ? "No microphone was found. Connect one and try again."
            : "The microphone couldn't start. Close other apps using it and try again."
      );
    }
    await ctx.audioWorklet.addModule("/live/pcm-capture.js");
    this.src = ctx.createMediaStreamSource(this.stream);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this.src.connect(this.analyser);
    void SileroVad.load().then((v) => {
      if (this.stopped || !v) return;
      v.reset();
      this.vad = v;
    });
    this.node = new AudioWorkletNode(ctx, "pcm-capture");
    this.node.port.onmessage = (e: MessageEvent<{ pcm: ArrayBuffer; rms: number }>) => this.onFrame(e.data.pcm, e.data.rms);
    this.src.connect(this.node);
    // keep the worklet pulled without making any sound
    const sink = ctx.createGain();
    sink.gain.value = 0;
    this.node.connect(sink).connect(ctx.destination);
    this.stream.getAudioTracks()[0]?.addEventListener("ended", () => this.cb.onSpeech?.(false));
  }

  private onFrame(pcm: ArrayBuffer, rms: number) {
    const frameMs = 32;
    // adaptive noise floor (rises slowly, falls fast)
    this.noise = rms < this.noise ? this.noise * 0.9 + rms * 0.1 : this.noise * 0.998 + rms * 0.002;
    this.level = this.level * 0.6 + Math.min(1, rms * 8) * 0.4;
    this.cb.onLevel?.(this.muted ? 0 : this.level);
    if (this.muted) return;

    const out = this.cb.outputLevel?.() ?? 0;
    // A voice must stand clearly above the room noise — and above the counsellor's own echo while it talks.
    const echoFloor = out > 0.02 ? 0.01 + out * 0.1 * (1.5 - this.sensitivity) : 0;
    let voiced: boolean;
    if (this.vad) {
      // neural VAD: it must sound like a human voice (not clicks, breath, fans, music) and be clearly audible
      this.vad.push(new Int16Array(pcm));
      // lenient on purpose: a soft word is still speech (clicks, typing and fans score near zero anyway)
      const audible = rms > Math.max(this.noise * 1.5, 0.004, echoFloor);
      voiced = audible && (this.vad.prob > 0.42 - this.sensitivity * 0.2 || (this.vad.prob > 0.15 && rms > this.noise * 5));
    } else {
      const threshold = Math.max(this.noise * (3.6 - this.sensitivity), 0.014 + (1 - this.sensitivity) * 0.01, echoFloor);
      voiced = rms > threshold;
    }
    if (voiced) {
      this.voicedMs += frameMs;
      this.quietMs = 0;
    } else {
      this.quietMs += frameMs;
      if (this.quietMs > 160) this.voicedMs = 0;
    }
    // with the neural VAD a pause is recognised quickly; the turn manager decides whether it ends the turn
    const nowSpeaking = this.speaking ? this.quietMs < (this.vad ? 400 : 600) : this.voicedMs >= 96;
    if (nowSpeaking !== this.speaking) {
      this.speaking = nowSpeaking;
      this.cb.onSpeech?.(nowSpeaking);
    }
    // Noise gate: until a clear voice is detected, the model hears silence — so room noise, TV and the
    // assistant's own echo never reach it. The few frames before speech are replayed so no syllable is lost.
    if (!voiced && !this.speaking) {
      this.preroll.push(pcm);
      if (this.preroll.length > 24) this.preroll.shift(); // ~0.8 s: the VAD needs a moment to be sure it's speech
      this.cb.onChunk(bytesToBase64(new Int16Array(pcm.byteLength / 2).buffer));
      return;
    }
    for (const f of this.preroll) this.cb.onChunk(bytesToBase64(f));
    this.preroll = [];
    this.cb.onChunk(bytesToBase64(pcm));
  }

  setMuted(m: boolean) {
    this.muted = m;
    this.stream?.getAudioTracks().forEach((t) => (t.enabled = !m));
    if (m && this.speaking) {
      this.speaking = false;
      this.cb.onSpeech?.(false);
    }
  }

  get isMuted() {
    return this.muted;
  }

  stop() {
    this.stopped = true;
    this.vad = null;
    try {
      this.node?.port.close();
      this.node?.disconnect();
      this.src?.disconnect();
    } catch {
      // already disconnected
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.node = null;
    this.src = null;
  }
}

export class Player {
  readonly analyser: AnalyserNode;
  private gain: GainNode;
  private duck: GainNode;
  private sources = new Set<AudioBufferSourceNode>();
  private timing = new Map<AudioBufferSourceNode, { start: number; dur: number }>();
  /** seconds of the current reply that were generated / that have already been played out loud */
  private respQueued = 0;
  private respEnded = 0;
  private nextTime = 0;
  private volume = 1;
  private timeBuf: Float32Array<ArrayBuffer>;
  /** Called once the last queued audio has finished playing. */
  onDrained?: () => void;
  onStart?: () => void;

  constructor(private ctx: AudioContext) {
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.analyser.smoothingTimeConstant = 0.15;
    this.duck = ctx.createGain();
    this.gain = ctx.createGain();
    this.analyser.connect(this.duck).connect(this.gain).connect(ctx.destination);
    this.timeBuf = new Float32Array(this.analyser.fftSize);
  }

  get playing() {
    return this.sources.size > 0;
  }

  /** Seconds of audio still queued. */
  get queued() {
    return Math.max(0, this.nextTime - this.ctx.currentTime);
  }

  enqueue(b64: string, rate = 24000) {
    const pcm = base64ToInt16(b64);
    if (!pcm.length) return;
    const buf = this.ctx.createBuffer(1, pcm.length, rate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 0x8000;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.analyser);
    const wasIdle = this.sources.size === 0;
    // a small lead on the first chunk absorbs network jitter; later chunks butt up against each other
    const at = Math.max(this.nextTime, this.ctx.currentTime + (wasIdle ? 0.06 : 0.005));
    src.start(at);
    this.nextTime = at + buf.duration;
    this.sources.add(src);
    this.timing.set(src, { start: at, dur: buf.duration });
    this.respQueued += buf.duration;
    src.onended = () => {
      this.respEnded += buf.duration;
      this.timing.delete(src);
      this.sources.delete(src);
      if (!this.sources.size) this.onDrained?.();
    };
    if (wasIdle) this.onStart?.();
  }

  /** A new reply starts: reset the "how much of it was heard" counters. */
  markResponse() {
    this.respQueued = 0;
    this.respEnded = 0;
  }

  /** Share (0..1) of the current reply that has actually been played (used to trim interrupted transcripts). */
  playedFraction(): number {
    if (!this.respQueued) return 1;
    let played = this.respEnded;
    const now = this.ctx.currentTime;
    for (const t of this.timing.values()) played += Math.min(t.dur, Math.max(0, now - t.start));
    return Math.min(1, played / this.respQueued);
  }

  /** Stop instantly (the learner interrupted). */
  flush() {
    this.timing.clear();
    for (const s of this.sources) {
      s.onended = null;
      try {
        s.stop();
      } catch {
        // not started yet
      }
    }
    this.sources.clear();
    this.nextTime = 0;
    this.duck.gain.cancelScheduledValues(this.ctx.currentTime);
    this.duck.gain.value = 1;
  }

  /** Silence everything immediately (call closed). */
  kill() {
    this.flush();
    try {
      this.gain.gain.cancelScheduledValues(0);
      this.gain.gain.value = 0;
      this.gain.disconnect();
    } catch {
      // already gone
    }
  }

  /** Lower the counsellor's voice while the learner starts talking over it. */
  setDucked(d: boolean) {
    const t = this.ctx.currentTime;
    this.duck.gain.cancelScheduledValues(t);
    this.duck.gain.setTargetAtTime(d ? 0.3 : 1, t, 0.05);
  }

  setVolume(v: number) {
    this.volume = Math.max(0, Math.min(1, v));
    this.gain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.03);
  }

  /** Loudness of what's playing right now (0..1). */
  level(): number {
    if (!this.sources.size) return 0;
    this.analyser.getFloatTimeDomainData(this.timeBuf);
    let s = 0;
    for (let i = 0; i < this.timeBuf.length; i++) s += this.timeBuf[i] * this.timeBuf[i];
    return Math.min(1, Math.sqrt(s / this.timeBuf.length) * 4);
  }
}
