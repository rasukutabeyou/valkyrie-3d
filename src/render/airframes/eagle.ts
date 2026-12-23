import type { BufferGeometry } from 'three';
import type { Airframe, Hinge, JetParts } from '../airframe';
import { V, ball, both, box, finish, foilAt, foilPiece, lathe, loft, merge, mirror, profile, rod, superRing, taperBox, type Foil } from '../geo';
import { K } from '../jet-materials';
import {
  EYE, GEAR_BOTTOM, NOZZLE, WING_UP, bay, blade, canopy, cockpitInterior, crew, finDecals, foilTop, fuselage, hingeOf, hudGlass, louvers, mergeDecals, missile, move, nacelle,
  noseGear, openable, range, roundNozzle, scoop, sideDecals, smooth, strips, topBrake, tube, vectorNozzle, wheel, wingDecal, wingRoot,
} from './kit';

/** オオワシ: 双胴の大型機。全長19.9m、幅16.9m。操縦席の胴体の左右に、エンジンを収めた長い胴が並び、後ろで水平尾翼が2枚の垂直尾翼をつなぐ */

// ------------------------------------------------------------ 胴体とエンジン

/** 中央の胴体。z, 中心x, 中心y, 半幅, 上, 下, 角ばり */
const POD = tube([
  [-10.3, 0, -0.42, 0.02, 0.02, 0.02, 2],
  [-9.9, 0, -0.4, 0.16, 0.15, 0.15, 2],
  [-9.1, 0, -0.34, 0.36, 0.33, 0.34, 2.05],
  [-8.0, 0, -0.24, 0.58, 0.53, 0.55, 2.15],
  [-6.8, 0, -0.13, 0.78, 0.68, 0.71, 2.25],
  [-5.4, 0, -0.04, 0.93, 0.79, 0.84, 2.4],
  [-3.6, 0, 0, 1.02, 0.92, 0.9, 2.55],
  [-1.6, 0, 0.02, 1.06, 1.08, 0.9, 2.6],
  [0.6, 0, 0.04, 1.02, 1.08, 0.86, 2.6],
  [2.2, 0, 0.09, 0.84, 0.88, 0.68, 2.5],
  [3.5, 0, 0.16, 0.52, 0.54, 0.44, 2.2],
  [4.2, 0, 0.19, 0.24, 0.25, 0.23, 2],
]);
/** 操縦席は、標準機のものを前へずらして使う。後席は少し高い */
const SEAT = V(0, 0.08, -1.15), REAR = V(0, 0.22, 0.4);
/** z, 半幅, 頂点y */
const CANOPY = [
  [-7.45, 0.12, 0.48],
  [-7.1, 0.33, 0.76],
  [-6.6, 0.48, 1.12],
  [-6.0, 0.56, 1.4],
  [-5.2, 0.6, 1.54],
  [-4.2, 0.6, 1.58],
  [-3.2, 0.57, 1.52],
  [-2.3, 0.5, 1.36],
  [-1.2, 0.36, 1.2],
  [0, 0.15, 1.12],
];
/** 左右の胴 */
const BOOM_X = 2.65;
const BOOM = tube([
  [-3.3, 2.55, -0.18, 0.74, 0.72, 0.8, 6],
  [-2.2, 2.58, -0.15, 0.8, 0.8, 0.84, 5.5],
  [0.2, 2.62, -0.1, 0.86, 0.86, 0.86, 4.4],
  [2.6, 2.65, -0.05, 0.88, 0.88, 0.86, 3.4],
  [5.2, 2.65, 0, 0.84, 0.84, 0.84, 2.6],
  [7.0, 2.65, 0, 0.76, 0.76, 0.76, 2.15],
  [7.9, 2.65, 0, 0.735, 0.735, 0.735, 2],
]);
const NOZ = { k: 1.12, dz: 0.55 };
const NOZ_END = NOZZLE.z1 * NOZ.k + NOZ.dz;

// ------------------------------------------------------------ 翼

const WR: Foil = { le: V(3.4, 0.34, -1.9), chord: 5.4, th: 0.055 };
const WT: Foil = { le: V(8.1, 0.12, 0.15), chord: 3.3, th: 0.048 };
const FOLD = 5.35;
const wingAt = (x: number) => foilAt(WR, WT, (x - WR.le.x) / (WT.le.x - WR.le.x));
const HINGE_F = 0.77;

