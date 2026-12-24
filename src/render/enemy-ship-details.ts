import { Matrix4, Vector3 } from 'three';
import { clamp, lerp, rng } from '../sim/noise';
import type { Kit, P2 } from './carrier-kit';
import { V } from './geo';
import { CREST } from './enemy-ship-deck';
import { DECK, FORE, GALLERIES, hullHalf } from './enemy-ship-hull';
import { ARMOR, C, GLASS, plate, PLAIN, solid, VENT, type Yard } from './enemy-ship-kit';

/** 敵艦の細かい部品。遠くでは見えないので、まとめて描かずに済ませる */

/** 甲板に並ぶ無人機。黒い三角の翼に、赤い目 */
const DRONES: [number, number, number][] = [[26.4, -66, 0.5], [26.4, -52, 0.5], [26.2, -38, 0.5], [-26, 29, -0.4], [-26, 43, -0.4], [21, 106, 0.9], [19, 120, 0.9], [16, 134, 0.9]];

function drone(k: Kit, eye: Kit, x: number, z: number, ry: number) {
  const body = () => {
    const ring = (q: number, w: number, h: number, y: number) => [[-w, y], [-w * 0.45, y + h], [w * 0.45, y + h], [w, y], [0, y - h * 0.5]].map(([u, v]) => V(u, v, q));
    solid(k, [ring(-6.2, 0.06, 0.05, 1.5), ring(-3.6, 0.7, 0.55, 1.6), ring(0.5, 1.25, 0.95, 1.6), ring(4.6, 1.05, 0.6, 1.7)], C.black);
    for (const s of [-1, 1]) {
      solid(k, [[0, 0], [1, 0]].map(([u]) => (u ? [V(s * 6.4, 1.75, 4.6), V(s * 6.4, 1.8, 5.5), V(s * 6.4, 1.7, 5.5)] : [V(s * 0.8, 1.6, -2.8), V(s * 0.8, 1.95, 4.4), V(s * 0.8, 1.45, 4.4)])), C.pit);
      solid(k, [[V(s * 2.2, 1.8, 2.8), V(s * 2.4, 1.8, 5), V(s * 2.6, 1.8, 4.4)], [V(s * 3.1, 3.9, 4.8), V(s * 3.1, 3.9, 5.6), V(s * 3.2, 3.9, 5.4)]], C.blood);
      k.cyl(0.36, 0.36, 0.3, C.black, s * 1.6, 0.36, 1.8, 0, Math.PI / 2, 8);
      k.rod([s * 1.1, 1.5, 1.6], [s * 1.6, 0.4, 1.8], 0.1, C.light, 5);
    }
    k.cyl(0.3, 0.3, 0.24, C.black, 0, 0.3, -3.2, 0, Math.PI / 2, 8);
    k.rod([0, 1.4, -3], [0, 0.3, -3.2], 0.09, C.light, 5);
  };
  k.at(x, DECK, z, ry, body);
  eye.at(x, DECK, z, ry, () => { eye.box(0.5, 0.12, 0.1, C.ember, 0, 1.72, -4.4); eye.cyl(0.42, 0.42, 0.1, C.furnace, 0, 1.75, 4.7, Math.PI / 2, 0, 8); });
}

/** 紋章。m の (x, y) 平面に、上を艦首として描く */
function crest(k: Kit, m: Matrix4) {
  CREST.forEach((p) => {
    plate(k, p.map(([u, v]) => [u * 1.12, -v * 1.08] as P2), 0.12, 0.01, m, C.bone);
    plate(k, p.map(([u, v]) => [u * 0.9, -v * 0.92] as P2), 0.2, 0.01, m, C.blood);
  });
}

