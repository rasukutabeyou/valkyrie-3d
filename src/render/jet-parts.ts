import { type BufferGeometry, Matrix4, Quaternion } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { V, ball, both, box, finish, foilAt, foilPiece, foilPoint, lathe, loft, merge, mirror, outward, profile, rod, superRing, type Foil } from './geo';
import type { Airframe, Hinge, JetParts } from './airframe';
import {
  EYE, GEAR_BOTTOM, LIFT, NOZZLE, WING_UP, bay, canopy, cockpitInterior, crew, decal, fuselage, hingeOf, hudGlass, mergeDecals, missile, nacelle, noseGear, openable, range,
  roundNozzle, sideDecals, tube, vectorNozzle, wheel, wingDecal,
} from './airframes/kit';
import { K, type DecalId } from './jet-materials';

export { GEAR_BOTTOM, missile };

/** 標準機の形状。取り決めは airframe.ts、部品作りの関数は airframes/kit.ts を見る */

// ------------------------------------------------------------ 胴体とエンジン

/** z, 中心x, 中心y, 半幅, 上, 下, 角ばり */
const HULL = tube([
  [-9.3, 0, -0.3, 0.02, 0.02, 0.02, 2],
  [-9.0, 0, -0.285, 0.13, 0.12, 0.12, 2],
  [-8.4, 0, -0.25, 0.28, 0.255, 0.26, 2],
  [-7.4, 0, -0.18, 0.46, 0.42, 0.43, 2.05],
  [-6.3, 0, -0.1, 0.62, 0.56, 0.58, 2.15],
  [-5.2, 0, -0.03, 0.73, 0.63, 0.67, 2.25],
  [-3.8, 0, 0, 0.81, 0.69, 0.72, 2.35],
  [-2.2, 0, 0, 0.87, 0.82, 0.74, 2.4],
  [-0.6, 0, 0, 0.9, 0.98, 0.74, 2.45],
  [1.6, 0, 0, 0.88, 0.98, 0.7, 2.4],
  [4.0, 0, 0.02, 0.8, 0.84, 0.62, 2.3],
  [6.0, 0, 0.03, 0.52, 0.54, 0.44, 2.2],
  [7.45, 0, 0.03, 0.07, 0.1, 0.09, 2],
]);
/** z, 半幅, 頂点y */
const CANOPY = [
  [-6.25, 0.1, 0.5],
  [-5.95, 0.3, 0.72],
  [-5.45, 0.45, 1.07],
  [-4.9, 0.515, 1.31],
  [-4.1, 0.545, 1.42],
  [-3.2, 0.53, 1.36],
  [-2.4, 0.475, 1.2],
  [-1.5, 0.35, 1.05],
  [-0.4, 0.14, 0.99],
];
const NAC = tube([
  [-1.75, 1.42, -0.27, 0.49, 0.5, 0.5, 5.5],
  [-0.9, 1.43, -0.25, 0.545, 0.545, 0.545, 5],
  [0.6, 1.42, -0.2, 0.6, 0.58, 0.58, 4],
  [2.4, 1.35, -0.12, 0.68, 0.64, 0.64, 3],
  [4.6, 1.17, -0.03, 0.73, 0.71, 0.71, 2.3],
  [6.6, 1.06, 0, 0.665, 0.665, 0.665, 2],
]);
const NOZ = 1.06;

// ------------------------------------------------------------ 翼

const WR: Foil = { le: V(1.6, 0.34, -1.1), chord: 4.75, th: 0.058 };
const WT: Foil = { le: V(6.0, 0.2, 1.72), chord: 1.95, th: 0.045 };
const FOLD = 3.98;
const wingAt = (x: number) => foilAt(WR, WT, (x - WR.le.x) / (WT.le.x - WR.le.x));
const HINGE_F = 0.755;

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

