import type { BufferGeometry, Vector3 } from 'three';
import type { Airframe, Hinge, JetParts } from '../airframe';
import { V, ball, both, box, finish, foilAt, foilPiece, loft, merge, mirror, outward, profile, rod, superRing, type Foil } from '../geo';
import { K } from '../jet-materials';
import {
  EYE, GEAR_BOTTOM, NOZZLE, WING_UP, bay, canopy, cockpitInterior, crew, finDecals, fuselage, hingeOf, hudGlass, mergeDecals, missile, move, nacelle, noseGear, openable, range,
  roundNozzle, sideDecals, tube, vectorNozzle, wheel, wingDecal,
} from './kit';

/** ツバメ: 前進翼の小型機。単発・単尾翼。全長14.6m、幅10.4m。尾翼は、燕の尾のように二つに割れて後ろへ伸びる */

// ------------------------------------------------------------ 胴体とエンジン

/** z, 中心x, 中心y, 半幅, 上, 下, 角ばり */
const BODY = tube([
  [-7.35, 0, -0.27, 0.015, 0.015, 0.015, 2],
  [-7.0, 0, -0.255, 0.095, 0.09, 0.09, 2],
  [-6.3, 0, -0.215, 0.235, 0.215, 0.215, 2],
  [-5.4, 0, -0.15, 0.395, 0.345, 0.36, 2.05],
  [-4.4, 0, -0.08, 0.54, 0.45, 0.48, 2.15],
  [-3.4, 0, -0.03, 0.625, 0.53, 0.56, 2.25],
  [-2.2, 0, 0, 0.625, 0.64, 0.61, 2.3],
  [-0.8, 0, 0.01, 0.62, 0.79, 0.63, 2.3],
  [0.8, 0, 0.02, 0.65, 0.8, 0.65, 2.25],
  [2.6, 0, 0.04, 0.7, 0.76, 0.68, 2.15],
  [4.2, 0, 0.05, 0.71, 0.72, 0.69, 2.05],
  [5.3, 0, 0.05, 0.665, 0.665, 0.665, 2],
]);
/** 操縦席は、標準機のものを後ろへずらして使う */
const SEAT = V(0, -0.06, 0.75);
/** z, 半幅, 頂点y */
const CANOPY = [
  [-5.55, 0.08, 0.2],
  [-5.2, 0.24, 0.46],
  [-4.7, 0.37, 0.84],
  [-4.15, 0.435, 1.13],
  [-3.4, 0.47, 1.31],
  [-2.6, 0.465, 1.29],
  [-1.8, 0.42, 1.15],
  [-1.0, 0.3, 0.97],
  [-0.3, 0.13, 0.84],
];
/** 胴体の両脇を通る、細い吸気路 */
const DUCT = tube([
  [-1.85, 0.93, -0.08, 0.26, 0.42, 0.46, 4.5],
  [-1.0, 0.93, -0.07, 0.29, 0.45, 0.48, 4],
  [0.4, 0.88, -0.03, 0.34, 0.5, 0.5, 3.2],
  [2.0, 0.74, 0.02, 0.4, 0.52, 0.53, 2.6],
  [3.6, 0.52, 0.05, 0.4, 0.5, 0.52, 2.2],
  [4.9, 0.36, 0.05, 0.28, 0.4, 0.42, 2],
]);
const NOZ = { y: 0.05, k: 1.02, dz: -1.4 };
const NOZ_END = NOZZLE.z1 * NOZ.k + NOZ.dz;

// ------------------------------------------------------------ 翼

