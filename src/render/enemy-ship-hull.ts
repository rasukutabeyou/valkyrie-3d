import { BufferGeometry, Float32BufferAttribute, type Vector3 } from 'three';
import { clamp, lerp, smoothstep } from '../sim/noise';
import type { Kit, P2 } from './carrier-kit';
import { V } from './geo';
import { BLINK, C, lid, mirrored, solid, VENT, wall, type Yard } from './enemy-ship-kit';

/** 敵艦の船体、飛行甲板、舷側の装甲。艦首は三つ又で、中央の衝角と、左右の牙のあいだから艦載機を出す */

export const DECK = 20;
/** 発射機を載せる、一段低い艦首の甲板 */
export const FORE = 17;
/** 甲板の縁の壁の下端 */
const RIM = 16.8;
const RAMP = -99, TIP = -126;

/** 甲板の高さ。艦首の左右は、発艦のためにせり上がる */
export const deckY = (_x: number, z: number) => DECK + 3.4 * Math.pow(clamp((RAMP - z) / (RAMP - TIP), 0, 1), 1.6);

/** 甲板の輪郭 (x, z)。右舷の艦首から時計回り */
export const OUTLINE: P2[] = [
  [12, TIP], [25, TIP], [27, RAMP], [34.5, -99], [37, -95], [37, -85], [32.5, -78], [32.5, -36], [36, -29], [36, 62], [32.5, 68], [32.5, 79], [37, 83], [37, 95],
  [32, 101], [32, 131], [25, 147], [25, 156],
  [-27, 156], [-27, 147], [-32, 133], [-32, 84], [-36.8, 77], [-36.8, 63], [-32.5, 57], [-32.5, 21], [-37, 19], [-37, -11], [-32.5, -13], [-32.5, -58],
  [-35.8, -64], [-35.8, -80], [-31, -86], [-27, RAMP], [-25, TIP], [-12, TIP], [-9, -110], [9, -110],
];
/** 平らな甲板。せり上がる部分は RAMPS で描く */
const FLAT: P2[] = [[9, RAMP], ...OUTLINE.slice(2, -4), [-27, RAMP], [-9, RAMP], [-9, -110], [9, -110]];

/** 艦載機を出す2本の道。甲板の絵と、灯りの列をそろえる。[手前, 先] */
export const LANES: [P2, P2][] = [[[2, 60], [18, TIP]], [[-10, 60], [-18.5, TIP]]];

/* ---------- 船体 ---------- */
const LEVELS = [-10, -2, 3, 9, FORE];
/** 艦首から艦尾へ [各段の z, 各段の半幅]。艦首は水面の近くが前へ出た衝角 */
const STATIONS: [number[], number[]][] = [
  [[-149, -158, -159, -155.5, -152], [0.3, 0.6, 0.7, 0.5, 0.5]],
  [[-138, -144, -146, -143, -141], [3.4, 5.2, 5.9, 5.6, 5.6]],
  [[-126, -127, -127, -127, -127], [7, 9.6, 10.6, 10.6, 10.2]],
  [[-108, -108, -108, -108, -108], [10, 14, 15.6, 16.6, 17]],
  [[-90, -90, -90, -90, -90], [13, 19, 21.5, 25, 27.5]],
  [[-60, -60, -60, -60, -60], [15, 21.5, 24, 27, 28.5]],
  [[62, 62, 62, 62, 62], [15, 21.5, 24, 27, 28.5]],
  [[112, 112, 112, 112, 112], [13.5, 20, 22.5, 25.5, 28]],
  [[138, 138, 138, 138, 138], [11, 17.5, 20, 23, 25]],
  [[148, 152, 154, 155, 155.6], [8.5, 15, 17.5, 20, 22]],
];
/** 高さ y、前後 z での、船体の半幅 */
export function hullHalf(z: number, y: number) {
  let j = 0;
  while (j < LEVELS.length - 2 && y > LEVELS[j + 1]) j++;
  const u = clamp((y - LEVELS[j]) / (LEVELS[j + 1] - LEVELS[j]), 0, 1);
  const at = (s: [number[], number[]], k: 0 | 1) => lerp(s[k][j], s[k][j + 1], u);
  let i = 0;
  while (i < STATIONS.length - 2 && z > at(STATIONS[i + 1], 0)) i++;
  const a = STATIONS[i], b = STATIONS[i + 1];
  return lerp(at(a, 1), at(b, 1), clamp((z - at(a, 0)) / (at(b, 0) - at(a, 0)), 0, 1));
}

