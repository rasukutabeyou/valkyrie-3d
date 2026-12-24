import type { IslandDef } from '../data/stages';
import { fbm, ridged, smoothstep } from './noise';

export const SEABED = -60;

/** 船の甲板と、その上に立つもの(艦橋)。座標は船から見たもので、艦首が -Z、右舷が +X */
export interface Deck {
  x: number;
  z: number;
  heading: number;
  /** 半分の幅と長さ、甲板の高さ */
  w: number;
  l: number;
  h: number;
  /** 艦橋の範囲 [x0, x1, z0, z1] と高さ */
  tower: [number, number, number, number];
  towerH: number;
}
export function deckHeight(d: Deck, x: number, z: number) {
  const dx = x - d.x, dz = z - d.z;
  if (dx * dx + dz * dz > d.l * d.l + d.w * d.w) return SEABED;
  const c = Math.cos(d.heading), s = Math.sin(d.heading), u = dx * c + dz * s, v = -dx * s + dz * c, [x0, x1, z0, z1] = d.tower;
  if (u > x0 && u < x1 && v > z0 && v < z1) return d.towerH;
  return Math.abs(u) < d.w && Math.abs(v) < d.l ? d.h : SEABED;
}

/** 島の高さ。当たり判定と描画メッシュの両方がこの関数を使う。 */
export class Terrain {
  /** 浮かんでいる船。ぶつかる高さと、避ける高さに使う(絵や波打ち際には関わらない) */
  readonly decks: Deck[] = [];

  constructor(readonly islands: IslandDef[], readonly seed: number) {}

  /** 船の上なら甲板や艦橋の高さ、そうでなければ島の高さ */
  heightAt(x: number, z: number): number {
    let h = this.land(x, z);
    for (const d of this.decks) h = Math.max(h, deckHeight(d, x, z));
    return h;
  }

  /** 島の高さ。海の中なら SEABED */
  land(x: number, z: number): number {
    let h = SEABED;
    for (let i = 0; i < this.islands.length; i++) {
      const v = this.islandHeight(this.islands[i], i, x, z);
      if (v > h) h = v;
    }
    return h;
  }

  /** メッシュ生成の範囲を決めるための、島の外接半径 */
  static extent(d: IslandDef) {
    return Math.max(d.rx, d.rz ?? d.rx) * (d.kind === 'stack' ? 1.7 : 1.45);
  }

  private islandHeight(d: IslandDef, index: number, x: number, z: number): number {
    const dx = x - d.x, dz = z - d.z;
    const ext = Terrain.extent(d);
    if (dx * dx + dz * dz > ext * ext) return SEABED;
    const c = Math.cos(d.rot ?? 0), s = Math.sin(d.rot ?? 0);
    const u = (dx * c + dz * s) / d.rx;
    const v = (-dx * s + dz * c) / (d.rz ?? d.rx);
    const seed = this.seed * 101 + index * 7;
    const r = Math.min(d.rx, d.rz ?? d.rx);
    const px = x / r, pz = z / r;

    if (d.kind === 'stack') {
      const dist = Math.hypot(u, v) + fbm(px * 1.6, pz * 1.6, 4, seed) * 0.34;
      const m = 1 - dist;
      if (m < 0) return Math.max(SEABED, m * 90);
      // 根元から切り立ち、上面は緩い
      const wall = smoothstep(0.0, 0.3, m);
      const top = 0.72 + 0.28 * smoothstep(0.25, 0.8, m) + fbm(px * 3.1, pz * 3.1, 3, seed + 3) * 0.24;
      const ledge = fbm(px * 6, pz * 6, 3, seed + 5) * 0.1;
      return d.height * wall * (top + ledge) + 1.5 * smoothstep(0, 0.04, m);
    }

    const warp = fbm(px * 1.25, pz * 1.25, 5, seed) * (d.kind === 'ridge' ? 0.5 : 0.62);
    const m = 1 - (Math.hypot(u, v) + warp);
    if (m < 0) return Math.max(SEABED, m * 130);
    const shore = 5 * (1 - Math.exp(-m * 26));
    const rise = smoothstep(0.04, 0.85, m);
    const sharp = ridged(px * 1.15 + 9, pz * 1.15 - 4, 5, seed + 11);
    const soft = 0.5 + fbm(px * 1.5 + 3, pz * 1.5 + 7, 4, seed + 41) * 0.9;
    const peaks = d.kind === 'ridge' ? sharp : sharp * 0.55 + soft * 0.4;
    const rough = fbm(px * 7, pz * 7, 3, seed + 23) * 0.05 * rise;
    const k = d.kind === 'ridge' ? 0.3 + peaks * 1.15 : 0.16 + peaks * 1.2;
    return shore + d.height * (Math.pow(rise, 1.15) * k + rough);
  }
}