const FA: Foil = { le: V(BOOM_X, 0.6, 4.6), chord: 4.2, th: 0.048 };
const FB: Foil = { le: V(BOOM_X, 3.05, 7), chord: 2.3, th: 0.045 };
const finAt = (y: number) => foilAt(FA, FB, (y - FA.le.y) / (FB.le.y - FA.le.y));

/** 2枚の垂直尾翼をつなぐ水平尾翼 */
const tailAt = (x: number): Foil => ({ le: V(x, 0.98, 6.85), chord: 2.1, th: 0.09 });
const ELEV_F = 0.58;

const PYLONS = [4.3, 6.1, 7.3];
const pylonAt = (x: number) => { const s = wingAt(x); return V(x, s.le.y - 0.62, s.le.z + 1.4); };

const HINGES = {
  sweep: { pivot: V(FOLD, 0.25, 1.4), axis: V(0, 1, 0) } as Hinge,
  flap: hingeOf(wingAt(3.6), wingAt(FOLD), HINGE_F),
  aileron: hingeOf(wingAt(FOLD), wingAt(8), HINGE_F),
  stab: hingeOf(tailAt(0), tailAt(2), ELEV_F),
  rudder: hingeOf(finAt(1.5), finAt(2.75), 0.7),
  canard: { pivot: V(0.85, 0.2, -5.8), axis: V(1, 0, 0) } as Hinge,
  brake: { pivot: V(0, 0.83, 2.5), axis: V(1, 0, 0) } as Hinge,
  nozzle: { pivot: V(0, 0, 7.2 * NOZ.k + NOZ.dz), axis: V(1, 0, 0) } as Hinge,
  noseGear: { pivot: V(0, -0.5, -5.4), axis: V(1, 0, 0) } as Hinge,
  mainGear: { pivot: V(BOOM_X, -0.5, 1.2), axis: V(1, 0, 0) } as Hinge,
  noseDoor: { pivot: V(0.32, -0.85, -5.9), axis: V(0, 0, 1) } as Hinge,
  mainDoor: { pivot: V(3.12, -0.88, 1.5), axis: V(0, 0, 1) } as Hinge,
};

function wings() {
  const pylon = (x: number) => {
    const s = wingAt(x), z = pylonAt(x).z, y = s.le.y;
    return merge([foilPiece([{ le: V(x, y, z - 1.0), chord: 2.2, th: 0.06 }, { le: V(x, y - 0.44, z - 1.2), chord: 1.95, th: 0.06 }], 0, 1, 6, K.paint), box(x, y - 0.48, z - 0.1, 0.12, 0.08, 1.8, K.dark)]);
  };
  // 翼の上の気流を整える板
  const fence = (x: number) => { const s = wingAt(x), y = foilTop(s, s.le.z + 0.8) - 0.1; return foilPiece([{ le: V(x, y, s.le.z - 0.12), chord: 3.2, th: 0.012 }, { le: V(x, y + 0.3, s.le.z + 0.35), chord: 2.3, th: 0.012 }], 0, 1, 6, K.paint); };
  // 前縁には識別色を入れる
  const edge = (_: number, j: number) => (j < 4 || j > 20 ? K.accent : K.paint);
  return {
    inner: [
      fence(5.22), foilPiece([wingAt(0.7), wingAt(3.4)], 0, HINGE_F - 0.005, 12, K.paint, WING_UP), foilPiece([wingAt(3.4), wingAt(FOLD - 0.012)], 0, HINGE_F - 0.005, 12, edge, WING_UP),
      foilPiece([wingAt(0.7), wingAt(3.4)], HINGE_F - 0.02, 1, 4, K.paint, WING_UP), pylon(PYLONS[0]),
    ],
    outer: [wingRoot(wingAt, HINGES.sweep, 1.1, HINGE_F), foilPiece([wingAt(FOLD + 0.012), wingAt(8.1)], 0, HINGE_F - 0.005, 12, edge, WING_UP), pylon(PYLONS[1]), pylon(PYLONS[2])],
    flap: foilPiece([wingAt(3.6), wingAt(FOLD - 0.03)], HINGE_F + 0.004, 1, 4, K.paint, WING_UP),
    aileron: foilPiece([wingAt(FOLD + 0.04), wingAt(8.05)], HINGE_F + 0.004, 1, 4, K.paint, WING_UP),
    rail: merge([box(8.15, 0.12, 1.8, 0.1, 0.11, 3.0, K.dark), missile(V(8.29, 0.12, 1.35), 3.2, 0.07, 12)]),
    winglet: foilPiece([{ le: V(8.07, 0.12, 0.15), chord: 3.3, th: 0.05 }, { le: V(8.3, 0.2, 0.8), chord: 2.6, th: 0.05 }, { le: V(8.52, 0.62, 1.6), chord: 1.75, th: 0.05 }, { le: V(8.72, 1.35, 2.6), chord: 0.8, th: 0.05 }], 0, 1, 8, (i) => (i > 1 ? K.accent : K.paint), V(-0.35, 0.94, 0).normalize()),
  };
}

