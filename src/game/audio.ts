/**
 * Tiny synthesized soundtrack — no audio files. Everything is created on the
 * first user gesture (the "jack in" click), so autoplay policies are respected.
 */
export class GameAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private muted = false;

  start(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
      this.ctx = new Ctor();
    } catch {
      return;
    }
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 1;
    this.master.connect(ctx.destination);

    // Ambient bed: two detuned low oscillators through a slowly breathing low-pass.
    const bed = ctx.createGain();
    bed.gain.value = 0.045;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 220;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 90;
    lfo.connect(lfoGain).connect(filter.frequency);
    lfo.start();
    for (const [freq, type] of [
      [55, 'sawtooth'],
      [55.4, 'sawtooth'],
      [110.3, 'triangle'],
    ] as const) {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq;
      osc.connect(filter);
      osc.start();
    }
    filter.connect(bed).connect(this.master);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.05);
    }
  }

  suspend(): void {
    void this.ctx?.suspend();
  }

  resume(): void {
    void this.ctx?.resume();
  }

  dispose(): void {
    void this.ctx?.close();
    this.ctx = null;
    this.master = null;
  }

  private tone(from: number, to: number, duration: number, volume: number, type: OscillatorType = 'sine', delay = 0): void {
    if (!this.ctx || !this.master || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t0 + duration);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(volume, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(gain).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + duration + 0.05);
  }

  shard(count: number): void {
    const base = 660 * Math.pow(2, (count % 8) / 12);
    this.tone(base, base * 1.5, 0.16, 0.09, 'triangle');
    this.tone(base * 2, base * 3, 0.22, 0.05, 'sine', 0.06);
  }

  open(): void {
    this.tone(220, 880, 0.28, 0.08, 'triangle');
    this.tone(440, 1320, 0.34, 0.04, 'sine', 0.05);
  }

  close(): void {
    this.tone(700, 180, 0.22, 0.06, 'triangle');
  }

  near(): void {
    this.tone(520, 620, 0.12, 0.04, 'sine');
  }

  warp(): void {
    this.tone(90, 1400, 0.4, 0.07, 'sawtooth');
    this.tone(1400, 200, 0.35, 0.05, 'sine', 0.3);
  }

  fanfare(): void {
    [523, 659, 784, 1047].forEach((f, i) => this.tone(f, f, 0.5, 0.07, 'triangle', i * 0.11));
  }
}
