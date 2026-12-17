/* ProTuner Web Audio engine: microphone capture, YIN pitch detection,
   reference tones and metronome. Exposed as global `AudioEngine`. */

class PitchDetector {
  constructor(size = 4096) {
    this.size = size;
    this.diff = new Float32Array(size / 2);
    this.cmnd = new Float32Array(size / 2);
    this.squareBuf = new Float32Array(size);
    this.cumulative = new Float32Array(size + 1);
  }

  detect(samples, sampleRate) {
    const n = Math.min(samples.length, this.size);
    if (n < 1024) return null;
    let sum = 0;
    for (let i = 0; i < n; i++) sum += samples[i] * samples[i];
    const rms = Math.sqrt(sum / n);
    if (rms < 0.008) return null;

    const r = this.detectYIN(samples, n, sampleRate);
    if (r) return r;
    return this.detectAC(samples, n, sampleRate);
  }

  detectYIN(s, n, sampleRate) {
    const half = n >> 1;
    // cumulative energy
    this.cumulative[0] = 0;
    for (let i = 0; i < n; i++) {
      const v = s[i];
      this.squareBuf[i] = v * v;
      this.cumulative[i + 1] = this.cumulative[i] + this.squareBuf[i];
    }
    const totalE = this.cumulative[n];
    for (let tau = 0; tau < half; tau++) {
      let dot = 0;
      for (let i = 0; i < n - tau; i++) dot += s[i] * s[i + tau];
      const part = totalE - this.cumulative[tau] - (this.cumulative[n - tau] - this.cumulative[0]);
      this.diff[tau] = part - 2 * dot;
    }
    this.cmnd[0] = 1;
    let running = 0;
    for (let tau = 1; tau < half; tau++) {
      running += this.diff[tau];
      this.cmnd[tau] = running > 1e-10 ? this.diff[tau] * tau / running : 1;
    }
    let chosen = -1;
    for (let tau = 2; tau < half; tau++) {
      if (this.cmnd[tau] < 0.12) {
        while (tau + 1 < half && this.cmnd[tau + 1] < this.cmnd[tau]) tau++;
        chosen = tau;
        break;
      }
    }
    if (chosen <= 0) return null;
    const x0 = this.cmnd[Math.max(0, chosen - 1)];
    const x1 = this.cmnd[chosen];
    const x2 = this.cmnd[Math.min(half - 1, chosen + 1)];
    const den = 2 * (2 * x1 - x0 - x2);
    const shift = Math.abs(den) > 1e-10 ? (x2 - x0) / den : 0;
    const tau = chosen + Math.max(-1, Math.min(1, shift));
    const freq = sampleRate / tau;
    if (freq < 40 || freq > 2000) return null;
    return { frequency: freq, clarity: Math.max(0, 1 - x1) };
  }

  detectAC(s, n, sampleRate) {
    const minLag = Math.floor(sampleRate / 1200);
    const maxLag = Math.min(Math.floor(sampleRate / 55), n - 1);
    let bestLag = 0, best = 0, prev = 0;
    const corr = (lag) => {
      let c = 0;
      for (let i = 0; i < n - lag; i++) c += s[i] * s[i + lag];
      return c / (n - lag);
    };
    for (let lag = minLag; lag <= maxLag; lag++) {
      const c = corr(lag);
      if (c > best && c > prev) { best = c; bestLag = lag; }
      prev = c;
    }
    if (bestLag === 0 || best < 0.25) return null;
    const c0 = corr(bestLag - 1), c1 = best, c2 = corr(bestLag + 1);
    const den = 2 * (2 * c1 - c0 - c2);
    const shift = Math.abs(den) > 1e-10 ? (c2 - c0) / den : 0;
    const freq = sampleRate / (bestLag + shift);
    if (freq < 40 || freq > 2000) return null;
    return { frequency: freq, clarity: best };
  }
}

class AudioEngine {
  constructor() {
    this.ctx = null;
    this.analyser = null;
    this.stream = null;
    this.source = null;
    this.detector = new PitchDetector();
    this.running = false;
    this.raf = null;
    this.onPitch = null;
    this.toneNodes = [];
    this.metronomeTimer = null;
    this.buffer = new Float32Array(4096);
  }

  async start() {
    if (this.running) return true;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      this.ctx = this.ctx || new Ctx();
      if (this.ctx.state === 'suspended') await this.ctx.resume();
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      });
      this.source = this.ctx.createMediaStreamSource(this.stream);
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 4096;
      this.analyser.smoothingTimeConstant = 0;
      this.source.connect(this.analyser);
      this.running = true;
      this.loop();
      return true;
    } catch (e) {
      this.error = (e && e.name === 'NotAllowedError')
        ? 'Нет доступа к микрофону. Разрешите его в браузере.'
        : 'Не удалось открыть микрофон: ' + (e && e.message ? e.message : e);
      return false;
    }
  }

  loop = () => {
    if (!this.running) return;
    this.analyser.getFloatTimeDomainData(this.buffer);
    const r = this.detector.detect(this.buffer, this.ctx.sampleRate);
    if (this.onPitch) this.onPitch(r);
    this.raf = requestAnimationFrame(this.loop);
  };

  stop() {
    this.running = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    if (this.source) { this.source.disconnect(); this.source = null; }
    if (this.stream) { this.stream.getTracks().forEach(t => t.stop()); this.stream = null; }
    this.analyser = null;
  }

  playTone(frequency, duration = 1.2) {
    if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (this.ctx.state === 'suspended') this.ctx.resume();
    const now = this.ctx.currentTime;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.22, now + 0.02);
    gain.gain.setValueAtTime(0.22, now + Math.max(0.02, duration - 0.08));
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    gain.connect(this.ctx.destination);
    [1, 2].forEach((h, i) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = frequency * h;
      g.gain.value = i === 0 ? 1 : 0.22;
      osc.connect(g).connect(gain);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    });
  }

  startMetronome(bpm, beats, onBeat) {
    this.stopMetronome();
    let beat = 0;
    const tick = () => {
      onBeat(beat);
      const now = this.ctx ? this.ctx.currentTime : 0;
      if (this.ctx) {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.frequency.value = beat === 0 ? 1200 : 800;
        gain.gain.setValueAtTime(0.18, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
        osc.connect(gain).connect(this.ctx.destination);
        osc.start(now); osc.stop(now + 0.06);
      }
      beat = (beat + 1) % beats;
    };
    tick();
    this.metronomeTimer = setInterval(tick, 60000 / bpm);
  }

  setMetronomeBpm(bpm, beats, onBeat) {
    if (this.metronomeTimer) this.startMetronome(bpm, beats, onBeat);
  }

  stopMetronome() {
    if (this.metronomeTimer) { clearInterval(this.metronomeTimer); this.metronomeTimer = null; }
  }
}
