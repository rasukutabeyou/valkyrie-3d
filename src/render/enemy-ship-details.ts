import { Matrix4, Vector3 } from 'three';
import { clamp, lerp, rng } from '../sim/noise';
import type { Kit, P2 } from './carrier-kit';
import { CREST } from './enemy-ship-deck';
import { DECK, deckY, FORE, GALLERIES, hullHalf, KEEP, LANES, OUTLINE, ROOF, SLABS } from './enemy-ship-hull';
import { ARMOR, C, GLASS, plate, PLAIN, solid, VENT, type Yard } from './enemy-ship-kit';
import { V } from './geo';

/** 敵艦の細かい部品。中くらいのもの(layDetails)と、近くでしか見えないもの(layTrim)に分け、遠くでは描かない */

type Draw = (k: Kit) => void;
const TOP = 27.1;

/* ---------- 無人機 ---------- */
/** 発艦路の、射出が始まる所。前のほうで構える機体と、その後ろの偏向板の位置を決める */
const CATAPULT = LANES.map(([[x0, z0], [x1, z1]]) => {
  const at = (z: number) => lerp(x0, x1, (z - z0) / (z1 - z0));
  return { x: at(-1), z: -1, turn: -Math.atan2(x1 - x0, z0 - z1), wall: [at(11), 11] as P2 };
});
/** 甲板に並ぶ無人機 [x, z, 左へ振る向き] */
const DRONES: [number, number, number][] = [
  [26.4, -66, 0.5], [26.4, -52, 0.5], [26.2, -38, 0.5], [-26, 29, -0.4], [-26, 43, -0.4], [21, 106, 0.9], [19, 120, 0.9], [16, 134, 0.9],
  ...CATAPULT.map(({ x, z, turn }) => [x, z, turn] as [number, number, number]),
];

/** 黒い三角の翼に、赤い尾翼 */
const drone: Draw = (k) => {
  const ring = (q: number, w: number, h: number, y: number) => [[-w, y], [-w * 0.45, y + h], [w * 0.45, y + h], [w, y], [0, y - h * 0.5]].map(([u, v]) => V(u, v, q));
  solid(k, [ring(-6.2, 0.06, 0.05, 1.5), ring(-3.6, 0.7, 0.55, 1.6), ring(0.5, 1.25, 0.95, 1.6), ring(4.6, 1.05, 0.6, 1.7)], C.black);
  for (const s of [-1, 1]) {
    solid(k, [[V(s * 0.8, 1.6, -2.8), V(s * 0.8, 1.95, 4.4), V(s * 0.8, 1.45, 4.4)], [V(s * 6.4, 1.75, 4.6), V(s * 6.4, 1.8, 5.5), V(s * 6.4, 1.7, 5.5)]], C.pit);
    solid(k, [[V(s * 2.2, 1.8, 2.8), V(s * 2.4, 1.8, 5), V(s * 2.6, 1.8, 4.4)], [V(s * 3.1, 3.9, 4.8), V(s * 3.1, 3.9, 5.6), V(s * 3.2, 3.9, 5.4)]], C.blood);
    k.cyl(0.36, 0.36, 0.3, C.black, s * 1.6, 0.36, 1.8, 0, Math.PI / 2, 8);
    k.rod([s * 1.1, 1.5, 1.6], [s * 1.6, 0.4, 1.8], 0.1, C.light, 5);
  }
  k.cyl(0.3, 0.3, 0.24, C.black, 0, 0.3, -3.2, 0, Math.PI / 2, 8);
  k.rod([0, 1.4, -3], [0, 0.3, -3.2], 0.09, C.light, 5);
};
const droneEye: Draw = (k) => { k.box(0.5, 0.12, 0.1, C.ember, 0, 1.72, -4.4); k.cyl(0.42, 0.42, 0.1, C.furnace, 0, 1.75, 4.7, Math.PI / 2, 0, 8); };
const park = (d: Draw): Draw => (k) => DRONES.forEach(([x, z, ry]) => k.at(x, DECK, z, ry, () => d(k)));