function hullBody(k: Kit) {
  const n = LEVELS.length;
  const rings = STATIONS.map(([z, w]) => [...Array.from({ length: n * 2 }, (_, i) => {
    const j = i < n ? i : n * 2 - 1 - i;
    return V(i < n ? w[j] : -w[j], LEVELS[j], z[j]);
  })]);
  // j: 0 船底に近い面 1 水線 2 腹 3 肩 4 上面 … 左右対称
  solid(k, rings, C.steel, (_, j) => (j === 4 ? C.dark : j === 3 || j === 5 ? C.dark : undefined));
}

/** 甲板の縁の壁と裏面 */
function deckRim(k: Kit) {
  const fine: P2[] = [];
  OUTLINE.forEach((a, i) => {
    const b = OUTLINE[(i + 1) % OUTLINE.length], long = Math.min(a[1], b[1]) < RAMP - 1 && Math.abs(a[1] - b[1]) > 8 ? 5 : 1;
    for (let q = 0; q < long; q++) fine.push([lerp(a[0], b[0], q / long), lerp(a[1], b[1], q / long)]);
  });
  wall(k, fine, RIM, deckY, C.light);
  lid(k, OUTLINE, RIM, false, C.dark);
}

/** 甲板の上面。tileL: 絵が覆う長さ(m) */
export function deckGeometry(tileW: number, tileL: number) {
  const g = new BufferGeometry(), pos: number[] = [];
  const quiet = { tris: (p: number[]) => pos.push(...p) } as unknown as Kit;
  lid(quiet, FLAT, DECK, true, 0);
  const zs = Array.from({ length: 8 }, (_, i) => lerp(RAMP, TIP, i / 7));
  const inner = (z: number) => (z > -110 ? 9 : lerp(9, 12, (z + 110) / (TIP + 110))), outer = (z: number) => lerp(27, 25, (z - RAMP) / (TIP - RAMP));
  for (const s of [1, -1]) for (let i = 0; i < 7; i++) {
    const [z0, z1] = [zs[i], zs[i + 1]], y0 = deckY(0, z0), y1 = deckY(0, z1);
    const a = [s * inner(z0), y0, z0], b = [s * outer(z0), y0, z0], c = [s * outer(z1), y1, z1], d = [s * inner(z1), y1, z1];
    pos.push(...(s > 0 ? [...a, ...b, ...c, ...a, ...c, ...d] : [...a, ...c, ...b, ...a, ...d, ...c]));
  }
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  g.setAttribute('uv', new Float32BufferAttribute(Array.from({ length: pos.length / 3 }, (_, i) => [pos[i * 3] / tileW + 0.5, 0.5 - pos[i * 3 + 2] / tileL]).flat(), 2));
  return g;
}

/** 左右の牙。甲板の横から前へ突き出す */
function tusk(k: Kit, s: number) {
  const ring = (z: number, x0: number, x1: number, y0: number, y1: number) => {
    const m = lerp(x0, x1, 0.42), h = y1 - y0;
    return [[x0, y0 + h * 0.2], [x0, y1 - h * 0.07], [m, y1], [x1 - (x1 - x0) * 0.16, y1 - h * 0.13], [x1, y0 + h * 0.55], [lerp(x0, x1, 0.5), y0]].map(([x, y]) => V(s * x, y, z));
  };
  solid(k, [ring(-94, 26, 37.6, 6.2, 19), ring(-101, 25.4, 37.4, 7, 21.4), ring(-114, 25, 34.8, 8.4, 21.6), ring(-131, 24.4, 30.6, 10.4, 20.4), ring(-150, 24.3, 24.9, 14.4, 15.6)], C.steel, (i, j) => (j === 1 || j === 2 ? C.light : j === 4 || j === 5 ? C.dark : i === 3 ? C.steel : undefined));
  // 先端の赤い塗り
  solid(k, [ring(-140.5, 24.2, 28.2, 12.1, 18.4), ring(-150.6, 24.2, 24.95, 14.3, 15.7)], C.blood);
}

