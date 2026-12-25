import type { IslandDef } from '../data/stages';
import { clamp, fbm, noise2, ridged, rng, smoothstep } from './noise';

export const SEABED = -60;
/** 玄武岩の柱の、中心どうしの間隔(m) */
export const COLUMN = 26;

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

/** 平らな切り口。法線の向き(x, z)と、中心からの距離 r(m)。とがった氷山の斜面では、k が傾き */
interface Cut { x: number; z: number; r: number; k: number }
/** 氷山1つの切り出し方。cuts は外周、step は一段低い棚との境(平らな氷山)、peaks は峰(とがった氷山) */
interface Ice { cuts: Cut[]; step: Cut; lean: Cut; phase: number; peaks: { x: number; z: number; h: number; cuts: Cut[] }[] }

function carve(d: IslandDef, seed: number): Ice {
  const r = rng(seed * 131 + 17), rz = d.rz ?? d.rx, turn = r() * Math.PI, way = (a: number, reach: number, k = 0): Cut => ({ x: Math.cos(a), z: Math.sin(a), r: reach, k });
  const ring = (n: number, f: (a: number) => Cut) => Array.from({ length: n }, (_, i) => f(turn + ((i + (r() - 0.5) * 0.5) / n) * Math.PI * 2));
  const cuts = ring(7, (a) => way(a, Math.hypot(d.rx * Math.cos(a), rz * Math.sin(a)) * (0.84 + r() * 0.16)));
  const s = r() * Math.PI * 2, reach = Math.hypot(d.rx * Math.cos(s), rz * Math.sin(s));
  const step = way(s, reach * (0.1 + r() * 0.35), 0.28 + r() * 0.2), lean = way(r() * Math.PI * 2, 0);
  const peak = (dist: number, h: number, wide: number) => {
    const a = r() * Math.PI * 2;
    return { x: Math.cos(a) * dist * d.rx, z: Math.sin(a) * dist * d.rx, h: h * d.height, cuts: ring(5, (b) => way(b, 0, (h * d.height) / (wide * d.rx * (0.55 + r() * 0.6)))) };
  };
  return { cuts, step, lean, phase: r() * Math.PI * 2, peaks: [peak(0.12, 1, 0.95), peak(0.42, 0.62, 0.62), peak(0.5, 0.4, 0.6)] };
}

/** 島の高さ。当たり判定と描画メッシュの両方がこの関数を使う。 */
export class Terrain {
  /** 浮かんでいる船。ぶつかる高さと、避ける高さに使う(絵や波打ち際には関わらない) */
  readonly decks: Deck[] = [];
  /** 島ごとに先に求めておく、範囲の2乗と、氷の切り出し方 */
  private readonly reach: number[];
  private readonly ice: (Ice | null)[];

