import { BufferAttribute, Matrix4, PlaneGeometry, type BufferGeometry, type Vector3 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Hinge } from '../airframe';
import { V, ball, both, box, finish, foilPiece, foilPoint, lathe, loft, merge, outward, pipe, profile, rod, superRing, taperBox, type Foil, type Ring } from '../geo';
import { DECAL, K, type DecalId } from '../jet-materials';

/**
 * 機体の形ごとに、寸法を変えて使い回す部品作り。
 * 操縦席、ノズル、脚は標準機の位置で作るので、ほかの機体では move() でずらして使う。
 */
export const range = (a: number, b: number, n: number) => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
/** k 倍にしてから、ずらす */
export const move = (g: BufferGeometry, x: number, y: number, z: number, k = 1) => g.applyMatrix4(new Matrix4().makeScale(k, k, k).setPosition(x, y, z));

/** まとめて、角の丸みに合わせた法線を付ける */
export const smooth = (l: BufferGeometry[], crease = 38) => finish(merge(l), crease);

/** 脚を出したときの、車輪の下端 */
export const GEAR_BOTTOM = -2.35;

// ------------------------------------------------------------ 胴体

/** 筒。行は [z, 中心x, 中心y, 半幅, 上, 下, 角ばり]。胴体にも、エンジンの胴にも使う */
export function tube(rows: number[][]) {
  const at = profile(rows);
  const arc = (d: number, r: number, e: number) => (1 - Math.min(1, Math.abs(d) / r) ** e) ** (1 / e);
  return {
    at,
    /** 高さ y での外側の x と、横 x での上下の y */
    side: (z: number, y: number) => { const [, cx, cy, w, t, b, e] = at(z); return cx + w * arc(y - cy, y > cy ? t : b, e); },
    top: (z: number, x: number) => { const [, cx, cy, w, t, , e] = at(z); return cy + t * arc(x - cx, w, e); },
    bottom: (z: number, x: number) => { const [, cx, cy, w, , b, e] = at(z); return cy - b * arc(x - cx, w, e); },
    ring: (z: number, n: number, grow = 0, rake = 0, dz = 0) => { const [, cx, cy, w, t, b, e] = at(z); return superRing(z + dz, cx, cy, w + grow, t + grow, b + grow, e, n, rake); },
  };
}
export type Tube = ReturnType<typeof tube>;

export interface Cabin {
  /** 機首の先、細かく刻む範囲の終わり、操縦席の穴の前後、胴体の後端 */
  z: [number, number, number, number, number];
  /** 穴の縁までの、断面の点の数(片側) */
  sill: number;
  /** 穴の幅の半分。書かなければ、縁の点の位置で決まる */
  half?: (z: number) => number;
}
/** 操縦席の穴があいた胴体 */
export function fuselage(h: Tube, { z: [tip, nose, tub0, tub1, end], sill, half }: Cabin, n: number, step: number) {
  const zs: { z: number; open: boolean }[] = [];
  const push = (a: number, b: number, open: boolean, s = step) => { for (const z of range(a, b, Math.max(1, Math.round((b - a) / s)))) zs.push({ z, open }); };
  push(tip, nose, false, step * 0.5);
  push(nose + step, tub0, false);
  push(tub0, tub1, true);
  push(tub1, end, false);
  // 操縦席の穴: 上側の点を床まで落とす
  const rings: Ring[] = zs.map(({ z, open }) => {
    const r = h.ring(z, n);
    if (open) {
      const [, , , w, , , e] = h.at(z);
      const sx = half?.(z) ?? Math.sin((sill / n) * Math.PI * 2) ** (2 / e) * w;
      for (let q = -sill; q <= sill; q++) {
        const p = r[n / 2 + q];
        const s = -Math.sign(q);
        if (Math.abs(q) === sill) { p.x = s * sx; p.y = h.top(z, sx); }
        else { p.x = -((q / (sill - 1)) * (sx - 0.035)); p.y = -0.28; }
      }
    }
    return r;
  });
  const g = loft(rings, {
    kind: (i, j) => {
      const q = j - n / 2;
      const inTub = q >= -sill && q < sill;
      if (inTub && ((zs[i].open && zs[i + 1].open) || (zs[i].z === zs[i + 1].z))) return K.seat;
      return K.paint;
    },
    capB: K.dark,
  });
  return finish(g, 42);
}

