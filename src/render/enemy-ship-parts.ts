import { ConeGeometry, Matrix4, Vector3 } from 'three';
import { rng } from '../sim/noise';
import type { Kit, P2 } from './carrier-kit';
import { V } from './geo';
import { BLINK, C, CORE, HEART, mirrored, ngon, plate, PLAIN, SEAM, shifted, solid, VENT, WHOLE, WRECK, type Bones, type Yard } from './enemy-ship-kit';

/**
 * 敵艦の部位: 対空砲、発射機、艦橋の塔。砲と発射機は、部位の中心(fleet.ts の at)を原点にして形を作る。
 * 当たり判定は、中心から上下 half の縦棒 + 半径 r。砲塔の胴は、その中にほぼ収める
 */

/** 回る台と、上下する砲身(箱)の骨 */
export interface Mount { yaw: number; pitch: number; muzzles: Vector3[] }

const RED = 0xff2a10, AMBER = 0xff6a1c;
/** 台座を一周する灯り。壊れると消えるので、どの砲台が生きているか遠くからでも分かる */
function halo(y: Yard, part: number, at: Vector3, r: number, dy: number) {
  const p = ngon(8, r).map(([x, z]) => V(at.x + x, at.y + dy, at.z + z));
  p.forEach((a, i) => {
    const b = p[(i + 1) % 8];
    y.lamp(a.clone().lerp(b, 0.12), a.clone().lerp(b, 0.88), 0.2, 2.6, AMBER, 1, { part });
  });
}

const GUN_AXIS = V(0, 0.7, -0.6), GUN_X = 1.48, GUN_LEN = 12.6;
const SAM_AXIS = V(0, 1.1, 0.7);

const slab = (k: Kit, lo: P2[], hi: P2[], y0: number, y1: number, c: number, top = c) => solid(k, [lo.map(([x, z]) => V(x, y0, z)), hi.map(([x, z]) => V(x, y1, z))], c, (i) => (i === 1 ? top : undefined));

/** 砲塔の胴。砲身が真上まで上がるよう、2本の溝を空けてある */
function gunHouse(k: Kit, c: number, l: number) {
  k.cyl(4.5, 4.7, 0.8, C.dark, 0, -1.6, 0, 0, 0, 16);
  const lo: P2[] = [[-4.5, -1.6], [-3.5, -3.9], [-2.3, -4.3], [-2.3, 3.4], [-3.5, 3.4], [-4.6, 1.6]];
  const mid: P2[] = [[-4.6, -1.2], [-3.6, -3.2], [-2.3, -3.6], [-2.3, 3.4], [-3.5, 3.4], [-4.7, 1.6]];
  const hi: P2[] = [[-3.6, 0], [-3.0, -1], [-2.3, -1.2], [-2.3, 2.9], [-3.1, 2.9], [-3.7, 1.4]];
  for (const f of [(p: P2[]) => p, mirrored]) {
    slab(k, f(lo), f(mid), -1.3, 0.1, c);
    slab(k, f(mid), f(hi), 0.1, 3.1, c, l);
  }
  // 中央の仕切りと、後ろの箱
  slab(k, [[-0.72, -4.2], [0.72, -4.2], [0.72, 2], [-0.72, 2]], [[-0.6, -1.4], [0.6, -1.4], [0.6, 2], [-0.6, 2]], -1.3, 2.7, c, l);
  slab(k, [[-3.4, 1.5], [3.4, 1.5], [3.4, 4], [2.6, 4.7], [-2.6, 4.7], [-3.4, 4]], [[-2.9, 1.5], [2.9, 1.5], [2.9, 3.4], [2.2, 3.9], [-2.2, 3.9], [-2.9, 3.4]], -1.3, 3.3, c, l);
  k.box(4.6, 0.9, 0.7, C.dark, 0, -0.9, -3.9);
}