function gears(full: boolean) {
  const s = full ? 1 : 0.55, seg = full ? 28 : 14, rs = full ? 12 : 6;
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
  const mainDoor = box(1.95, -0.88, 1.55, 0.026, 0.56, 1.7, K.paint);
  const nb = full ? 6 : 3;
  return {
    nose: finish(noseGear(full), 40), main: finish(merge(main), 40), noseDoor: finish(noseDoor, 20), mainDoor: finish(mainDoor, 20),
    bays: finish(merge([bay(0, -5.6, 0.5, 1.5, (x, z) => HULL.bottom(z, x), nb), ...both(bay(1.44, 1.5, 0.82, 1.75, (x, z) => NAC.bottom(z, x), nb))]), 30),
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

// ------------------------------------------------------------ 印

function decals(full: boolean) {
  // 軽量版は貼る面の分割も粗くする
  const q = (n: number) => (full ? n : Math.max(1, Math.round(n / 4)));
  const list = [
    ...sideDecals(HULL, 'modex', -7.1, -0.22, 0.86, 0.6, q(8), full ? 4 : 3),
    ...sideDecals(HULL, 'unit', -4.1, -0.13, 1.5, 0.17, q(8), full ? 4 : 3),
    ...sideDecals(HULL, 'rescue', -5.45, 0.22, 0.46, 0.17, q(8), full ? 4 : 3),
    ...sideDecals(NAC, 'danger', -0.95, -0.12, 0.6, 0.23, q(8), full ? 4 : 2),
    ...sideDecals(NAC, 'name', 3.0, -0.24, 2.1, 0.39, q(8), full ? 4 : 2),
  ];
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
  const wing = (id: DecalId, x: number, z: number, w: number, h: number, side: number) => wingDecal(wingAt, id, x, z, w, h, side, q(10), q(8));
  for (const s of [1, -1]) list.push(wing('nostep', 3.1, 2.25, 0.6, 0.15, s));
  return { main: mergeDecals(list), outer: [mergeDecals([wing('smallModex', 4.78, 2.35, 1.15, 0.85, 1)]), mergeDecals([wing('emblem', 4.78, 2.35, 1.0, 1.0, -1)])] };
}

// ------------------------------------------------------------ 組み立て

function build(full: boolean): JetParts {
  const n = full ? 48 : 20;
  const w = wings(full), f = fins(full), g = gears(full);
  const cp = canopy(HULL, CANOPY, [-5.02, -2.55], full ? 20 : 8, full ? 12 : 4, full);
  const nac = nacelle(NAC, { z0: -1.75, z1: 6.6, rake: 0.55, square: 0.6, duct: { len: 3.05, dx: -0.05, dy: 0.18 }, fan: { at: V(1.37, -0.06, 1.22), r: 0.42 } }, full ? 40 : 14, full ? 22 : 6);
  // 左右のエンジンと胴体の間を埋める中央部
  const deck = profile([[1.4, 0.1, 1.72, 0.38, 0.4, 4.5], [4.2, 0.08, 1.62, 0.45, 0.45, 4], [6.0, 0.05, 1.3, 0.4, 0.4, 4], [6.75, 0.04, 1.02, 0.24, 0.24, 4]]);
  const mid = loft(range(1.4, 6.5, full ? 16 : 6).map((z) => { const [, y, hw, t, b, e] = deck(z); return superRing(z, 0, y, hw, t, b, e, full ? 44 : 20); }), { kind: K.paint, capA: true, capB: K.dark });
  // 水平尾翼の付け根の張り出し
  const boom = loft(range(4.6, 7.35, full ? 8 : 3).map((z) => { const t = Math.sin(((z - 4.6) / 2.75) * Math.PI * 0.86 + 0.2); return superRing(z, 1.79, -0.05, 0.05 + 0.15 * t, 0.05 + 0.24 * t, 0.05 + 0.24 * t, 2.6, full ? 20 : 8); }), { kind: K.paint, capA: true, capB: K.dark });
  const lights = [
    ball(V(0, 1.0, 0.6), 0.06, 0.05, 0.1, 8, K.strobe), ball(V(0, -0.76, -1.2), 0.06, 0.05, 0.1, 8, K.strobe),
    ...both(ball(V(2.34, 2.72, 6.62), 0.04, 0.04, 0.04, 8, K.lamp)),
    // 機首と胴体の編隊灯
    ...both(loft([0.018, -0.018].map((dy) => range(-6.35, -5.85, 5).map((z) => V(HULL.side(z, 0.2 + dy) + 0.006, 0.2 + dy, z))), { closed: false, kind: K.strip })),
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
  const nz = [NOZ, -NOZ].map((x) => roundNozzle(x, full ? 14 : 5));
  const vn = [vectorNozzle(NOZ), vectorNozzle(-NOZ)];

  const stab = smooth([foilPiece([SR, ST], 0, 1, full ? 10 : 4, K.paint)]);
  const canard = smooth([foilPiece([CR, CT], 0, 1, full ? 10 : 4, K.paint, WING_UP)]);
  const bn = full ? 8 : 2;
  const brakeRing = (z: number, up: number) => range(-0.34, 0.34, bn).map((x) => V(x, HULL.top(z, x) + up, z));
  const brakeZ = range(1.95, 3.9, full ? 6 : 3);
  const brake = smooth([
    outward(loft(brakeZ.map((z) => [...brakeRing(z, 0.03).reverse(), ...brakeRing(z, -0.02)]), { kind: (_, j) => (j < bn ? K.paint : K.dark), capA: true, capB: true })),
  ], 30);
  const d = decals(full);
  const pair = (x: BufferGeometry) => [x, mirror(x)];
  const wl = smooth(w.outer);
  const wingLamp = (k: number, x: number) => finish(ball(V(x, 0.2, 1.68), 0.05, 0.035, 0.09, 8, k));

  return {
    hull: merge([
      fuselage(HULL, { z: [-9.3, -8.4, -5.3, -2.75, 7.45], sill: Math.max(2, Math.floor(n * 0.1)) }, n, full ? 0.28 : 1.0), cp.fairing, cockpitInterior(full), smooth([mid, boom, mirror(boom)]), finish(merge(both(nac)), 40),
      finish(merge(both(lerx(full))), 30), smooth(w.inner.flatMap(both)), smooth(f.main.flatMap(both)), smooth([...lights, ...probes, ...hook], 50),
    ]),
    outerWing: [merge([wl, wingLamp(K.green, 5.96)]), merge([mirror(wl), wingLamp(K.red, -5.96)])],
    rail: pair(smooth([w.rail])),
    winglet: pair(smooth([w.winglet], 50)),
    canard: pair(canard),
    conformal: conformal(full ? 26 : 12),
    scoop: scoops(full ? 24 : 12),
    crew: merge([crew(full), cp.frame]),
    hudGlass: hudGlass(),
    glass: cp.glass,
    stab: pair(stab),
    flap: pair(smooth([w.flap])),
    aileron: pair(smooth([w.aileron])),
    rudder: pair(smooth([f.rudder])),
    brake,
    nozzleRound: openable(nz.map((x) => x[0]), nz.map((x) => x[1])),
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
  nozzles: [NOZ, -NOZ].map((x) => ({ at: V(x, 0, NOZZLE.z1), r: 0.5 })),
  anchors: { wingtipL: V(-6.15, 0.2, 3.7), wingtipR: V(6.15, 0.2, 3.7), eye: EYE },
  mounts: {
    wing: { root: WR.le, rootChord: WR.chord, tip: WT.le, tipChord: WT.chord, th: WR.th },
    spine: { z0: -0.4, z1: 5, half: 0.42, y: (z) => HULL.top(z, 0) },
    belly: { z0: -4.5, z1: 4.5, half: 0.4, y: (z) => HULL.bottom(z, 0) },
    side: { z0: -1.2, z1: 6.2, y: -0.12, x: (z) => { const [, cx, , w] = NAC.at(z); return cx + w; } },
    nozzle: { at: V(NOZ, 0, NOZZLE.z1), r: 0.62 },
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