/** 前に吸気口のあいたエンジンの胴 */
export interface Intake {
  z0: number;
  z1: number;
  /** 吸気口の傾きと、それが消える z */
  rake: number;
  square: number;
  /** 奥へ続く穴の長さと、中心のずれ。dip は天井の下がり(主翼が上を通る機体で使う) */
  duct: { len: number; dx: number; dy: number; dip?: number };
  /** 奥に見える圧縮機の羽根。wall は、その後ろをふさぐ壁(羽根より穴が広い機体で使う) */
  fan: { at: Vector3; r: number; wall?: boolean };
}
export function nacelle(t: Tube, o: Intake, n: number, m: number) {
  const { z0, duct, fan: f } = o;
  const ring = (z: number, grow = 0, dz = 0) => t.ring(z, n, grow, o.rake * Math.max(0, Math.min(1, (o.square - z) / (o.square - z0))), dz);
  const outer = range(z0 + 0.05, o.z1, m).map((z) => ring(z));
  // 前縁は薄い丸み。そこから奥へ折り返して吸気口の内側になる
  const lip = [ring(z0, -0.045, 0.02), ring(z0, -0.018, -0.03), ring(z0, 0, 0)];
  const shell = loft([...lip, ...outer], { kind: (i) => (i < 2 ? K.dark : K.paint) });
  const [, cx, cy, w, h, b, e] = t.at(z0);
  const inner = loft([...range(z0, z0 + duct.len, 5).map((z, i) => {
    const q = i / 5, s = 1 - 0.1 * q;
    return superRing(z + 0.02 * (1 - q), cx + duct.dx * q, cy + duct.dy * q, (w - 0.045) * s, (h - 0.045) * s - (duct.dip ?? 0) * Math.min(1, q * 4), (b - 0.045) * s, e + (2.1 - e) * q, n, o.rake * (1 - q) ** 2);
  })].reverse(), { kind: (i) => (i > 3 ? K.dark : K.black), capA: f.wall && K.black });
  const k = f.r / 0.42;
  const blades = loft([0.12, 0.42].map((r) => Array.from({ length: 32 }, (_, j) => {
    const a = (j / 32) * Math.PI * 2 + (r < 0.2 ? 0.25 : 0);
    return V(f.at.x + Math.sin(a) * r * k, f.at.y - Math.cos(a) * r * k, f.at.z + (j % 2 ? 0.05 : -0.02));
  })), { kind: (_, j) => (j % 2 ? K.dark : K.nozzle) });
  const hub = lathe(([[0, -0.3], [0.07, -0.25], [0.12, -0.12], [0.13, 0]] as [number, number][]).map(([r, z]) => [r * k, f.at.z + z]), 14, K.dark, f.at.x, f.at.y);
  return merge([shell, inner, blades, hub]);
}

