import { BufferGeometry, Float32BufferAttribute, type Vector3 } from 'three';
import { clamp, lerp, rng, smoothstep } from '../sim/noise';
import type { Kit, P2 } from './carrier-kit';
import { V } from './geo';
import { bar, C, lid, mirrored, PLAIN, solid, VENT, wall, type Yard } from './enemy-ship-kit';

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

/** 舷側の分厚い装甲板。あいだに隙間を空けて並べる */
const SLAB: P2[] = [[31, 20.9], [34.9, 20.9], [37.6, 14.4], [35.4, 8.4], [29, 6], [27, 12]];
/** [舷, 艦首側の端, 艦尾側の端] */
export const SLABS: [number, number, number][] = [
  [1, -29, -7.6], [1, -6.4, 15], [1, 16.2, 37.6], [1, 38.8, 60.6],
  [-1, -55, -35.4], [-1, -34.2, -14.6], [-1, 23.2, 39.4], [-1, 40.6, 56],
  [1, 104, 127], [-1, 89, 108], [-1, 109.2, 129],
];
/** 壁が奥まって見える通路 [舷, z0, z1] */
export const GALLERIES: [number, number, number][] = [[1, -77, -36], [1, 67, 80], [-1, -13, 21], [-1, -100, -84]];
/** 左舷の、艦載機を上げ下げする昇降口 */
export const LIFT = { side: -1, z0: -10, z1: 18 };

/** 砲台の張り出しの位置 [舷, z0, z1, 外側の端] */
const SPONSONS: [number, number, number, number][] = [[1, -99, -82, 37], [-1, -82, -62, 35.8], [1, 81, 97, 37], [-1, 61, 79, 36.8]];

function mouth(k: Kit, s: number) {
  // 発艦路の下の開口。衝角と牙のあいだに、暗い口が開く
  const f = (p: P2[]) => (s < 0 ? mirrored(p) : p);
  k.prism(f([[9.6, -120], [25.4, -122], [27, -98], [15, -98]]), 7.4, 9.4, C.dark, f([[9.6, -124], [25.4, -125], [27, -98], [15, -98]]));
  k.prism(f([[10, -113], [26, -113], [26, -98], [15, -98]]), 9.4, RIM, C.pit);
  for (const x of [13.2, 17.6, 22]) k.box(0.9, 7.6, 9, C.dark, s * x, 13, -118.4);
  k.box(14.6, 1.1, 1.2, C.steel, s * 17.7, 9.6, -124.4, 0, 0);
}

function stern(k: Kit) {
  for (const s of [1, -1]) {
    const ring = (z: number, x0: number, x1: number, y0: number, y1: number) => [[x0, y0], [x0, y1 - 0.8], [x0 + 1.2, y1], [x1 - 1.6, y1 - 1.6], [x1, (y0 + y1) / 2], [x1 - 2.4, y0]].map(([x, y]) => V(s * x, y, z));
    // 艦尾の左右に立つ、短い角
    solid(k, [ring(128, 25.6, 33.4, 9, 20.9), ring(142, 24.8, 32.6, 9.4, 23.4), ring(156, 24.2, 29.4, 11.6, 26.4), ring(163, 24.6, 26.6, 17, 25.6)], C.steel, (_, j) => (j === 1 || j === 2 ? C.light : j === 4 ? C.dark : undefined));
  }
  k.box(43, 1.1, 1.6, C.steel, -1, 15.6, 155.6);
  k.box(38, 1.2, 1.4, C.dark, -1, 5.6, 154.4);
  for (const x of [-17.4, -6.4, 4.4, 15.4]) k.box(1.5, 10, 1.6, C.steel, x, 10.5, 155.2);
}

/* ---------- 上部構造 ---------- */
/** 塔の中心 */
export const TOWER = V(22, 0, 14);

function tiers(k: Kit) {
  // 1段目: 傾いた装甲の壁
  const a: P2[] = [[13.5, -21], [30, -22], [35.4, -15], [35.4, 57], [31, 63], [17, 63], [11.6, 56], [11.6, -14]];
  const b: P2[] = [[15.2, -11.5], [29.6, -11.5], [33.2, -8.5], [33.2, 54.5], [30, 58.5], [18, 58.5], [13.8, 53.5], [13.8, -8.5]];
  k.prism(a, DECK - 0.4, 21.6, C.dark);
  k.prism(a.map(([x, z]) => [lerp(x, 23, 0.03), lerp(z, 20, 0.012)] as P2), 21.6, 26.4, C.steel, b);
  k.prism(b.map(([x, z]) => [lerp(x, 23, -0.05), lerp(z, 22, -0.014)] as P2), 26.4, 27.1, C.light);
  // 塔の前後を固める2段目
  k.prism([[16.4, -7], [27.6, -7], [30.4, -4], [30.4, 32], [27.6, 35.6], [16.4, 35.6], [13.6, 32], [13.6, -4]], 27.1, 31.2, C.steel, [[17.6, -3.6], [26.4, -3.6], [28.6, -1.4], [28.6, 29.4], [26.4, 32.2], [17.6, 32.2], [15.4, 29.4], [15.4, -1.4]]);
  // 斜面に張った厚い板
  for (const s of [-1, 1]) for (const z of [-2, 13, 28, 43]) {
    const x0 = s < 0 ? 11.4 : 35.6, x1 = s < 0 ? 13.3 : 33.7;
    solid(k, [z - 6, z + 6].map((q) => [V(x0, 21.7, q), V(x1, 26.1, q), V(x1 + s * 0.9, 26.3, q), V(x0 + s * 0.9, 21.5, q)]), C.steel, (i) => (i < 0 || i > 0 ? C.edge : undefined));
  }
}

