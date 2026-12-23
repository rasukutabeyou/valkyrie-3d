import { clamp } from '../sim/noise';

export interface EngineState {
  throttle: number;
  boost: boolean;
  speed: number;
  g: number;
}

/** 音はすべてその場で合成する(音声ファイルなし) */
export class GameAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private engineBus!: GainNode;
  private fxBus!: GainNode;
  private noise!: AudioBuffer;
  private eng: {
    rumble: GainNode; rumbleF: BiquadFilterNode; roar: GainNode; roarF: BiquadFilterNode; wind: GainNode; windF: BiquadFilterNode; whine: GainNode; o1: OscillatorNode; o2: OscillatorNode;
  } | null = null;
  private vol = { master: 0.7, engine: 0.7, effects: 0.8 };

  constructor() {
    const unlock = () => {
      this.start();
      if (this.ctx?.state === 'suspended') void this.ctx.resume();
    };
    addEventListener('pointerdown', unlock);
    addEventListener('keydown', unlock);
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      void (document.hidden ? this.ctx.suspend() : this.ctx.resume());
    });
  }

  private start() {
    if (this.ctx) return;
    const c = (this.ctx = new AudioContext());
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14;
    this.master = c.createGain();
    this.engineBus = c.createGain();
    this.fxBus = c.createGain();
    this.engineBus.connect(this.master);
    this.fxBus.connect(this.master);
    this.master.connect(comp).connect(c.destination);
    this.noise = c.createBuffer(1, c.sampleRate * 3, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    const src = c.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const band = (type: BiquadFilterType, f: number, q: number) => {
      const fl = c.createBiquadFilter(), g = c.createGain();
      fl.type = type;
      fl.frequency.value = f;
      fl.Q.value = q;
      g.gain.value = 0;
      src.connect(fl).connect(g).connect(this.engineBus);
      return [fl, g] as const;
    };
    const [rumbleF, rumble] = band('lowpass', 140, 0.8);
    const [roarF, roar] = band('bandpass', 420, 0.6);
    const [windF, wind] = band('bandpass', 1400, 0.5);
    const whine = c.createGain(), wf = c.createBiquadFilter();
    wf.type = 'bandpass';
    wf.frequency.value = 1900;
    wf.Q.value = 2.5;
    whine.gain.value = 0;
    const o1 = c.createOscillator(), o2 = c.createOscillator();
    o1.type = o2.type = 'sawtooth';
    o1.connect(wf);
    o2.connect(wf);
    wf.connect(whine).connect(this.engineBus);
    src.start();
    o1.start();
    o2.start();
    this.eng = { rumble, rumbleF, roar, roarF, wind, windF, whine, o1, o2 };
    this.setVolumes(this.vol.master, this.vol.engine, this.vol.effects);
  }

  setVolumes(master: number, engine: number, effects: number) {
    this.vol = { master, engine, effects };
    if (!this.ctx) return;
    this.master.gain.value = master;
    this.engineBus.gain.value = engine;
    this.fxBus.gain.value = effects;
  }

  /** null で無音 */
  engine(s: EngineState | null) {
    if (!this.ctx || !this.eng) return;
    const e = this.eng, t = this.ctx.currentTime;
    const set = (p: AudioParam, v: number, k = 0.12) => p.setTargetAtTime(v, t, k);
    if (!s) {
      for (const g of [e.rumble, e.roar, e.wind, e.whine]) set(g.gain, 0, 0.25);
      return;
    }
    const th = clamp(s.throttle, 0, 1), v = clamp(s.speed / 600, 0, 1);
    set(e.rumble.gain, 0.32 + th * 0.35 + (s.boost ? 0.7 : 0));
    set(e.rumbleF.frequency, 90 + th * 110 + (s.boost ? 60 : 0));
    set(e.roar.gain, 0.05 + th * 0.12 + (s.boost ? 0.26 : 0));
    set(e.roarF.frequency, 280 + th * 260 + (s.boost ? 180 : 0));
    set(e.wind.gain, v * v * 0.16 + clamp((s.g - 4) / 6, 0, 1) * 0.12);
    set(e.windF.frequency, 700 + v * 1500);
    set(e.whine.gain, 0.012 + th * 0.014);
    set(e.o1.frequency, 620 + th * 620, 0.4);
    set(e.o2.frequency, 1.505 * (620 + th * 620), 0.4);
  }

  private tone(f: number, at: number, len: number, vol: number, type: OscillatorType = 'sine', to = f) {
    const c = this.ctx;
    if (!c) return;
    const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + at;
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(to, t + len);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g).connect(this.fxBus);
    o.start(t);
    o.stop(t + len + 0.02);
  }

  private burst(type: BiquadFilterType, f0: number, f1: number, len: number, vol: number, attack = 0.01) {
    const c = this.ctx;
    if (!c) return;
    const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), t = c.currentTime;
    s.buffer = this.noise;
    f.type = type;
    f.Q.value = 0.8;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(f1, t + len);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    s.connect(f).connect(g).connect(this.fxBus);
    s.start(t, Math.random());
    s.stop(t + len + 0.05);
  }

  move() { this.tone(1500, 0, 0.035, 0.05, 'triangle'); }
  confirm() { this.tone(520, 0, 0.09, 0.12, 'triangle'); this.tone(780, 0.05, 0.12, 0.1, 'triangle'); }
  back() { this.tone(420, 0, 0.09, 0.1, 'triangle', 300); }
  deny() { this.tone(170, 0, 0.16, 0.14, 'square', 140); }
  buy() { this.burst('highpass', 3000, 6000, 0.09, 0.14); this.tone(180, 0, 0.14, 0.25, 'triangle', 90); this.tone(1040, 0.08, 0.2, 0.09); }
  gate(center: boolean) {
    this.tone(880, 0, 0.28, 0.17);
    this.tone(1320, 0.07, 0.38, 0.15);
    if (center) this.tone(1760, 0.14, 0.5, 0.13);
  }
  complete() { [523, 659, 784, 1047].forEach((f, i) => this.tone(f, i * 0.12, 0.6, 0.15, 'triangle')); }
  catapult() { this.burst('lowpass', 900, 90, 2.2, 0.9, 0.03); this.tone(62, 0, 0.5, 0.7, 'sine', 34); }
  release() { this.tone(80, 0, 0.35, 0.6, 'sine', 40); this.burst('highpass', 1800, 600, 0.5, 0.2); }
  whoosh() { this.burst('bandpass', 400, 1900, 0.8, 0.5, 0.25); }
  /** 機銃。押している間だけ鳴らす */
  gun(on: boolean) {
    const c = this.ctx;
    if (!c) return;
    if (!this.gunGain) {
      const s = c.createBufferSource(), f = c.createBiquadFilter(), chop = c.createGain(), lfo = c.createOscillator(), depth = c.createGain();
      s.buffer = this.noise;
      s.loop = true;
      f.type = 'lowpass';
      f.frequency.value = 1500;
      lfo.type = 'square';
      lfo.frequency.value = 20;
      chop.gain.value = 0.5;
      depth.gain.value = 0.5;
      this.gunGain = c.createGain();
      this.gunGain.gain.value = 0;
      lfo.connect(depth).connect(chop.gain);
      s.connect(f).connect(chop).connect(this.gunGain).connect(this.fxBus);
      s.start();
      lfo.start();
    }
    this.gunGain.gain.setTargetAtTime(on ? 0.62 : 0, c.currentTime, 0.012);
  }
  private gunGain: GainNode | null = null;

  /** 捕捉音。0: 無音 途中: 断続音 1: 連続音 */
  seeker(lock: number, dt: number) {
    this.seekT -= dt;
    if (lock <= 0.05 || this.seekT > 0) return;
    if (lock >= 1) {
      this.tone(1480, 0, 0.09, 0.055, 'square');
      this.seekT = 0.08;
    } else {
      this.tone(760 + lock * 380, 0, 0.05, 0.05, 'square');
      this.seekT = 0.3 - lock * 0.18;
    }
  }
  private seekT = 0;

  missileAway() { this.burst('bandpass', 700, 2600, 1.5, 0.75, 0.04); this.tone(120, 0, 0.35, 0.3, 'sawtooth', 60); }
  flareOut() { for (let i = 0; i < 3; i++) setTimeout(() => this.burst('highpass', 1600, 700, 0.22, 0.24, 0.005), i * 70); }
  hitTick() { this.tone(2100, 0, 0.05, 0.12, 'triangle', 1500); }
  hurt(big: boolean) { this.burst('lowpass', big ? 1800 : 3200, 120, big ? 1.1 : 0.16, big ? 1 : 0.42, 0.004); if (big) this.tone(75, 0, 0.6, 0.8, 'sine', 32); }
  blast(dist: number) { this.burst('lowpass', 1400, 60, 1.8, 0.9 / (1 + dist / 380), 0.01); }
  missileWarn(near: boolean) { this.tone(near ? 1700 : 1250, 0, 0.07, 0.13, 'square'); }
  lockedOn() { this.tone(640, 0, 0.08, 0.1, 'square'); this.tone(640, 0.13, 0.08, 0.1, 'square'); }
  boom() { this.burst('lowpass', 1500, 70, 1.1, 0.95, 0.008); this.tone(58, 0, 0.5, 0.8, 'sine', 30); }
  crash() { this.burst('lowpass', 2400, 60, 2.8, 1.2); this.tone(70, 0, 1.2, 0.9, 'sine', 28); }
  warn() { this.tone(980, 0, 0.1, 0.13, 'square'); this.tone(980, 0.16, 0.1, 0.13, 'square'); }
}