/** 上面 top(z, x) に沿う減速板。後ろへ持ち上がって開く */
export function topBrake(top: (z: number, x: number) => number, x0: number, x1: number, z0: number, z1: number, n = 8, m = 6) {
  const ring = (z: number, up: number) => range(x0, x1, n).map((x) => V(x, top(z, x) + up, z));
  return finish(outward(loft(range(z0, z1, m).map((z) => [...ring(z, 0.03).reverse(), ...ring(z, -0.02)]), { kind: (_, j) => (j < n ? K.paint : K.dark), capA: true, capB: true })), 30);
}
/** 上に張り出した空気の取り入れ口 */
export function scoop(cx: number, cy: number, z: number, w: number, h: number, len: number, n: number) {
  const ring = (zz: number, k: number, hh: number) => superRing(zz, cx, cy, w * k, hh, 0.1, 4, n, 0.35);
  const shell = loft([ring(z + 0.03, 0.84, h * 0.84), ring(z, 0.93, h * 0.94), ring(z + 0.03, 1, h), ...range(z + 0.2, z + len, 7).map((zz) => { const t = (zz - z) / len; return ring(zz, 1 - 0.45 * t * t, h * (1 - t * t) + 0.01); })], { kind: (i) => (i < 2 ? K.dark : K.paint) });
  const inside = loft([ring(z + 0.35, 0.7, h * 0.5), ring(z + 0.03, 0.84, h * 0.84)], { kind: K.black, capA: K.black });
  return merge([shell, inside]);
}
/** 上面 y(x, z) に沿う、細い通気口の列 */
export const louvers = (y: (x: number, z: number) => number, cx: number, z: number, w: number, count: number, pitch = 0.17) => Array.from({ length: count }, (_, i) =>
  loft([0, 0.075].map((d) => range(cx + w / 2, cx - w / 2, 4).map((x) => V(x, y(x, z + i * pitch + d) + 0.006, z + i * pitch + d))), { closed: false, kind: K.black }));
/** 筒の両側面に沿う編隊灯 */
export const strips = (t: Tube, z0: number, z1: number, y: number) => both(loft([0.018, -0.018].map((dy) => range(z0, z1, 5).map((z) => V(t.side(z, y + dy) + 0.006, y + dy, z))), { closed: false, kind: K.strip }));
/** 薄い板のアンテナ。h が負なら下向き */
export const blade = (x: number, y: number, z: number, h: number, chord: number) => foilPiece([{ le: V(x, y, z), chord, th: 0.08 }, { le: V(x, y + h, z + chord * 0.5), chord: chord * 0.5, th: 0.08 }], 0, 1, 4, K.dark);

// ------------------------------------------------------------ 操縦席

/** 風防。rows は [z, 半幅, 頂点y]、frames は枠の z(前から順。いちばん後ろより後ろは、胴体色の背中へつながる) */
export function canopy(h: Tube, rows: number[][], frames: number[], n: number, m: number, full = true) {
  const at = profile(rows), front = rows[0][0], back = rows[rows.length - 1][0], aft = frames[frames.length - 1];
  const ring = (z: number, k: number, grow = 0): Ring => {
    const [, b, yt] = at(z);
    const yb = h.top(z, b) - 0.02;
    return Array.from({ length: k + 1 }, (_, i) => {
      const a = (i / k) * Math.PI;
      const s = Math.sin(a);
      return V(Math.cos(a) * (b + grow) * (1 + 0.1 * s * s), yb + (yt + grow - yb) * s ** 0.92, z);
    });
  };
  const seg = full ? 6 : 4, edge = (s: number) => range(front + 0.05, aft, 10).map((z) => ring(z, 2, 0.004)[s > 0 ? 0 : 2]);
  return {
    glass: finish(merge([front, ...frames.slice(0, -1)].map((z, i) => loft(range(z, frames[i], m).map((q) => ring(q, n)), { closed: false }))), 60),
    fairing: finish(loft(range(aft, back, m).map((z) => ring(z, n)), { closed: false, kind: K.paint }), 50),
    frame: finish(merge([
      ...frames.map((z, i) => pipe(ring(z, n, 0.004), i ? 0.032 : 0.036, n, seg, K.paint)),
      ...[1, -1].map((s) => pipe(edge(s), 0.026, full ? 14 : 6, seg, K.paint)),
    ]), 60),
  };
}