/** 煙突。後ろへ傾いた2本 */
function stacks(k: Kit) {
  for (const [z, h] of [[41.5, 40.5], [50.5, 43.5]] as P2[]) {
    const ring = (y: number, w: number, d: number, dz: number) => [[-w, -d * 0.6], [-w * 0.6, -d], [w * 0.6, -d], [w, -d * 0.6], [w, d * 0.6], [w * 0.6, d], [-w * 0.6, d], [-w, d * 0.6]].map(([x, q]) => V(23.4 + x, y, z + dz + q));
    solid(k, [ring(26.6, 6.4, 4, 0), ring(h - 4, 5, 3.3, 3.2)], C.steel);
    solid(k, [ring(h - 4, 5.3, 3.6, 3.2), ring(h, 5, 3.4, 4.6)], C.black);
  }
}

/** 船の本体(動かない部分)を置く */
export function layHull(y: Yard) {
  y.lay({}, (k) => {
    hullBody(k);
    deckRim(k);
    for (const s of [1, -1]) { tusk(k, s); mouth(k, s); }
    for (const p of SPONSONS) sponson(k, ...p);
    for (const [s, z0, z1] of SLABS) bar(k, SLAB, s, z0, z1, 1.6, C.steel, (i, j) => (i !== 1 ? C.edge : j === 0 ? C.light : j === 2 ? C.dark : undefined));
    stern(k);
    tiers(k);
    stacks(k);
  });
  y.lay({ finish: VENT }, (k) => {
    for (const s of [1, -1]) for (const x of [15.4, 19.8, 24]) k.box(3.4, 6, 0.4, C.ember, s * x, 13.2, -113.2);
    for (const x of [-11.9, -1, 9.9]) k.box(9.2, 8.4, 0.5, C.ember, x, 10.6, 155.1);
    for (const [z, h] of [[41.5, 40.5], [50.5, 43.5]]) k.box(7.6, 0.3, 4.8, C.ember, 23.4, h - 0.4, z + 4.5);
  });
}

/* ---------- 細かい部品(遠くでは描かない) ---------- */
export function layDetails(y: Yard) {
  const r = rng(71);
  y.lay({ finish: PLAIN }, (k) => {
    for (const [s, z0, z1] of GALLERIES) {
      // 張り出しを支える肋骨
      for (let z = z0 + 2; z < z1; z += 5.8) {
        const w = hullHalf(z, 9), w1 = hullHalf(z, RIM);
        solid(k, [z - 0.35, z + 0.35].map((q) => [V(s * (w - 1), 8.6, q), V(s * (w + 0.8), 8.6, q), V(s * 32.3, 15.4, q), V(s * 32.3, RIM + 0.1, q), V(s * (w1 - 1), RIM + 0.1, q)]), C.steel);
      }
      // 配管と通路
      for (const [yy, d, c] of [[10.6, 0.3, C.dark], [14.9, 0.5, C.light], [15.6, 0.5, C.dark]] as [number, number, number][]) k.rod([s * (hullHalf(z0, yy) + d), yy, z0], [s * (hullHalf(z1, yy) + d), yy, z1], 0.16, c, 6);
    }
    for (let i = 0; i < 4; i++) k.box(0.4, 0.4, 0.4, C.dark, r(), 0, 0);
  });
}

/* ---------- 奥まった所の暗さ ---------- */
/** 甲板の上で、まわりを暗くする塊 [x, z, 半径x, 半径z, 高さ] */
const BLOCKS: [number, number, number, number, number][] = [
  [23.5, 20, 12, 42, 27], [22, 14, 10, 10, 60], [23.4, 47, 6, 9, 42], [29, -92, 5, 5, 28], [-28, -72, 5, 5, 28], [30, 88, 5, 5, 28], [-30, 70, 5, 5, 28], [2, -122, 5, 5, 29], [-8, 128, 5, 5, 29],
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