/** 砲台を載せる張り出し。甲板の縁から、船体へ向かって斜めにすぼまる */
function sponson(k: Kit, s: number, z0: number, z1: number, x1: number) {
  const zc = (z0 + z1) / 2, h = (z1 - z0) / 2;
  const f = (p: P2[]) => (s < 0 ? mirrored(p) : p);
  k.prism(f([[23, zc - h * 0.3], [27.4, zc - h * 0.26], [28.4, zc], [27.4, zc + h * 0.26], [23, zc + h * 0.3]]), 5.4, RIM, C.dark, f([[24, zc - h * 1.05], [x1 - 2.4, zc - h * 1.05], [x1, zc - h * 0.55], [x1, zc + h * 0.55], [24, zc + h * 1.05]]));
  // 正面と側面に張った厚い板
  k.prism(f([[x1 - 1.2, zc - h * 0.52], [x1 + 0.7, zc - h * 0.52], [x1 + 0.7, zc + h * 0.52], [x1 - 1.2, zc + h * 0.52]]), 11, 19.2, C.steel, f([[x1 - 1.6, zc - h * 0.62], [x1 + 0.5, zc - h * 0.62], [x1 + 0.5, zc + h * 0.62], [x1 - 1.6, zc + h * 0.62]]));
}

/** 舷側の分厚い装甲板の断面。あいだに隙間を空けて並べる */
const SLAB: P2[] = [[30.5, 20.8], [35.3, 20.8], [37.4, 18.6], [37.8, 12.4], [34.4, 7.2], [28, 5.4]];
function slab(k: Kit, s: number, z0: number, z1: number) {
  // 上ほど前へ出した斜めの切り口で、勢いを付ける
  const ring = (z: number, f: number) => SLAB.map(([x, y]) => V(s * (33 + (x - 33) * f), 13 + (y - 13) * f, z + (13 - y) * 0.26));
  solid(k, [ring(z0, 0.9), ring(z0 + 0.9, 1), ring(z1 - 0.9, 1), ring(z1, 0.9)], C.steel, (i, j) => (i !== 1 ? C.rim : j === 0 ? C.light : j >= 3 ? C.dark : undefined));
  // 灯りの帯を通す溝
  k.box(0.3, 1.5, z1 - z0 - 2.4, C.pit, s * 37.72, 14.4, (z0 + z1) / 2);
}
/** [舷, 艦首側の端, 艦尾側の端] */
export const SLABS: [number, number, number][] = [
  [1, -29, -7.6], [1, -6.4, 15], [1, 16.2, 37.6], [1, 38.8, 60.6],
  [-1, -55, -35.4], [-1, -34.2, -14.6], [-1, 23.2, 39.4], [-1, 40.6, 56],
  [1, 104, 127], [-1, 89, 108], [-1, 109.2, 129],
];
/** 壁が奥まって見える通路 [舷, z0, z1] */
export const GALLERIES: [number, number, number][] = [[1, -77, -36], [1, 67, 80], [-1, 79.5, 88], [-1, -93, -83]];
/** 左舷の、艦載機を上げ下げする昇降口 */
export const LIFT = { side: -1, z0: -10, z1: 18 };

/** 砲台の張り出しの位置 [舷, z0, z1, 外側の端] */
const SPONSONS: [number, number, number, number][] = [[1, -99, -82, 37], [-1, -82, -62, 35.8], [1, 81, 97, 37], [-1, 61, 79, 36.8]];

/** 発艦路の下の開口。衝角と牙のあいだに、暗い口が開く */
function mouth(k: Kit, s: number) {
  const f = (p: P2[]) => (s < 0 ? mirrored(p) : p);
  k.prism(f([[9.6, -119], [25.4, -121], [27, -98], [15, -98]]), 7, 9.4, C.dark, f([[9.6, -124], [25.4, -125], [27, -98], [15, -98]]));
  k.prism(f([[10, -113], [26, -113], [26, -98], [15, -98]]), 9.4, RIM, C.pit);
  for (const x of [13.2, 17.6, 22]) k.box(0.9, 7.6, 9, C.dark, s * x, 13, -118.4);
  // 甲板の先端を受ける、斜めの厚い縁
  solid(k, [11.6, 25.2].map((x) => [[-122, 15.6], [-125.6, 16.9], [-126.9, 19.6], [-126.4, 23.2], [-124.6, 23.2], [-122, 18]].map(([z, y]) => V(s * x, y, z))), C.steel, (i, j) => (i === 0 && j === 1 ? C.blood : undefined));
  solid(k, [9.9, 25.2].map((x) => [[-123.4, 7.4], [-125.6, 8.6], [-125.4, 10.2], [-122.6, 10.4]].map(([z, y]) => V(s * x, y, z))), C.steel);
}