function tail() {
  const f = 0.7;
  return {
    fin: [
      foilPiece([finAt(0.5), finAt(1.5)], 0, 1, 10, K.paint),
      foilPiece([finAt(1.5), finAt(2.75)], 0, f - 0.006, 10, K.paint),
      foilPiece([finAt(2.75), FB], 0, 1, 10, K.accent),
      // 水平尾翼との継ぎ目の覆い
      lathe([[0.01, 6.3], [0.1, 6.6], [0.165, 7.2], [0.165, 8.3], [0.09, 9.1], [0.05, 9.25]], 14, K.paint, BOOM_X, 0.98, { capB: K.dark }),
      // 腹びれ
      foilPiece([{ le: V(2.95, -0.6, 5.5), chord: 2.3, th: 0.05 }, { le: V(3.24, -1.32, 6.5), chord: 1.2, th: 0.05 }], 0, 1, 8, K.paint),
    ],
    rudder: foilPiece([finAt(1.51), finAt(2.74)], f + 0.006, 1, 3, K.paint),
    plane: foilPiece([tailAt(-BOOM_X), tailAt(BOOM_X)], 0, ELEV_F - 0.008, 10, K.paint, WING_UP),
    elevator: foilPiece([tailAt(0.02), tailAt(2.52)], ELEV_F + 0.008, 1, 5, K.paint, WING_UP),
  };
}

// ------------------------------------------------------------ 脚

function gears() {
  const mr = 0.44, y = GEAR_BOTTOM + mr, x = BOOM_X;
  const main = [
    rod(V(x, -0.4, 1.2), V(x, -1.5, 1.25), 0.14, 12, K.white),
    rod(V(x, -1.42, 1.2), V(x, y, 1.65), 0.1, 12, K.white),
    rod(V(x - 0.24, y, 1.65), V(x + 0.24, y, 1.65), 0.08, 12, K.white),
    rod(V(x, -1.0, 1.36), V(x, y + 0.14, 1.62), 0.055, 12, K.chrome),
    rod(V(x, -1.1, 1.2), V(x, -0.5, 2.1), 0.06, 12, K.white),
    ...[-0.23, 0.23].map((dx) => wheel(V(x + dx, y, 1.65), mr, 0.24, 28)),
  ];
  const k = 1.12;
  return {
    nose: finish(move(noseGear(true, -1), 0, GEAR_BOTTOM * (1 - k), 0.5, k), 40),
    main: finish(merge(main), 40),
    noseDoor: finish(box(0.332, -1.02, -5.9, 0.024, 0.38, 1.7, K.paint), 20),
    mainDoor: finish(box(3.14, -1.2, 1.5, 0.028, 0.66, 2.0, K.paint), 20),
    bays: finish(merge([bay(0, -5.9, 0.62, 1.7, (px, z) => POD.bottom(z, px), 6), ...both(bay(x, 1.5, 0.92, 2.0, (px, z) => BOOM.bottom(z, px), 6))]), 30),
  };
}

// ------------------------------------------------------------ 組み立て

const jet = (g: BufferGeometry) => both(move(g, BOOM_X, 0, NOZ.dz, NOZ.k));