/** 前進翼: 付け根が後ろ、翼端が前 */
const WR: Foil = { le: V(1.0, 0.27, 1.45), chord: 3.45, th: 0.055 };
const WT: Foil = { le: V(5.0, 0.47, -1.15), chord: 1.4, th: 0.045 };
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
  sweep: { pivot: V(FOLD, 0.36, 1.5), axis: V(0, 1, 0) } as Hinge,
  flap: hingeOf(wingAt(1.3), wingAt(FOLD), HINGE_F),
  aileron: hingeOf(wingAt(FOLD), wingAt(5), HINGE_F),
  stab: { pivot: V(0.95, 0.02, 5.6), axis: V(1, 0, 0) } as Hinge,
  rudder: hingeOf(finAt(1), finAt(2.4), 0.7),
  canard: { pivot: V(0.5, 0.1, -3.55), axis: V(1, 0, 0) } as Hinge,
  brake: { pivot: V(0, 0.83, -0.25), axis: V(1, 0, 0) } as Hinge,
  nozzle: { pivot: V(0, NOZ.y, 7.2 * NOZ.k + NOZ.dz), axis: V(1, 0, 0) } as Hinge,
  noseGear: { pivot: V(0, -0.5, -4.7), axis: V(1, 0, 0) } as Hinge,
  mainGear: { pivot: V(0.95, -0.4, 0.85), axis: V(1, 0, 0) } as Hinge,
  noseDoor: { pivot: V(0.25, -0.655, -5.05), axis: V(0, 0, 1) } as Hinge,
  mainDoor: { pivot: V(1.2, -0.4, 1.4), axis: V(0, 0, 1) } as Hinge,
};

function wings() {
  const strake = foilPiece([[0.4, -3.9], [0.62, -3.25], [0.84, -2.45], [1.03, -1.55], [1.17, -0.6], [1.27, 0.35], [1.34, 1.25]]
    .map(([x, z]): Foil => ({ le: V(x, 0.36, z), chord: 3 - z, th: 0.11 / (3 - z) })), 0, 1, 7, K.paint, WING_UP);
  // 主翼の後ろから水平尾翼の付け根まで続く棚
  const deck = profile([[2.6, 0.76, 0.22, 0.27, 0.09], [4.0, 0.78, 0.14, 0.27, 0.11], [5.2, 0.77, 0.04, 0.25, 0.11], [6.35, 0.72, 0.02, 0.16, 0.05]]);
  const shelf = loft(range(2.6, 6.35, 12).map((z) => { const [, x, y, w, h] = deck(z); return superRing(z, x, y, w, h, h, 2.6, 20); }), { kind: K.paint, capA: true, capB: K.dark });
  const pylon = (x: number) => {
    const s = wingAt(x), z = pylonAt(x).z, y = s.le.y;
    return merge([foilPiece([{ le: V(x, y, z - 0.8), chord: 1.7, th: 0.055 }, { le: V(x, y - 0.38, z - 0.95), chord: 1.5, th: 0.055 }], 0, 1, 6, K.paint), box(x, y - 0.41, z - 0.05, 0.09, 0.07, 1.5, K.dark)]);
  };
  return {
    inner: [strake, shelf, foilPiece([wingAt(0.6), wingAt(FOLD - 0.012)], 0, HINGE_F - 0.006, 12, K.paint, WING_UP), pylon(PYLONS[0])],
    outer: [foilPiece([wingAt(FOLD + 0.012), wingAt(5)], 0, HINGE_F - 0.006, 12, K.paint, WING_UP), pylon(PYLONS[1])],
    flap: foilPiece([wingAt(1.3), wingAt(FOLD - 0.03)], HINGE_F + 0.004, 1, 4, K.paint, WING_UP),
    aileron: foilPiece([wingAt(FOLD + 0.04), wingAt(4.95)], HINGE_F + 0.004, 1, 4, K.paint, WING_UP),
    rail: merge([box(5.05, 0.47, -0.45, 0.08, 0.09, 1.7, K.dark), missile(V(5.16, 0.47, -0.7), 2.4, 0.058, 12)]),
    winglet: foilPiece([{ le: V(4.97, 0.47, -1.15), chord: 1.4, th: 0.05 }, { le: V(5.12, 0.54, -0.95), chord: 1.2, th: 0.05 }, { le: V(5.27, 0.85, -0.5), chord: 0.85, th: 0.05 }, { le: V(5.36, 1.3, 0.1), chord: 0.3, th: 0.05 }], 0, 1, 8, (i) => (i > 1 ? K.accent : K.paint), V(-0.35, 0.94, 0).normalize()),
  };
}