/** 2本の砲身。bend: 折れ曲がった残骸 */
function barrels(k: Kit, bend = 0) {
  for (const s of [-1, 1]) {
    const x = s * GUN_X, z = GUN_AXIS.z, y = GUN_AXIS.y;
    k.box(1.24, 1.5, 3, C.dark, x, y, z + 0.6);
    k.cyl(0.95, 0.95, 1.3, C.steel, x, y, z - 1, 0, Math.PI / 2, 12);
    if (!bend) {
      const tube = (r0: number, r1: number, a: number, b: number, c: number, n = 10) => k.cyl(r0, r1, b - a, c, x, y, z - (a + b) / 2, -Math.PI / 2, 0, n);
      tube(0.58, 0.72, 1.4, 5, C.light);
      tube(0.4, 0.44, 5, 11, C.steel);
      tube(0.6, 0.6, 5, 5.5, C.dark);
      tube(0.52, 0.52, 7.8, 8.1, C.dark);
      tube(0.66, 0.6, 10.7, 12, C.dark, 8);
      tube(0.5, 0.5, 12, 12.04, C.black, 8);
      for (const d of [10.95, 11.4]) k.box(1.5, 0.24, 0.22, C.black, x, y, z - d);
      continue;
    }
    // 根元から順に、曲がりをためていく
    const p = V(x, y, z - 1), a = { up: s > 0 ? 0.34 : -0.12, side: 0 }, n = s > 0 ? 7 : 4;
    for (let i = 0; i < n; i++) {
      a.up -= s > 0 ? 0.2 : 0.05;
      a.side += s * 0.045;
      const q = p.clone().add(V(Math.sin(a.side) * 1.6, Math.sin(a.up) * 1.6, -Math.cos(a.up) * 1.6));
      k.rod([p.x, p.y, p.z], [q.x, q.y, q.z], i < 2 ? 0.62 : 0.42 + (i === n - 1 ? 0.08 : 0), C.dark, 8);
      p.copy(q);
    }
    // 裂けた先
    for (let i = 0; i < 5; i++) { const b = (i / 5) * 6.28; k.rod([p.x + Math.cos(b) * 0.34, p.y + Math.sin(b) * 0.34, p.z], [p.x + Math.cos(b) * 0.75, p.y + Math.sin(b) * 0.75, p.z - 0.9], 0.09, C.black, 4); }
  }
}

/** めくれ上がった外板と、飛び散った破片 */
function shards(k: Kit, r: () => number, n: number, spread: number, y: number, size: number) {
  for (let i = 0; i < n; i++) {
    const a = r() * 6.28, d = spread * (0.3 + 0.7 * r());
    k.box(size * (0.4 + r()), size * (0.5 + r() * 1.2), 0.14, r() < 0.4 ? C.black : C.dark, Math.cos(a) * d, y + r() * size, Math.sin(a) * d, r() * 6, r() * 1.6 - 0.8, r() * 1.6 - 0.8);
  }
}

export function layGun(y: Yard, bones: Bones, part: number, at: Vector3): Mount {
  const yaw = bones.add(at), pitch = bones.add(GUN_AXIS.clone().add(at), yaw), here = (k: Kit, fn: () => void) => k.at(at.x, at.y, at.z, 0, fn);
  y.lay({ part }, (k) => here(k, () => {
    k.prism(ngon(8, 5.2), -4.4, -2.7, C.dark, ngon(8, 4.9));
    k.prism(ngon(8, 5.15), -2.7, -2.1, C.light, ngon(8, 4.8));
  }));
  y.lay({ part, bone: yaw, when: WHOLE }, (k) => here(k, () => {
    gunHouse(k, C.steel, C.light);
    slab(k, [[-2.95, 1.7], [2.95, 1.7], [2.95, 3.3], [-2.95, 3.3]], [[-2.8, 1.8], [2.8, 1.8], [2.8, 3.2], [-2.8, 3.2]], 3.3, 3.44, C.blood);
    for (const s of [-1, 1]) { k.cyl(0.62, 0.62, 1.5, C.dark, s * 3.2, 3.4, 1.2, 0, Math.PI / 2, 10); k.cyl(0.5, 0.5, 1.54, C.black, s * 3.2, 3.4, 1.2, 0, Math.PI / 2, 10); }
  }));
  y.lay({ part, bone: yaw, when: WHOLE, finish: VENT }, (k) => here(k, () => {
    k.box(0.9, 0.34, 0.2, C.hot, 0, 1.2, -3, 0, 0.6);
    for (const s of [-1, 1]) k.box(0.2, 0.36, 2.6, C.hot, s * 4.62, 0.1, 0.1);
  }));
  y.lay({ part, bone: pitch, when: WHOLE }, (k) => here(k, () => barrels(k)));
  y.lay({ part, bone: yaw, when: WRECK }, (k) => here(k, () => {
    const r = rng(part * 7 + 3);
    k.at(0, -0.6, 0, 0.12, () => gunHouse(k, C.dark, C.pit), 0.96);
    barrels(k, 1);
    shards(k, r, 16, 4.4, 0.6, 1.5);
  }));
  halo(y, part, at, 5.25, -2.4);
  for (const s of [-1, 1]) y.lamp(V(s * 4.75, 0.1, -1).add(at), V(s * 4.75, 0.1, 1.2).add(at), 0.16, 2, AMBER, 1, { part, bone: yaw });
  y.lamp(V(0, 1.25, -3.1).add(at), V(0, 1.25, -3.1).add(at), 0.35, 4.5, AMBER, 1.1, { part, bone: yaw });
  const tip = (s: number) => V(at.x + s * GUN_X, at.y + GUN_AXIS.y, at.z + GUN_AXIS.z - GUN_LEN);
  return { yaw, pitch, muzzles: [tip(-1), tip(1)] };
}