/** 座席と操縦士 */
export function crew(full: boolean) {
  const n = full ? 18 : 10;
  const seat = [
    taperBox(V(0, 0.62, -3.42), 0.46, 0.86, V(0, 0.68, -3.2), 0.42, 0.9, K.seat),
    box(0, 1.16, -3.3, 0.3, 0.2, 0.16, K.dark),
    box(0, 0.16, -3.75, 0.48, 0.14, 0.6, K.seat),
  ];
  const parts = [...seat];
  if (full) {
    parts.push(
      // 胴、肩、腕、ひざ
      ball(V(0, 0.55, -3.68), 0.205, 0.33, 0.15, n, K.suit),
      ball(V(0, 0.74, -3.66), 0.265, 0.1, 0.12, n, K.suit),
      ...both(rod(V(0.25, 0.72, -3.68), V(0.29, 0.45, -3.95), 0.062, 8, K.suit)),
      ...both(rod(V(0.29, 0.45, -3.95), V(0.22, 0.4, -4.3), 0.052, 8, K.suit)),
      ...both(rod(V(0.13, 0.28, -3.8), V(0.16, 0.34, -4.35), 0.085, 8, K.suit)),
      box(0, 0.6, -3.83, 0.2, 0.26, 0.05, K.band),
      // ヘルメットとバイザー、酸素マスク
      ball(V(0, 0.985, -3.72), 0.145, 0.16, 0.17, n + 4, K.helmet),
      ball(V(0, 1.0, -3.775), 0.128, 0.085, 0.135, n, K.visor),
      ball(V(0, 0.89, -3.86), 0.06, 0.07, 0.07, 10, K.dark),
      rod(V(0, 0.86, -3.9), V(0.12, 0.6, -3.84), 0.018, 6, K.dark),
    );
  }
  return finish(merge(parts), 40);
}

export function cockpitInterior(full: boolean) {
  const g = [
    // 計器盤の覆いと計器盤
    taperBox(V(0, 0.55, -5.36), 0.66, 0.16, V(0, 0.6, -4.98), 0.8, 0.2, K.dark),
    taperBox(V(0, 0.28, -5.1), 0.76, 0.52, V(0, 0.3, -5.0), 0.76, 0.5, K.dark),
  ];
  if (full) {
    g.push(
      ...both(box(0.23, 0.36, -4.985, 0.2, 0.2, 0.02, K.screen)),
      box(0, 0.24, -4.985, 0.2, 0.24, 0.02, K.screen),
      box(0, 0.5, -4.985, 0.16, 0.06, 0.02, K.screen),
      ...both(taperBox(V(0.37, 0.1, -4.95), 0.16, 0.5, V(0.37, 0.08, -3.4), 0.16, 0.42, K.dark)),
      rod(V(0, 0, -4.3), V(0, 0.32, -4.4), 0.022, 8, K.black),
      box(0, 0.73, -5.14, 0.17, 0.08, 0.2, K.dark),
      ...both(rod(V(0.085, 0.75, -5.2), V(0.085, 1.0, -5.05), 0.008, 5, K.dark)),
    );
  }
  return finish(merge(g), 30);
}
export const hudGlass = () => new PlaneGeometry(0.17, 0.2).applyMatrix4(new Matrix4().makeRotationX(-0.55).setPosition(0, 0.9, -5.1));
/** 操縦席視点の目の位置 */
export const EYE = V(0, 1.1, -4.1);

// ------------------------------------------------------------ ノズル

/** 標準機のノズルの、付け根と後端の z */
export const NOZZLE = { z0: 6.55, z1: 8.05 };

