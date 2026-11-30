/* Live voice: microphone → 16 kHz 16-bit PCM (AudioWorklet). Served from the site itself so the CSP stays strict. */
class PcmCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / 16000;
    this.pos = 0;
    this.prev = 0;
    this.out = new Int16Array(512);
    this.n = 0;
    this.sum = 0;
    this.cnt = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      const x = ch[i];
      this.sum += x * x; this.cnt++;
      // linear-interpolation resampler to 16 kHz
      while (this.pos <= 1) {
        const v = this.prev + (x - this.prev) * this.pos;
        const s = Math.max(-1, Math.min(1, v));
        this.out[this.n++] = s < 0 ? s * 0x8000 : s * 0x7fff;
        if (this.n === this.out.length) {
          this.port.postMessage({ pcm: this.out.buffer, rms: Math.sqrt(this.sum / Math.max(1, this.cnt)) }, [this.out.buffer]);
          this.out = new Int16Array(512); this.n = 0; this.sum = 0; this.cnt = 0;
        }
        this.pos += this.step;
      }
      this.pos -= 1;
      this.prev = x;
    }
    return true;
  }
}
registerProcessor("pcm-capture", PcmCapture);
