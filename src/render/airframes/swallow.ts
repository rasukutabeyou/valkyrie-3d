import type { BufferGeometry, Vector3 } from 'three';
import type { Airframe, Hinge, JetParts } from '../airframe';
import { V, ball, both, box, finish, foilAt, foilPiece, lathe, loft, merge, mirror, profile, rod, superRing, type Foil } from '../geo';
import { K } from '../jet-materials';
import {
  EYE, GEAR_BOTTOM, NOZZLE, WING_UP, bay, blade, canopy, cockpitInterior, crew, finDecals, fuselage, hingeOf, hudGlass, louvers, mergeDecals, missile, move, nacelle, noseGear,
  openable, range, roundNozzle, scoop, sideDecals, smooth, strips, topBrake, tube, vectorNozzle, wheel, wingDecal, wingRoot,
} from './kit';

/** ツバメ: 前進翼の小型機。単発・単尾翼。全長14.7m、幅10.7m。水平尾翼は、燕の尾のように二つに割れて後ろへ伸びる */

// ------------------------------------------------------------ 胴体とエンジン

/** z, 中心x, 中心y, 半幅, 上, 下, 角ばり */
const BODY = tube([
  [-7.35, 0, -0.27, 0.015, 0.015, 0.015, 2],
  [-7.0, 0, -0.255, 0.095, 0.09, 0.09, 2],
  [-6.3, 0, -0.215, 0.235, 0.215, 0.215, 2],
  [-5.4, 0, -0.15, 0.395, 0.36, 0.36, 2.05],
  [-4.4, 0, -0.08, 0.545, 0.51, 0.48, 2.25],
  [-3.4, 0, -0.03, 0.62, 0.58, 0.55, 2.35],
  [-2.2, 0, 0, 0.6, 0.66, 0.59, 2.35],
  [-0.8, 0, 0.01, 0.585, 0.78, 0.6, 2.3],
  [0.8, 0, 0.02, 0.61, 0.78, 0.61, 2.25],
  [2.6, 0, 0.04, 0.65, 0.72, 0.63, 2.15],
  [4.2, 0, 0.05, 0.645, 0.655, 0.63, 2.05],
  [5.2, 0, 0.05, 0.605, 0.605, 0.605, 2],
]);
/** 操縦席は、標準機のものを後ろへずらして使う */
const SEAT = V(0, -0.13, 0.75);
/** z, 半幅, 頂点y */
const CANOPY = [
  [-5.55, 0.08, 0.22],
  [-5.2, 0.24, 0.47],
  [-4.7, 0.37, 0.81],
  [-4.15, 0.44, 1.07],
  [-3.4, 0.475, 1.24],
  [-2.6, 0.47, 1.22],
  [-1.8, 0.42, 1.1],
  [-1.0, 0.3, 0.95],
  [-0.3, 0.13, 0.83],
];
/** 胴体の両脇を通る、細い吸気路 */
const DUCT = tube([
  [-1.85, 0.87, -0.08, 0.215, 0.4, 0.46, 4.2],
  [-1.0, 0.87, -0.07, 0.24, 0.44, 0.47, 3.8],
  [0.4, 0.82, -0.03, 0.29, 0.48, 0.48, 3.1],
  [2.0, 0.68, 0.02, 0.35, 0.49, 0.5, 2.6],
  [3.6, 0.48, 0.05, 0.35, 0.46, 0.48, 2.2],
  [4.9, 0.32, 0.05, 0.26, 0.36, 0.38, 2],
]);
const NOZ = { y: 0.05, k: 0.93, dz: -0.91 };
const NOZ_END = NOZZLE.z1 * NOZ.k + NOZ.dz;

// ------------------------------------------------------------ 翼

/** 前進翼: 付け根が後ろ、翼端が前 */
const WR: Foil = { le: V(1.0, 0.27, 1.45), chord: 3.3, th: 0.055 };
const WT: Foil = { le: V(5.0, 0.47, -1.45), chord: 1.25, th: 0.045 };
const FOLD = 2.75;
const wingAt = (x: number) => foilAt(WR, WT, (x - WR.le.x) / (WT.le.x - WR.le.x));
const HINGE_F = 0.76;

