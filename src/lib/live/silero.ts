"use client";

/**
 * Silero VAD v5 (MIT, snakers4/silero-vad) running locally in the browser on ONNX Runtime Web (WASM).
 * It scores every 32 ms microphone frame (512 samples at 16 kHz — exactly what the capture worklet produces)
 * with the probability that it is human speech, so keyboard clicks, breathing, fans, traffic and music don't
 * count as the person talking. Loaded in the background; until it's ready the capture falls back to loudness.
 */

type Ort = typeof import("onnxruntime-web/wasm");

let loading: Promise<SileroVad | null> | null = null;

export class SileroVad {
  private state: Float32Array = new Float32Array(2 * 128);
  private busy = false;
  private queue: Float32Array[] = [];
  /** latest speech probability (0..1) */
  prob = 0;

  private constructor(
    private ort: Ort,
    private session: import("onnxruntime-web/wasm").InferenceSession
  ) {}

  /** One shared model per page (the runtime is ~14 MB and cached by the browser). */
  static load(): Promise<SileroVad | null> {
    if (!loading) {
      loading = (async () => {
        try {
          const ort = (await import("onnxruntime-web/wasm")) as Ort;
          ort.env.wasm.wasmPaths = "/live/vad/";
          ort.env.wasm.numThreads = 1;
          ort.env.logLevel = "error";
          const session = await ort.InferenceSession.create("/live/vad/silero_vad_v5.onnx", { executionProviders: ["wasm"] });
          return new SileroVad(ort, session);
        } catch (e) {
          console.warn("[live] Silero VAD unavailable, using loudness detection:", (e as Error)?.message || e);
          loading = null;
          return null;
        }
      })();
    }
    return loading;
  }

  reset() {
    this.state = new Float32Array(2 * 128);
    this.prob = 0;
    this.queue = [];
  }

  /** Feed one 512-sample 16 kHz frame (Int16 PCM). Frames are scored in order; `prob` updates as they finish. */
  push(pcm: Int16Array) {
    const f = new Float32Array(pcm.length);
    for (let i = 0; i < pcm.length; i++) f[i] = pcm[i] / 32768;
    this.queue.push(f);
    if (this.queue.length > 4) this.queue.splice(0, this.queue.length - 4); // never fall behind real time
    if (!this.busy) void this.drain();
  }

  private async drain() {
    this.busy = true;
    const { Tensor } = this.ort;
    try {
      while (this.queue.length) {
        const frame = this.queue.shift()!;
        const out = await this.session.run({
          input: new Tensor("float32", frame, [1, frame.length]),
          state: new Tensor("float32", this.state, [2, 1, 128]),
          sr: new Tensor("int64", BigInt64Array.from([BigInt(16000)]), []),
        });
        this.state = out.stateN.data as Float32Array;
        this.prob = (out.output.data as Float32Array)[0];
      }
    } catch {
      // a bad frame: keep the previous probability
    } finally {
      this.busy = false;
    }
  }
}
