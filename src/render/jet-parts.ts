import { BufferAttribute, BufferGeometry, Matrix4, PlaneGeometry, Quaternion, Vector3 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { V, ball, both, box, finish, foilAt, foilPiece, foilPoint, lathe, loft, merge, mirror, outward, pipe, profile, rod, superRing, taperBox, type Foil, type Ring } from './geo';
import type { Airframe, Hinge, JetParts } from './airframe';
import { DECAL, K, type DecalId } from './jet-materials';

/** 標準機の形状。取り決めは airframe.ts を見る */
const range = (a: number, b: number, n: number) => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);

// ------------------------------------------------------------ 胴体

/** z, 中心y, 半幅, 上, 下, 角ばり */
const HULL = profile([
  [-9.3, -0.3, 0.02, 0.02, 0.02, 2],
  [-9.0, -0.285, 0.13, 0.12, 0.12, 2],
  [-8.4, -0.25, 0.28, 0.255, 0.26, 2],
  [-7.4, -0.18, 0.46, 0.42, 0.43, 2.05],
  [-6.3, -0.1, 0.62, 0.56, 0.58, 2.15],
  [-5.2, -0.03, 0.73, 0.63, 0.67, 2.25],
  [-3.8, 0, 0.81, 0.69, 0.72, 2.35],
  [-2.2, 0, 0.87, 0.82, 0.74, 2.4],
  [-0.6, 0, 0.9, 0.98, 0.74, 2.45],
  [1.6, 0, 0.88, 0.98, 0.7, 2.4],
  [4.0, 0.02, 0.8, 0.84, 0.62, 2.3],
  [6.0, 0.03, 0.52, 0.54, 0.44, 2.2],
  [7.45, 0.03, 0.07, 0.1, 0.09, 2],
]);
const hullX = (z: number, y: number) => {
  const [, cy, w, top, bot, e] = HULL(z);
  const k = Math.min(1, Math.abs(y - cy) / (y > cy ? top : bot));
  return w * (1 - k ** e) ** (1 / e);
};
const hullTop = (z: number, x: number) => {
  const [, cy, w, top, , e] = HULL(z);
  return cy + top * (1 - Math.min(1, Math.abs(x) / w) ** e) ** (1 / e);
};

const TUB0 = -5.3, TUB1 = -2.75;

function fuselage(n: number, step: number) {
  const zs: { z: number; open: boolean }[] = [];
  const push = (a: number, b: number, open: boolean, s = step) => { for (const z of range(a, b, Math.max(1, Math.round((b - a) / s)))) zs.push({ z, open }); };
  push(-9.3, -8.4, false, step * 0.5);
  push(-8.4 + step, TUB0, false);
  push(TUB0, TUB1, true);
  push(TUB1, 7.45, false);
  // 操縦席の穴: 上側の点を床まで落とす
  const kSill = Math.max(2, Math.floor(n * 0.1));
  const rings: Ring[] = zs.map(({ z, open }) => {
    const [, cy, w, top, bot, e] = HULL(z);
    const r = superRing(z, 0, cy, w, top, bot, e, n);
    if (open) {
      const sx = Math.sin((kSill / n) * Math.PI * 2) ** (2 / e) * w;
      for (let q = -kSill; q <= kSill; q++) {
        const p = r[n / 2 + q];
        const s = -Math.sign(q);
        if (Math.abs(q) === kSill) { p.x = s * sx; p.y = hullTop(z, sx); }
        else { p.x = -((q / (kSill - 1)) * (sx - 0.035)); p.y = -0.28; }
      }
    }
    return r;
  });
  const g = loft(rings, {
    kind: (i, j) => {
      const q = j - n / 2;
      const inTub = q >= -kSill && q < kSill;
      if (inTub && ((zs[i].open && zs[i + 1].open) || (zs[i].z === zs[i + 1].z))) return K.seat;
      return K.paint;
    },
    capB: K.dark,
  });
  return finish(g, 42);
}

// ------------------------------------------------------------ 風防

/** z, 半幅, 頂点y */
const CANOPY = profile([
  [-6.25, 0.1, 0.5],
  [-5.95, 0.3, 0.72],
  [-5.45, 0.45, 1.07],
  [-4.9, 0.515, 1.31],
  [-4.1, 0.545, 1.42],
  [-3.2, 0.53, 1.36],
  [-2.4, 0.475, 1.2],
  [-1.5, 0.35, 1.05],
  [-0.4, 0.14, 0.99],
]);
const canopyRing = (z: number, n: number, grow = 0): Ring => {
  const [, b, yt] = CANOPY(z);
  const yb = hullTop(z, b) - 0.02;
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = (i / n) * Math.PI;
    const s = Math.sin(a);
    return V(Math.cos(a) * (b + grow) * (1 + 0.1 * s * s), yb + (yt + grow - yb) * s ** 0.92, z);
  });
};
const BOW = -5.02, AFT = -2.55;