const CELLS: P2[] = [-2.55, -0.85, 0.85, 2.55].flatMap((x) => [[x, 0.98], [x, -0.92]] as P2[]);
function samBox(k: Kit, c: number, top: number) {
  const { y, z } = SAM_AXIS;
  const ring = (q: number, w: number, h: number) => [[-w, -h + 0.5], [-w, h - 0.7], [-w + 0.7, h], [w - 0.7, h], [w, h - 0.7], [w, -h + 0.5], [w - 0.5, -h], [-w + 0.5, -h]].map(([u, v]) => V(u, y + v, z + q));
  solid(k, [ring(-5, 3.5, 2.06), ring(-4.6, 3.62, 2.16), ring(3, 3.62, 2.16), ring(3.8, 3.1, 1.8)], c, (i, j) => (i === 0 ? C.edge : j === 2 ? top : undefined));
}

export function laySam(y: Yard, bones: Bones, part: number, at: Vector3): Mount {
  const yaw = bones.add(at), pitch = bones.add(SAM_AXIS.clone().add(at), yaw), here = (k: Kit, fn: () => void) => k.at(at.x, at.y, at.z, 0, fn);
  const front = SAM_AXIS.z - 5;
  y.lay({ part }, (k) => here(k, () => {
    k.prism(ngon(8, 5.6), -7.2, -3.4, C.dark, ngon(8, 5.2));
    k.prism(ngon(8, 5.45), -3.4, -2.8, C.light, ngon(8, 5.1));
  }));
  y.lay({ part, bone: yaw }, (k) => here(k, () => {
    k.cyl(4.6, 4.8, 0.8, C.dark, 0, -2.4, 0, 0, 0, 16);
    for (const s of [-1, 1]) solid(k, [3.75, 4.75].map((x) => [[-2.6, -2.1], [-1.2, 1.9], [1.8, 1.9], [3, -2.1]].map(([z, v]) => V(s * x, v, z))), C.steel);
  }));
  y.lay({ part, bone: pitch, when: WHOLE }, (k) => here(k, () => {
    samBox(k, C.steel, C.light);
    k.box(7.3, 0.2, 1.3, C.blood, 0, SAM_AXIS.y + 2.12, -1.6);
    for (const [cx, cy] of CELLS) {
      k.box(1.56, 1.72, 0.3, C.light, cx, SAM_AXIS.y + cy, front - 0.12);
      k.box(1.3, 1.46, 0.1, C.black, cx, SAM_AXIS.y + cy, front - 0.26);
    }
  }));
  y.lay({ part, bone: pitch, when: WHOLE, finish: VENT }, (k) => here(k, () => {
    // 発射口からのぞく、弾の赤い先端
    for (const [cx, cy] of CELLS) k.add(new ConeGeometry(0.46, 0.7, 8), C.hot, new Matrix4().makeRotationX(-Math.PI / 2).setPosition(cx, SAM_AXIS.y + cy, front - 0.5));
    for (const s of [-1, 1]) k.box(0.14, 0.3, 5.6, C.hot, s * 3.66, SAM_AXIS.y + 0.7, -0.2);
  }));
  y.lay({ part, bone: yaw, when: WRECK }, (k) => here(k, () => {
    const r = rng(part * 5 + 1);
    k.at(0.5, -0.9, 0.6, 0.16, () => samBox(k, C.dark, C.pit), 0.94);
    for (const [cx, cy] of CELLS) if (r() < 0.75) k.cyl(0.6, 0.6, 2 + r() * 3, C.black, cx + r() - 0.5, SAM_AXIS.y + cy - 0.9 + r() * 0.6, front + r() * 1.5, Math.PI / 2 + (r() - 0.5) * 0.7, (r() - 0.5) * 0.7, 8);
    shards(k, r, 20, 4.6, 0.8, 1.7);
  }));
  halo(y, part, at, 5.55, -3.1);
  for (const s of [-1, 1]) y.lamp(V(s * 3.78, SAM_AXIS.y + 0.7, -2.8).add(at), V(s * 3.78, SAM_AXIS.y + 0.7, 2.4).add(at), 0.18, 2.4, AMBER, 1, { part, bone: pitch });
  y.lamp(V(0, SAM_AXIS.y, front - 0.6).add(at), V(0, SAM_AXIS.y, front - 0.6).add(at), 0.1, 6.5, RED, 0.8, { part, bone: pitch });
  return { yaw, pitch, muzzles: CELLS.map(([x, v]) => V(at.x + x, at.y + SAM_AXIS.y + v, at.z + front - 0.6)) };
}