/** 垂直尾翼の、方向舵が付くまっすぐな部分 */
const FA: Foil = { le: V(0, 0.95, 3.0), chord: 2.9, th: 0.05 };
const FB: Foil = { le: V(0, 2.45, 4.65), chord: 1.5, th: 0.05 };
const finAt = (y: number) => foilAt(FA, FB, (y - FA.le.y) / (FB.le.y - FA.le.y));

const PYLONS = [2.05, 3.7];
const pylonAt = (x: number) => { const s = wingAt(x); return V(x, s.le.y - 0.55, s.le.z + s.chord * 0.47); };

const HINGES = {
  // 前進翼なので、可変翼は速いほど前へ畳む(ほかの機体と逆回り)
  sweep: { pivot: V(FOLD, 0.36, 1.6), axis: V(0, -1, 0) } as Hinge,
  flap: hingeOf(wingAt(1.3), wingAt(FOLD), HINGE_F),
  aileron: hingeOf(wingAt(FOLD), wingAt(5), HINGE_F),
  stab: { pivot: V(0.86, 0.02, 5.4), axis: V(1, 0, 0) } as Hinge,
  rudder: hingeOf(finAt(1), finAt(2.4), 0.7),
  canard: { pivot: V(0.5, 0.1, -3.55), axis: V(1, 0, 0) } as Hinge,
  brake: { pivot: V(0, 0.6, 2.75), axis: V(1, 0, 0) } as Hinge,
  nozzle: { pivot: V(0, NOZ.y, 7.2 * NOZ.k + NOZ.dz), axis: V(1, 0, 0) } as Hinge,
  // 機首が細いので、前輪は後ろへ畳む。主輪は内側へひねりながら、吸気路の中へ収める
  noseGear: { pivot: V(0, -0.3, -4.7), axis: V(-1, 0, 0) } as Hinge,
  mainGear: { pivot: V(0.9, -0.36, 0.85), axis: V(1, 0.32, 0.1).normalize() } as Hinge,
  noseDoor: { pivot: V(0.25, -0.53, -4.15), axis: V(0, 0, 1) } as Hinge,
  mainDoor: { pivot: V(0.99, -0.36, 1.5), axis: V(0, 0, 1) } as Hinge,
};

function wings() {
  const strake = foilPiece([[0.46, -3.7], [0.62, -3.18], [0.8, -2.45], [0.97, -1.55], [1.1, -0.6], [1.19, 0.35], [1.25, 1.27]]
    .map(([x, z]): Foil => ({ le: V(x, 0.36, z), chord: 3 - z, th: 0.11 / (3 - z) })), 0, 1, 7, K.paint, WING_UP);
  // 主翼の後ろから水平尾翼の付け根まで続く棚
  const deck = profile([[2.6, 0.7, 0.22, 0.25, 0.09], [4.0, 0.71, 0.14, 0.25, 0.11], [5.2, 0.7, 0.04, 0.23, 0.11], [6.2, 0.66, 0.02, 0.15, 0.05]]);
  const shelf = loft(range(2.6, 6.2, 12).map((z) => { const [, x, y, w, h] = deck(z); return superRing(z, x, y, w, h, h, 2.6, 20); }), { kind: K.paint, capA: true, capB: K.dark });
  const pylon = (x: number) => {
    const s = wingAt(x), z = pylonAt(x).z, y = s.le.y;
    return merge([foilPiece([{ le: V(x, y, z - 0.8), chord: 1.7, th: 0.055 }, { le: V(x, y - 0.38, z - 0.95), chord: 1.5, th: 0.055 }], 0, 1, 6, K.paint), box(x, y - 0.41, z - 0.05, 0.09, 0.07, 1.5, K.dark)]);
  };
  return {
    inner: [strake, shelf, foilPiece([wingAt(0.6), wingAt(FOLD - 0.012)], 0, HINGE_F - 0.006, 12, K.paint, WING_UP), foilPiece([wingAt(0.6), wingAt(1.28)], HINGE_F - 0.02, 1, 4, K.paint, WING_UP), pylon(PYLONS[0])],
    outer: [wingRoot(wingAt, HINGES.sweep, 0.36, HINGE_F), foilPiece([wingAt(FOLD + 0.012), wingAt(5)], 0, HINGE_F - 0.006, 12, K.paint, WING_UP), pylon(PYLONS[1])],
    flap: foilPiece([wingAt(1.3), wingAt(FOLD - 0.03)], HINGE_F + 0.004, 1, 4, K.paint, WING_UP),
    aileron: foilPiece([wingAt(FOLD + 0.04), wingAt(4.95)], HINGE_F + 0.004, 1, 4, K.paint, WING_UP),
    rail: merge([box(5.05, 0.47, -0.85, 0.08, 0.09, 1.6, K.dark), missile(V(5.16, 0.47, -1.1), 2.4, 0.058, 12)]),
    winglet: foilPiece([{ le: V(4.97, 0.47, -1.45), chord: 1.25, th: 0.05 }, { le: V(5.12, 0.54, -1.28), chord: 1.1, th: 0.05 }, { le: V(5.27, 0.85, -0.85), chord: 0.8, th: 0.05 }, { le: V(5.36, 1.3, -0.2), chord: 0.28, th: 0.05 }], 0, 1, 8, (i) => (i > 1 ? K.accent : K.paint), V(-0.35, 0.94, 0).normalize()),
  };
}

