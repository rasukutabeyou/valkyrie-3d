import { Quaternion, Vector3 } from 'three';
import type { BodyId } from '../data/parts';
import type { Aircraft } from './aircraft';
import { clamp } from './noise';

/** 太さ(半径)のある棒 */
export interface Bar {
  a: Vector3;
  b: Vector3;
  r: number;
}
export interface Hull {
  /** 先頭は胴体。照準の丸の大きさは、胴体の太さから決める */
  bars: Bar[];
  /** 中心から、いちばん遠い端までの距離(m)。離れた弾を先に除くために使う */
  reach: number;
}

const V = (x: number, y: number, z: number) => new Vector3(x, y, z);
const hull = (...bars: Bar[]): Hull => ({ bars, reach: Math.max(...bars.flatMap((b) => [b.a.length() + b.r, b.b.length() + b.r])) });

/**
 * 機体の当たり判定。胴体、主翼、水平尾翼、垂直尾翼を棒で表す。
 * 座標は機体から見たもの(機首 -Z、右 +X、上 +Y、単位 m)で、描いている機体の形に合わせてある。
 * 機体の形を大きく変えたら、ここも直す(tests/hull.test.ts が寸法のずれを調べる)
 */
export const HULLS: Record<BodyId, Hull> = {
  // 標準機: 全長18m、幅12.8m、高さ4m
  std: hull(
    { a: V(0, 0, -8.1), b: V(0, 0.1, 7.2), r: 1.2 },
    { a: V(-5.6, 0.1, 2.3), b: V(5.6, 0.1, 2.3), r: 0.8 },
    { a: V(-3.8, -0.1, 7.2), b: V(3.8, -0.1, 7.2), r: 0.7 },
    { a: V(-1.4, 0.7, 4.4), b: V(-2.6, 2.7, 5.6), r: 0.45 },
    { a: V(1.4, 0.7, 4.4), b: V(2.6, 2.7, 5.6), r: 0.45 },
  ),
  // ツバメ: 前進翼の小型機。全長14.7m、幅10.7m、高さ4.2m
  swallow: hull(
    { a: V(0, -0.1, -6.3), b: V(0, 0.05, 5.6), r: 1 },
    { a: V(-0.8, 0.2, 2.9), b: V(-4.6, 0.4, -0.5), r: 0.7 },
    { a: V(0.8, 0.2, 2.9), b: V(4.6, 0.4, -0.5), r: 0.7 },
    { a: V(-2.3, -0.2, 6.3), b: V(2.3, -0.2, 6.3), r: 0.5 },
    { a: V(0, 0.8, 4.3), b: V(0, 2.8, 5.8), r: 0.45 },
  ),
  // オオワシ: 双胴の大型機。全長19.9m、幅16.9m、高さ4.4m
  eagle: hull(
    { a: V(0, -0.2, -8.9), b: V(0, 0.1, 2.9), r: 1.4 },
    { a: V(-7.4, 0.15, 1.3), b: V(7.4, 0.15, 1.3), r: 1 },
    { a: V(-2.6, -0.1, -2.4), b: V(-2.65, 0, 8.6), r: 0.95 },
    { a: V(2.6, -0.1, -2.4), b: V(2.65, 0, 8.6), r: 0.95 },
    { a: V(-2.65, 1, 6.7), b: V(-2.65, 2.7, 8), r: 0.5 },
    { a: V(2.65, 1, 6.7), b: V(2.65, 2.7, 8), r: 0.5 },
    { a: V(-2.2, 0.98, 7.9), b: V(2.2, 0.98, 7.9), r: 0.6 },
  ),
};

/** 大きさだけを変えた当たり判定 */
export const scaleHull = (h: Hull, k: number): Hull => ({ bars: h.bars.map(({ a, b, r }) => ({ a: a.clone().multiplyScalar(k), b: b.clone().multiplyScalar(k), r: r * k })), reach: h.reach * k });

const p = new Vector3();
const d = new Vector3();
const q = new Quaternion();
const u = new Vector3();
const v = new Vector3();
const w = new Vector3();
/** closest() の答え: 距離の2乗と、1本目の線分のどこで近づいたか 0..1 */
const near = { d2: 0, s: 0 };

/** 線分 o→o+e と a→b が、いちばん近づくところ */
function closest(o: Vector3, e: Vector3, a: Vector3, b: Vector3) {
  const f = u.subVectors(b, a), r = v.subVectors(o, a);
  const ee = e.lengthSq(), ff = f.lengthSq(), fr = f.dot(r), er = e.dot(r), ef = e.dot(f);
  let s = 0, t = 0;
  if (ee < 1e-9) t = clamp(fr / (ff || 1), 0, 1);
  else {
    const den = ee * ff - ef * ef;
    s = den > 1e-9 ? clamp((ef * fr - er * ff) / den, 0, 1) : 0;
    t = ff > 1e-9 ? (ef * s + fr) / ff : 0;
    if (t < 0 || t > 1) {
      t = clamp(t, 0, 1);
      s = clamp((ef * t - er) / ee, 0, 1);
    }
  }
  near.s = s;
  near.d2 = w.copy(r).addScaledVector(e, s).addScaledVector(f, -t).lengthSq();
}

/**
 * 弾が機体に触れるか。from と move は、機体の位置を原点とし、機体の移動を差し引いた線分(世界の向き)。
 * grow は、弾の太さなど、判定を広げる幅。触れたら線分上の位置 0..1 を、触れなければ -1 を返す
 */
export function hullHit(hull: Hull, from: Vector3, move: Vector3, quat: Quaternion, grow: number): number {
  const len = move.lengthSq();
  const t = len ? clamp(-from.dot(move) / len, 0, 1) : 0;
  if (p.copy(from).addScaledVector(move, t).lengthSq() > (hull.reach + grow) ** 2) return -1;
  q.copy(quat).invert();
  p.copy(from).applyQuaternion(q);
  d.copy(move).applyQuaternion(q);
  let best = Infinity, at = -1;
  for (const bar of hull.bars) {
    closest(p, d, bar.a, bar.b);
    // 太さを引いた、棒の表面からの距離で比べる
    const gap = Math.sqrt(near.d2) - bar.r;
    if (gap < grow && gap < best) {
      best = gap;
      at = near.s;
    }
  }
  return at;
}

const qa = new Quaternion();
const a1 = new Vector3();
const b1 = new Vector3();
/** 2機の機体が触れているか */
export function hullTouch(x: Aircraft, hx: Hull, y: Aircraft, hy: Hull): boolean {
  if (x.pos.distanceToSquared(y.pos) > (hx.reach + hy.reach) ** 2) return false;
  qa.copy(x.quat).invert();
  for (const i of hx.bars) for (const j of hy.bars) {
    a1.copy(j.a).applyQuaternion(y.quat).add(y.pos).sub(x.pos).applyQuaternion(qa);
    b1.copy(j.b).applyQuaternion(y.quat).add(y.pos).sub(x.pos).applyQuaternion(qa);
    closest(i.a, d.subVectors(i.b, i.a), a1, b1);
    if (near.d2 < (i.r + j.r) ** 2) return true;
  }
  return false;
}
