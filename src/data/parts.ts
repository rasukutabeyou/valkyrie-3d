/** 機体パーツ。price が 0 のものは最初から所持している。 */
export type PartSlot = 'engine' | 'wing' | 'tank' | 'livery';

export interface FlightSpec {
  /** ミリタリー推力 / アフターバーナー推力 (m/s^2) */
  thrust: number;
  abThrust: number;
  /** 抗力係数 (v^2 に掛かる) */
  drag: number;
  pitchRate: number;
  rollRate: number;
  /** AB を使い続けられる秒数と、全量回復にかかる秒数 */
  abSeconds: number;
  abRecover: number;
}

export const BASE_SPEC: FlightSpec = {
  thrust: 45,
  abThrust: 100,
  drag: 3.1e-4,
  pitchRate: 1.55,
  rollRate: 5.6,
  abSeconds: 7,
  abRecover: 11,
};

export interface PartDef {
  id: string;
  slot: PartSlot;
  name: string;
  desc: string;
  price: number;
  /** BASE_SPEC に対する倍率 */
  mul?: Partial<FlightSpec>;
  look?: Record<string, number | string>;
}

export const SLOTS: { id: PartSlot; name: string }[] = [
  { id: 'engine', name: 'エンジン' },
  { id: 'wing', name: '翼まわり' },
  { id: 'tank', name: '燃料系' },
  { id: 'livery', name: '塗装' },
];

export const PARTS: PartDef[] = [
  { id: 'eng-std', slot: 'engine', name: '標準ターボファン', desc: '扱いやすい初期装備。', price: 0, look: { flame: 0xff8a3c } },
  { id: 'eng-high', slot: 'engine', name: '高推力ターボファン', desc: '加速と最高速が伸びる。アフターバーナーの減りは早い。', price: 1800, mul: { thrust: 1.1, abThrust: 1.24, abSeconds: 0.82 }, look: { flame: 0x59a8ff } },
  { id: 'eng-vec', slot: 'engine', name: '推力偏向ノズル', desc: '低速でも機首がよく回る。直線の伸びは標準並み。', price: 2600, mul: { pitchRate: 1.18, rollRate: 1.08 }, look: { flame: 0xc78bff, vector: 1 } },

  { id: 'wing-std', slot: 'wing', name: '標準翼', desc: '素直な操縦性の初期装備。', price: 0 },
  { id: 'wing-canard', slot: 'wing', name: 'カナード', desc: '機首の横に小翼を追加。上下の反応が鋭くなる。', price: 1200, mul: { pitchRate: 1.13, drag: 1.04 }, look: { canard: 1 } },
  { id: 'wing-slim', slot: 'wing', name: '低抵抗翼端', desc: '翼端を整形して抵抗を減らす。巡航も最高速も上がる。', price: 1500, mul: { drag: 0.87, rollRate: 0.95 }, look: { winglet: 1 } },

  { id: 'tank-std', slot: 'tank', name: '標準タンク', desc: 'アフターバーナーは約7秒。', price: 0 },
  { id: 'tank-conformal', slot: 'tank', name: '背部増槽', desc: '背中に沿う増槽。使える時間が大きく伸び、やや重くなる。', price: 1400, mul: { abSeconds: 1.6, pitchRate: 0.97 }, look: { conformal: 1 } },
  { id: 'tank-cooler', slot: 'tank', name: '高効率冷却器', desc: 'アフターバーナーの回復が早くなる。', price: 1600, mul: { abRecover: 0.58 }, look: { scoop: 1 } },

  { id: 'liv-navy', slot: 'livery', name: '艦隊グレー', desc: '海軍標準の低視認塗装。', price: 0, look: { top: 0x8d98a3, bottom: 0xb6bec4, accent: 0x1d2a38 } },
  { id: 'liv-aggressor', slot: 'livery', name: '仮想敵ブルー', desc: '演習相手役の青い塗装。', price: 600, look: { top: 0x3d6a94, bottom: 0x9fb9cb, accent: 0xf2f4f1 } },
  { id: 'liv-crimson', slot: 'livery', name: '深紅', desc: '隠れる気のない赤。', price: 900, look: { top: 0x9c1f24, bottom: 0x6d1a1e, accent: 0xf1ede2 } },
  { id: 'liv-night', slot: 'livery', name: '夜間黒', desc: 'つやを抑えた黒と黄色の識別帯。', price: 900, look: { top: 0x23272c, bottom: 0x2d3238, accent: 0xf2c418 } },
  { id: 'liv-show', slot: 'livery', name: '展示飛行', desc: '白地に青。煙がよく映える。', price: 1100, look: { top: 0xe9ecec, bottom: 0x1c4c9c, accent: 0x1c4c9c } },
];

export type Loadout = Record<PartSlot, string>;

export const DEFAULT_LOADOUT: Loadout = { engine: 'eng-std', wing: 'wing-std', tank: 'tank-std', livery: 'liv-navy' };

export const partById = (id: string): PartDef => {
  const p = PARTS.find((x) => x.id === id);
  if (!p) throw new Error(`unknown part: ${id}`);
  return p;
};

export function computeSpec(loadout: Loadout): FlightSpec {
  const spec = { ...BASE_SPEC };
  for (const slot of SLOTS) {
    const mul = partById(loadout[slot.id]).mul;
    if (!mul) continue;
    for (const k of Object.keys(mul) as (keyof FlightSpec)[]) spec[k] *= mul[k]!;
  }
  return spec;
}

/** 画面表示用の性能。単位は現実の計器に寄せている */
export function displayStats(spec: FlightSpec) {
  const kt = (a: number) => Math.sqrt(a / spec.drag) * 1.944;
  return [
    { name: '最高速', value: Math.round(kt(spec.abThrust)), unit: 'kt', ratio: kt(spec.abThrust) / 1400 },
    { name: '加速', value: +(spec.abThrust / 9.8).toFixed(1), unit: 'G', ratio: spec.abThrust / 140 },
    { name: '旋回', value: Math.round(spec.pitchRate * 57.3), unit: '°/s', ratio: spec.pitchRate / 2.25 },
    { name: 'ロール', value: Math.round(spec.rollRate * 57.3), unit: '°/s', ratio: spec.rollRate / 7 },
    { name: 'AB持続', value: +spec.abSeconds.toFixed(1), unit: '秒', ratio: spec.abSeconds / 12 },
  ];
}
