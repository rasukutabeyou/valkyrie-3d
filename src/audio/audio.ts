import type { GunSpec, MissileSpec, UltSpec } from '../sim/arms';
import { clamp, lerp } from '../sim/noise';
import { gunshot, weight } from './gunshot';
import { ULT_SOUNDS, type Hum, type Synth } from './ult-sounds';

export interface EngineState {
  throttle: number;
  boost: boolean;
  speed: number;
  g: number;
}

/** 音はすべてその場で合成する(音声ファイルなし) */
export class GameAudio implements Synth {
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
      if (this.ctx?.state !== 'running') void this.ctx?.resume();
    };
    // iPhone の Safari は、指を触れたときではなく、離したときに音を許可する
    for (const type of ['pointerdown', 'pointerup', 'touchend', 'keydown']) addEventListener(type, unlock);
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

  tone(f: number, at: number, len: number, vol: number, type: OscillatorType = 'sine', to = f) {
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

  burst(type: BiquadFilterType, f0: number, f1: number, len: number, vol: number, attack = 0.01, at = 0) {
    const c = this.ctx;
    if (!c) return;
    const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), t = c.currentTime + at;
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
  /** 連戦で1機倒した / ボスが現れた / ボスの大技の予告 */
  kill(boss: boolean) { (boss ? [523, 784, 1047, 1568] : [784, 1175]).forEach((f, i) => this.tone(f, i * 0.08, 0.4, 0.13, 'triangle')); }
  bossIn() { [98, 98, 131].forEach((f, i) => this.tone(f, i * 0.32, i === 2 ? 0.9 : 0.26, 0.3, 'sawtooth')); }
  omen(secs: number) { this.tone(220, 0, secs, 0.12, 'sawtooth', 880); [0, 0.16, 0.32].forEach((t) => this.tone(1320, t, 0.09, 0.12, 'square')); }
  /** 母艦戦: 敵の接近の知らせ / 対艦ミサイルが放たれた / 母艦への命中 / 装甲にはじかれた */
  alert() { [0, 0.2].forEach((t) => this.tone(560, t, 0.15, 0.15, 'square', 760)); }
  torpedoAway() { [0, 0.24, 0.48].forEach((t) => this.tone(1020, t, 0.2, 0.1, 'sawtooth', 560)); }
  shipHit(dist: number) {
    const v = 1 / (1 + dist / 1500);
    this.burst('lowpass', 900, 45, 2.4, 1.1 * v, 0.012);
    this.tone(52, 0, 1.1, 0.9 * v, 'sine', 26);
    this.tone(196, 0.03, 0.9, 0.16 * v, 'triangle', 170);
  }
  clank() {
    const now = this.ctx?.currentTime ?? 0;
    if (now - this.lastClank < 0.07) return;
    this.lastClank = now;
    this.tone(1900 + Math.random() * 500, 0, 0.12, 0.2, 'triangle', 1500);
    this.tone(2900, 0, 0.06, 0.08, 'square', 2500);
  }
  private lastClank = -1;
  /** 敵艦の対空砲。近いものだけ聞こえる */
  flak(dist: number) {
    const now = this.ctx?.currentTime ?? 0, v = 1 / (1 + dist / 320);
    if (now - this.lastFlak < 0.06 || v < 0.13) return;
    this.lastFlak = now;
    this.burst('lowpass', 760 + Math.random() * 200, 120, 0.2, 1.5 * v, 0.004);
  }
  private lastFlak = -1;
  /** 砲手の席に着く、操縦に戻る */
  seat(on: boolean) {
    this.burst('bandpass', on ? 420 : 900, on ? 1300 : 380, 0.16, 0.4, 0.02);
    this.tone(on ? 150 : 230, 0.02, 0.1, 0.3, 'triangle', on ? 230 : 150);
    this.burst('lowpass', 1500, 260, 0.09, 0.7, 0.003, 0.15);
  }
  complete() { [523, 659, 784, 1047].forEach((f, i) => this.tone(f, i * 0.12, 0.6, 0.15, 'triangle')); }
  catapult() { this.burst('lowpass', 900, 90, 2.2, 0.9, 0.03); this.tone(62, 0, 0.5, 0.7, 'sine', 34); }
  release() { this.tone(80, 0, 0.35, 0.6, 'sine', 40); this.burst('highpass', 1800, 600, 0.5, 0.2); }
  whoosh() { this.burst('bandpass', 400, 1900, 0.8, 0.5, 0.25); }
  /** 機銃を n 発ぶん鳴らす。撃った数に合わせて毎コマ呼ぶ。rate は1秒に撃つ回数、heat は砲身の熱 */
  shots(g: GunSpec, n: number, rate: number, heat: number) {
    const c = this.ctx;
    if (!c) return;
    if (this.gunFor !== g) {
      this.gunFor = g;
      // 同じ音の繰り返しに聞こえないよう、少しずつ違うものを3つ作っておく。ULT で替わったときに引っかからないよう、取っておく
      this.gunWaves = this.gunStore.get(g) ?? [1, 2, 3].map((seed) => {
        const w = gunshot(g, c.sampleRate, seed), b = c.createBuffer(1, w.length, c.sampleRate);
        b.getChannelData(0).set(w);
        return b;
      });
      this.gunStore.set(g, this.gunWaves);
      this.gunBus ??= c.createGain();
      this.gunBus.connect(this.fxBus);
      // 速く撃つ銃は音が重なるので、1発を小さくする
      this.gunBus.gain.value = lerp(2.3, 1.45, weight(g)) / Math.sqrt(g.rate);
    }
    for (let i = 0; i < n; i++) {
      const s = c.createBufferSource(), now = c.currentTime, next = this.lastShot + 1 / rate;
      // コマの区切りで間隔が乱れないよう、続けて撃つ間は前の1発からちょうど 1/rate 後に鳴らす
      this.lastShot = next >= now && next < now + 0.06 ? next : now + (rate > 12 ? 0.018 : 0);
      s.buffer = this.gunWaves[Math.floor(Math.random() * 3)];
      // 焼入れ弾は、熱いほど音も高くなる
      s.playbackRate.value = (0.96 + Math.random() * 0.08) * (g.temper ? 0.85 + heat * 0.45 : 1);
      s.connect(this.gunBus!);
      s.start(this.lastShot);
    }
  }
  private gunFor: GunSpec | null = null;
  private gunWaves: AudioBuffer[] = [];
  private readonly gunStore = new Map<GunSpec, AudioBuffer[]>();
  private gunBus: GainNode | null = null;
  private lastShot = 0;

  /** ULT の合図 */
  ult(s: UltSpec, phase: 'charge' | 'start' | 'end') { ULT_SOUNDS[s.kind][phase]?.(this, s); }
  /** ULT の溜め中と発動中に鳴り続ける音。毎コマ呼ぶ。k は溜めの進み 0..1 */
  ultHum(s: UltSpec, phase: 'charge' | 'active' | null, k: number, dt: number) {
    const v = ULT_SOUNDS[s.kind], h = (phase === 'charge' ? v.filling?.(k, s) : phase ? v.running?.(s) : null) ?? null;
    this.hum(h);
    this.tickT = h?.tick ? this.tickT - dt : 0;
    if (!h?.tick || this.tickT > 0) return;
    this.tickT = h.tick;
    this.tock = !this.tock;
    this.tone(this.tock ? 940 : 700, 0, 0.05, 0.12, 'triangle', 420);
  }
  private tickT = 0;
  private tock = false;

  /** 雑音とうなりを鳴らし続ける。null で止める */
  private hum(h: Hum | null) {
    const c = this.ctx;
    if (!c || (!h && !this.humming)) return;
    if (!this.humming) {
      const air = c.createBiquadFilter(), airG = c.createGain(), buzz = c.createBiquadFilter(), buzzG = c.createGain(), n = c.createBufferSource(), o1 = c.createOscillator(), o2 = c.createOscillator();
      n.buffer = this.noise;
      n.loop = true;
      air.type = 'bandpass';
      buzz.type = 'lowpass';
      o1.type = o2.type = 'sawtooth';
      airG.gain.value = buzzG.gain.value = 0;
      n.connect(air).connect(airG).connect(this.fxBus);
      o1.connect(buzz);
      o2.connect(buzz);
      buzz.connect(buzzG).connect(this.fxBus);
      n.start();
      o1.start();
      o2.start();
      this.humming = { air, airG, buzz, buzzG, o1, o2 };
    }
    const m = this.humming, t = c.currentTime, set = (p: AudioParam, v: number, k = 0.03) => p.setTargetAtTime(v, t, k);
    set(m.airG.gain, h?.air?.[0] ?? 0);
    set(m.buzzG.gain, h?.buzz?.[0] ?? 0);
    if (h?.air) set(m.air.frequency, h.air[1]);
    if (!h?.buzz) return;
    set(m.o1.frequency, h.buzz[1]);
    set(m.o2.frequency, h.buzz[1] * 1.012);
    set(m.buzz.frequency, 240 + h.buzz[1] * 5);
  }
  private humming: { air: BiquadFilterNode; airG: GainNode; buzz: BiquadFilterNode; buzzG: GainNode; o1: OscillatorNode; o2: OscillatorNode } | null = null;

  /** 飛行中に鳴り続ける音を、すべて止める(一時停止、墜落、画面の切り替え) */
  quiet() {
    this.engine(null);
    this.hum(null);
  }

  /** ULT が満タンになった */
  ultReady() { [660, 990, 1320].forEach((f, i) => this.tone(f, i * 0.09, 0.16 + i * 0.14, 0.15 - i * 0.03, 'triangle')); }
  /** 燕返しで跳んだ */
  blink() {
    this.burst('bandpass', 500, 2600, 0.14, 0.6, 0.06);
    this.tone(240, 0, 0.1, 0.16, 'triangle', 1000);
    this.burst('lowpass', 1300, 160, 0.35, 0.6, 0.005, 0.11);
    this.tone(108, 0.11, 0.3, 0.45, 'sine', 46);
  }
  /** 麻痺網が敵に届いた */
  shock() {
    for (let i = 0; i < 5; i++) this.burst('bandpass', 1900 - i * 160, 900, 0.07, 0.42, 0.002, i * 0.065 + Math.random() * 0.02);
    this.tone(175, 0, 0.42, 0.1, 'square', 88);
  }
  /** 神鳥が敵を貫いた */
  ram() {
    this.burst('lowpass', 2400, 70, 1.4, 1.1, 0.005);
    this.tone(66, 0, 0.8, 0.9, 'sine', 28);
    this.tone(880, 0.05, 0.5, 0.09, 'triangle', 440);
  }
  /** 敵のミサイルをかわした */
  dodged() {
    this.burst('bandpass', 1500, 420, 0.4, 0.4, 0.07);
    this.tone(590, 0.05, 0.1, 0.12, 'triangle');
    this.tone(885, 0.13, 0.22, 0.12, 'triangle');
  }
  /** 敵のミサイルを撃ち落とした */
  intercept(dist: number) {
    this.burst('bandpass', 1400, 240, 0.4, 0.9 / (1 + dist / 600), 0.004);
    this.tone(700, 0.04, 0.16, 0.1, 'triangle', 1050);
  }
  /** 花火が分かれた */
  split(dist: number) {
    for (let i = 0; i < 6; i++) this.burst('bandpass', 1300 + i * 110, 480, 0.12, 0.6 / (1 + dist / 900), 0.003, i * 0.035);
  }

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

  /** ミサイルの発射。大きいものほど低く長い。撃ち方の違いも音に出す */
  missileAway(m: MissileSpec) {
    const k = m.look.scale ** 0.8, drop = m.guide === 'rear' ? 0.14 : 0;
    for (let i = 0; i < m.salvo; i++) {
      this.burst('bandpass', 700 / k, 2400 / k, 1.1 + 0.4 * k, (0.75 * Math.min(1.2, k)) / Math.sqrt(m.salvo), 0.04, drop + i * 0.08);
      this.tone(120 / k, drop + i * 0.08, 0.35, 0.3 * k, 'sawtooth', 60 / k);
    }
    // 残り火: 切り離してから火がつく  手綱: 糸が張る  花火: 笛のように上がる
    if (drop) this.tone(170, 0, 0.08, 0.3, 'square', 85);
    if (m.guide === 'nose') this.tone(392, 0, 0.6, 0.1, 'triangle', 380);
    if (m.split) this.tone(620, 0.1, 0.7, 0.07, 'triangle', 1400);
  }
  /** 全弾斉射の1発 */
  swarm() { this.burst('bandpass', 620 + Math.random() * 260, 1900 + Math.random() * 500, 0.34, 0.34, 0.012); }
  flareOut() { for (let i = 0; i < 3; i++) this.burst('highpass', 1600, 700, 0.22, 0.24, 0.005, i * 0.07); }
  /** 命中の手応え。光線や子機は続けて当たるので、低く小さく鳴らす */
  hitTick(soft: boolean) { this.tone(soft ? 1150 : 2100, 0, 0.05, soft ? 0.08 : 0.12, 'triangle', soft ? 820 : 1500); }
  hurt(big: boolean) { this.burst('lowpass', big ? 1800 : 3200, 120, big ? 1.1 : 0.16, big ? 1 : 0.42, 0.004); if (big) this.tone(75, 0, 0.6, 0.8, 'sine', 32); }
  /** 爆発。続けて何発も当たったときに大きくなりすぎないよう、すぐ後のものは小さくする */
  blast(dist: number) {
    const now = this.ctx?.currentTime ?? 0, many = now - this.lastBlast < 0.2;
    this.lastBlast = now;
    this.burst('lowpass', 1400, 60, 1.8, (many ? 0.45 : 0.9) / (1 + dist / 380), 0.01);
  }
  private lastBlast = -1;
  missileWarn(near: boolean) { this.tone(near ? 1700 : 1250, 0, 0.07, 0.13, 'square'); }
  lockedOn() { this.tone(640, 0, 0.08, 0.1, 'square'); this.tone(640, 0.13, 0.08, 0.1, 'square'); }
  boom() { this.burst('lowpass', 1500, 70, 1.1, 0.95, 0.008); this.tone(58, 0, 0.5, 0.8, 'sine', 30); }
  crash() { this.burst('lowpass', 2400, 60, 2.8, 1.2); this.tone(70, 0, 1.2, 0.9, 'sine', 28); }
  warn() { this.tone(980, 0, 0.1, 0.13, 'square'); this.tone(980, 0.16, 0.1, 0.13, 'square'); }
}