function build(): JetParts {
  const n = 48;
  const w = wings(), t = tail(), g = gears(), cp = canopy(POD, CANOPY, [-6.15, -4.35, -2.15], 20, 10);
  const boom = nacelle(BOOM, { z0: -3.3, z1: 7.9, rake: 0.7, square: 0, duct: { len: 3.6, dx: 0.06, dy: 0.16, dip: 0.45 }, fan: { at: V(2.61, -0.28, 0.2), r: 0.41, wall: true } }, 44, 26);
  const nz = roundNozzle(0, 16), vn = vectorNozzle(0);

  const glass = profile(CANOPY), gunY = POD.top(-8.6, 0);
  const small = [
    // 機首の先の計測管、機関砲の口、側面の小さな棒、風防の前のセンサー
    rod(V(0, -0.42, -10.2), V(0, -0.43, -10.7), 0.03, 8, K.dark, 0.012),
    ball(V(0, gunY + 0.02, -8.6), 0.055, 0.025, 0.24, 10, K.black),
    ...both(rod(V(0.42, -0.5, -8.6), V(0.54, -0.58, -8.95), 0.02, 6, K.dark)),
    ball(V(0.3, POD.top(-7.65, 0.3) + 0.01, -7.65), 0.09, 0.1, 0.11, 14, K.visor),
    // 操縦席の横の台(胴体が広いぶん、壁までの間を埋める)と、後席の計器盤
    ...both(box(0.46, -0.03, -4.35, 0.22, 0.5, 3.7, K.seat)),
    taperBox(V(0, 0.45, -4.5), 0.86, 0.62, V(0, 0.42, -4.32), 0.86, 0.5, K.dark), ...both(box(0.2, 0.55, -4.3, 0.24, 0.2, 0.02, K.screen)),
    ...strips(POD, -7.05, -6.45, 0.12), ...strips(BOOM, 5.0, 5.7, -0.3),
    // 胴体の後端の丸い覆い
    lathe([[0.24, 4.18], [0.225, 4.34], [0.16, 4.5], [0.01, 4.57]], 20, K.visor, 0, 0.19),
    ...both(merge(louvers((x, z) => BOOM.top(z, x), BOOM_X, 1.55, 0.72, 4, 0.2))),
    ...both(blade(3.05, 0.7, 0.9, 0.3, 0.5)), blade(0, -0.86, -3.2, -0.3, 0.5),
    ball(V(0, 1.12, 0.25), 0.07, 0.06, 0.11, 8, K.strobe), ball(V(0, -0.86, -1.6), 0.07, 0.06, 0.11, 8, K.strobe),
    ...both(ball(V(BOOM_X, 0.98, 9.26), 0.05, 0.05, 0.04, 8, K.lamp)),
    // 着艦フック
    rod(V(0, -0.45, 2.2), V(0, -0.6, 4.7), 0.055, 8, K.white), box(0, -0.62, 4.78, 0.18, 0.11, 0.18, K.dark),
  ];

  const tank = profile([[-2.6, 0.5, 0.02, 0.02, 2], [-2.0, 0.55, 0.3, 0.2, 2.3], [-0.6, 0.6, 0.5, 0.42, 2.6], [1.4, 0.58, 0.52, 0.42, 2.6], [3.0, 0.5, 0.36, 0.26, 2.4], [4.2, 0.42, 0.04, 0.04, 2]]);
  const conformal = loft(range(-2.6, 4.2, 20).map((z) => { const [, y, hw, h, e] = tank(z); return superRing(z, 1.45, y, hw, h, h, e, 26); }), { kind: K.paint, capA: true, capB: true });

  const list = [
    ...sideDecals(POD, 'modex', -7.75, -0.24, 1.0, 0.7),
    ...sideDecals(POD, 'unit', -4.5, 0.05, 1.8, 0.21),
    ...sideDecals(POD, 'rescue', -6.2, 0.22, 0.5, 0.19),
    ...sideDecals(BOOM, 'danger', -2.3, -0.02, 0.72, 0.27),
    ...sideDecals(BOOM, 'name', 5.35, 0.28, 2.5, 0.46),
    ...finDecals(finAt, 'tail', 1.94, 0.36, 1.05, 1.05, [1, -1]),
    ...finDecals(finAt, 'smallModex', 2.6, 0.45, 0.38, 0.25, [1, -1]),
  ];
  const lamp = (k: number, x: number) => finish(ball(V(x, 0.12, 0.2), 0.06, 0.04, 0.1, 8, k));
  const outer = smooth(w.outer);

  return {
    hull: merge([
      fuselage(POD, { z: [-10.3, -9.2, -6.45, -2.3, 4.2], sill: 5, half: (z) => glass(z)[1] - 0.03 }, n, 0.3), cp.fairing, move(cockpitInterior(true), SEAT.x, SEAT.y, SEAT.z), finish(merge(both(boom)), 40),
      smooth(w.inner.flatMap(both)), smooth([...t.fin.flatMap(both), t.plane]),
      smooth(small, 50),
    ]),
    outerWing: [merge([outer, lamp(K.green, 8.06)]), merge([mirror(outer), lamp(K.red, -8.06)])],
    rail: both(smooth([w.rail])),
    winglet: both(smooth([w.winglet], 50)),
    canard: both(smooth([foilPiece([{ le: V(0.8, 0.2, -6.6), chord: 1.55, th: 0.05 }, { le: V(2.7, 0.36, -5.3), chord: 0.7, th: 0.045 }], 0, 1, 10, K.paint, WING_UP)])),
    conformal: smooth(both(conformal), 45),
    scoop: smooth(both(scoop(2.62, 0.68, -1.3, 0.4, 0.42, 2.5, 28)), 40),
    crew: merge([move(crew(true), SEAT.x, SEAT.y, SEAT.z), move(crew(true), REAR.x, REAR.y, REAR.z), cp.frame]),
    hudGlass: move(hudGlass(), SEAT.x, SEAT.y, SEAT.z),
    glass: cp.glass,
    stab: both(smooth([t.elevator])),
    flap: both(smooth([w.flap])),
    aileron: both(smooth([w.aileron])),
    rudder: both(smooth([t.rudder])),
    // 左右の胴の上に1枚ずつ
    brake: merge(both(topBrake(BOOM.top, BOOM_X - 0.4, BOOM_X + 0.4, 2.5, 4.4))),
    nozzleRound: openable(jet(nz[0]), jet(nz[1])),
    nozzleBase: smooth(jet(vn.base), 30),
    nozzleFlaps: [smooth(jet(vn.flaps), 20)],
    noseGear: g.nose,
    noseDoors: both(g.noseDoor),
    mainGear: both(g.main),
    mainDoors: both(g.mainDoor),
    bays: g.bays,
    decals: mergeDecals(list),
    outerDecals: [mergeDecals([wingDecal(wingAt, 'smallModex', 6.7, 1.75, 1.6, 1.2, 1)]), mergeDecals([wingDecal(wingAt, 'emblem', 6.7, 1.75, 1.4, 1.4, -1)])],
  };
}