/** 左舷の昇降口。船体の奥に、格納庫の灯りが見える */
function bay(k: Kit) {
  const { side: s, z0, z1 } = LIFT;
  for (const z of [z0 - 1, z1 + 1]) solid(k, [z - 0.8, z + 0.8].map((q) => [V(s * 26, 6.4, q), V(s * 30.5, 7.6, q), V(s * 36.6, 14.8, q), V(s * 36.6, RIM + 0.2, q), V(s * 27, RIM + 0.2, q)]), C.steel, (i) => (i < 0 || i > 0 ? C.dark : undefined));
  k.box(5.4, 0.9, z1 - z0, C.steel, s * 29.4, 7.2, (z0 + z1) / 2);
  for (let i = 1; i < 5; i++) k.box(1, 9, 0.8, C.dark, s * 29.1, 12, lerp(z0, z1, i / 5));
  k.box(1.1, 0.7, z1 - z0, C.dark, s * 29, 13.6, (z0 + z1) / 2);
}

function stern(k: Kit) {
  for (const s of [1, -1]) {
    const ring = (z: number, x0: number, x1: number, y0: number, y1: number) => [[x0, y0], [x0, y1 - 0.8], [x0 + 1.2, y1], [x1 - 1.6, y1 - 1.6], [x1, (y0 + y1) / 2], [x1 - 2.4, y0]].map(([x, y]) => V(s * x, y, z));
    // 艦尾の左右に立つ、短い角
    solid(k, [ring(128, 25.6, 33.4, 9, 20.9), ring(142, 24.8, 32.6, 9.4, 23.4), ring(155, 24.2, 29.6, 11.6, 26.2), ring(169, 24.9, 25.5, 23.4, 26.4)], C.steel, (_, j) => (j === 1 || j === 2 ? C.light : j === 4 ? C.dark : undefined));
  }
  // 噴気口の枠と羽板
  k.box(43, 1.3, 2.2, C.steel, -1, 15.8, 155.8);
  k.box(38, 1.3, 2.4, C.dark, -1, 5.2, 154.6);
  for (const x of [-17.4, -6.4, 4.4, 15.4]) k.box(1.7, 10.4, 2.2, C.steel, x, 10.5, 155.4);
  for (const y of [7.2, 9, 10.8, 12.6, 14.2]) k.box(32, 0.55, 1.1, C.pit, -1, y, 155.7, 0, 0.5);
}

/* ---------- 上部構造 ---------- */
/** 塔を載せる土台の、すその輪郭 */
export const KEEP: P2[] = [[13.5, -21], [30, -22], [35.4, -15], [35.4, 60], [31, 66], [17, 66], [11.6, 59], [11.6, -14]];
export const ROOF: P2[] = [[15.2, -11.5], [29.6, -11.5], [33.2, -8.5], [33.2, 57.5], [30, 61.5], [18, 61.5], [13.8, 56.5], [13.8, -8.5]];
const grow = (p: P2[], k: number) => p.map(([x, z]) => [lerp(23.4, x, 1 + k), lerp(22, z, 1 + k * 0.3)] as P2);

