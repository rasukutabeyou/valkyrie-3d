import type { UltKind, UltSpec } from '../sim/arms';
import { lerp } from '../sim/noise';

/** 音を作る部品。GameAudio が持つ */
export interface Synth {
  /** 高さが f から to へ滑る音 */
  tone(f: number, at: number, len: number, vol: number, type?: OscillatorType, to?: number): void;
  /** 雑音。通す高さを f0 から f1 へ動かす */
  burst(type: BiquadFilterType, f0: number, f1: number, len: number, vol: number, attack?: number, at?: number): void;
}

/** 鳴り続ける音。雑音とうなりの [音量, 高さ]。tick は、時計のように刻む間隔(秒) */
export interface Hum {
  air?: [number, number];
  buzz?: [number, number];
  tick?: number;
}

/** ULT 1種類ぶんの音 */
interface Voice {
  charge?(a: Synth, s: UltSpec): void;
  start?(a: Synth, s: UltSpec): void;
  end?(a: Synth, s: UltSpec): void;
  /** 溜めている間。k は進み 0..1 */
  filling?(k: number, s: UltSpec): Hum;
  /** 効いている間 */
  running?(s: UltSpec): Hum;
}

export const ULT_SOUNDS: Record<UltKind, Voice> = {
  // 光の柱: 高まる音のあと、太いほど低くうなる
  laser: {
    filling: (k) => ({ buzz: [lerp(0.04, 0.13, k), lerp(90, 340, k * k)], air: [lerp(0.03, 0.14, k), lerp(500, 1900, k)] }),
    start(a, s) {
      const big = s.size / 13;
      a.burst('bandpass', 2300, 600, lerp(0.35, 1, big), lerp(0.4, 0.95, big), 0.004);
      a.tone(110, 0, lerp(0.35, 0.9, big), lerp(0.4, 0.9, big), 'sine', 36);
    },
    running: (s) => ({ buzz: [0.115, 190 / s.size ** 0.36], air: [0.2, 1200] }),
    end(a) {
      a.tone(230, 0, 0.35, 0.1, 'sawtooth', 60);
      a.burst('bandpass', 1500, 500, 0.3, 0.12);
    },
  },
  // 姿を消す: 息を吸うように音が遠のき、戻るときは逆にふくらむ
  stealth: {
    start(a) {
      a.burst('bandpass', 2200, 260, 0.9, 0.42, 0.12);
      a.tone(640, 0, 0.7, 0.09, 'sine', 210);
      a.tone(960, 0.05, 0.7, 0.05, 'sine', 320);
    },
    running: () => ({ air: [0.06, 380] }),
    end(a) {
      a.burst('bandpass', 260, 1800, 0.5, 0.36, 0.3);
      a.tone(210, 0, 0.45, 0.1, 'sine', 640);
    },
  },
  // 炎の鳥: 鳴き声と、燃える風
  bird: {
    filling: (k) => ({ air: [lerp(0.1, 0.45, k), lerp(260, 800, k)] }),
    start(a) {
      a.tone(560, 0, 0.17, 0.2, 'triangle', 1180);
      a.tone(1180, 0.16, 0.55, 0.19, 'triangle', 470);
      a.tone(840, 0.02, 0.5, 0.07, 'sawtooth', 400);
      a.burst('lowpass', 1600, 220, 1, 0.75, 0.05);
    },
    running: () => ({ air: [0.5, 460], buzz: [0.07, 58] }),
    end: (a) => a.burst('lowpass', 700, 120, 0.6, 0.4, 0.02),
  },
  // 電磁波の輪: 低い一撃が広がり、敵に届くと放電する(shock)
  emp: {
    filling: (k) => ({ buzz: [0.13, lerp(60, 190, k)], air: [0.12, 1500] }),
    start(a) {
      a.tone(74, 0, 0.9, 0.6, 'sine', 36);
      a.burst('bandpass', 1700, 240, 1, 0.5, 0.01);
    },
    running: () => ({ buzz: [0.03, 100] }),
    end: (a) => a.tone(150, 0, 0.3, 0.07, 'square', 70),
  },
  // 子機: 1機ずつ飛び立つ
  bits: {
    start(a, s) {
      for (let i = 0; i < s.count; i++) a.tone(440 + i * 66, i * 0.06, 0.1, 0.12, 'triangle', 700 + i * 66);
      a.burst('bandpass', 700, 1800, 0.5, 0.3, 0.12);
    },
    end(a) {
      a.tone(740, 0, 0.12, 0.1, 'triangle', 500);
      a.tone(560, 0.11, 0.18, 0.09, 'triangle', 330);
    },
  },
  // 燕返し: 跳ぶ音は、跳んだ瞬間(blink)に鳴らす
  blink: { end: (a) => a.tone(420, 0, 0.16, 0.07, 'triangle', 280) },
  // 全弾斉射: ふたが開く音。撃つ音は1発ずつ鳴らす
  barrage: {
    charge(a) {
      a.tone(190, 0, 0.07, 0.24, 'square', 110);
      a.burst('bandpass', 1500, 900, 0.06, 0.3, 0.003);
    },
    start: (a) => a.burst('lowpass', 900, 180, 0.5, 0.55, 0.01),
  },
  // 狂い咲き: うなりながら回転が上がり、終わると湯気を吹く
  frenzy: {
    start(a) {
      a.tone(64, 0, 0.6, 0.34, 'sawtooth', 200);
      a.burst('bandpass', 500, 1500, 0.55, 0.45, 0.15);
      a.tone(500, 0.3, 0.4, 0.08, 'triangle', 540);
    },
    running: () => ({ buzz: [0.08, 82] }),
    end(a) {
      a.burst('bandpass', 2400, 1300, 1.1, 0.26, 0.03);
      a.tone(200, 0, 0.5, 0.16, 'sawtooth', 52);
    },
  },
  // 刻止め: 音が沈み込み、時計だけがゆっくり刻む
  chrono: {
    start(a) {
      a.tone(700, 0, 0.8, 0.2, 'sine', 88);
      a.tone(1050, 0, 0.8, 0.08, 'sine', 132);
      a.burst('lowpass', 2200, 120, 0.8, 0.4, 0.01);
    },
    running: () => ({ tick: 0.5 }),
    end(a) {
      a.tone(105, 0, 0.5, 0.18, 'sine', 620);
      a.burst('bandpass', 200, 1400, 0.5, 0.28, 0.35);
    },
  },
  // 結界: 六角の面が次々にはまる、硝子のような音
  shield: {
    start(a) {
      [880, 1175, 1568, 2093].forEach((f, i) => a.tone(f, i * 0.05, 0.42, 0.11, 'triangle'));
      a.tone(98, 0, 0.6, 0.3, 'sine', 165);
      a.burst('highpass', 3600, 6500, 0.55, 0.12, 0.2);
    },
    running: () => ({ buzz: [0.018, 98], air: [0.03, 2500] }),
    end(a) {
      a.tone(1175, 0, 0.4, 0.09, 'triangle', 588);
      a.tone(784, 0.06, 0.4, 0.07, 'triangle', 392);
    },
  },
  // 祝福: 鐘そのものは、鳴るたびに鳴らす(ULT_CUES.bell)。呪いは、濁った低い響き
  bless: {
    start(a, s) {
      if (!s.reach) return a.burst('bandpass', 700, 1900, 0.9, 0.2, 0.35);
      a.tone(78, 0, 1.2, 0.3, 'sawtooth', 49);
      a.tone(83, 0, 1.2, 0.24, 'sawtooth', 52);
      a.burst('lowpass', 900, 90, 1.1, 0.6, 0.03);
    },
    running: (s) => (s.reach ? { buzz: [0.05, 49], air: [0.05, 260] } : {}),
    end(a, s) {
      if (s.reach) a.burst('bandpass', 200, 900, 0.6, 0.26, 0.4);
      else [784, 1047].forEach((f, i) => a.tone(f, i * 0.12, 0.7, 0.09, 'sine'));
    },
  },
  // 魂喰い: 息を吸い込み、牙が閉じる
  leech: {
    charge: (a) => a.burst('bandpass', 320, 1700, 0.24, 0.36, 0.2),
    start(a) {
      a.burst('lowpass', 2600, 160, 0.24, 0.95, 0.003);
      a.tone(150, 0, 0.34, 0.5, 'sine', 48);
      a.tone(92, 0.05, 0.8, 0.16, 'sawtooth', 58);
    },
    running: () => ({ buzz: [0.05, 55], air: [0.04, 330] }),
    end(a) {
      a.burst('bandpass', 1000, 220, 0.55, 0.26, 0.04);
      a.tone(196, 0, 0.5, 0.12, 'sawtooth', 82);
    },
  },
  // 超化: 力が高まって、和音で解き放たれる
  over: {
    filling: (k) => ({ buzz: [lerp(0.05, 0.14, k), lerp(80, 330, k * k)], air: [lerp(0.05, 0.2, k), lerp(420, 2400, k)] }),
    start(a) {
      [262, 392, 523, 784].forEach((f, i) => a.tone(f, i * 0.015, 1, 0.095, 'triangle', f * 1.01));
      a.tone(120, 0, 0.6, 0.45, 'sine', 44);
      a.burst('bandpass', 700, 3000, 0.6, 0.32, 0.02);
    },
    running: () => ({ buzz: [0.055, 131], air: [0.06, 1900] }),
    end(a) {
      a.tone(523, 0, 0.6, 0.12, 'triangle', 131);
      a.burst('bandpass', 2300, 320, 0.6, 0.24, 0.02);
    },
  },
};