function tail() {
  const f = 0.7;
  const tip: Foil[] = [FB, { le: V(0, 2.75, 5.05), chord: 1.2, th: 0.05 }, { le: V(0, 2.98, 5.5), chord: 0.82, th: 0.05 }, { le: V(0, 3.12, 6.0), chord: 0.36, th: 0.05 }];
  return {
    fin: [
      foilPiece([{ le: V(0, 0.6, 1.6), chord: 4.2, th: 0.045 }, { le: V(0, 0.78, 2.4), chord: 3.5, th: 0.045 }, FA, finAt(1)], 0, 1, 12, K.paint),
      foilPiece([finAt(1), finAt(2.4)], 0, f - 0.006, 10, K.paint),
      foilPiece([finAt(2.4), FB], 0, 1, 10, K.paint),
      foilPiece(tip, 0, 1, 10, (i) => (i ? K.accent : K.paint)),
    ],
    rudder: foilPiece([finAt(1.01), finAt(2.39)], f + 0.006, 1, 3, K.paint),
    // 燕の尾
    stab: foilPiece([[0.95, 0.02, 4.55, 1.75], [1.45, -0.05, 5.0, 1.55], [1.95, -0.13, 5.6, 1.2], [2.4, -0.21, 6.27, 0.75], [2.75, -0.27, 6.9, 0.28], [2.88, -0.29, 7.15, 0.05]]
      .map(([x, y, z, chord]): Foil => ({ le: V(x, y, z), chord, th: 0.05 })), 0, 1, 10, K.paint, WING_UP),
  };
}

// ------------------------------------------------------------ 脚

function gears() {
  const mr = 0.35, y = GEAR_BOTTOM + mr;
  const main = [
    rod(V(0.95, -0.3, 0.85), V(1.18, -1.35, 0.9), 0.095, 12, K.white),
    rod(V(1.18, -1.3, 0.86), V(1.22, y, 1.3), 0.07, 12, K.white),
    rod(V(1.16, y, 1.3), V(1.4, y, 1.3), 0.06, 12, K.white),
    wheel(V(1.38, y, 1.3), mr, 0.22, 28),
  ];
  return {
    nose: finish(move(noseGear(true), 0, 0, 0.55), 40),
    main: finish(merge(main), 40),
    noseDoor: finish(box(0.262, -0.8, -5.05, 0.022, 0.32, 1.4, K.paint), 20),
    mainDoor: finish(box(1.22, -0.65, 1.4, 0.026, 0.5, 1.5, K.paint), 20),
    bays: finish(merge([bay(0, -5.05, 0.5, 1.4, (x, z) => BODY.bottom(z, x), 6), ...both(bay(0.85, 1.4, 0.6, 1.5, (x, z) => DUCT.bottom(z, x), 6))]), 30),
  };
}

// ------------------------------------------------------------ 組み立て

const seat = (g: BufferGeometry) => move(g, SEAT.x, SEAT.y, SEAT.z);
const jet = (g: BufferGeometry) => move(g, 0, NOZ.y, NOZ.dz, NOZ.k);