function tiers(k: Kit) {
  // 1段目: 傾いた装甲の壁
  k.prism(KEEP, DECK - 0.4, 21.6, C.dark);
  k.prism(grow(KEEP, -0.03), 21.6, 26.4, C.steel, ROOF);
  k.prism(grow(ROOF, 0.05), 26.4, 27.1, C.light);
  // 塔の前後を固める2段目。前の面は、窓を並べるために立てる
  k.prism([[16.4, -8], [27.6, -8], [30.4, -5], [30.4, 33], [27.6, 36.6], [16.4, 36.6], [13.6, 33], [13.6, -5]], 27.1, 28.4, C.dark);
  k.prism([[16.8, -7.2], [27.2, -7.2], [29.8, -4.6], [29.8, 32.4], [27.2, 35.8], [16.8, 35.8], [14.2, 32.4], [14.2, -4.6]], 28.4, 31.4, C.steel, [[17.6, -4.6], [26.4, -4.6], [28.6, -2.4], [28.6, 30.4], [26.4, 33.2], [17.6, 33.2], [15.4, 30.4], [15.4, -2.4]]);
  // 斜面に張った厚い板
  for (const s of [-1, 1]) for (const z of [-1, 14.5, 30, 45.5]) {
    const x0 = s < 0 ? 11.6 : 35.4, x1 = s < 0 ? 13.4 : 33.6;
    solid(k, [z - 6.4, z + 6.4].map((q) => [V(x0, 21.7, q), V(x1, 26.1, q), V(x1 + s * 0.9, 26.3, q), V(x0 + s * 0.9, 21.5, q)]), C.steel, (i) => (i < 0 || i > 0 ? C.rim : undefined));
  }
  // 煙突。後ろへ傾いた2本
  for (const [z, h] of STACKS) {
    const ring = (y: number, w: number, d: number, dz: number) => [[-w, -d * 0.6], [-w * 0.6, -d], [w * 0.6, -d], [w, -d * 0.6], [w, d * 0.6], [w * 0.6, d], [-w * 0.6, d], [-w, d * 0.6]].map(([x, q]) => V(23.4 + x, y, z + dz + q));
    solid(k, [ring(26.6, 6.6, 3.9, 0), ring(29, 6.2, 3.7, 0.7), ring(h - 4, 5, 3.3, 4)], C.steel, (i) => (i === 0 ? C.dark : undefined));
    solid(k, [ring(h - 4, 5.4, 3.7, 4), ring(h - 3.4, 5.4, 3.7, 4.2), ring(h, 4.9, 3.4, 5.4)], C.black);
  }
}
/** [前後の位置, 高さ] */
const STACKS: P2[] = [[48.6, 40.5], [56.8, 43.5]];

/** 船の本体(動かない部分)を置く */
export function layHull(y: Yard) {
  y.lay({}, (k) => {
    hullBody(k);
    deckRim(k);
    for (const s of [1, -1]) { tusk(k, s); mouth(k, s); }
    for (const p of SPONSONS) sponson(k, ...p);
    for (const [s, z0, z1] of SLABS) slab(k, s, z0, z1);
    bay(k);
    stern(k);
    tiers(k);
  });
  y.lay({ finish: VENT }, (k) => {
    for (const s of [1, -1]) for (const x of [15.4, 19.8, 24]) k.box(3.4, 6, 0.4, C.furnace, s * x, 13.2, -113.2);
    k.box(32, 9.4, 0.5, C.furnace, -1, 10.6, 155.1);
    k.box(0.4, 8.4, LIFT.z1 - LIFT.z0, C.furnace, LIFT.side * 28.2, 12, (LIFT.z0 + LIFT.z1) / 2, 0, 0, -LIFT.side * 0.18);
    for (const [z, h] of STACKS) k.box(7.4, 0.3, 4.6, C.furnace, 23.4, h - 0.3, z + 5.3);
  });
  hullLamps(y);
}