/* ---------- 艦橋の塔 ---------- */
const PETALS = 8, HINGE_Y = 32.4, HINGE_R = 9.1, PETAL_L = 21.6, LEAN = 0.135;
export interface Tower {
  petals: { bone: number; axis: Vector3; main: boolean }[];
  /** 炉心の上半分と、かぶと。壊れると折れて倒れる */
  crown: number;
  radar: number;
}

export function layTower(y: Yard, bones: Bones, part: number, at: Vector3): Tower {
  const { x: X, z: Z } = at, oct = (r: number) => shifted(ngon(8, r), X, Z);
  y.lay({ part }, (k) => {
    k.prism(oct(9.4), 26.4, 31, C.steel, oct(10.1));
    k.prism(oct(10.4), 31, 32.3, C.light, oct(10.2));
  });

  // 花びらのように開く装甲板
  const petals = Array.from({ length: PETALS }, (_, i) => {
    const a = (i / PETALS) * Math.PI * 2, out = V(Math.sin(a), 0, -Math.cos(a)), side = V(Math.cos(a), 0, Math.sin(a)), main = i % 2 === 0;
    const hinge = V(X, HINGE_Y, Z).addScaledVector(out, HINGE_R), bone = bones.add(hinge);
    const up = V(0, Math.cos(LEAN), 0).addScaledVector(out, -Math.sin(LEAN)), face = out.clone().multiplyScalar(Math.cos(LEAN)).add(V(0, Math.sin(LEAN), 0));
    const m = (w = 0) => new Matrix4().makeBasis(side, up, face).setPosition(hinge.clone().addScaledVector(face, w));
    const w0 = 3.95, w1 = 2.72, L = PETAL_L, at2 = (v: number) => w0 + ((w1 - w0) * v) / L;
    y.lay({ part, bone }, (k) => {
      plate(k, [[-w0, 0], [w0, 0], [w1, L], [-w1, L]], 1.1, 0.34, m(), C.steel, C.edge);
      // 中央の太い背骨と、横の段
      plate(k, [[-1.1, 0.8], [1.1, 0.8], [0.7, L - 3.4], [-0.7, L - 3.4]], 0.7, 0.3, m(1.1), main ? C.light : C.steel, C.edge);
      for (const v of [5.4, 12.2]) plate(k, [[-at2(v) + 0.5, v], [-1.6, v + 0.9], [-1.6, v + 2.1], [-at2(v) + 0.5, v + 1.2]], 0.5, 0.2, m(1.1), C.dark, C.edge);
      for (const v of [5.4, 12.2]) plate(k, [[at2(v) - 0.5, v], [1.6, v + 0.9], [1.6, v + 2.1], [at2(v) - 0.5, v + 1.2]], 0.5, 0.2, m(1.1), C.dark, C.edge);
      plate(k, [[-at2(L - 3) + 0.25, L - 3], [at2(L - 3) - 0.25, L - 3], [w1 - 0.3, L - 0.2], [-w1 + 0.3, L - 0.2]], 0.4, 0.16, m(1.1), C.blood);
    });
    // 内側の肋。開くと炉心に照らされる
    y.lay({ part, bone }, (k) => { for (const v of [2, 7, 12, 17]) plate(k, [[-at2(v) + 0.5, v], [at2(v) - 0.5, v], [at2(v) - 0.5, v + 0.7], [-at2(v) + 0.5, v + 0.7]], 0.5, 0.1, m(-0.5), C.dark); });
    y.lay({ part, bone, finish: CORE }, (k) => plate(k, [[-w0 + 0.6, 0.6], [w0 - 0.6, 0.6], [w1 - 0.6, L - 1], [-w1 + 0.6, L - 1]], 0.1, 0.02, m(-0.12), 0x6a2408));
    // 板の合わせ目からもれる、かすかな赤い光。開くと消える
    const edge = (v: number, w: number) => hinge.clone().addScaledVector(side, w).addScaledVector(up, v).addScaledVector(face, 0.9);
    y.lamp(edge(1, w0 + 0.05), edge(L - 1, w1 + 0.05), 0.12, 1.5, RED, 0.8, { part, mode: SEAM });
    return { bone, axis: side.clone().negate(), main };
  });

  // 炉心
  const crown = bones.add(V(X, 44, Z)), radar = bones.add(V(X, 66, Z), crown);
  const core = (k: Kit, y0: number, y1: number) => k.prism(oct(4.9), y0, y1, C.hot);
  const frame = (k: Kit, y0: number, y1: number) => oct(5.35).forEach(([px, pz], i) => k.rod([px, y0, pz], [px, y1, pz], i % 2 ? 0.3 : 0.52, C.dark, 6));
  y.lay({ part, finish: CORE }, (k) => core(k, 32.3, 44));
  y.lay({ part }, (k) => {
    frame(k, 32.3, 44);
    k.prism(oct(6.4), 32.3, 33.8, C.dark, oct(5.5));
    k.prism(oct(5.9), 42.3, 44, C.steel);
  });
  y.lay({ part, when: WRECK }, (k) => {
    // 折れ残った芯。上へ裂けた外板が立つ
    const r = rng(9);
    for (let i = 0; i < 16; i++) { const a = (i / 16) * 6.28, d = 4.6 + r(), h = 1.5 + r() * 4.5; k.box(1.3 + r(), h, 0.25, i % 3 ? C.dark : C.black, X + Math.sin(a) * d, 43.4 + h / 2, Z - Math.cos(a) * d, -a, (r() - 0.5) * 0.7, (r() - 0.5) * 0.5); }
  });
  y.lay({ part, bone: crown, finish: CORE }, (k) => core(k, 44, 54));
  y.lay({ part, bone: crown }, (k) => {
    frame(k, 44, 54.4);
    k.prism(oct(5.5), 52.8, 54.2, C.dark, oct(6.2));
    // かぶと。赤い目の帯が一周する
    k.prism(oct(5.6), 54, 57.2, C.dark, oct(8.7));
    k.prism(oct(7.9), 57.2, 59, C.pit);
    k.prism(oct(9.0), 58.8, 61.6, C.steel, oct(8.2));
    k.prism(oct(8.2), 61.6, 65, C.light, oct(4.2));
    for (const [px, pz] of oct(8.4)) k.box(0.7, 1.9, 0.7, C.dark, px, 58.1, pz);
    // 後ろへ流れる2枚の角
    for (const s of [-1, 1]) solid(k, [[0, 60.5, 4.5, 1.6, 0], [2, 70, 7.6, 1.1, 0.4], [4.4, 84, 13.4, 0.35, 0.8]].map(([dx, yy, dz, w]) => [[-0.35, -w * 1.5], [0.35, -w * 1.5], [0.5, 0], [0.3, w * 1.5], [-0.3, w * 1.5], [-0.5, 0]].map(([u, v]) => V(X + s * (5.4 + dx) + u, yy, Z + dz + v))), C.steel);
    k.rod([X, 64.6, Z], [X, 78, Z + 3], 0.3, C.dark, 6);
  });
  y.lay({ part, bone: crown, finish: VENT }, (k) => k.prism(oct(8.05), 57.7, 58.5, C.ember));
  const eye = oct(8.3).map(([x, z]) => V(x, 58.1, z));
  eye.forEach((a, i) => { const b = eye[(i + 1) % 8]; y.lamp(a.clone().lerp(b, 0.08), a.clone().lerp(b, 0.92), 0.36, 3.4, RED, 1.1, { part, bone: crown }); });
  // 開いた炉心の輝き。遠くからでも、ここを撃てばよいと分かるようにする
  y.lamp(V(X, 36, Z), V(X, 51, Z), 0.5, 21, AMBER, 0.85, { part, mode: HEART });
  for (const s of [-1, 1]) { const p = V(X + s * 9.9, 84.4, Z + 13.6); y.lamp(p, p, 0.35, 5, RED, 1, { part, bone: crown, mode: BLINK }); }
  y.lay({ part, bone: radar, finish: PLAIN }, (k) => {
    k.cyl(1, 1.2, 1.2, C.dark, X, 65.4, Z, 0, 0, 10);
    k.box(10.4, 1.9, 0.5, C.light, X, 67, Z, 0, 0.14);
    for (const s of [-0.5, 0, 0.5]) k.box(10.2, 0.14, 0.7, C.dark, X, 67 + s, Z - 0.1);
  });
  return { petals, crown, radar };
}