/* ---------- 船の各部 ---------- */
/** 奥まった通路: 肋骨、扉、配管 */
const galleries: Draw = (k) => {
  for (const [s, z0, z1] of GALLERIES) {
    for (let z = z0 + 2; z < z1; z += 5.8) {
      const w = hullHalf(z, 9), w1 = hullHalf(z, 16);
      solid(k, [z - 0.35, z + 0.35].map((q) => [V(s * (w - 1), 8.6, q), V(s * (w + 0.8), 8.6, q), V(s * 32.3, 15.4, q), V(s * 32.3, 16.9, q), V(s * (w1 - 1), 16.9, q)]), C.steel);
      k.box(0.4, 2.1, 1.1, C.dark, s * (hullHalf(z + 2.9, 11) + 0.1), 11, z + 2.9);
    }
    for (const [yy, d, c] of [[10.2, 0.4, C.dark], [14.9, 0.5, C.light], [15.6, 0.5, C.rim]] as [number, number, number][]) k.rod([s * (hullHalf(z0, yy) + d), yy, z0], [s * (hullHalf(z1, yy) + d), yy, z1], 0.17, c, 6);
  }
};
/** 舷側の装甲板に付く、点検口と通風口 */
const slabGear: Draw = (k) => {
  for (const [s, z0, z1] of SLABS) for (const u of [0.22, 0.5, 0.78]) {
    const z = lerp(z0, z1, u);
    if (u === 0.5) for (let i = 0; i < 4; i++) k.box(0.24, 0.2, 4.4, C.black, s * 37.62, 16.6 + i * 0.42, z - 0.6);
    else k.box(0.3, 2.4, 3, C.rim, s * 36.15, 9.9, z + 0.8, 0, 0, -s * 0.576);
  }
};
/** 土台の屋根の上: 換気口、衛星通信の覆い、探照灯、煙突の段と配管 */
const roof: Draw = (k) => {
  for (const [x, z, w, h, d] of [[16.4, 41, 2.6, 1.6, 3.4], [30.6, 41, 2.6, 2.2, 3.4], [16, -10, 2, 1.1, 2], [31, -9, 1.6, 1.5, 1.6], [31.4, 37, 1.4, 1, 2], [15.6, 47, 1.6, 1.4, 5], [31.4, 50, 1.4, 1.8, 5]]) {
    k.box(w, h, d, C.rim, x, TOP + h / 2, z);
    k.box(w + 0.2, 0.16, d + 0.2, C.light, x, TOP + h, z);
    for (let i = 0; i < 4; i++) k.box(w * 0.8, 0.12, 0.12, C.black, x, TOP + h * 0.3 + i * h * 0.16, z - d / 2 - 0.05);
  }
  for (const [x, z, q] of [[17, 38.8, 1.5], [30, 38.8, 1.1], [28.6, -9.4, 0.8]]) { k.cyl(q * 0.5, q * 0.7, 1, C.dark, x, TOP + 0.5, z, 0, 0, 10); k.ball(q, C.bone, x, TOP + 1 + q * 0.7, z); }
  for (const [x, z] of [[14.6, -7], [32.4, 4], [32.4, 24], [14.6, 22]]) { k.cyl(0.4, 0.5, 0.9, C.dark, x, TOP + 0.45, z, 0, 0, 8); k.cyl(0.55, 0.45, 0.9, C.light, x, TOP + 1.3, z, 1.2, 0, 10); }
  for (const z of [48.6, 56.8]) for (let i = 0; i < 4; i++) k.box(10.6 - i * 0.5, 0.26, 0.2, C.rim, 23.4, 30 + i * 1.7, z - 3 + i * 0.68);
  for (const x of [17.2, 29.6]) k.rod([x, 27, 52.8], [x > 20 ? 28 : 18.8, 38, 57], 0.3, C.dark, 7);
  for (const z of [-7, 6.5, 22, 37.6, 53]) { k.box(0.3, 2.3, 1.2, C.pit, 11.5, 21.4, z); k.box(0.36, 0.12, 1.5, C.light, 11.4, 22.7, z); }
  // 花びらの付け根を受ける金具
  for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; for (const o of [-0.24, 0.24]) k.box(0.7, 1.5, 1.5, C.dark, 22 + Math.sin(a + o) * 10.4, 31.9, 14 - Math.cos(a + o) * 10.4, -a); }
};
/** 紋章。m の (x, y) 平面に、上を艦首として描く */
function crest(k: Kit, m: Matrix4) {
  CREST.forEach((p) => {
    plate(k, p.map(([u, v]) => [u * 1.12, -v * 1.08] as P2), 0.12, 0.01, m, C.bone);
    plate(k, p.map(([u, v]) => [u * 0.9, -v * 0.92] as P2), 0.2, 0.01, m, C.blood);
  });
}
/** 土台の前の斜面と、煙突の両側 */
const crests: Draw = (k) => {
  const lie = new Vector3(0, 4.8, 9.1).normalize();
  crest(k, new Matrix4().makeBasis(new Vector3(-1, 0, 0), lie, new Vector3(0, lie.z, -lie.y)).setPosition(22.6, 23.9, -16.2).scale(new Vector3(4.2, 4.2, 1)));
  for (const s of [-1, 1]) crest(k, new Matrix4().makeBasis(new Vector3(0, 0, -s), new Vector3(0, 1, 0), new Vector3(s, 0, 0)).setPosition(23.4 + s * 5.65, 34.4, 60.2).scale(new Vector3(3, 3, 1)));
};
/** 艦首の低い甲板: 波よけ、巻き上げ機、錨 */
const prow: Draw = (k) => {
  for (const s of [-1, 1]) {
    solid(k, [[0.2, -139.4], [6.4, -133.4]].map(([x, z]) => [V(s * x, FORE, z), V(s * x, FORE + 1.6, z + 0.7), V(s * x, FORE + 1.6, z + 1), V(s * x, FORE, z + 1.3)]), C.dark);
    k.cyl(0.7, 0.9, 1.1, C.light, s * 2, FORE + 0.55, -143, 0, 0, 10);
    k.cyl(0.25, 0.25, 0.9, C.dark, s * 4.4, FORE + 0.45, -139.6, 0, 0, 8);
    k.box(0.3, 4.6, 4.2, C.dark, s * 7.35, 12.2, -138.2, s * 0.3);
    k.box(0.5, 3, 0.5, C.black, s * 7.6, 12.5, -138.2, s * 0.3);
    for (const q of [-1, 1]) k.box(0.55, 0.5, 1.7, C.black, s * 7.65 + q * 0.2, 11.2, -138.2 + q * 0.7, s * 0.3, q * 0.5);
    for (const z of [-134, -130.5]) k.box(1.3, 0.14, 1.3, C.rim, s * 6.4, FORE + 0.07, z);
  }
  k.box(1.1, 0.5, 3, C.dark, 0, FORE + 0.25, -145);
};
/** 甲板の上: 噴流をよける偏向板、車、箱 */
const deckGear: Draw = (k) => {
  const r = rng(71);
  for (const { wall: [x, z], turn } of CATAPULT) k.at(x, DECK, z, turn, () => {
    for (const u of [-3.1, 0, 3.1]) {
      k.box(2.96, 0.24, 3.5, C.rim, u, 1.35, 0.9, 0, -0.86);
      k.box(2.96, 0.26, 0.5, u ? C.bone : C.blood, u, 2.45, 1.86, 0, -0.86);
      k.rod([u, 0, 2.5], [u, 1.5, 1.2], 0.14, C.dark, 6);
    }
  });
  for (const [x, z, ry] of [[9.6, -34, 0.3], [-25, -28, 1.2], [6, 74, -0.4], [-24, 96, 0.2]]) k.at(x, DECK, z, ry, () => {
    k.box(1.8, 0.7, 3.4, C.brass, 0, 0.8, 0);
    k.box(1.6, 0.6, 1.1, C.dark, 0, 1.4, 0.8);
    for (const sx of [-1, 1]) for (const wz of [-1.1, 1.1]) k.cyl(0.42, 0.42, 0.34, C.black, sx * 0.86, 0.42, wz, 0, Math.PI / 2, 8);
  });
  for (let i = 0; i < 14; i++) k.box(1.2 + r(), 1 + r() * 0.9, 1.4 + r() * 1.6, r() < 0.3 ? C.blood : C.rim, 28.5 + r() * 2.6, DECK + 0.7, -31 + (i % 7) * 1.7 - (i > 6 ? 0.9 : 0), r());
  for (const [x, z] of [[-34.6, 22.4], [-34.6, -14]] as P2[]) { k.box(1.4, 2.4, 1.4, C.rim, x, DECK + 1.2, z); k.box(1.1, 0.5, 0.1, C.black, x + 0.72, DECK + 1.8, z, Math.PI / 2); }
};
/** 牙の背に並ぶ、斜めの段 */
const spines: Draw = (k) => {
  for (const s of [-1, 1]) for (let i = 0; i < 5; i++) {
    const z = -106 - i * 5, u = clamp((-101 - z) / 30, 0, 1);
    k.box(lerp(4.4, 2.6, u), 0.5, 2.9, C.rim, s * lerp(30.4, 27, u), lerp(21.5, 20.4, u), z);
  }
};
/** 2段目の窓の帯と、舷側に散らばる小さな窓 */
const windows: Draw = (k) => {
  const r = rng(5);
  for (let i = 0; i < 7; i++) k.box(1.1, 0.7, 0.14, C.pit, 17.6 + i * 1.46, 27.8, -8.04);
  for (let i = 0; i < 22; i++) for (const x of [13.54, 30.46]) k.box(0.14, 0.7, 1.1, C.pit, x, 27.8, -3.6 + i * 1.62);
  for (const [s, z0, z1] of GALLERIES) for (let z = z0 + 4.9; z < z1 - 1; z += 5.8) k.box(0.2, 0.5, 0.5, C.pit, s * (hullHalf(z, 13.6) + 0.06), 13.6, z + 1.4);
  for (const s of [-1, 1]) for (let z = -56; z < 120; z += 4) if (r() < 0.8) k.box(0.2, 0.42, 0.42, C.pit, s * (hullHalf(z, 6.6) + 0.06), 6.6, z);
};