export function layDetails(y: Yard) {
  const r = rng(71), plain: ((k: Kit) => void)[] = [], glass: ((k: Kit) => void)[] = [], hot: ((k: Kit) => void)[] = [];

  // 奥まった通路: 肋骨、配管、扉、舷窓
  plain.push((k) => {
    for (const [s, z0, z1] of GALLERIES) {
      for (let z = z0 + 2; z < z1; z += 5.8) {
        const w = hullHalf(z, 9), w1 = hullHalf(z, 16);
        solid(k, [z - 0.35, z + 0.35].map((q) => [V(s * (w - 1), 8.6, q), V(s * (w + 0.8), 8.6, q), V(s * 32.3, 15.4, q), V(s * 32.3, 16.9, q), V(s * (w1 - 1), 16.9, q)]), C.steel);
        k.box(0.4, 2.1, 1.1, C.dark, s * (hullHalf(z + 2.9, 11) + 0.1), 11, z + 2.9);
      }
      for (const [yy, d, c] of [[10.2, 0.4, C.dark], [14.9, 0.5, C.light], [15.6, 0.5, C.rim]] as [number, number, number][]) k.rod([s * (hullHalf(z0, yy) + d), yy, z0], [s * (hullHalf(z1, yy) + d), yy, z1], 0.17, c, 6);
    }
  });

  // 土台の屋根の上: 換気口、箱、衛星通信の覆い、探照灯
  plain.push((k) => {
    const top = 27.1;
    for (const [x, z, w, h, d] of [[16.4, 41, 2.6, 1.6, 3.4], [30.6, 41, 2.6, 2.2, 3.4], [16, -10, 2, 1.1, 2], [31, -9, 1.6, 1.5, 1.6], [31.4, 37, 1.4, 1, 2], [15.6, 47, 1.6, 1.4, 5], [31.4, 50, 1.4, 1.8, 5]]) {
      k.box(w, h, d, C.rim, x, top + h / 2, z);
      k.box(w + 0.2, 0.16, d + 0.2, C.light, x, top + h, z);
      for (let i = 0; i < 4; i++) k.box(w * 0.8, 0.12, 0.12, C.black, x, top + h * 0.3 + i * h * 0.16, z - d / 2 - 0.05);
    }
    for (const [x, z, q] of [[17, 38.8, 1.5], [30, 38.8, 1.1], [28.6, -9.4, 0.8]]) { k.cyl(q * 0.5, q * 0.7, 1, C.dark, x, top + 0.5, z, 0, 0, 10); k.ball(q, C.bone, x, top + 1 + q * 0.7, z); }
    for (const [x, z, h] of [[15, 36, 11], [32.4, 34, 9], [32.6, 58, 13], [14.6, 57, 9], [18, -9.6, 7]]) k.rod([x, top, z], [x + 0.6, top + h, z + 1.6], 0.07, C.dark, 5);
    for (const [x, z] of [[14.6, -7], [32.4, 4], [32.4, 24], [14.6, 22]]) { k.cyl(0.4, 0.5, 0.9, C.dark, x, top + 0.45, z, 0, 0, 8); k.cyl(0.55, 0.45, 0.9, C.light, x, top + 1.3, z, 1.2, 0, 10); }
    // 煙突の段と配管
    for (const z of [48.6, 56.8]) for (let i = 0; i < 4; i++) k.box(10.6 - i * 0.5, 0.26, 0.2, C.rim, 23.4, 30 + i * 1.7, z - 3 + i * 0.68);
    for (const x of [17.2, 29.6]) k.rod([x, 27, 52.8], [x > 20 ? 28 : 18.8, 38, 57], 0.3, C.dark, 7);
    // 甲板側の扉とはしご
    for (const z of [-7, 6.5, 22, 37.6, 53]) { k.box(0.3, 2.3, 1.2, C.pit, 11.5, 21.4, z); k.box(0.36, 0.12, 1.5, C.light, 11.4, 22.7, z); }
    for (const z of [7.2, 53.6]) for (let i = 0; i < 9; i++) k.box(0.12, 0.08, 0.7, C.light, 11.5 + i * 0.27, 21.9 + i * 0.6, z);
  });
  glass.push((k) => {
    // 2段目の窓の帯と、壁に散らばる小さな窓
    for (let i = 0; i < 7; i++) k.box(1.1, 0.7, 0.14, C.pit, 17.6 + i * 1.46, 27.8, -8.04);
    for (let i = 0; i < 22; i++) for (const x of [13.54, 30.46]) k.box(0.14, 0.7, 1.1, C.pit, x, 27.8, -3.6 + i * 1.62);
    for (const [s, z0, z1] of GALLERIES) for (let z = z0 + 4.9; z < z1 - 1; z += 5.8) k.box(0.2, 0.5, 0.5, C.pit, s * (hullHalf(z, 13.6) + 0.06), 13.6, z + 1.4);
    for (const s of [-1, 1]) for (let z = -56; z < 120; z += 4) if (r() < 0.8) k.box(0.2, 0.42, 0.42, C.pit, s * (hullHalf(z, 6.6) + 0.06), 6.6, z);
  });

  // 艦首の低い甲板: 波よけ、巻き上げ機、錨
  plain.push((k) => {
    for (const s of [-1, 1]) {
      solid(k, [[0.2, -139.4], [6.4, -133.4]].map(([x, z]) => [V(s * x, FORE, z), V(s * x, FORE + 1.6, z + 0.7), V(s * x, FORE + 1.6, z + 1), V(s * x, FORE, z + 1.3)]), C.dark);
      k.cyl(0.7, 0.9, 1.1, C.light, s * 2, FORE + 0.55, -143, 0, 0, 10);
      k.cyl(0.25, 0.25, 0.9, C.dark, s * 4.4, FORE + 0.45, -139.6, 0, 0, 8);
      k.box(0.5, 3.2, 0.6, C.black, s * 7.4, 12.2, -138.2, s * 0.42); k.box(0.6, 0.6, 2.8, C.black, s * 7.5, 10.8, -138.2, s * 0.42);
      for (const z of [-134, -130.5]) k.box(1.3, 0.14, 1.3, C.rim, s * 6.4, FORE + 0.07, z);
    }
    k.box(1.1, 0.5, 3, C.dark, 0, FORE + 0.25, -145);
  });

  // 甲板の車と箱、昇降口のまわり
  plain.push((k) => {
    for (const [x, z, ry] of [[9, -34, 0.3], [-24, -28, 1.2], [6, 74, -0.4], [-24, 96, 0.2]]) k.at(x, DECK, z, ry, () => {
      k.box(1.8, 0.7, 3.4, C.brass, 0, 0.8, 0); k.box(1.6, 0.6, 1.1, C.dark, 0, 1.4, 0.8);
      for (const sx of [-1, 1]) for (const wz of [-1.1, 1.1]) k.cyl(0.42, 0.42, 0.34, C.black, sx * 0.86, 0.42, wz, 0, Math.PI / 2, 8);
    });
    for (let i = 0; i < 14; i++) k.box(1.2 + r(), 1 + r() * 0.9, 1.4 + r() * 1.6, r() < 0.3 ? C.blood : C.rim, 28.5 + r() * 2.6, DECK + 0.7, -31 + (i % 7) * 1.7 - (i > 6 ? 0.9 : 0), r());
    for (const [x, z] of [[-34.6, 22.4], [-34.6, -14]] as P2[]) { k.box(1.4, 2.4, 1.4, C.rim, x, DECK + 1.2, z); k.box(1.1, 0.5, 0.1, C.black, x + 0.72, DECK + 1.8, z, Math.PI / 2); }
  });
  // 紋章: 土台の前の斜面と、煙突の両側
  plain.push((k) => {
    const lie = new Vector3(0, 4.8, 9.1).normalize();
    crest(k, new Matrix4().makeBasis(new Vector3(-1, 0, 0), lie, new Vector3(0, lie.z, -lie.y)).setPosition(22.6, 23.9, -16.2).scale(new Vector3(4.2, 4.2, 1)));
    for (const s of [-1, 1]) crest(k, new Matrix4().makeBasis(new Vector3(0, 0, -s), new Vector3(0, 1, 0), new Vector3(s, 0, 0)).setPosition(23.4 + s * 5.65, 34.4, 60.2).scale(new Vector3(3, 3, 1)));
  });
  y.lay({ finish: PLAIN }, (k) => plain.forEach((f) => f(k)));
  // 牙の背に並ぶ、斜めの段
  y.lay({ finish: ARMOR }, (k) => {
    for (const s of [-1, 1]) for (let i = 0; i < 5; i++) {
      const z = -106 - i * 5, u = clamp((-101 - z) / 30, 0, 1);
      k.box(lerp(4.4, 2.6, u), 0.5, 2.9, C.rim, s * lerp(30.4, 27, u), lerp(21.5, 20.4, u), z);
    }
  });
  y.lay({ finish: GLASS }, (k) => glass.forEach((f) => f(k)));
  y.lay({ finish: PLAIN }, (k) => { hot.push((e) => DRONES.forEach((d) => drone(k, e, ...d))); y.lay({ finish: VENT }, (e) => hot.forEach((f) => f(e))); });
}
