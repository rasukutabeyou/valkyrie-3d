import type { ClimateId } from './climate';

/**
 * ステージ定義。ここに1件足すと、出撃画面に自動で並ぶ。
 * green: 緑の島  stack: 石柱  ridge: 岩の尾根  berg: 上が平らな氷山  horn: とがった氷山
 * basalt: 六角の柱が並ぶ玄武岩  slag: 溶けて固まった低い岩  cone: 噴煙を上げる峰  rim: 外輪山の一区切り
 */
export type IslandKind = 'green' | 'stack' | 'ridge' | 'berg' | 'horn' | 'basalt' | 'slag' | 'cone' | 'rim';

export interface IslandDef {
  kind: IslandKind;
  x: number;
  z: number;
  /** 半径(m)。rz を省略すると円形。rim では、rx が尾根に沿った長さの半分、rz が輪の半径、rot が輪の中心から見た方角 */
  rx: number;
  rz?: number;
  rot?: number;
  height: number;
  /** berg を真ん中で縦に割る、通り抜けられる割れ目の幅(m) */
  cleft?: number;
}

export interface StageDef {
  id: string;
  name: string;
  time: string;
  desc: string;
  level: 1 | 2 | 3;
  /** 差し色。出撃画面の札に使う。白い文字が読める濃さにする */
  tint: number;
  /** 出撃画面で見せるときの、カメラを置く方角(rad。0 で南から北を見る)と高さ、見る先の高さと距離(m)。省くと、南東の上空から見下ろす */
  view?: { turn: number; eye: number; look: number; far: number };
  /** 機体に及ぶ環境の影響 */
  climate: ClimateId;
  /** 船が浮かんでいるもの。省くと海 */
  surface?: 'lava';
  seed: number;
  /** azimuth: 0=北(-Z), 90=東(+X) */
  sun: { azimuth: number; elevation: number; color: number; intensity: number };
  /** ambient: 日陰を照らす空の明かりの色で、fill はその強さ(省くと 0.3)  under: 溶岩の照り返しの色  aurora: オーロラの色。どちらも、省くと出ない */
  sky: { zenith: number; horizon: number; glow: number; ambient: number; fill?: number; haze: number; under?: number; aurora?: number };
  /** ice: 流氷が海を覆う割合 0..1。省くと無し */
  sea: { deep: number; shallow: number; chop: number; ice?: number };
  cloud: { coverage: number; base: number; top: number; density: number };
  exposure: number;
  /** 空気中を漂うもの。省くと無し */
  motes?: 'snow' | 'ember';
  islands: IslandDef[];
  /** ゲートの中心座標。順番にくぐる */
  gates: [number, number, number][];
  gateRadius: number;
  /** 目標タイム(秒) */
  par: number;
  reward: number;
}

/** 溶岩の上に、船が浮いていられるわけ */
export const AFLOAT = '船は、溶岩に耐える特殊装甲で浮いている。';

/** 外輪山。中心(x, z)を、半径 r の輪で囲む */
const caldera = (x: number, z: number, r: number, height: number, n = 14): IslandDef[] =>
  Array.from({ length: n }, (_, i) => {
    const rot = (i / n) * Math.PI * 2;
    return { kind: 'rim', x: x + Math.sin(rot) * r, z: z - Math.cos(rot) * r, rx: (Math.PI * r) / n, rz: r, rot, height };
  });