/** 中くらいの部品。1km 余りまで描く */
export function layDetails(y: Yard) {
  const all = (...d: Draw[]): Draw => (k) => d.forEach((f) => f(k));
  y.lay({ finish: ARMOR }, spines);
  y.lay({ finish: PLAIN }, all(galleries, slabGear, roof, crests, prow, deckGear, park(drone)));
  y.lay({ finish: GLASS }, windows);
  y.lay({ finish: VENT }, park(droneEye));
}

/* ---------- 近くでしか見えないもの ---------- */
/** 手すり。遠くでは画素より細く、ちらつくだけなので描かない */
function rail(k: Kit, p: P2[], y: (x: number, z: number) => number, close = false) {
  for (let i = 0; i < p.length - (close ? 0 : 1); i++) {
    const a = p[i], b = p[(i + 1) % p.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(L / 2.6)), ry = Math.atan2(b[0] - a[0], b[1] - a[1]);
    for (let j = 0; j < n; j++) { const x = lerp(a[0], b[0], j / n), z = lerp(a[1], b[1], j / n); k.box(0.07, 1.1, 0.07, C.light, x, y(x, z) + 0.55, z); }
    const ya = y(...a), yb = y(...b), tilt = -Math.atan2(yb - ya, L);
    for (const h of [0.55, 1.08]) k.box(0.05, 0.05, Math.hypot(L, yb - ya), C.light, (a[0] + b[0]) / 2, (ya + yb) / 2 + h, (a[1] + b[1]) / 2, ry, tilt);
  }
}
const inset = (p: P2[], k: number) => p.map(([x, z]) => [lerp(23.4, x, k), lerp(22, z, k * 0.35 + 0.65)] as P2);