  constructor(readonly islands: IslandDef[], readonly seed: number) {
    this.reach = islands.map((d) => Terrain.extent(d) ** 2);
    this.ice = islands.map((d, i) => (d.kind === 'berg' || d.kind === 'horn' ? carve(d, seed * 101 + i * 7) : null));
  }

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
    if (d.kind === 'rim') return Math.hypot((d.rz! + RIM.out) * Math.sin(d.rx / d.rz!), RIM.out + RIM.sway);
    return Math.max(d.rx, d.rz ?? d.rx) * EXTENT[d.kind];
  }

  private islandHeight(d: IslandDef, index: number, x: number, z: number): number {
    const dx = x - d.x, dz = z - d.z;
    if (dx * dx + dz * dz > this.reach[index]) return SEABED;
    if (d.kind === 'rim') return this.rim(d, x, z);
    const c = Math.cos(d.rot ?? 0), s = Math.sin(d.rot ?? 0);
    const u = (dx * c + dz * s) / d.rx;
    const v = (-dx * s + dz * c) / (d.rz ?? d.rx);
    const seed = this.seed * 101 + index * 7;
    const r = Math.min(d.rx, d.rz ?? d.rx);
    const px = x / r, pz = z / r;

    if (d.kind === 'berg') return this.berg(d, index, u * d.rx, v * (d.rz ?? d.rx), px, pz, seed);
    if (d.kind === 'horn') return this.horn(d, index, u * d.rx, v * d.rx, px, pz, seed);
    if (d.kind === 'basalt') return this.basalt(d, x, z, seed);
    if (d.kind === 'cone') return this.cone(d, u, v, px, pz, seed);
    if (d.kind === 'slag') {
      // 流れて固まった溶岩。丸いこぶが、低く重なる
      const m = 1 - (Math.hypot(u, v) + fbm(px * 1.3, pz * 1.3, 4, seed) * 0.55);
      if (m < 0) return Math.max(SEABED, m * 130);
      const lumps = 1 - Math.abs(noise2(px * 2.7, pz * 2.7, seed + 3)) * 0.8 - Math.abs(noise2(px * 6.1, pz * 6.1, seed + 9)) * 0.3;
      return 3 * (1 - Math.exp(-m * 40)) + d.height * smoothstep(0, 0.75, m) ** 0.8 * (0.3 + 0.7 * Math.max(0, lumps));
    }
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

  /** 平らな氷山の縁までの距離(m)。正なら氷の上、負なら海 */
  private brink(d: IslandDef, i: number, lx: number, lz: number, px: number, pz: number, seed: number) {
    const ice = this.ice[i]!, r = Math.min(d.rx, d.rz ?? d.rx);
    let e = Infinity;
    for (const k of ice.cuts) e = Math.min(e, k.r - lx * k.x - lz * k.z);
    e += (noise2(px * 2.1, pz * 2.1, seed) * 0.07 + noise2(px * 6.7, pz * 6.7, seed + 1) * 0.02) * r;
    // 縦に割れ落ちた、壁のでこぼこ
    e += noise2((px * r) / 58, (pz * r) / 58, seed + 2) * 5.5;
    // 真ん中を通り抜けられる割れ目。左右の壁は、かみ合う形に曲がる
    if (d.cleft) e = Math.min(e, Math.abs(lx - cleftAt(d, ice.phase, lz)) - d.cleft / 2);
    return e;
  }

  /**
   * 氷山の折れ目(水ぎわ、崖の縁、峰の稜線)までの、符号付きの距離(m)を並べて返す。
   * 絵の格子の点を、折れ目の上に寄せるのに使う。寄せないと、崖の縁がのこぎりの歯のようになる
   */
  creases(index: number, x: number, z: number): number[] {
    const d = this.islands[index], ice = this.ice[index]!, dx = x - d.x, dz = z - d.z, c = Math.cos(d.rot ?? 0), s = Math.sin(d.rot ?? 0);
    const lx = dx * c + dz * s, lz = -dx * s + dz * c, r = Math.min(d.rx, d.rz ?? d.rx), seed = this.seed * 101 + index * 7;
    if (d.kind === 'berg') {
      const e = this.brink(d, index, lx, lz, x / r, z / r, seed), t = lx * ice.step.x + lz * ice.step.z - ice.step.r, wall = wallOf(d);
      return e > wall * 0.5 ? [e - wall, t, t - wall] : [e, e - wall];
    }
    // 稜線は、高いほうから2つの斜面が、同じ高さになるところ
    let best = { h: -Infinity, ridge: 0, k: 1 };
    for (const p of ice.peaks) {
      const [a, b] = p.cuts.map((k) => ({ k, v: ((lx - p.x) * k.x + (lz - p.z) * k.z) * k.k })).sort((m, n) => n.v - m.v);
      const h = p.h - a.v;
      if (h > best.h) best = { h, ridge: (a.v - b.v) / Math.hypot(a.k.x * a.k.k - b.k.x * b.k.k, a.k.z * a.k.k - b.k.z * b.k.k), k: a.k.k };
    }
    return [this.horn(d, index, lx, lz, x / r, z / r, seed) / (best.k * 0.93 + 2), best.ridge];
  }

  /** 上が平らで、まわりが切り立った氷山。片側に、一段低い棚がある */
  private berg(d: IslandDef, i: number, lx: number, lz: number, px: number, pz: number, seed: number) {
    const e = this.brink(d, i, lx, lz, px, pz, seed), { step, lean } = this.ice[i]!, r = Math.min(d.rx, d.rz ?? d.rx), wall = wallOf(d);
    if (e <= 0) return Math.max(SEABED, e * 0.55);
    const low = clamp((lx * step.x + lz * step.z - step.r) / wall, 0, 1) * step.k;
    const top = 0.87 + ((lx * lean.x + lz * lean.z) / r) * 0.05 + noise2(px * 1.4, pz * 1.4, seed + 5) * 0.08 + smoothstep(0, 0.5, e / r) * 0.08;
    return d.height * top * (1 - low) * Math.min(1, e / wall);
  }

  /** とがった氷山。平らな斜面で切り出した峰が、いくつか重なる */
  private horn(d: IslandDef, i: number, lx: number, lz: number, px: number, pz: number, seed: number) {
    let h = -Infinity;
    for (const p of this.ice[i]!.peaks) {
      let fall = -Infinity;
      for (const k of p.cuts) fall = Math.max(fall, ((lx - p.x) * k.x + (lz - p.z) * k.z) * k.k);
      h = Math.max(h, p.h - fall);
    }
    h += d.height * (noise2(px * 1.9, pz * 1.9, seed) * 0.09 + noise2(px * 5.3, pz * 5.3, seed + 1) * 0.03);
    if (h <= 0) return Math.max(SEABED, h * 0.5);
    // 頂に近いほど切り立つ。水ぎわは、波に削られて低い崖になる
    return d.height * 0.9 * (h / d.height) ** 1.35 + Math.min(h * 2, d.height * 0.09);
  }

  /** 六角の柱が並ぶ玄武岩。高さは柱ごとに決まるので、上は段々に、まわりは柱の側面になる */
  private basalt(d: IslandDef, x: number, z: number, seed: number) {
    const [cx, cz] = columnAt(x, z), m = this.bulk(d, cx, cz, seed);
    if (m <= 0) return Math.max(SEABED, Math.min(-3, this.bulk(d, x, z, seed) * 90));
    const n = noise2(cx * 0.031 + 0.4, cz * 0.031 + 0.7, seed + 3), r = Math.min(d.rx, d.rz ?? d.rx);
    const tall = smoothstep(0, 0.2, m) * (0.74 + 0.2 * smoothstep(0.15, 0.8, m) + noise2((cx / r) * 2.1, (cz / r) * 2.1, seed + 5) * 0.2);
    // 層ごとに折れるので、高さは飛び飛びになる。ところどころ、大きく折れた柱がある
    return Math.max(4, Math.floor((d.height * tall * (n > 0.42 ? 0.72 : 1)) / 13) * 13 + 6 + n * 8);
  }
  /** 玄武岩の塊の内側 0..1。外は負 */
  private bulk(d: IslandDef, x: number, z: number, seed: number) {
    const dx = x - d.x, dz = z - d.z, c = Math.cos(d.rot ?? 0), s = Math.sin(d.rot ?? 0), rz = d.rz ?? d.rx, r = Math.min(d.rx, rz);
    return 1 - Math.hypot((dx * c + dz * s) / d.rx, (-dx * s + dz * c) / rz) - fbm((x / r) * 1.5, (z / r) * 1.5, 3, seed) * 0.3;
  }

  /** 噴煙を上げる峰。裾が長く、頂に火口がある */
  private cone(d: IslandDef, u: number, v: number, px: number, pz: number, seed: number) {
    const q = Math.hypot(u, v), far = q + noise2(px * 1.7, pz * 1.7, seed) * 0.07, t = 1 - Math.max(far, CRATER);
    if (t <= 0) return Math.max(SEABED, t * 400);
    const base = 0.16 * t + 0.95 * t ** 2.4, gully = (Math.abs(noise2((u / (q + 1e-3)) * 5, (v / (q + 1e-3)) * 5, seed + 2)) * 0.75 + noise2(px * 6, pz * 6, seed + 4) * 0.2) * (1 - t);
    return d.height * (base * (1 - gully) - (far < CRATER ? (1 - (far / CRATER) ** 2) * 0.13 : 0)) + 4 * smoothstep(0, 0.01, t);
  }

  /** 火口のまわりを囲む山なみの、一区切り。隣の区切りと、切れ目なくつながる */
  private rim(d: IslandDef, x: number, z: number) {
    const R = d.rz!, sin = Math.sin(d.rot!), cos = Math.cos(d.rot!), px = x - d.x + sin * R, pz = z - d.z - cos * R, r = Math.hypot(px, pz), sx = px / r, sz = pz / r;
    if (sx * sin - sz * cos < Math.cos(d.rx / R) || r < R - RIM.in - RIM.sway || r > R + RIM.out + RIM.sway) return SEABED;
    const seed = this.seed * 101 + 3, w = r - R - noise2(sx * 2.6, sz * 2.6, seed) * RIM.sway * 0.75 - noise2(sx * 8.3, sz * 8.3, seed + 1) * RIM.sway * 0.25;
    const t = 1 + (w < 0 ? w / RIM.in : -w / RIM.out);
    if (t <= 0) return Math.max(SEABED, t * 300);
    // 内側は、崩れた斜面の上に崖が立つ。外側は、なだらかに下る
    const f = w < 0 ? (t < 0.5 ? t * 0.56 : 0.28 + 0.72 * smoothstep(0.38, 1.12, t)) : t ** 1.3;
    const crest = 0.8 + noise2(sx * 3.3 + 5, sz * 3.3, seed + 2) * 0.26 + noise2(sx * 12, sz * 12, seed + 3) * 0.12;
    return d.height * f * (crest + (ridged(x / 700, z / 700, 3, seed + 4) - 0.45) * 0.34) + 4 * smoothstep(0, 0.02, t);
  }
}