function tail() {
  const f = 0.7;
  // 先へ行くほど後ろへ反る、とがった輪郭。[高さ, 前縁z, 翼弦] と [横, 高さ, 前縁z, 翼弦]
  const tip = profile([[2.45, 4.65, 1.5], [2.72, 4.98, 1.24], [2.95, 5.38, 0.9], [3.08, 5.74, 0.58], [3.14, 6.06, 0.28]]);
  const fork = profile([[0.86, 0.02, 4.3, 1.75], [1.35, -0.05, 4.8, 1.52], [1.85, -0.13, 5.45, 1.18], [2.3, -0.21, 6.15, 0.77], [2.65, -0.27, 6.8, 0.38], [2.88, -0.31, 7.3, 0.05]]);
  return {
    fin: [
      foilPiece([{ le: V(0, 0.6, 1.6), chord: 4.2, th: 0.045 }, { le: V(0, 0.78, 2.4), chord: 3.5, th: 0.045 }, FA, finAt(1)], 0, 1, 12, K.paint),
      foilPiece([finAt(1), finAt(2.4)], 0, f - 0.006, 10, K.paint),
      foilPiece([finAt(2.4), FB], 0, 1, 10, K.paint),
      foilPiece(range(2.45, 3.14, 8).map((y): Foil => { const [, z, chord] = tip(y); return { le: V(0, y, z), chord, th: 0.05 }; }), 0, 1, 10, (i) => (i > 1 ? K.accent : K.paint)),
      // 根元の後ろへ伸びる減速傘の筒と、後縁の電子装備
      lathe([[0.02, 4.4], [0.09, 4.8], [0.115, 5.3], [0.115, 6.1], [0.095, 6.35]], 12, K.paint, 0, 0.74, { capB: K.dark }),
      lathe([[0.01, 5.3], [0.045, 5.5], [0.05, 6.15], [0.03, 6.36]], 10, K.dark, 0, 2.42, { capB: true }),
    ],
    ventral: foilPiece([{ le: V(0.36, -0.4, 3.9), chord: 1.5, th: 0.05 }, { le: V(0.62, -1.02, 4.55), chord: 0.75, th: 0.05 }], 0, 1, 6, K.paint),
    rudder: foilPiece([finAt(1.01), finAt(2.39)], f + 0.006, 1, 3, K.paint),
    // 燕の尾
    stab: foilPiece(range(0.86, 2.88, 14).map((x): Foil => { const [, y, z, chord] = fork(x); return { le: V(x, y, z), chord, th: 0.05 }; }), 0, 1, 10, (i) => (i > 9 ? K.accent : K.paint), WING_UP),
  };
}

// ------------------------------------------------------------ 脚

function gears() {
  const mr = 0.35, y = GEAR_BOTTOM + mr;
  const main = [
    rod(V(0.9, -0.3, 0.85), V(1.13, -1.35, 0.9), 0.095, 12, K.white),
    rod(V(1.13, -1.3, 0.86), V(1.18, y, 1.3), 0.07, 12, K.white),
    rod(V(1.12, y, 1.3), V(1.4, y, 1.3), 0.06, 12, K.white),
    rod(V(1.08, -0.95, 0.94), V(1.17, y + 0.1, 1.28), 0.042, 12, K.chrome),
    rod(V(1.07, -1.0, 0.86), V(0.86, -0.4, 1.5), 0.042, 12, K.white),
    wheel(V(1.36, y, 1.3), mr, 0.22, 28),
  ];
  return {
    nose: finish(move(noseGear(true), 0, 0, 0.55), 40),
    main: finish(merge(main), 40),
    noseDoor: finish(box(0.262, -0.68, -4.15, 0.022, 0.3, 1.4, K.paint), 20),
    mainDoor: finish(box(1.0, -0.6, 1.5, 0.026, 0.48, 1.6, K.paint), 20),
    bays: finish(merge([bay(0, -4.15, 0.5, 1.5, (x, z) => BODY.bottom(z, x), 6), ...both(bay(0.76, 1.5, 0.5, 1.6, (x, z) => DUCT.bottom(z, x), 6))]), 30),
  };
}