export function layTrim(y: Yard) {
  y.lay({ finish: PLAIN }, (k) => {
    rail(k, inset(ROOF, 1.02), () => TOP, true);
    rail(k, [[17.8, -4.2], [26.2, -4.2]], () => 31.4);
    rail(k, [[28.3, 24.6], [28.3, 30.2], [26.2, 32.8], [17.8, 32.8], [15.7, 30.2], [15.7, 24.6]], () => 31.4);
    // 甲板の縁のうち、装甲板のない所(OUTLINE の番号)
    for (const [from, to] of [[3, 8], [9, 14], [16, 19], [21, 24], [29, 32]]) rail(k, OUTLINE.slice(from, to + 1).map(([x, z]) => [x * 0.985, z * 0.997] as P2), deckY);
    // 艦首の低い甲板
    for (const s of [-1, 1]) rail(k, [[s * 0.6, -151], [s * 5.4, -140.6], [s * 9.8, -127.4]], () => FORE);
    // 通路の手すりと、壁のはしご
    for (const [s, z0, z1] of GALLERIES) rail(k, [[s * 31.6, z0 + 1], [s * 31.6, z1 - 1]], () => 13.6);
    for (const z of [7.2, 53.6]) for (let i = 0; i < 9; i++) k.box(0.12, 0.08, 0.7, C.light, 11.5 + i * 0.27, 21.9 + i * 0.6, z);
    for (const [x, z, h] of [[15, 36, 11], [32.4, 34, 9], [32.6, 58, 13], [14.6, 57, 9], [18, -9.6, 7]]) k.rod([x, TOP, z], [x + 0.6, TOP + h, z + 1.6], 0.07, C.dark, 5);
    // 煙突から塔へ渡した空中線
    for (const x of [19.4, 27.4]) k.rod([x, 43.4, 60], [x > 22 ? 24.5 : 19.5, 31.6, 25.4], 0.05, C.black, 4);
    // 通路の床
    for (const [s, z0, z1] of GALLERIES) k.box(3.4, 0.16, z1 - z0 - 2, C.dark, s * 30.4, 13.5, (z0 + z1) / 2);
    // すその壁の、びょうの列
    for (const [a, b] of KEEP.map((p, i) => [p, KEEP[(i + 1) % KEEP.length]])) {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (let d = 1; d < L; d += 1.9) k.box(0.22, 0.22, 0.22, C.rim, lerp(a[0], b[0], d / L), 21.2, lerp(a[1], b[1], d / L), Math.atan2(b[0] - a[0], b[1] - a[1]));
    }
  });
}
