import type { ClimateId } from './climate';

/** ステージ定義。ここに1件足すと、出撃画面に自動で並ぶ。 */
export type IslandKind = 'green' | 'stack' | 'ridge';

export interface IslandDef {
  kind: IslandKind;
  x: number;
  z: number;
  /** 半径(m)。rz を省略すると円形 */
  rx: number;
  rz?: number;
  rot?: number;
  height: number;
}

export interface StageDef {
  id: string;
  name: string;
  time: string;
  desc: string;
  level: 1 | 2 | 3;
  /** 機体に及ぶ環境の影響 */
  climate: ClimateId;
  /** 船が浮かんでいるもの。省くと海 */
  surface?: 'lava';
  seed: number;
  /** azimuth: 0=北(-Z), 90=東(+X) */
  sun: { azimuth: number; elevation: number; color: number; intensity: number };
  sky: { zenith: number; horizon: number; glow: number; ambient: number; haze: number };
  sea: { deep: number; shallow: number; chop: number };
  cloud: { coverage: number; base: number; top: number; density: number };
  exposure: number;
  islands: IslandDef[];
  /** ゲートの中心座標。順番にくぐる */
  gates: [number, number, number][];
  gateRadius: number;
  /** 目標タイム(秒) */
  par: number;
  reward: number;
}

export const STAGES: StageDef[] = [
  {
    id: 'archipelago',
    name: '暁の群島',
    time: '06:10',
    desc: '島のあいだを低く縫う慣熟コース。ゲートが広く、最初の一本に向いています。',
    level: 1,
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
];

export const stageById = (id: string): StageDef => STAGES.find((s) => s.id === id) ?? STAGES[0];
