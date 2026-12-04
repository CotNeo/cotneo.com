import type { GameSound } from './engine';

/**
 * Tiny synthesized soundtrack — no audio files. Everything is created on the
 * first user gesture (the "jack in" click), so autoplay policies are respected.
 */
export class GameAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private rain: GainNode | null = null;
  private drone: GainNode | null = null;
  private muffle: BiquadFilterNode | null = null;
  private noise: AudioBuffer | null = null;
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
    // Everything passes through one low-pass, which closes when time is slowed.
    this.muffle = ctx.createBiquadFilter();
    this.muffle.type = 'lowpass';
    this.muffle.frequency.value = 18000;
    this.master.connect(this.muffle).connect(ctx.destination);

    // Two seconds of white noise, reused for the rain and for thunder.
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const samples = this.noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;

    // Rain: the noise loop, band-passed. Silent until the world turns real.
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const high = ctx.createBiquadFilter();
    high.type = 'highpass';
    high.frequency.value = 700;
    const low = ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 6500;
    this.rain = ctx.createGain();
    this.rain.gain.value = 0;
    source.connect(high).connect(low).connect(this.rain).connect(this.master);
    source.start();

    // Ambient bed: two detuned low oscillators through a slowly breathing low-pass.
    const bed = ctx.createGain();
    this.drone = bed;
    bed.gain.value = 0.05;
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

  /** 1: the rainy street · 0: inside the code, where there is only the hum. */
  setReal(real: boolean): void {
    if (!this.ctx || !this.rain || !this.drone) return;
    const t = this.ctx.currentTime;
    this.rain.gain.setTargetAtTime(real ? 0.085 : 0, t, 0.5);
    this.drone.gain.setTargetAtTime(real ? 0.022 : 0.06, t, 0.5);
  }

  /** The world being rewritten: a rising or falling sweep with a noisy tail. */
  shift(toReal: boolean): void {
    if (toReal) {
      this.tone(60, 900, 1.3, 0.06, 'sawtooth');
      this.tone(1800, 240, 1.1, 0.035, 'sine', 0.2);
    } else {
      this.tone(900, 50, 1.2, 0.06, 'sawtooth');
      this.tone(200, 2400, 0.9, 0.03, 'sine', 0.15);
    }
  }

  /** Slowed time sounds like being under water: the top of every sound is cut off. */
  setSlow(slow: boolean): void {
    if (!this.ctx || !this.muffle) return;
    this.muffle.frequency.setTargetAtTime(slow ? 700 : 18000, this.ctx.currentTime, slow ? 0.12 : 0.25);
  }

  /** Combat sounds, all synthesized: a noise crack for gunfire, tones for everything else. */
  play(sound: GameSound): void {
    switch (sound) {
      case 'smg':
        this.crack(0.075, 2400, 0.17);
        this.tone(230, 70, 0.07, 0.09, 'square');
        break;
      case 'dodge':
        this.crack(0.22, 600, 0.07);
        this.tone(420, 110, 0.3, 0.05, 'sine');
        break;
      case 'slowIn':
        this.tone(640, 60, 1.1, 0.09, 'sine');
        this.tone(1280, 120, 1.1, 0.03, 'triangle');
        break;
      case 'slowOut':
        this.tone(70, 520, 0.45, 0.06, 'sine');
        break;
      case 'halt':
        this.tone(140, 210, 0.6, 0.08, 'sine');
        this.tone(1100, 1500, 0.5, 0.025, 'triangle');
        break;
      case 'drop':
        for (let i = 0; i < 4; i++) this.tone(2400 - i * 200, 1200, 0.05, 0.04, 'triangle', 0.25 + i * 0.07 + Math.random() * 0.04);
        break;
      case 'reload':
        this.crack(0.04, 2800, 0.09);
        this.crack(0.05, 2200, 0.1, 0.55);
        this.crack(0.04, 3400, 0.11, 1.05);
        break;
      case 'empty':
        this.crack(0.025, 4000, 0.06);
        break;
      case 'whiff':
        this.crack(0.11, 1500, 0.035);
        break;
      case 'shot':
        this.crack(0.16, 1800, 0.22);
        this.tone(170, 55, 0.14, 0.12, 'square');
        break;
      case 'hurt':
        this.tone(220, 70, 0.22, 0.13, 'sawtooth');
        this.crack(0.1, 500, 0.12);
        break;
      case 'strike':
        this.crack(0.09, 900, 0.05);
        break;
      case 'hit':
        this.tone(190, 80, 0.1, 0.14, 'square');
        this.crack(0.07, 1400, 0.1);
        break;
      case 'heavy':
        this.tone(140, 40, 0.24, 0.2, 'square');
        this.crack(0.14, 800, 0.18);
        break;
      case 'derez':
        this.tone(1400, 60, 0.55, 0.08, 'sawtooth');
        this.tone(2100, 300, 0.4, 0.04, 'square', 0.05);
        break;
      case 'alert':
        this.tone(880, 880, 0.12, 0.07, 'square');
        this.tone(660, 660, 0.18, 0.07, 'square', 0.14);
        break;
    }
  }

  /** A short burst of filtered noise. */
  private crack(duration: number, cutoff: number, volume: number, delay = 0): void {
    if (!this.ctx || !this.master || !this.noise || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const source = this.ctx.createBufferSource();
    source.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoff * 3, t0);
    filter.frequency.exponentialRampToValueAtTime(cutoff, t0 + duration);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(volume, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(t0, Math.random());
    source.stop(t0 + duration + 0.02);
  }

  thunder(): void {
    if (!this.ctx || !this.master || !this.noise || this.muted) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + 0.25 + Math.random() * 0.9;
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(260, t0);
    filter.frequency.exponentialRampToValueAtTime(60, t0 + 2.6);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(0.5, t0 + 0.08);
    gain.gain.exponentialRampToValueAtTime(0.16, t0 + 0.7);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 3);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(t0);
    source.stop(t0 + 3.1);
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
    this.rain = null;
    this.drone = null;
    this.noise = null;
    this.muffle = null;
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