let made: JetParts | null = null;

export const EAGLE_FRAME: Airframe = {
  id: 'eagle',
  camera: 3,
  wheels: { nose: -5.5, main: [2.65, 1.65] },
  parts: () => (made ??= build()),
  hinges: HINGES,
  nozzles: [BOOM_X, -BOOM_X].map((x) => ({ at: V(x, 0, NOZ_END), r: 0.5 * NOZ.k })),
  anchors: { wingtipL: V(-8.2, 0.12, 3.4), wingtipR: V(8.2, 0.12, 3.4), eye: EYE.clone().add(SEAT) },
  mounts: {
    wing: { root: WR.le, rootChord: WR.chord, tip: WT.le, tipChord: WT.chord, th: WR.th },
    spine: { z0: 0.1, z1: 2.7, half: 0.5, y: (z) => POD.top(z, 0) },
    belly: { z0: -6, z1: 2.4, half: 0.5, y: (z) => POD.bottom(z, 0) },
    side: { z0: -2.8, z1: 7.5, y: -0.15, x: (z) => BOOM.side(z, -0.15) },
    nozzle: { at: V(BOOM_X, 0, NOZ_END), r: 0.62 * NOZ.k },
    gun: { at: V(0, POD.top(-8.6, 0) + 0.02, -8.85), r: POD.at(-8.85)[3] },
    pylons: PYLONS.map(pylonAt),
  },
};