const EXTENT = { green: 1.45, ridge: 1.45, stack: 1.7, berg: 1.4, horn: 1.45, basalt: 1.4, slag: 1.45, cone: 1.12 };
/** 外輪山の、内側と外側の幅、尾根のうねり(m) */
const RIM = { in: 1050, out: 1500, sway: 460 };
/** 火口の半径(峰の半径に対する割合) */
const CRATER = 0.075;

/** 平らな氷山の、壁の幅(m)。この間に、海面から上の面まで立ち上がる */
export const wallOf = (d: IslandDef) => 9 + d.height * 0.045;
/** 割れ目の中心線 */
const cleftAt = (d: IslandDef, phase: number, lz: number) => Math.sin((lz / (d.rz ?? d.rx)) * 2.1 + phase) * d.rx * 0.09;

const WIDE = COLUMN * Math.sqrt(3);
/** いちばん近い、六角の柱の中心 */
export function columnAt(x: number, z: number): [number, number] {
  const ax = Math.round(x / COLUMN) * COLUMN, az = Math.round(z / WIDE) * WIDE;
  const bx = (Math.floor(x / COLUMN) + 0.5) * COLUMN, bz = (Math.floor(z / WIDE) + 0.5) * WIDE;
  return (x - ax) ** 2 + (z - az) ** 2 < (x - bx) ** 2 + (z - bz) ** 2 ? [ax, az] : [bx, bz];
}