/** 花弁型ノズルの、閉じた形と開いた形 */
export function roundNozzle(cx: number, petals: number) {
  const make = (open: number) => {
    const rEnd = 0.40 + 0.15 * open, rMid = 0.575 + 0.035 * open;
    const prof: [number, number][] = [[0.655, 6.52], [0.645, 6.78], [rMid + 0.02, 7.25], [rEnd + 0.055, 7.8], [rEnd, NOZZLE.z1]];
    const inner: [number, number][] = [[rEnd - 0.03, NOZZLE.z1 - 0.01], [rEnd - 0.02, 7.7], [0.5, 7.1], [0.54, 6.6]];
    // 花弁の間を少し沈めて重なりを見せる
    const n = petals * 4;
    const ringOf = ([r, z]: [number, number], i: number, sink: number) => Array.from({ length: n }, (_, j) => {
      const a = (j / n) * Math.PI * 2, m = j % 4;
      const d = i < 1 ? 0 : m === 0 ? sink : m === 2 ? 0 : sink * 0.12;
      return V(cx + Math.sin(a) * (r - d), -Math.cos(a) * (r - d), z + (i === 4 && m === 0 ? -0.06 : 0));
    });
    return loft([...prof.map((p, i) => ringOf(p, i, 0.034)), ...inner.map((p) => ringOf(p, 0, 0))], { kind: (i, j) => (i >= 5 ? K.black : i === 0 ? K.dark : j % 4 === 0 || j % 4 === 3 ? K.dark : K.nozzle), capB: K.black });
  };
  return [make(0), make(1)];
}
/** 閉じた形に、開いた形を morph として付ける */
export function openable(shut: BufferGeometry[], open: BufferGeometry[]) {
  const a = finish(merge(shut), 24), b = finish(merge(open), 24);
  if (a.getAttribute('position').count === b.getAttribute('position').count) {
    a.morphAttributes.position = [b.getAttribute('position')];
    a.morphAttributes.normal = [b.getAttribute('normal')];
  }
  return a;
}

/** 推力偏向型: 丸から角へ移る固定部と、上下に動く板 */
export function vectorNozzle(cx: number) {
  const n = 40;
  const base = loft([
    ...range(6.52, 7.2, 5).map((z, i) => {
      const t = i / 5;
      return superRing(z, cx, 0, 0.655 + 0.02 * t, 0.655 - 0.25 * t, 0.655 - 0.25 * t, 2 + 6 * t, n);
    }),
    superRing(7.19, cx, 0, 0.62, 0.35, 0.35, 8, n), superRing(6.6, cx, 0, 0.5, 0.42, 0.42, 3, n),
  ], { kind: (i) => (i >= 5 ? K.black : i % 2 ? K.nozzle : K.dark), capB: K.black });
  const plate = (s: number) => merge([
    // 内側の面だけ黒くする
    loft([[7.2, 0.375, 1.26, 0.07], [8.02, 0.27, 1.2, 0.035]].map(([z, y, w, h]) => [V(cx - w / 2, s * y - h / 2, z), V(cx + w / 2, s * y - h / 2, z), V(cx + w / 2, s * y + h / 2, z), V(cx - w / 2, s * y + h / 2, z)]),
      { kind: (_, j) => (j === (s > 0 ? 0 : 2) ? K.black : K.nozzle), capA: true, capB: true }),
    // 縁のぎざぎざ
    ...[-0.3, 0.3].map((dx) => outward(loft([0.018, -0.018].map((dy) => [V(cx + dx - 0.3, s * 0.27 + dy, 8.02), V(cx + dx + 0.3, s * 0.27 + dy, 8.02), V(cx + dx, s * 0.255 + dy, 8.26)]), { kind: K.nozzle, capA: true, capB: true }))),
  ]);
  const cheek = both(outward(loft([0.6, 0.655].map((x) => [V(x, -0.36, 7.15), V(x, -0.2, 7.95), V(x, 0.2, 7.95), V(x, 0.36, 7.15)]), { kind: K.dark, capA: true, capB: true })))
    .map((g) => move(g, cx, 0, 0));
  return { base: merge([base, ...cheek]), flaps: merge([plate(1), plate(-1)]) };
}

// ------------------------------------------------------------ 翼と武器