/** 舷側、牙、発艦路に沿って走る灯り */
function hullLamps(y: Yard) {
  const RED = 0xff2a10, AMBER = 0xff6a1c;
  for (const [s, z0, z1] of SLABS) y.lamp(V(s * 37.95, 14.4, z0 + 1.7), V(s * 37.95, 14.4, z1 - 1.7), 0.26, 2.4, RED);
  // 装甲板の隙間からもれる光
  for (const [s, z] of [[1, -7], [1, 15.6], [1, 38.2], [-1, -34.8], [-1, 40], [-1, 108.6]]) y.lamp(V(s * 34.6, 8.4, z + 1.2), V(s * 34.6, 19, z - 1.5), 0.3, 3, AMBER, 0.9);
  for (const s of [1, -1]) {
    // 牙の稜線と、衝角の両脇
    const t: [number, number, number][] = [[37.6, 15.1, -100], [35.1, 15.8, -113.6], [30.9, 16, -130.6], [27.3, 15.6, -141]];
    t.slice(1).forEach((q, i) => y.lamp(V(s * t[i][0], t[i][1], t[i][2]), V(s * q[0], q[1], q[2]), 0.24, 2.4, RED));
    y.lamp(V(s * 1.5, 9.4, -153.8), V(s * 5.9, 9.3, -143), 0.24, 2.4, RED);
    y.lamp(V(s * 5.9, 9.3, -143), V(s * 10.9, 9.3, -127), 0.24, 2.4, RED);
    y.lamp(V(s * 13, 23.3, TIP - 0.6), V(s * 24.4, 23.3, TIP - 0.6), 0.24, 2.6, AMBER);
    y.lamp(V(s * 17.6, 13, -116), V(s * 17.6, 13, -116), 0.1, 9, AMBER, 0.55);
    y.lamp(V(s * 25.2, 25.6, 169), V(s * 25.2, 25.6, 169), 0.3, 5, RED, 1, { mode: BLINK });
    y.lamp(V(s * 24.6, 15, -150.6), V(s * 24.6, 15, -150.6), 0.3, 5, RED, 1, { mode: BLINK });
  }
  // 発艦路の両脇に並ぶ灯り
  for (const [[x0, z0], [x1, z1]] of LANES) {
    const L = Math.hypot(x1 - x0, z1 - z0), ux = (x1 - x0) / L, uz = (z1 - z0) / L;
    for (const s of [-1, 1]) for (let d = 4; d < L - 6; d += 12) {
      const at = (q: number) => { const x = x0 + ux * q - uz * s * 6.1, z = z0 + uz * q + ux * s * 6.1; return V(x, deckY(x, z) + 0.12, z); };
      y.lamp(at(d), at(d + 6.5), 0.16, 1.5, AMBER, 0.8);
    }
  }
  y.lamp(V(-15, 10.6, 156.6), V(13, 10.6, 156.6), 0.2, 6, AMBER, 0.6);
  for (const [z, h] of STACKS) y.lamp(V(23.4, h, z + 5.4), V(23.4, h, z + 5.4), 0.2, 7, AMBER, 0.6);
}

/* ---------- 奥まった所の暗さ ---------- */
/** 甲板の上で、まわりを暗くする塊 [x, z, 半径x, 半径z, 高さ] */
const BLOCKS: [number, number, number, number, number][] = [
  [23.5, 22, 12, 43, 27], [22, 14, 10, 10, 60], [23.4, 55, 6, 9, 42], [29, -92, 5, 5, 28], [-28, -72, 5, 5, 28], [30, 88, 5, 5, 28], [-30, 70, 5, 5, 28], [2, -122, 5, 5, 29], [-8, 128, 5, 5, 29],
];
const outerX = (z: number, s: number) => {
  let w = 0;
  OUTLINE.forEach((a, i) => {
    const b = OUTLINE[(i + 1) % OUTLINE.length];
    if ((a[1] - z) * (b[1] - z) <= 0 && a[1] !== b[1]) w = Math.max(w, s * lerp(a[0], b[0], (z - a[1]) / (b[1] - a[1])));
  });
  return w;
};
/** 点 p(向き n)に、空の光がどれだけ届くか 0..1 */
export function skyLight(p: Vector3, n: Vector3) {
  let k = 1;
  if (p.y > DECK - 0.05) {
    const up = p.y - DECK;
    if (n.y < 0.5) k *= 1 - 0.5 * Math.exp(-up / 2.4);
    if (n.y < -0.3) k *= 0.45 + 0.35 * smoothstep(0, 16, up);
    for (const [x, z, rx, rz, h] of BLOCKS) {
      if (p.y > h - 0.5) continue;
      const dx = clamp(p.x, x - rx, x + rx) - p.x, dz = clamp(p.z, z - rz, z + rz) - p.z, d = Math.hypot(dx, dz);
      if (d < 0.6 || d > 14) continue;
      const face = (dx * n.x + dz * n.z) / d;
      k *= 1 - 0.5 * Math.exp(-d / 4.5) * clamp(0.45 + 0.75 * face, 0, 1) * smoothstep(0, 5, h - p.y);
    }
  } else {
    // 甲板の張り出しの下。奥へ入るほど暗い
    const s = Math.sign(p.x) || 1, deep = outerX(p.z, s) - Math.abs(p.x);
    k *= 1 - 0.72 * smoothstep(0.4, 7, deep) * smoothstep(-6, 13, p.y);
    if (n.y < -0.3) k *= 0.62;
  }
  return clamp(k, 0.1, 1);
}