function build(): JetParts {
  const n = 48;
  const smooth = (l: BufferGeometry[], a = 38) => finish(merge(l), a);
  const pair = (x: BufferGeometry) => [x, mirror(x)];
  const w = wings(), t = tail(), g = gears(), cp = canopy(BODY, CANOPY, [-4.25, -1.75], 20, 12);
  const duct = nacelle(DUCT, { z0: -1.85, z1: 4.9, rake: 0.5, square: 0.4, duct: { len: 2.6, dx: -0.2, dy: 0.05 }, fan: { at: V(0.73, -0.03, 0.7), r: 0.2 } }, 40, 20);
  const nz = roundNozzle(0, 14).map(jet), vn = vectorNozzle(0);

  const bn = 8, ring = (z: number, up: number) => range(-0.26, 0.26, bn).map((x) => V(x, BODY.top(z, x) + up, z));
  const brake = smooth([outward(loft(range(-0.25, 1.25, 6).map((z) => [...ring(z, 0.03).reverse(), ...ring(z, -0.02)]), { kind: (_, j) => (j < bn ? K.paint : K.dark), capA: true, capB: true }))], 30);

  const tank = profile([[-1.3, 0.6, 0.02, 0.02, 2], [-0.9, 0.62, 0.15, 0.12, 2.2], [0.2, 0.64, 0.26, 0.22, 2.4], [1.6, 0.62, 0.27, 0.22, 2.4], [2.8, 0.58, 0.2, 0.15, 2.3], [3.7, 0.5, 0.03, 0.03, 2]]);
  const conformal = loft(range(-1.3, 3.7, 18).map((z) => { const [, y, hw, h, e] = tank(z); return superRing(z, 0.62, y, hw, h, h, e, 26); }), { kind: K.paint, capA: true, capB: true });

  const list = [
    ...sideDecals(BODY, 'modex', -5.55, -0.17, 0.62, 0.42),
    ...sideDecals(BODY, 'unit', -2.95, -0.12, 1.25, 0.14),
    ...sideDecals(BODY, 'rescue', -4.35, 0.12, 0.4, 0.15),
    ...sideDecals(DUCT, 'danger', -1.25, -0.02, 0.5, 0.19),
    ...sideDecals(DUCT, 'name', 0.9, -0.2, 1.75, 0.32),
    ...finDecals(finAt, 'tail', 1.62, 0.36, 0.95, 0.95),
    ...finDecals(finAt, 'tick', 1.1, 0.5, 0.8, 0.17),
  ];
  const lamp = (k: number, x: number) => finish(ball(V(x, 0.47, -1.12), 0.05, 0.035, 0.09, 8, k));
  const outer = smooth(w.outer);

  return {
    hull: merge([
      fuselage(BODY, { z: [-7.35, -6.6, -4.55, -2, 5.3], sill: 5 }, n, 0.26), cp.fairing, seat(cockpitInterior(true)), finish(merge(both(duct)), 40),
      smooth(w.inner.flatMap(both)), smooth(t.fin),
      smooth([rod(V(0, -0.27, -7.3), V(0, -0.29, -7.95), 0.022, 8, K.dark, 0.009), ball(V(0, 0.84, 1.45), 0.06, 0.05, 0.1, 8, K.strobe)], 50),
    ]),
    outerWing: [merge([outer, lamp(K.green, 4.96)]), merge([mirror(outer), lamp(K.red, -4.96)])],
    rail: pair(smooth([w.rail])),
    winglet: pair(smooth([w.winglet], 50)),
    canard: pair(smooth([foilPiece([{ le: V(0.48, 0.1, -4.1), chord: 1.05, th: 0.05 }, { le: V(1.75, 0.22, -3.2), chord: 0.4, th: 0.045 }], 0, 1, 10, K.paint, WING_UP)])),
    conformal: smooth(both(conformal), 45),
    scoop: smooth([box(0, 0.9, 0.5, 0.1, 0.1, 0.1, K.dark)]),
    crew: merge([seat(crew(true)), cp.frame]),
    hudGlass: seat(hudGlass()),
    glass: cp.glass,
    stab: pair(smooth([t.stab])),
    flap: pair(smooth([w.flap])),
    aileron: pair(smooth([w.aileron])),
    rudder: [smooth([t.rudder])],
    brake,
    nozzleRound: openable([nz[0]], [nz[1]]),
    nozzleBase: smooth([jet(vn.base)], 30),
    nozzleFlaps: [smooth([jet(vn.flaps)], 20)],
    noseGear: g.nose,
    noseDoors: pair(g.noseDoor),
    mainGear: pair(g.main),
    mainDoors: pair(g.mainDoor),
    bays: g.bays,
    decals: mergeDecals(list),
    outerDecals: [mergeDecals([wingDecal(wingAt, 'smallModex', 3.85, 0.25, 0.95, 0.7, 1)]), mergeDecals([wingDecal(wingAt, 'emblem', 3.85, 0.25, 0.8, 0.8, -1)])],
  };
}

let made: JetParts | null = null;
const wingtip = (s: number): Vector3 => V(s * 5.15, 0.47, 0.25);

export const SWALLOW_FRAME: Airframe = {
  id: 'swallow',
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