// ------------------------------------------------------------ 組み立て

const seat = (g: BufferGeometry) => move(g, SEAT.x, SEAT.y, SEAT.z);
const jet = (g: BufferGeometry) => move(g, 0, NOZ.y, NOZ.dz, NOZ.k);

function build(): JetParts {
  const n = 48;
  const w = wings(), t = tail(), g = gears(), cp = canopy(BODY, CANOPY, [-4.25, -1.75], 20, 12);
  const duct = nacelle(DUCT, { z0: -1.85, z1: 4.9, rake: 0.5, square: 0.4, duct: { len: 2.6, dx: -0.2, dy: 0.05 }, fan: { at: V(0.67, -0.03, 0.7), r: 0.17, wall: true } }, 40, 20);
  const nz = roundNozzle(0, 14).map(jet), vn = vectorNozzle(0);

  const shoulder = (z: number, x: number) => Math.max(BODY.top(z, x), DUCT.top(z, x));
  const small = [
    // 機首の先の計測管、機関砲の口、側面の小さな棒
    rod(V(0, -0.27, -7.3), V(0, -0.29, -7.95), 0.022, 8, K.dark, 0.009),
    ball(V(0, BODY.top(-6.1, 0) + 0.02, -6.1), 0.04, 0.02, 0.18, 10, K.black),
    ...both(rod(V(0.2, -0.32, -6.15), V(0.29, -0.38, -6.4), 0.014, 6, K.dark)),
    ...strips(BODY, -5.15, -4.75, 0.06),
    // 胴体と吸気口を隔てる板
    ...both(foilPiece([{ le: V(0.632, -0.46, -2.0), chord: 0.6, th: 0.03 }, { le: V(0.632, 0.3, -2.42), chord: 1.0, th: 0.02 }], 0, 1, 4, K.paint, V(1, 0, 0))),
    ...both(merge(louvers((x, z) => shoulder(z, x), 0.44, 1.65, 0.3, 5))),
    blade(0, -0.56, -1.7, -0.26, 0.42),
    ball(V(0, BODY.top(1.5, 0), 1.5), 0.06, 0.05, 0.1, 8, K.strobe), ball(V(0, -0.6, -0.9), 0.06, 0.05, 0.1, 8, K.strobe),
    ball(V(0, 0.74, 6.36), 0.05, 0.05, 0.04, 8, K.lamp), ball(V(0, 2.42, 6.37), 0.03, 0.03, 0.03, 8, K.lamp),
    // 着艦フック
    rod(V(0, -0.5, 3.4), V(0, -0.64, 5.5), 0.042, 8, K.white), box(0, -0.66, 5.56, 0.14, 0.09, 0.14, K.dark),
  ];

  const tank = profile([[-1.3, 0.6, 0.02, 0.02, 2], [-0.9, 0.62, 0.15, 0.12, 2.2], [0.2, 0.64, 0.26, 0.22, 2.4], [1.2, 0.63, 0.27, 0.22, 2.4], [2.1, 0.59, 0.2, 0.15, 2.3], [2.85, 0.53, 0.03, 0.03, 2]]);
  const conformal = loft(range(-1.3, 2.85, 18).map((z) => { const [, y, hw, h, e] = tank(z); return superRing(z, 0.62, y, hw, h, h, e, 26); }), { kind: K.paint, capA: true, capB: true });

  const list = [
    ...sideDecals(BODY, 'modex', -5.5, -0.24, 0.53, 0.36),
    ...sideDecals(BODY, 'unit', -2.95, 0.08, 1.25, 0.14),
    ...sideDecals(BODY, 'rescue', -4.35, 0.12, 0.4, 0.15),
    ...sideDecals(DUCT, 'danger', -1.25, -0.02, 0.5, 0.19),
    ...sideDecals(DUCT, 'name', 0.9, -0.2, 1.75, 0.32),
    ...finDecals(finAt, 'tail', 1.62, 0.36, 0.95, 0.95),
    ...finDecals(finAt, 'smallModex', 2.26, 0.4, 0.38, 0.25),
    ...finDecals(finAt, 'tick', 1.1, 0.5, 0.8, 0.17),
  ];
  const lamp = (k: number, x: number) => finish(ball(V(x, 0.47, -1.42), 0.05, 0.035, 0.09, 8, k));
  const outer = smooth(w.outer);

  return {
    hull: merge([
      fuselage(BODY, { z: [-7.35, -6.6, -4.55, -2, 5.2], sill: 5 }, n, 0.26), cp.fairing, seat(cockpitInterior(true)), finish(merge(both(duct)), 40),
      smooth(w.inner.flatMap(both)), smooth([...t.fin, ...both(t.ventral)]), smooth(small, 50),
    ]),
    outerWing: [merge([outer, lamp(K.green, 4.96)]), merge([mirror(outer), lamp(K.red, -4.96)])],
    rail: both(smooth([w.rail])),
    winglet: both(smooth([w.winglet], 50)),
    canard: both(smooth([foilPiece([{ le: V(0.48, 0.1, -4.1), chord: 1.05, th: 0.05 }, { le: V(1.75, 0.22, -3.2), chord: 0.4, th: 0.045 }], 0, 1, 10, K.paint, WING_UP)])),
    conformal: smooth(both(conformal), 45),
    scoop: smooth(both(scoop(0.84, 0.38, 0.1, 0.18, 0.26, 1.7, 24)), 40),
    crew: merge([seat(crew(true)), cp.frame]),
    hudGlass: seat(hudGlass()),
    glass: cp.glass,
    stab: both(smooth([t.stab])),
    flap: both(smooth([w.flap])),
    aileron: both(smooth([w.aileron])),
    rudder: [smooth([t.rudder])],
    // 垂直尾翼の両脇に1枚ずつ
    brake: merge(both(topBrake(shoulder, 0.16, 0.58, 2.75, 4.2))),
    nozzleRound: openable([nz[0]], [nz[1]]),
    nozzleBase: smooth([jet(vn.base)], 30),
    nozzleFlaps: [smooth([jet(vn.flaps)], 20)],
    noseGear: g.nose,
    noseDoors: both(g.noseDoor),
    mainGear: both(g.main),
    mainDoors: both(g.mainDoor),
    bays: g.bays,
    decals: mergeDecals(list),
    outerDecals: [mergeDecals([wingDecal(wingAt, 'smallModex', 3.85, 0.02, 0.95, 0.7, 1)]), mergeDecals([wingDecal(wingAt, 'emblem', 3.85, 0.02, 0.8, 0.8, -1)])],
  };
}