export const WING_UP = V(0, 1, 0);
/** 翼弦の割合 f を通る蝶番の線 */
export const hingeOf = (a: Foil, b: Foil, f: number): Hinge => {
  const p = V(a.le.x, a.le.y, a.le.z + a.chord * f), q = V(b.le.x, b.le.y, b.le.z + b.chord * f);
  return { pivot: p, axis: q.sub(p).normalize() };
};
/** 可変翼の外側の根元。内側の翼の中へ差し込んであり、動いたときのすき間を埋める。縁が軸を中心にした円弧なので、回ってもはみ出さない */
export function wingRoot(at: (x: number) => Foil, h: Hinge, depth: number, f: number) {
  const { x, z } = h.pivot, s = at(x);
  /** 軸から縁までの前後の距離。円弧の半径 r と、内側の翼の縁までの、短いほう */
  const reach = (r: number, d: number, edge: number) => Math.min(Math.sqrt(Math.max(0, r * r - d * d)), edge - 0.03);
  return foilPiece([1, 0.66, 0.33, 0].map((k) => {
    const d = depth * k, q = at(x - d), front = reach(z - s.le.z, d, z - q.le.z), rear = reach(s.le.z + s.chord * f - z, d, q.le.z + q.chord * f - z);
    return { le: V(x - d, q.le.y, z - front), chord: (front + rear) / f, th: s.th * 0.86 };
  }), 0, f, 8, K.paint, WING_UP);
}
/** 断面 s の、前後位置 z での上面 */
export const foilTop = (s: Foil, z: number) => foilPoint(s, Math.min(1, Math.max(0, (z - s.le.z) / s.chord)), 1, WING_UP).y;

export function missile(c: Vector3, len: number, r: number, seg: number, finScale = 1) {
  const z0 = c.z - len / 2;
  const body = lathe([[0, z0], [r * 0.55, z0 + r * 0.9], [r * 0.9, z0 + r * 2.4], [r, z0 + r * 4.5], [r, z0 + len * 0.36], [r, z0 + len * 0.375], [r, z0 + len * 0.62], [r, z0 + len * 0.635], [r, z0 + len], [r * 0.6, z0 + len]], seg,
    (i) => (i < 2 ? K.visor : i === 4 ? K.band : i === 6 ? K.dark : K.missile), c.x, c.y, { capB: K.black });
  const fins: BufferGeometry[] = [];
  for (let q = 0; q < 4; q++) {
    const a = Math.PI / 4 + (q * Math.PI) / 2, d = V(Math.cos(a), Math.sin(a), 0);
    const fin = (z: number, ch: number, span: number, sweep: number) => foilPiece([
      { le: V(c.x, c.y, z).addScaledVector(d, r * 0.9), chord: ch, th: 0.05 },
      { le: V(c.x, c.y, z + sweep).addScaledVector(d, r + span * finScale), chord: ch - sweep, th: 0.05 },
    ], 0, 1, seg > 8 ? 2 : 1, K.missile);
    fins.push(fin(z0 + len * 0.17, 0.2, 0.13, 0.13), fin(z0 + len - 0.42, 0.38, 0.19, 0.2));
  }
  return merge([body, ...fins]);
}

// ------------------------------------------------------------ 脚

export function wheel(c: Vector3, r: number, w: number, seg: number) {
  // X軸まわりの回転体
  const g = lathe([[0.02, -w * 0.32], [r * 0.52, -w * 0.38], [r * 0.6, -w / 2], [r * 0.9, -w / 2], [r, -w * 0.3], [r, w * 0.3], [r * 0.9, w / 2], [r * 0.6, w / 2], [r * 0.52, w * 0.38], [0.02, w * 0.32]], seg, (i) => (i < 2 || i > 6 ? K.white : K.tyre));
  return g.applyMatrix4(new Matrix4().makeRotationY(Math.PI / 2).setPosition(c));
}

/** brace: 支えの棒の向き。+1 で脚の後ろ、-1 で前 */
export function noseGear(full: boolean, brace = 1) {
  const seg = full ? 28 : 14, rs = full ? 12 : 6;
  const nr = 0.28, ny = GEAR_BOTTOM + nr, nz = -5.35;
  return merge([
    rod(V(0, -0.4, -5.25), V(0, -1.35, -5.32), 0.085, rs, K.white),
    rod(V(0, -1.3, -5.32), V(0, ny, nz), 0.055, rs, K.chrome),
    rod(V(-0.2, ny, nz), V(0.2, ny, nz), 0.05, rs, K.white),
    ...both(wheel(V(0.2, ny, nz), nr, 0.17, seg)),
    rod(V(0, -0.95, -5.28), V(0, -0.45, -5.28 + 0.98 * brace), 0.045, rs, K.white),
    ...(full ? [
      rod(V(0, -1.32, -5.22), V(0, -1.66, -5.0), 0.03, 6, K.white),
      rod(V(0, -1.66, -5.0), V(0, ny + 0.05, nz + 0.08), 0.03, 6, K.white),
      // カタパルトにかける棒
      rod(V(0, -1.95, -5.42), V(0, -2.24, -6.0), 0.035, 6, K.white),
      box(0, -2.24, -6.02, 0.2, 0.05, 0.08, K.dark),
      box(0, -1.05, -5.42, 0.3, 0.16, 0.08, K.white),
      ...both(ball(V(0.09, -1.05, -5.47), 0.055, 0.055, 0.03, 10, K.lamp)),
    ] : []),
  ]);
}

