"use client";

/**
 * Audio-driven viseme estimation for the avatar's mouth.
 *
 * The live speech model streams raw audio without phoneme timings, so the mouth is driven by the sound that is
 * actually playing (the analyser sits right before the speakers — no drift). Each frame the spectrum is split into
 * speech bands:
 *   F1 band (250–850 Hz)   → open vowels (aa) drop the jaw
 *   F2 band (850–2300 Hz)  → front vowels (ee, ih) spread the lips; a low F2 with energy means rounded (oh, oo)
 *   fricative band (3.5–8 kHz) with little voicing → s/sh/f: teeth close, lips part slightly
 *   a sudden drop of energy inside speech → b/m/p closure
 * and turned into weights for a small viseme set, smoothed with separate attack/release so the mouth snaps open on
 * syllables and relaxes naturally. When nothing is playing every weight goes to 0 (silent mouth = closed mouth).
 */

export interface Visemes {
  /** jaw opening 0..1 */
  jaw: number;
  /** lip rounding / pucker (oh, oo, w) 0..1 */
  round: number;
  /** lip spread (ee, ih) 0..1 */
  wide: number;
  /** lips pressed (m, b, p) 0..1 */
  closed: number;
  /** teeth-on-lip / sibilant (f, v, s, sh) 0..1 */
  fric: number;
  /** overall speech energy 0..1 */
  energy: number;
}

export const SILENT: Visemes = { jaw: 0, round: 0, wide: 0, closed: 0, fric: 0, energy: 0 };

export class LipSync {
  private freq: Float32Array<ArrayBuffer>;
  private time: Float32Array<ArrayBuffer>;
  private peak = 0.08;
  private prevEnergy = 0;
  private v: Visemes = { ...SILENT };
  private binHz: number;

  constructor(private analyser: AnalyserNode) {
    this.freq = new Float32Array(analyser.frequencyBinCount);
    this.time = new Float32Array(analyser.fftSize);
    this.binHz = analyser.context.sampleRate / analyser.fftSize;
  }

  private band(lo: number, hi: number) {
    const a = Math.max(1, Math.floor(lo / this.binHz));
    const b = Math.min(this.freq.length - 1, Math.ceil(hi / this.binHz));
    let s = 0;
    for (let i = a; i <= b; i++) s += Math.pow(10, this.freq[i] / 10); // dB → power
    return s / (b - a + 1);
  }

  /** Call once per animation frame. `active` = the counsellor's audio is playing. */
  update(active: boolean, dt: number): Visemes {
    let target: Visemes = SILENT;
    if (active) {
      this.analyser.getFloatTimeDomainData(this.time);
      let sum = 0;
      for (let i = 0; i < this.time.length; i++) sum += this.time[i] * this.time[i];
      const rms = Math.sqrt(sum / this.time.length);
      // automatic gain: normalise to the recent peak so quiet and loud voices both articulate fully
      this.peak = Math.max(rms, this.peak * Math.pow(0.5, dt / 2.5), 0.02);
      const energy = Math.min(1, rms / this.peak);

      this.analyser.getFloatFrequencyData(this.freq);
      const f1 = this.band(250, 850);
      const f2 = this.band(850, 2300);
      const f3 = this.band(2300, 3500);
      const fr = this.band(3500, 8000);
      const voiced = f1 + f2 + f3 + 1e-12;
      const fricRatio = fr / (voiced + fr);
      const f1Share = f1 / voiced;
      const f2Share = f2 / voiced;

      const speaking = energy > 0.12;
      const fric = speaking ? clamp01((fricRatio - 0.18) * 3.2) : 0;
      // closure: energy collapses mid-speech (plosive / nasal) → lips meet briefly
      const drop = this.prevEnergy - energy;
      const closed = speaking || this.prevEnergy > 0.3 ? clamp01(drop * 3 - 0.15) : 0;
      this.prevEnergy = energy;

      const jaw = speaking ? clamp01(Math.pow(energy, 0.8) * (0.45 + f1Share * 0.9) * (1 - fric * 0.6)) : 0;
      const round = speaking ? clamp01((f1Share - 0.45) * 1.6 + (0.35 - f2Share) * 1.4) * (1 - fric) : 0;
      const wide = speaking ? clamp01((f2Share - 0.32) * 2.2 + fric * 0.35) * (1 - round * 0.8) : 0;
      target = { jaw, round, wide, closed, fric, energy };
    } else {
      this.prevEnergy = 0;
    }
    // attack fast, release slower — reads as crisp syllables without jitter
    const k = (cur: number, tgt: number, up: number, down: number) => cur + (tgt - cur) * (1 - Math.exp(-dt * (tgt > cur ? up : down)));
    const v = this.v;
    v.jaw = k(v.jaw, target.jaw, 38, 18);
    v.round = k(v.round, target.round, 22, 12);
    v.wide = k(v.wide, target.wide, 22, 12);
    v.closed = k(v.closed, target.closed, 45, 20);
    v.fric = k(v.fric, target.fric, 30, 16);
    v.energy = k(v.energy, target.energy, 30, 10);
    return v;
  }
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