function canopy(n: number, m: number) {
  const glass = finish(merge([
    loft(range(-6.25, BOW, m).map((z) => canopyRing(z, n)), { closed: false }),
    loft(range(BOW, AFT, m).map((z) => canopyRing(z, n)), { closed: false }),
  ]), 60);
  const fairing = finish(loft(range(AFT, -0.4, m).map((z) => canopyRing(z, n)), { closed: false, kind: K.paint }), 50);
  return { glass, fairing };
}

function canopyFrame(n: number, full: boolean) {
  const seg = full ? 6 : 4;
  const edge = (z0: number, z1: number, m: number, s: number) => range(z0, z1, m).map((z) => canopyRing(z, 2, 0.004)[s > 0 ? 0 : 2]);
  return finish(merge([
    pipe(canopyRing(BOW, n, 0.004), 0.036, n, seg, K.paint),
    pipe(canopyRing(AFT, n, 0.004), 0.032, n, seg, K.paint),
    ...[1, -1].flatMap((s) => [pipe(edge(-6.2, AFT, 10, s), 0.026, full ? 14 : 6, seg, K.paint)]),
  ]), 60);
}

function crew(full: boolean) {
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

function cockpitInterior(full: boolean) {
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

// ------------------------------------------------------------ エンジン

/** z, 中心x, 中心y, 半幅, 半高, 角ばり */
const NAC = profile([
  [-1.75, 1.42, -0.27, 0.49, 0.5, 5.5],
  [-0.9, 1.43, -0.25, 0.545, 0.545, 5],
  [0.6, 1.42, -0.2, 0.6, 0.58, 4],
  [2.4, 1.35, -0.12, 0.68, 0.64, 3],
  [4.6, 1.17, -0.03, 0.73, 0.71, 2.3],
  [6.6, 1.06, 0, 0.665, 0.665, 2],
]);
const NOZ = { x: 1.06, y: 0, z0: 6.55, z1: 8.05 };

function nacelle(n: number, m: number) {
  const ring = (z: number, grow = 0, dz = 0) => {
    const [, cx, cy, w, h, e] = NAC(z);
    const rake = 0.55 * Math.max(0, Math.min(1, (0.6 - z) / 2.35));
    return superRing(z + dz, cx, cy, w + grow, h + grow, h + grow, e, n, rake);
  };
  const outer = range(-1.7, 6.6, m).map((z) => ring(z));
  // 前縁は薄い丸み。そこから奥へ折り返して吸気口の内側になる
  const lip = [ring(-1.75, -0.045, 0.02), ring(-1.75, -0.018, -0.03), ring(-1.75, 0, 0)];
  const shell = loft([...lip, ...outer], { kind: (i) => (i < 2 ? K.dark : K.paint) });
  const inner = loft([...range(-1.75, 1.3, 5).map((z, i) => {
    const t = i / 5;
    const [, cx, cy, w, h] = NAC(-1.75);
    const rake = 0.55 * (1 - t) ** 2;
    return superRing(z + 0.02 * (1 - t), cx - 0.05 * t, cy + 0.18 * t, (w - 0.045) * (1 - 0.1 * t), (h - 0.045) * (1 - 0.1 * t), (h - 0.045) * (1 - 0.1 * t), 5.5 - 3.4 * t, n, rake);
  })].reverse(), { kind: (i) => (i > 3 ? K.dark : K.black) });
  // 圧縮機の羽根
  const fan = loft([0.12, 0.42].map((r) => Array.from({ length: 32 }, (_, j) => {
    const a = (j / 32) * Math.PI * 2 + (r < 0.2 ? 0.25 : 0);
    return V(1.37 + Math.sin(a) * r, -0.06 - Math.cos(a) * r, 1.22 + (j % 2 ? 0.05 : -0.02));
  })), { kind: (_, j) => (j % 2 ? K.dark : K.nozzle) });
  const hub = lathe([[0, 0.92], [0.07, 0.97], [0.12, 1.1], [0.13, 1.22]], 14, K.dark, 1.37, -0.06);
  return merge([shell, inner, fan, hub]);
}

/** 閉じたときの花弁型ノズル。morph で開く */
function roundNozzle(cx: number, petals: number) {
  const make = (open: number) => {
    const rEnd = 0.40 + 0.15 * open, rMid = 0.575 + 0.035 * open;
    const prof: [number, number][] = [[0.655, 6.52], [0.645, 6.78], [rMid + 0.02, 7.25], [rEnd + 0.055, 7.8], [rEnd, NOZ.z1]];
    const inner: [number, number][] = [[rEnd - 0.03, NOZ.z1 - 0.01], [rEnd - 0.02, 7.7], [0.5, 7.1], [0.54, 6.6]];
    // 花弁の間を少し沈めて重なりを見せる
    const n = petals * 4;
    const ringOf = ([r, z]: [number, number], i: number, sink: number) => Array.from({ length: n }, (_, j) => {
      const a = (j / n) * Math.PI * 2, m = j % 4;
      const d = i < 1 ? 0 : m === 0 ? sink : m === 2 ? 0 : sink * 0.12;
      return V(cx + Math.sin(a) * (r - d), NOZ.y - Math.cos(a) * (r - d), z + (i === 4 && m === 0 ? -0.06 : 0));
    });
    return loft([...prof.map((p, i) => ringOf(p, i, 0.034)), ...inner.map((p) => ringOf(p, 0, 0))], { kind: (i, j) => (i >= 5 ? K.black : i === 0 ? K.dark : j % 4 === 0 || j % 4 === 3 ? K.dark : K.nozzle), capB: K.black });
  };
  return [make(0), make(1)];
}

/** 推力偏向型: 丸から角へ移る固定部と、上下に動く板 */
function vectorNozzle(cx: number) {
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
    .map((g) => g.applyMatrix4(new Matrix4().makeTranslation(cx, 0, 0)));
  return { base: merge([base, ...cheek]), flaps: merge([plate(1), plate(-1)]) };
}

// ------------------------------------------------------------ 翼

const WR: Foil = { le: V(1.6, 0.34, -1.1), chord: 4.75, th: 0.058 };
const WT: Foil = { le: V(6.0, 0.2, 1.72), chord: 1.95, th: 0.045 };
const FOLD = 3.98;
const wingAt = (x: number) => foilAt(WR, WT, (x - WR.le.x) / (WT.le.x - WR.le.x));
const WING_UP = V(0, 1, 0);
const HINGE_F = 0.755;
const hingeOf = (a: Foil, b: Foil, f: number): Hinge => {
  const p = V(a.le.x, a.le.y, a.le.z + a.chord * f), q = V(b.le.x, b.le.y, b.le.z + b.chord * f);
  return { pivot: p, axis: q.sub(p).normalize() };
};
const wingTop = (x: number, z: number) => {
  const s = wingAt(x);
  return foilPoint(s, Math.min(1, Math.max(0, (z - s.le.z) / s.chord)), 1, WING_UP).y;
};

const FR: Foil = { le: V(1.42, 0.35, 2.55), chord: 3.5, th: 0.05 };
const FT: Foil = { le: V(2.42, 3.05, 5.05), chord: 1.6, th: 0.042 };
const finAt = (t: number) => foilAt(FR, FT, t);
const RUD0 = 0.2, RUD1 = 0.82;

const SR: Foil = { le: V(1.72, -0.06, 5.3), chord: 2.55, th: 0.05 };
const ST: Foil = { le: V(4.45, -0.16, 7.42), chord: 1.2, th: 0.04 };

const CR: Foil = { le: V(0.5, 0.2, -6.6), chord: 1.25, th: 0.05 };
const CT: Foil = { le: V(1.95, 0.3, -5.55), chord: 0.55, th: 0.045 };

const HINGES = {
  /** 可変翼: 主翼の外側を前後へ動かす軸 */
  sweep: { pivot: V(FOLD, 0.27, 2.0), axis: V(0, 1, 0) } as Hinge,
  flap: hingeOf(wingAt(2.1), wingAt(FOLD), HINGE_F),
  aileron: hingeOf(wingAt(FOLD), wingAt(6), HINGE_F),
  stab: { pivot: V(1.72, -0.06, 6.75), axis: V(1, 0, 0) } as Hinge,
  rudder: hingeOf(finAt(RUD0), finAt(RUD1), 0.7),
  canard: { pivot: V(0.5, 0.2, -5.85), axis: V(1, 0, 0) } as Hinge,
  brake: { pivot: V(0, 1.0, 1.95), axis: V(1, 0, 0) } as Hinge,
  nozzle: { pivot: V(0, 0, 7.2), axis: V(1, 0, 0) } as Hinge,
  noseGear: { pivot: V(0, -0.5, -5.25), axis: V(1, 0, 0) } as Hinge,
  mainGear: { pivot: V(1.42, -0.5, 0.95), axis: V(1, 0, 0) } as Hinge,
  noseDoor: { pivot: V(0.25, -0.655, -5.6), axis: V(0, 0, 1) } as Hinge,
  mainDoor: { pivot: V(1.92, -0.6, 1.55), axis: V(0, 0, 1) } as Hinge,
  fold: { pivot: V(FOLD, 0.36, 1.8), axis: V(0, 0, 1) } as Hinge,
};

function lerx(full: boolean) {
  // x方向に断面を積む。胴体側から主翼の付け根へ、前縁が後ろへ流れる
  const rows: [number, number][] = [[0.55, -5.35], [0.86, -4.75], [1.1, -3.95], [1.32, -3.0], [1.55, -2.15], [1.8, -1.45], [2.02, -0.8]];
  const secs = rows.map(([x, z]): Foil => ({ le: V(x, 0.36 - 0.006 * x, z), chord: 1.6 - z, th: 0.15 / (1.6 - z) }));
  return foilPiece(secs, 0, 1, full ? 7 : 3, K.paint, WING_UP);
}

export function missile(c: Vector3, len: number, r: number, seg: number, finScale = 1) {
  const z0 = c.z - len / 2;
  const at = (g: BufferGeometry) => g;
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
  return at(merge([body, ...fins]));
}

const PYLONS = [3.05, 4.75];
const pylonAt = (x: number) => { const s = wingAt(x); return V(x, s.le.y - 0.6, s.le.z + 0.95); };

function wings(full: boolean) {
  const nf = full ? 12 : 5;
  const inner = [foilPiece([wingAt(1.6), wingAt(FOLD - 0.012)], 0, HINGE_F - 0.006, nf, K.paint, WING_UP)];
  const outer = [
    foilPiece([wingAt(FOLD + 0.012), wingAt(6.0)], 0, HINGE_F - 0.006, nf, K.paint, WING_UP),
    // 主翼の折りたたみ部の覆い
    box(FOLD, wingAt(FOLD).le.y, 1.75, 0.05, 0.168, 1.5, K.dark),
  ];
  const flap = foilPiece([wingAt(2.12), wingAt(FOLD - 0.03)], HINGE_F + 0.004, 1, 4, K.paint, WING_UP);
  const aileron = foilPiece([wingAt(FOLD + 0.05), wingAt(5.95)], HINGE_F + 0.004, 1, 4, K.paint, WING_UP);
  // 翼端レールと短射程ミサイル
  const seg = full ? 12 : 6;
  const rail = merge([box(6.04, 0.2, 2.75, 0.09, 0.1, 2.35, K.dark), missile(V(6.17, 0.2, 2.4), 2.95, 0.065, seg)]);
  // 翼下パイロン
  const pylon = (x: number) => {
    const s = wingAt(x), y = s.le.y;
    // 吊り下げるミサイルは、装備によって替わるので jet-addons.ts が付ける。駐機用だけは、ここで一緒に作る
    const p = foilPiece([{ le: V(x, y - 0.02, s.le.z + 0.35), chord: 2.0, th: 0.055 }, { le: V(x, y - 0.42, s.le.z + 0.15), chord: 1.75, th: 0.055 }], 0, 1, full ? 6 : 3, K.paint);
    return merge([p, box(x, y - 0.45, s.le.z + 1.0, 0.1, 0.07, 1.6, K.dark), ...(full ? [] : [missile(pylonAt(x), 3.5, 0.09, seg, 1.15)])]);
  };
  const winglet = merge([
    foilPiece([{ le: V(5.97, 0.2, 1.72), chord: 1.95, th: 0.05 }, { le: V(6.16, 0.27, 2.1), chord: 1.6, th: 0.05 }, { le: V(6.36, 0.62, 2.65), chord: 1.1, th: 0.05 }, { le: V(6.52, 1.2, 3.3), chord: 0.55, th: 0.05 }], 0, 1, full ? 8 : 4, (i) => (i > 1 ? K.accent : K.paint), V(-0.35, 0.94, 0).normalize()),
  ]);
  return { inner: [...inner, pylon(PYLONS[0])], outer: [...outer, pylon(PYLONS[1])], flap, aileron, rail, winglet };
}

function fins(full: boolean) {
  const nf = full ? 10 : 4;
  const f = 0.7;
  const cuts = [0, RUD0, RUD1, 0.9, 1].map(finAt);
  const main = [
    foilPiece([cuts[0], cuts[1]], 0, 1, nf, K.paint),
    foilPiece([cuts[1], cuts[2]], 0, f - 0.006, nf, K.paint),
    foilPiece([cuts[2], cuts[3]], 0, 1, nf, K.paint),
    foilPiece([cuts[3], cuts[4]], 0, 1, nf, K.accent),
    // 根元のふくらみ
    foilPiece([{ le: V(1.33, 0.2, 2.2), chord: 4.2, th: 0.085 }, { le: V(1.46, 0.62, 2.62), chord: 3.4, th: 0.052 }], 0, 1, nf, K.paint),
    // 後縁の電子装備ポッドと灯火
    lathe([[0.02, 4.85], [0.05, 5.0], [0.058, 5.3], [0.058, 6.45], [0.03, 6.6]], full ? 10 : 6, K.dark, 2.3, 2.72, { capB: true }),
  ];
  const rudder = foilPiece([finAt(RUD0 + 0.008), finAt(RUD1 - 0.008)], f + 0.006, 1, 3, K.paint);
  return { main, rudder };
}

// ------------------------------------------------------------ 脚

export const GEAR_BOTTOM = -2.35;

function wheel(c: Vector3, r: number, w: number, seg: number) {
  // X軸まわりの回転体
  const g = lathe([[0.02, -w * 0.32], [r * 0.52, -w * 0.38], [r * 0.6, -w / 2], [r * 0.9, -w / 2], [r, -w * 0.3], [r, w * 0.3], [r * 0.9, w / 2], [r * 0.6, w / 2], [r * 0.52, w * 0.38], [0.02, w * 0.32]], seg, (i) => (i < 2 || i > 6 ? K.white : K.tyre));
  return g.applyMatrix4(new Matrix4().makeRotationY(Math.PI / 2).setPosition(c));
}

function gears(full: boolean) {
  const s = full ? 1 : 0.55, seg = full ? 28 : 14, rs = full ? 12 : 6;
  const nr = 0.28, ny = GEAR_BOTTOM + nr, nz = -5.35;
  const nose = [
    rod(V(0, -0.4, -5.25), V(0, -1.35, -5.32), 0.085, rs, K.white),
    rod(V(0, -1.3, -5.32), V(0, ny, nz), 0.055, rs, K.chrome),
    rod(V(-0.2, ny, nz), V(0.2, ny, nz), 0.05, rs, K.white),
    ...both(wheel(V(0.2, ny, nz), nr, 0.17, seg)),
    rod(V(0, -0.95, -5.28), V(0, -0.45, -4.3), 0.045, rs, K.white),
    ...(full ? [
      rod(V(0, -1.32, -5.22), V(0, -1.66, -5.0), 0.03, 6, K.white),
      rod(V(0, -1.66, -5.0), V(0, ny + 0.05, nz + 0.08), 0.03, 6, K.white),
      // カタパルトにかける棒
      rod(V(0, -1.95, -5.42), V(0, -2.24, -6.0), 0.035, 6, K.white),
      box(0, -2.24, -6.02, 0.2, 0.05, 0.08, K.dark),
      box(0, -1.05, -5.42, 0.3, 0.16, 0.08, K.white),
      ...both(ball(V(0.09, -1.05, -5.47), 0.055, 0.055, 0.03, 10, K.lamp)),
    ] : []),
  ];
  const mr = 0.39, my = GEAR_BOTTOM + mr, mx = 1.72, mz = 1.5;
  const main = [
    rod(V(1.42, -0.35, 0.95), V(1.55, -1.45, 1.0), 0.11, rs, K.white),
    rod(V(1.55, -1.38, 0.95), V(1.56, my, mz), 0.085, rs, K.white),
    rod(V(1.5, my, mz), V(mx + 0.05, my, mz), 0.07, rs, K.white),
    rod(V(1.5, -0.95, 1.08), V(1.56, my + 0.12, mz - 0.03), 0.05, rs, K.chrome),
    rod(V(1.5, -1.1, 0.95), V(1.35, -0.45, 0.1), 0.05, rs, K.white),
    wheel(V(mx, my, mz), mr, 0.27, Math.round(seg * (s + 0.15))),
  ];
  const noseDoor = box(0.262, -0.8, -5.6, 0.022, 0.32, 1.4, K.paint);
  const mainDoor = merge([box(1.95, -0.88, 1.55, 0.026, 0.56, 1.7, K.paint)]);
  const bay = (cx: number, cz: number, w: number, d: number, y: (x: number, z: number) => number, n = full ? 6 : 3) => {
    const pt = (i: number, j: number) => { const x = cx + (i / n - 0.5) * w, z = cz + (j / n - 0.5) * d; return V(x, y(x, z), z); };
    return loft(range(0, n, n).map((j) => range(0, n, n).map((i) => pt(i, j))), { closed: false, kind: K.black });
  };
  const hullBottom = (x: number, z: number) => {
    const [, cy, w, , bot, e] = HULL(z);
    return cy - bot * (1 - Math.min(1, Math.abs(x) / w) ** e) ** (1 / e) - 0.012;
  };
  const nacBottom = (x: number, z: number) => {
    const [, cx, cy, w, h, e] = NAC(z);
    return cy - h * (1 - Math.min(1, Math.abs(x - cx) / w) ** e) ** (1 / e) - 0.012;
  };
  return {
    nose: finish(merge(nose), 40), main: finish(merge(main), 40), noseDoor: finish(noseDoor, 20), mainDoor: finish(mainDoor, 20),
    bays: finish(merge([bay(0, -5.6, 0.5, 1.5, hullBottom), ...both(bay(1.44, 1.5, 0.82, 1.75, nacBottom))]), 30),
  };
}

// ------------------------------------------------------------ 換装品

function conformal(n: number) {
  const p = profile([[-2.0, 0.62, 0.02, 0.02, 2], [-1.5, 0.66, 0.2, 0.14, 2.2], [-0.4, 0.68, 0.36, 0.3, 2.4], [1.4, 0.66, 0.4, 0.34, 2.4], [3.2, 0.62, 0.32, 0.24, 2.3], [4.3, 0.55, 0.05, 0.04, 2]]);
  const zs = range(-2.0, 4.3, 18);
  const g = loft(zs.map((z) => { const [, y, w, h, e] = p(z); return superRing(z, 0.92, y, w, h, h, e, n); }), { kind: K.paint, capA: true, capB: true });
  return finish(merge(both(g)), 45);
}
function scoops(n: number) {
  const one = (cx: number, cy: number, z: number, w: number, h: number, len: number) => {
    const ring = (zz: number, k: number, hh: number) => superRing(zz, cx, cy, w * k, hh, 0.1, 4, n, 0.35);
    const shell = loft([ring(z + 0.03, 0.84, h * 0.84), ring(z, 0.93, h * 0.94), ring(z + 0.03, 1, h), ...range(z + 0.2, z + len, 7).map((zz) => { const t = (zz - z) / len; return ring(zz, 1 - 0.45 * t * t, h * (1 - t * t) + 0.01); })], { kind: (i) => (i < 2 ? K.dark : K.paint) });
    const inside = loft([ring(z + 0.35, 0.7, h * 0.5), ring(z + 0.03, 0.84, h * 0.84)], { kind: K.black, capA: K.black });
    return merge([shell, inside]);
  };
  return finish(merge([one(0, 0.94, 0.2, 0.2, 0.3, 2.2), ...both(one(1.35, 0.36, 0.7, 0.24, 0.3, 1.9))]), 40);
}

// ------------------------------------------------------------ デカール

/** 面の上に載せる印。at(u,v) は u: 文字の進む向き 0..1、v: 下から上 0..1 */
function decal(id: DecalId, at: (u: number, v: number) => Vector3, nu = 8, nv = 4) {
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
const LIFT = 0.008;

function decals(full: boolean) {
  // 軽量版は貼る面の分割も粗くする
  const q = (n: number) => (full ? n : Math.max(1, Math.round(n / 4)));
  const list: BufferGeometry[] = [], outer: BufferGeometry[] = [], outerL: BufferGeometry[] = [];
  /** 胴体側面。右側は機首が右、左側は機首が左に見えるよう、文字の向きを変える */
  const side = (id: DecalId, zc: number, yc: number, w: number, h: number) => {
    for (const s of [1, -1]) list.push(decal(id, (u, v) => {
      const z = zc + (u - 0.5) * w * -s, y = yc + (v - 0.5) * h;
      return V(s * (hullX(z, y) + LIFT), y, z);
    }, q(8), full ? 4 : 3));
  };
  side('modex', -7.1, -0.22, 0.86, 0.6);
  side('unit', -4.1, -0.13, 1.5, 0.17);
  side('rescue', -5.45, 0.22, 0.46, 0.17);
  const nacSide = (id: DecalId, zc: number, yc: number, w: number, h: number) => {
    for (const s of [1, -1]) list.push(decal(id, (u, v) => {
      const z = zc + (u - 0.5) * w * -s, y = yc + (v - 0.5) * h;
      const [, cx, cy, hw, hh, e] = NAC(z);
      return V(s * (cx + hw * (1 - Math.min(1, Math.abs(y - cy) / hh) ** e) ** (1 / e) + LIFT), y, z);
    }, q(8), full ? 4 : 2));
  };
  nacSide('danger', -0.95, -0.12, 0.6, 0.23);
  nacSide('name', 3.0, -0.24, 2.1, 0.39);
  // 尾翼。外側と内側の両面
  const S = FT.le.clone().sub(FR.le).setZ(0).normalize();
  const T = V(0, 0, 1).cross(S).normalize();
  const finDecal = (id: DecalId, tc: number, fc: number, w: number, h: number) => {
    const len = FT.le.clone().sub(FR.le).setZ(0).length();
    for (const s of [1, -1]) for (const face of [1, -1]) list.push(decal(id, (u, v) => {
      const t = tc + ((v - 0.5) * h) / len;
      const sec = finAt(t), c = finAt(tc);
      // face=-1 が外側。どちらの面でも文字が裏返らないように向きを選ぶ
      const dir = s * face;
      const z = c.le.z + c.chord * fc + (u - 0.5) * w * dir;
      const pt = foilPoint(sec, Math.min(1, Math.max(0.001, (z - sec.le.z) / sec.chord)), face, T, LIFT);
      pt.x *= s;
      return pt;
    }, q(6), q(4)));
  };
  finDecal('tail', 0.53, 0.38, 1.25, 1.25);
  finDecal('smallModex', 0.86, 0.5, 0.5, 0.36);
  finDecal('tick', 0.11, 0.55, 0.9, 0.2);
  // 主翼。上面のみ
  const wing = (id: DecalId, x: number, z: number, w: number, h: number, side_: number, into: BufferGeometry[]) => {
    into.push(decal(id, (u, v) => {
      const px = x + (u - 0.5) * w * side_, pz = z - (v - 0.5) * h;
      return V(side_ * px, wingTop(px, pz) + LIFT, pz);
    }, q(10), q(8)));
  };
  wing('emblem', 4.78, 2.35, 1.0, 1.0, -1, outerL);
  wing('smallModex', 4.78, 2.35, 1.15, 0.85, 1, outer);
  for (const s of [1, -1]) { wing('nostep', 3.1, 2.25, 0.6, 0.15, s, list); }
  const j = (a: BufferGeometry[]) => mergeGeometries(a.map((g) => g.index ? g.toNonIndexed() : g), false)!;
  return { main: j(list), outer: [j(outer), j(outerL)] };
}

// ------------------------------------------------------------ 組み立て

function build(full: boolean): JetParts {
  const n = full ? 48 : 20;
  const w = wings(full), f = fins(full), g = gears(full);
  const cp = canopy(full ? 20 : 8, full ? 12 : 4);
  const nac = nacelle(full ? 40 : 14, full ? 22 : 6);
  // 左右のエンジンと胴体の間を埋める中央部
  const deck = profile([[1.4, 0.1, 1.72, 0.38, 0.4, 4.5], [4.2, 0.08, 1.62, 0.45, 0.45, 4], [6.0, 0.05, 1.3, 0.4, 0.4, 4], [6.75, 0.04, 1.02, 0.24, 0.24, 4]]);
  const mid = loft(range(1.4, 6.5, full ? 16 : 6).map((z) => { const [, y, hw, t, b, e] = deck(z); return superRing(z, 0, y, hw, t, b, e, full ? 44 : 20); }), { kind: K.paint, capA: true, capB: K.dark });
  // 水平尾翼の付け根の張り出し
  const boom = loft(range(4.6, 7.35, full ? 8 : 3).map((z) => { const t = Math.sin(((z - 4.6) / 2.75) * Math.PI * 0.86 + 0.2); return superRing(z, 1.79, -0.05, 0.05 + 0.15 * t, 0.05 + 0.24 * t, 0.05 + 0.24 * t, 2.6, full ? 20 : 8); }), { kind: K.paint, capA: true, capB: K.dark });
  const lights = [
    ball(V(0, 1.0, 0.6), 0.06, 0.05, 0.1, 8, K.strobe), ball(V(0, -0.76, -1.2), 0.06, 0.05, 0.1, 8, K.strobe),
    ...both(ball(V(2.34, 2.72, 6.62), 0.04, 0.04, 0.04, 8, K.lamp)),
    // 機首と胴体の編隊灯
    ...both(loft([0.018, -0.018].map((dy) => range(-6.35, -5.85, 5).map((z) => V(hullX(z, 0.2 + dy) + 0.006, 0.2 + dy, z))), { closed: false, kind: K.strip })),
  ];
  const probes = full ? [
    ...both(rod(V(0.36, -0.5, -7.75), V(0.45, -0.58, -8.05), 0.018, 6, K.dark)),
    foilPiece([{ le: V(0, 0.92, -0.3), chord: 0.5, th: 0.08 }, { le: V(0, 1.26, -0.05), chord: 0.25, th: 0.08 }], 0, 1, 4, K.dark),
    foilPiece([{ le: V(0, -0.72, -2.9), chord: 0.45, th: 0.08 }, { le: V(0, -0.98, -2.7), chord: 0.22, th: 0.08 }], 0, 1, 4, K.dark),
    // 機関砲の口
    ball(V(0, 0.185, -7.75), 0.045, 0.02, 0.2, 10, K.black),
  ] : [];
  // 着艦フック
  const hook = [rod(V(0, -0.42, 4.6), V(0, -0.5, 7.2), 0.05, 8, K.white), box(0, -0.52, 7.28, 0.16, 0.1, 0.16, K.dark)];

  const smooth = (l: BufferGeometry[], a = 38) => finish(merge(l), a);
  const nz = [roundNozzle(NOZ.x, full ? 14 : 5), roundNozzle(-NOZ.x, full ? 14 : 5)];
  const round = smooth([nz[0][0], nz[1][0]], 24);
  const opened = smooth([nz[0][1], nz[1][1]], 24);
  if (round.getAttribute('position').count === opened.getAttribute('position').count) {
    round.morphAttributes.position = [opened.getAttribute('position')];
    round.morphAttributes.normal = [opened.getAttribute('normal')];
  }
  const vn = [vectorNozzle(NOZ.x), vectorNozzle(-NOZ.x)];

  const stab = smooth([foilPiece([SR, ST], 0, 1, full ? 10 : 4, K.paint)]);
  const canard = smooth([foilPiece([CR, CT], 0, 1, full ? 10 : 4, K.paint, WING_UP)]);
  const bn = full ? 8 : 2;
  const brakeRing = (z: number, up: number) => range(-0.34, 0.34, bn).map((x) => V(x, hullTop(z, x) + up, z));
  const brakeZ = range(1.95, 3.9, full ? 6 : 3);
  const brake = smooth([
    outward(loft(brakeZ.map((z) => [...brakeRing(z, 0.03).reverse(), ...brakeRing(z, -0.02)]), { kind: (_, j) => (j < bn ? K.paint : K.dark), capA: true, capB: true })),
  ], 30);
  const d = decals(full);
  const pair = (x: BufferGeometry) => [x, mirror(x)];
  const wl = smooth(w.outer), rail = smooth(w.rail ? [w.rail] : []);
  const wingLamp = (k: number, x: number) => finish(ball(V(x, 0.2, 1.68), 0.05, 0.035, 0.09, 8, k));

  return {
    hull: merge([
      fuselage(n, full ? 0.28 : 1.0), cp.fairing, cockpitInterior(full), smooth([mid, boom, mirror(boom)]), finish(merge(both(nac)), 40),
      finish(merge(both(lerx(full))), 30), smooth(w.inner.flatMap(both)), smooth(f.main.flatMap(both)), smooth([...lights, ...probes, ...hook], 50),
    ]),
    outerWing: [merge([wl, wingLamp(K.green, 5.96)]), merge([mirror(wl), wingLamp(K.red, -5.96)])],
    rail: pair(rail),
    winglet: pair(smooth([w.winglet], 50)),
    canard: pair(canard),
    conformal: conformal(full ? 26 : 12),
    scoop: scoops(full ? 24 : 12),
    crew: merge([crew(full), canopyFrame(full ? 20 : 8, full)]),
    hudGlass: new PlaneGeometry(0.17, 0.2).applyMatrix4(new Matrix4().makeRotationX(-0.55).setPosition(0, 0.9, -5.1)),
    glass: cp.glass,
    stab: pair(stab),
    flap: pair(smooth([w.flap])),
    aileron: pair(smooth([w.aileron])),
    rudder: pair(smooth([f.rudder])),
    brake,
    nozzleRound: round,
    nozzleBase: smooth(vn.map((v) => v.base), 30),
    nozzleFlaps: [smooth(vn.map((v) => v.flaps), 20)],
    noseGear: g.nose,
    noseDoors: pair(g.noseDoor),
    mainGear: pair(g.main),
    mainDoors: pair(g.mainDoor),
    bays: g.bays,
    decals: d.main,
    outerDecals: d.outer,
  };
}

const cache: Partial<Record<'full' | 'parked', JetParts>> = {};
const jetParts = (d: 'full' | 'parked') => (cache[d] ??= build(d === 'full'));

export const STD_FRAME: Airframe = {
  id: 'std',
  parts: () => jetParts('full'),
  hinges: HINGES,
  nozzles: [NOZ.x, -NOZ.x].map((x) => ({ at: V(x, NOZ.y, NOZ.z1), r: 0.5 })),
  anchors: { wingtipL: V(-6.15, 0.2, 3.7), wingtipR: V(6.15, 0.2, 3.7), eye: V(0, 1.1, -4.1) },
  mounts: {
    wing: { root: WR.le, rootChord: WR.chord, tip: WT.le, tipChord: WT.chord, th: WR.th },
    spine: { z0: -0.4, z1: 5, half: 0.42, y: (z) => hullTop(z, 0) },
    belly: { z0: -4.5, z1: 4.5, half: 0.4, y: (z) => { const [, cy, , , bot] = HULL(z); return cy - bot; } },
    side: { z0: -1.2, z1: 6.2, y: -0.12, x: (z) => { const [, cx, , w] = NAC(z); return cx + w; } },
    nozzle: { at: V(NOZ.x, NOZ.y, NOZ.z1), r: 0.62 },
    gun: { at: V(0, 0.185, -7.95), r: 0.36 },
    pylons: PYLONS.map(pylonAt),
  },
};

/** 駐機用: 主翼を畳んだ状態に固めた1枚の形状 */
let parkedGeo: { body: BufferGeometry; decal: BufferGeometry; glass: BufferGeometry } | null = null;
export function parkedGeometry() {
  if (parkedGeo) return parkedGeo;
  const p = jetParts('parked');
  const turn = (h: Hinge, a: number, side: number) => {
    const pv = h.pivot.clone().setX(h.pivot.x * side);
    const ax = h.axis.clone();
    if (side < 0) ax.set(ax.x, -ax.y, -ax.z);
    return new Matrix4().makeTranslation(pv.x, pv.y, pv.z)
      .multiply(new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromAxisAngle(ax, a)))
      .multiply(new Matrix4().makeTranslation(-pv.x, -pv.y, -pv.z));
  };
  const strip = (g: BufferGeometry) => {
    const c = g.clone();
    c.morphAttributes = {};
    return c;
  };
  const list = [p.hull, p.crew, p.noseGear, p.bays, p.brake, ...p.stab, ...p.rudder, ...p.mainGear, ...p.mainDoors, ...p.noseDoors, p.nozzleRound].map(strip);
  const dec = [p.decals.clone()];
  [1, -1].forEach((s, i) => {
    const fold = turn(HINGES.fold, 1.78, s);
    for (const g of [p.outerWing[i], p.aileron[i], p.rail[i]]) list.push(strip(g).applyMatrix4(fold));
    list.push(strip(p.flap[i]).applyMatrix4(turn(HINGES.flap, 0.45, s)));
    dec.push(p.outerDecals[i].clone().applyMatrix4(fold));
  });
  return (parkedGeo = { body: merge(list), decal: mergeGeometries(dec, false)!, glass: p.glass });
}