/** 脚の格納庫。機体の下面 y(x, z) に沿う黒い面 */
export function bay(cx: number, cz: number, w: number, d: number, y: (x: number, z: number) => number, n: number) {
  const pt = (i: number, j: number) => { const x = cx + (i / n - 0.5) * w, z = cz + (j / n - 0.5) * d; return V(x, y(x, z) - 0.012, z); };
  return loft(range(0, n, n).map((j) => range(0, n, n).map((i) => pt(i, j))), { closed: false, kind: K.black });
}

// ------------------------------------------------------------ 印

/** 面から浮かせる高さ */
export const LIFT = 0.008;
/** 面の上に載せる印。at(u,v) は u: 文字の進む向き 0..1、v: 下から上 0..1 */
export function decal(id: DecalId, at: (u: number, v: number) => Vector3, nu = 8, nv = 4) {
  const g = new PlaneGeometry(1, 1, nu, nv);
  const p = g.getAttribute('position') as BufferAttribute;
  const [x, y, w, h] = DECAL[id];
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) + 0.5, v = p.getY(i) + 0.5;
    const q = at(u, v);
    p.setXYZ(i, q.x, q.y, q.z);
    uv[i * 2] = (x + 1 + u * (w - 2)) / 1024;
    uv[i * 2 + 1] = 1 - (y + 1 + (1 - v) * (h - 2)) / 1024;
  }
  g.deleteAttribute('uv');
  g.setAttribute('aDecal', new BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}
/** 筒の両側面。右側は機首が右、左側は機首が左に見えるよう、文字の向きを変える */
export const sideDecals = (t: Tube, id: DecalId, zc: number, yc: number, w: number, h: number, nu = 8, nv = 4) => [1, -1].map((s) => decal(id, (u, v) => {
  const z = zc + (u - 0.5) * w * -s, y = yc + (v - 0.5) * h;
  return V(s * (t.side(z, y) + LIFT), y, z);
}, nu, nv));
/** 主翼の上面。at(x) は、その位置の断面 */
export const wingDecal = (at: (x: number) => Foil, id: DecalId, x: number, z: number, w: number, h: number, side: number, nu = 10, nv = 8) => decal(id, (u, v) => {
  const px = x + (u - 0.5) * w * side, pz = z - (v - 0.5) * h;
  return V(side * px, foilTop(at(px), pz) + LIFT, pz);
}, nu, nv);
/** 立った尾翼の両面。at(y) は高さ y の断面。左右に1枚ずつあるときは sides を [1, -1] にする */
export const finDecals = (at: (y: number) => Foil, id: DecalId, y: number, f: number, w: number, h: number, sides = [1]) => sides.flatMap((s) => [1, -1].map((face) => decal(id, (u, v) => {
  const sec = at(y + (v - 0.5) * h), c = at(y);
  const z = c.le.z + c.chord * f + (u - 0.5) * w * s * face;
  const p = foilPoint(sec, Math.min(1, Math.max(0.001, (z - sec.le.z) / sec.chord)), face, V(-1, 0, 0), LIFT);
  p.x *= s;
  return p;
}, 6, 4)));
export const mergeDecals = (a: BufferGeometry[]) => mergeGeometries(a.map((g) => (g.index ? g.toNonIndexed() : g)), false)!;