/** 祝福の鐘の高さ。鳴るたびに、この順で替わる */
const CHIME = [523, 659, 784, 659];
/** 発動中に起きた出来事の音 */
export const ULT_CUES = {
  /** 結界が防いだ。left は残りの回数で、0 なら割れる。back は、撃った相手へ返したか */
  ward(a: Synth, left: number, back: boolean) {
    // 澄んだ硬い音
    a.tone(1976, 0, 0.6, 0.36, 'triangle');
    a.tone(2960, 0, 0.36, 0.2, 'sine');
    a.tone(5270, 0, 0.12, 0.1, 'sine');
    a.burst('lowpass', 1300, 220, 0.16, 1, 0.002);
    if (back) a.tone(900, 0.02, 0.2, 0.28, 'triangle', 2900);
    if (left) return;
    // 割れて、破片が降る
    a.burst('highpass', 5600, 1700, 0.75, 0.42, 0.004, 0.02);
    [2637, 2093, 1661, 1319, 988].forEach((f, i) => a.tone(f, 0.05 + i * 0.055, 0.2, 0.1, 'triangle', f * 0.94));
    a.tone(170, 0, 0.45, 0.4, 'sine', 55);
  },
  /** 祝福の鐘。n は何回目か、gift は弾も戻ったか */
  bell(a: Synth, n: number, gift: boolean) {
    const f = CHIME[n % CHIME.length];
    // 鐘の音は、整数倍からずれた高さの重なりでできている
    for (const [k, len, vol] of [[1, 1.5, 0.17], [2, 1, 0.08], [2.76, 0.6, 0.055], [5.4, 0.22, 0.03]]) a.tone(f * k, 0, len, vol, 'sine');
    if (gift) [1568, 2093].forEach((x, i) => a.tone(x, 0.1 + i * 0.08, 0.5, 0.08, 'triangle'));
  },
  /** 呪いが敵に絡みついた */
  curse(a: Synth) {
    a.tone(98, 0, 0.8, 0.26, 'sawtooth', 58);
    a.tone(104, 0, 0.8, 0.2, 'sawtooth', 61);
    for (let i = 0; i < 4; i++) a.burst('bandpass', 1500 - i * 220, 500, 0.09, 0.3, 0.003, 0.04 + i * 0.07);
  },
  /** 魂喰いが吸い込んだ。k は量の多さと昂り 0..1 で、強いほど高く大きい */
  drain(a: Synth, k: number) {
    a.burst('bandpass', 380 + 160 * k, 1300 + 900 * k, 0.2, 0.16 + 0.16 * k, 0.15);
    a.tone(165 + 165 * k, 0.1, 0.16, 0.07, 'triangle', 250 + 250 * k);
  },
};
