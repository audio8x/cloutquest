// Clout Records real-time AudioWorkletProcessor
// Runs on the dedicated Web Audio rendering thread for low-latency vocal monitoring,
// noise gating, soft-clipping limiting, real-time F0 pitch detection, and lossless PCM capture.

class CloutVocalProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.gateThreshold = 0.008;
    this.inputGain = 1.0;
    this.gateEnv = 1.0;
    this.capturePcm = false;

    this.analysisSize = 1024;
    this.ring = new Float32Array(this.analysisSize);
    this.ringWrite = 0;
    this.framesSinceMeter = 0;

    this.port.onmessage = (event) => {
      const msg = event.data || {};
      if (typeof msg.gateThreshold === 'number') {
        this.gateThreshold = Math.max(0, Math.min(0.15, msg.gateThreshold));
      }
      if (typeof msg.inputGain === 'number') {
        this.inputGain = Math.max(0.1, Math.min(3.0, msg.inputGain));
      }
      if (typeof msg.capturePcm === 'boolean') {
        this.capturePcm = msg.capturePcm;
      }
    };
  }

  detectPitchHz(buf, sr) {
    // Normalized autocorrelation pitch estimator (75 Hz - 880 Hz vocal range)
    let energy = 0;
    for (let i = 0; i < buf.length; i++) energy += buf[i] * buf[i];
    const rms = Math.sqrt(energy / buf.length);
    if (rms < 0.012) return 0;

    const minLag = Math.max(16, Math.floor(sr / 880));
    const maxLag = Math.min(buf.length - 1, Math.floor(sr / 75));
    let bestLag = 0;
    let bestCorr = 0.0;

    for (let lag = minLag; lag <= maxLag; lag++) {
      let sum = 0;
      let normA = 0;
      let normB = 0;
      const limit = buf.length - lag;
      for (let i = 0; i < limit; i += 2) {
        const a = buf[i];
        const b = buf[i + lag];
        sum += a * b;
        normA += a * a;
        normB += b * b;
      }
      const denom = Math.sqrt(normA * normB) + 1e-9;
      const corr = sum / denom;
      if (corr > bestCorr) {
        bestCorr = corr;
        bestLag = lag;
      }
    }

    if (bestCorr < 0.58 || bestLag === 0) return 0;
    return sr / bestLag;
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || input.length === 0) return true;

    const inCh = input[0];
    if (!inCh || inCh.length === 0) return true;
    const outCh0 = output && output[0] ? output[0] : null;
    const outCh1 = output && output[1] ? output[1] : null;

    let sumSq = 0;
    let peak = 0;
    const pcmCopy = this.capturePcm ? new Float32Array(inCh.length) : null;

    for (let i = 0; i < inCh.length; i++) {
      const raw = inCh[i] * this.inputGain;
      const absRaw = Math.abs(raw);
      const targetGate = absRaw >= this.gateThreshold ? 1.0 : 0.08;
      const coeff = targetGate > this.gateEnv ? 0.12 : 0.008;
      this.gateEnv += (targetGate - this.gateEnv) * coeff;

      // Soft-clipping studio limiter on raw capture (keep intact for server spectral denoiser & TD-PSOLA)
      const cleanLimited = Math.tanh(raw * 1.05) / Math.tanh(1.05);
      // Gated monitor output to keep live headphones clean
      const gated = raw * this.gateEnv;
      const limited = Math.tanh(gated * 1.1) / Math.tanh(1.1);

      sumSq += limited * limited;
      const absLim = Math.abs(limited);
      if (absLim > peak) peak = absLim;

      this.ring[this.ringWrite] = cleanLimited;
      this.ringWrite = (this.ringWrite + 1) % this.analysisSize;

      if (pcmCopy) pcmCopy[i] = cleanLimited;
      if (outCh0) outCh0[i] = limited;
      if (outCh1) outCh1[i] = limited;
    }

    if (pcmCopy) {
      this.port.postMessage({ type: 'pcm', samples: pcmCopy }, [pcmCopy.buffer]);
    }

    this.framesSinceMeter += inCh.length;
    if (this.framesSinceMeter >= 2048) {
      this.framesSinceMeter = 0;
      const rms = Math.sqrt(sumSq / inCh.length);
      // Linearize circular ring buffer for pitch detection
      const ordered = new Float32Array(this.analysisSize);
      const tail = this.analysisSize - this.ringWrite;
      ordered.set(this.ring.subarray(this.ringWrite), 0);
      ordered.set(this.ring.subarray(0, this.ringWrite), tail);
      const pitchHz = this.detectPitchHz(ordered, sampleRate);
      this.port.postMessage({
        type: 'meter',
        rms,
        peak,
        pitchHz,
        sampleRate,
      });
    }

    return true;
  }
}

registerProcessor('clout-vocal-processor', CloutVocalProcessor);