export const STAGES: StageDef[] = [
  {
    id: 'archipelago',
    name: '暁の群島',
    time: '06:10',
    desc: '島のあいだを低く縫う慣熟コース。ゲートが広く、最初の一本に向いています。',
    level: 1,
    tint: 0x4d6b3c,
    climate: 'calm',
    seed: 11,
    sun: { azimuth: 38, elevation: 13, color: 0xffd3a0, intensity: 4.2 },
    sky: { zenith: 0x2a62ae, horizon: 0xbcd3e2, glow: 0xffb878, ambient: 0x9fbbd8, haze: 1.0 },
    sea: { deep: 0x04283c, shallow: 0x1f9a94, chop: 0.75 },
    cloud: { coverage: 0.42, base: 950, top: 1750, density: 1.0 },
    exposure: 0.92,
    islands: [
      { kind: 'green', x: -900, z: -2700, rx: 760, rz: 1050, rot: 0.3, height: 330 },
      { kind: 'green', x: 1050, z: -3500, rx: 820, rz: 980, rot: -0.4, height: 410 },
      { kind: 'green', x: -500, z: -5700, rx: 1100, rz: 760, rot: 0.15, height: 460 },
      { kind: 'green', x: 2900, z: -5600, rx: 900, height: 380 },
      { kind: 'green', x: -3100, z: -4300, rx: 850, rz: 1100, height: 420 },
      { kind: 'green', x: 3300, z: -1500, rx: 700, rz: 900, rot: 0.6, height: 300 },
      { kind: 'green', x: -3000, z: -900, rx: 560, height: 210 },
      { kind: 'stack', x: 350, z: -1900, rx: 95, height: 150 },
      { kind: 'stack', x: 620, z: -2080, rx: 70, height: 105 },
    ],
    gates: [
      [0, 230, -1500], [80, 130, -2500], [70, 90, -3500], [250, 160, -4550], [1250, 240, -4950],
      [1950, 150, -4300], [2250, 90, -3200], [2050, 120, -2100], [1300, 170, -1250], [450, 210, -700],
      [-700, 170, -720], [-1650, 120, -1250], [-2020, 90, -2300], [-1950, 130, -3500], [-1450, 260, -4450], [-500, 330, -4450], [40, 170, -3600], [60, 110, -2500], [0, 190, -1450],
    ],
    gateRadius: 70,
    par: 56,
    reward: 700,
  },
  {
    id: 'cloudsea',
    name: '白昼の雲海',
    time: '12:30',
    desc: '雲の峰を縦に抜ける高低差のコース。上昇で速度を失うので、降下で取り返します。',
    level: 2,
    tint: 0x2a66a8,
    climate: 'cloud',
    seed: 27,
    sun: { azimuth: 125, elevation: 52, color: 0xfff3df, intensity: 5.0 },
    sky: { zenith: 0x1b57b4, horizon: 0xa9cdea, glow: 0xfff0d4, ambient: 0xa8c8ec, haze: 0.7 },
    sea: { deep: 0x032a4e, shallow: 0x22a7b0, chop: 1.0 },
    cloud: { coverage: 0.58, base: 700, top: 1900, density: 1.15 },
    exposure: 0.78,
    islands: [
      { kind: 'green', x: 2200, z: -3600, rx: 900, height: 480 },
      { kind: 'green', x: -2600, z: -2600, rx: 700, rz: 950, height: 360 },
      { kind: 'stack', x: -300, z: -4800, rx: 120, height: 240 },
      { kind: 'stack', x: -600, z: -5050, rx: 90, height: 190 },
    ],
    gates: [
      [0, 320, -1500], [-250, 760, -2600], [-900, 1250, -3500], [-1700, 1750, -4300], [-1500, 1950, -5500],
      [-300, 1500, -6200], [900, 900, -5900], [1300, 420, -5000], [600, 240, -3900], [100, 520, -2800], [-100, 900, -1700],
      [-900, 1350, -1300], [-1750, 1050, -1950], [-1700, 560, -3100], [-900, 300, -3950], [150, 640, -4500], [1050, 1150, -4100], [1200, 1650, -3000], [450, 1200, -2050], [-150, 520, -1300],
    ],
    gateRadius: 68,
    par: 68,
    reward: 1000,
  },
  {
    id: 'stacks',
    name: '夕凪の石柱群',
    time: '18:05',
    desc: '高さ300mの岩柱が並ぶ狭い水路。減速とロールで切り返す上級コースです。',
    level: 3,
    tint: 0xa84e1e,
    climate: 'glare',
    seed: 43,
    sun: { azimuth: -28, elevation: 6.5, color: 0xff9c57, intensity: 4.4 },
    sky: { zenith: 0x2b3f7e, horizon: 0xe0a88c, glow: 0xff7a3a, ambient: 0x9a93b6, haze: 1.25 },
    sea: { deep: 0x0a2136, shallow: 0x2b7f86, chop: 0.5 },
    cloud: { coverage: 0.36, base: 1150, top: 1850, density: 0.9 },
    exposure: 0.95,
    islands: [
      { kind: 'stack', x: 170, z: -1900, rx: 130, height: 300 },
      { kind: 'stack', x: -260, z: -2150, rx: 115, height: 260 },
      { kind: 'stack', x: 60, z: -2780, rx: 140, height: 340 },
      { kind: 'stack', x: 520, z: -2650, rx: 120, height: 280 },
      { kind: 'stack', x: -420, z: -3050, rx: 150, height: 310 },
      { kind: 'stack', x: 260, z: -3480, rx: 125, height: 290 },
      { kind: 'stack', x: 760, z: -3350, rx: 150, height: 360 },
      { kind: 'stack', x: -130, z: -3950, rx: 145, height: 330 },
      { kind: 'stack', x: 520, z: -4300, rx: 130, height: 300 },
      { kind: 'stack', x: 1130, z: -4050, rx: 140, height: 270 },
      { kind: 'stack', x: -700, z: -4350, rx: 170, height: 380 },
      { kind: 'ridge', x: -2300, z: -3600, rx: 700, rz: 2100, rot: 0.12, height: 520 },
      { kind: 'ridge', x: 2600, z: -3300, rx: 650, rz: 1900, rot: -0.18, height: 460 },
    ],
    gates: [
      [-20, 150, -1500], [-60, 120, -2250], [-190, 110, -2800], [-60, 110, -3350], [200, 120, -3960],
      [330, 150, -4800], [1000, 190, -5050], [1500, 170, -4500], [1450, 150, -3600], [1000, 140, -2750], [480, 210, -1500],
      [-350, 180, -1150], [-900, 130, -1900], [-960, 120, -2850], [-1130, 130, -3800], [-1050, 200, -4900], [-250, 230, -5150], [200, 150, -4500], [200, 120, -3850], [-60, 110, -3300], [-190, 110, -2750], [-60, 130, -2150], [-20, 190, -1400],
    ],
    gateRadius: 54,
    par: 55,
    reward: 1500,
  },
  {
    id: 'glacier',
    name: '極夜の氷海',
    time: '14:30',
    desc: '氷山の壁ぎわを低く回り、割れ目を抜けるコース。壁は高いので、早めに向きを変えます。',
    level: 2,
    tint: 0x11737c,
    view: { turn: 0.3, eye: 330, look: 430, far: 2600 },
    climate: 'frost',
    seed: 71,
    sun: { azimuth: 232, elevation: 3, color: 0xffd6c0, intensity: 2.6 },
    sky: { zenith: 0x101d4a, horizon: 0x6f7fae, glow: 0xff9a86, ambient: 0x8fa6dc, fill: 0.75, haze: 1.0, aurora: 0x2f9f78 },
    sea: { deep: 0x04202e, shallow: 0x2b9fb0, chop: 0.35, ice: 0.5 },
    cloud: { coverage: 0.02, base: 1500, top: 2100, density: 0.8 },
    exposure: 1,
    motes: 'snow',
    islands: [
      // 正面。真ん中を、縦に割れ目が走る
      { kind: 'berg', x: 40, z: -3300, rx: 700, rz: 600, height: 215, cleft: 185 },
      { kind: 'berg', x: 2350, z: -3650, rx: 440, rz: 760, rot: 0.2, height: 165 },
      { kind: 'berg', x: -2650, z: -4250, rx: 560, rz: 700, rot: 0.35, height: 190 },
      { kind: 'berg', x: -1950, z: -450, rx: 420, rz: 560, rot: -0.2, height: 110 },
      { kind: 'berg', x: 1700, z: -6500, rx: 650, rz: 440, rot: -0.35, height: 240 },
      { kind: 'horn', x: -1450, z: -2250, rx: 330, height: 255 },
      { kind: 'horn', x: 1350, z: -1900, rx: 230, height: 165 },
      { kind: 'horn', x: -900, z: -5100, rx: 270, height: 215 },
      { kind: 'horn', x: 1150, z: -4850, rx: 170, height: 125 },
      { kind: 'horn', x: 3550, z: -1500, rx: 320, height: 210 },
      { kind: 'horn', x: -620, z: -1800, rx: 75, height: 42 },
      { kind: 'horn', x: 2150, z: -2250, rx: 95, height: 62 },
      { kind: 'horn', x: -1750, z: -3350, rx: 85, height: 55 },
      { kind: 'horn', x: 560, z: -4500, rx: 65, height: 38 },
      // 遠くの景色
      { kind: 'berg', x: -5200, z: -7600, rx: 1000, rz: 700, rot: 0.8, height: 210 },
      { kind: 'berg', x: 5400, z: -7000, rx: 900, rz: 620, rot: -0.6, height: 240 },
      { kind: 'horn', x: -700, z: -9400, rx: 640, height: 400 },
      { kind: 'berg', x: 4300, z: 2600, rx: 800, rz: 560, rot: 0.4, height: 170 },
      { kind: 'horn', x: -4600, z: 1900, rx: 520, height: 310 },
    ],
    gates: [
      [0, 170, -1500], [70, 115, -2350], [100, 95, -2950], [42, 92, -3420], [-30, 120, -4050],
      [-420, 190, -5150], [-1200, 180, -5700], [-1950, 95, -4950], [-1930, 75, -4150], [-2050, 90, -3250], [-1980, 120, -2350], [-1350, 130, -1400],
      [-400, 100, -1500], [350, 80, -2350], [1150, 85, -2700], [1580, 90, -3500], [1800, 130, -4500], [2550, 170, -5000], [3200, 100, -4250], [3180, 80, -3250], [2550, 120, -1950], [1000, 190, -1250],
    ],
    gateRadius: 58,
    par: 61,
    reward: 1200,
  },
  {
    id: 'caldera',
    name: '灼熱の溶岩湖',
    time: '21:10',
    desc: '黒い岩柱のあいだを縫い、溶岩すれすれを飛ぶ上級コース。低いゲートが続きます。',
    level: 3,
    tint: 0xc2390f,
    view: { turn: -0.3, eye: 620, look: 260, far: 3300 },
    climate: 'heat',
    surface: 'lava',
    seed: 59,
    sun: { azimuth: 150, elevation: 38, color: 0xc3c6dc, intensity: 0.75 },
    sky: { zenith: 0x140e10, horizon: 0x552619, glow: 0xff5a24, ambient: 0x58657c, fill: 2.2, haze: 0.85, under: 0x96481e },
    sea: { deep: 0x120604, shallow: 0xff5a14, chop: 0 },
    cloud: { coverage: 0.52, base: 1400, top: 2300, density: 1.2 },
    exposure: 1,
    motes: 'ember',
    islands: [
      ...caldera(0, -2500, 8200, 980),
      { kind: 'cone', x: 3500, z: -8700, rx: 2100, height: 1250 },
      { kind: 'basalt', x: 400, z: -2150, rx: 125, height: 240 },
      { kind: 'basalt', x: -340, z: -2450, rx: 150, rz: 470, rot: 0.15, height: 310 },
      { kind: 'basalt', x: 470, z: -3150, rx: 150, rz: 520, rot: -0.18, height: 370 },
      { kind: 'basalt', x: -110, z: -3850, rx: 200, height: 430 },
      { kind: 'basalt', x: -1050, z: -3450, rx: 200, rz: 560, rot: 0.5, height: 290 },
      { kind: 'basalt', x: 1400, z: -3850, rx: 240, rz: 380, rot: 0.2, height: 330 },
      { kind: 'basalt', x: 520, z: -4750, rx: 165, height: 300 },
      { kind: 'basalt', x: -900, z: -4950, rx: 200, height: 390 },
      { kind: 'basalt', x: 1150, z: -2500, rx: 90, height: 150 },
      { kind: 'basalt', x: -1850, z: -2600, rx: 85, height: 140 },
      { kind: 'slag', x: 1700, z: -1700, rx: 520, rz: 380, rot: 0.4, height: 70 },
      { kind: 'slag', x: -1850, z: -1500, rx: 460, height: 85 },
      { kind: 'slag', x: 2700, z: -5200, rx: 700, rz: 420, height: 95 },
      { kind: 'slag', x: -2700, z: -4300, rx: 620, height: 110 },
      { kind: 'slag', x: 120, z: -4500, rx: 150, height: 22 },
    ],
    gates: [
      [0, 170, -1500], [40, 110, -2100], [60, 70, -2700], [130, 62, -3300], [190, 75, -3850], [20, 80, -4480], [-250, 110, -5150],
      [-900, 170, -5750], [-1650, 115, -5150], [-1650, 65, -4250], [-1600, 60, -3300], [-1450, 100, -2500], [-800, 135, -1700], [100, 130, -1480],
      [720, 95, -2050], [830, 65, -2800], [890, 65, -3600], [1050, 120, -4650], [1800, 190, -5000], [2130, 90, -4000], [1850, 90, -2850], [900, 180, -1400],
    ],
    gateRadius: 52,
    par: 56,
    reward: 1700,
  },
];

export const stageById = (id: string): StageDef => STAGES.find((s) => s.id === id) ?? STAGES[0];