let made: JetParts | null = null;
const wingtip = (s: number): Vector3 => V(s * 5.15, 0.47, 0);

export const SWALLOW_FRAME: Airframe = {
  id: 'swallow',
  camera: -1.5,
  wheels: { nose: -4.8, main: [1.36, 1.3] },
  parts: () => (made ??= build()),
  hinges: HINGES,
  nozzles: [{ at: V(0, NOZ.y, NOZ_END), r: 0.5 * NOZ.k }],
  anchors: { wingtipL: wingtip(-1), wingtipR: wingtip(1), eye: EYE.clone().add(SEAT) },
  mounts: {
    wing: { root: WR.le, rootChord: WR.chord, tip: WT.le, tipChord: WT.chord, th: WR.th },
    spine: { z0: -0.3, z1: 2, half: 0.26, y: (z) => BODY.top(z, 0) },
    belly: { z0: -3, z1: 4.5, half: 0.3, y: (z) => BODY.bottom(z, 0) },
    side: { z0: -1.4, z1: 5, y: -0.15, x: (z) => Math.max(BODY.side(z, -0.15), DUCT.side(z, -0.15)) },
    nozzle: { at: V(0, NOZ.y, NOZ_END), r: 0.62 * NOZ.k },
    gun: { at: V(0, BODY.top(-6.1, 0) + 0.02, -6.3), r: BODY.at(-6.3)[3] },
    pylons: PYLONS.map(pylonAt),
  },
};
