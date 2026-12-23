import { Color, Matrix4, Quaternion, Vector3, type BufferAttribute, type BufferGeometry, type Mesh, type Object3D } from 'three';
import type { Airframe, Hinge, JetState, Mounts } from '../airframe';
import { V, finish, foilAt, foilPoint, lathe, loft, merge, outward, rod, type Foil, type LoftOpts } from '../geo';
import { K } from '../jet-materials';

/**
 * 装備によって機体に付く、外付けの部品。
 * 位置は frame.mounts から決めるので、どの機体の形にも同じ部品が付く。
 */
export interface Addon {
  /** 機体座標の形状。材質番号 aKind を持ち、機体と同じ塗装で描かれる */
  geo: BufferGeometry;
  /** 主翼の外側に付いていて、可変翼と一緒に動くもの */
  on?: 'wingR' | 'wingL';
  /** 毎フレーム呼ばれる。o は、この部品だけの入れ物(原点は機体の原点) */
  move?(o: Object3D, s: JetState, dt: number): void;
}

export const UP = V(0, 1, 0);
export const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
export const range = (a: number, b: number, n: number) => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);

const cache = new Map<Airframe, Map<string, BufferGeometry>>();
/** 形状は一度だけ作り、同じ装備・同じ機体で使い回す */
export function make(f: Airframe, key: string, build: () => BufferGeometry | BufferGeometry[], crease = 38) {
  let own = cache.get(f);
  if (!own) cache.set(f, (own = new Map()));
  let g = own.get(key);
  if (!g) {
    const made = build();
    own.set(key, (g = finish(Array.isArray(made) ? merge(made) : made, crease)));
  }
  return g;
}

// ------------------------------------------------------------ 動き

const q = new Quaternion(), pv = new Vector3(), ax = new Vector3();
/** 入れ物を蝶番のまわりに回す。side は右 +1、左 -1(軸も鏡写しになる) */
export function turn(o: Object3D, h: Hinge, side: number, a: number) {
  ax.copy(h.axis);
  if (side < 0) ax.set(ax.x, -ax.y, -ax.z);
  q.setFromAxisAngle(ax, a);
  o.quaternion.copy(q);
  o.position.set(h.pivot.x * side, h.pivot.y, h.pivot.z);
  o.position.sub(pv.copy(o.position).applyQuaternion(q));
}

/** すでに動かした入れ物を、さらに別の蝶番のまわりに回す(舵の先に付いた舵など) */
export function carry(o: Object3D, h: Hinge, side: number, a: number) {
  ax.copy(h.axis);
  if (side < 0) ax.set(ax.x, -ax.y, -ax.z);
  q.setFromAxisAngle(ax, a);
  pv.set(h.pivot.x * side, h.pivot.y, h.pivot.z);
  o.position.sub(pv).applyQuaternion(q).add(pv);
  o.quaternion.premultiply(q);
}

/** 可変翼の角度(rad)。正で後ろへ畳む。遅いときは広げ、速いときは畳む */
export function sweepAngle(speed: number) {
  const k = clamp((speed - 220) / 230, 0, 1);
  return -0.1 + 0.62 * k * k * (3 - 2 * k);
}
/** 後縁の舵の角度。機体の側(jet.ts の applyControls)と同じ式 */
export const flapAngle = (s: JetState, side: number) => s.gear * 0.42 - s.roll * side * 0.16;
export const aileronAngle = (s: JetState, side: number) => s.gear * 0.19 - s.roll * side * 0.42;

/** 毎フレームの強さをシェーダー(vPower)へ渡せるようにする。値は power() で入れる */
export function powered(g: BufferGeometry) {
  g.morphAttributes.position = [g.getAttribute('position') as BufferAttribute];
  g.morphAttributes.normal = [g.getAttribute('normal') as BufferAttribute];
  return g;
}
/** 砲身(K.hot)の、根元 z0 から砲口 z1 までの熱の回り方を、材質番号の小数部に書く */
export function graded(g: BufferGeometry, z0: number, z1: number) {
  const k = g.getAttribute('aKind'), p = g.getAttribute('position');
  for (let i = 0; i < k.count; i++) if (k.getX(i) === K.hot) k.setX(i, K.hot + 0.4 * clamp((p.getZ(i) - z0) / (z1 - z0), 0, 1));
  return g;
}
export const power = (o: Object3D, v: number) => { (o.children[0] as Mesh).morphTargetInfluences![0] = v; };

/** 光らせる色は、鮮やかにしておく(淡い色のまま光らせると、白く飛ぶ) */
export const vivid = (color: number) => { const c = new Color(color); return c.setHSL(c.getHSL({ h: 0, s: 0, l: 0 }).h, 1, 0.5).getHex(); };

// ------------------------------------------------------------ 主翼

/** 主翼の x での断面。翼端より外も、同じ傾きで延ばして返す */
export const wingAt = ({ wing: w }: Mounts, x: number): Foil =>
  foilAt({ le: w.root, chord: w.rootChord, th: w.th }, { le: w.tip, chord: w.tipChord, th: w.th }, (x - w.root.x) / (w.tip.x - w.root.x));
/** 主翼の表面の点。fr は翼弦の中の位置 0..1、side=1 で上面、-1 で下面 */
export const onWing = (m: Mounts, x: number, fr: number, side = 1, lift = 0) => foilPoint(wingAt(m, x), clamp(fr, 0, 1), side, UP, lift);

// ------------------------------------------------------------ 形

/** 面に沿う厚い板。at(u, v, 高さ) が面の上の点を返す。縁は斜めに落とす */
export function slab(at: (u: number, v: number, lift: number) => Vector3, h: number, kind: LoftOpts['kind'], nu = 4, nv = 4, bevel = 0.06, sink = 0.03) {
  const row = (v: number, top: number) => [
    at(0, v, -sink), at(0, v, top * 0.55),
    ...range(bevel, 1 - bevel, nu).map((u) => at(u, v, top)),
    at(1, v, top * 0.55), at(1, v, -sink),
  ];
  return outward(loft([row(0, h * 0.55), ...range(bevel, 1 - bevel, nv).map((v) => row(v, h)), row(1, h * 0.55)], { kind, capA: true, capB: true }));
}

/** slab() の塗り分け。縁だけを別の材質にする */
export const edged = (top: number, edge: number, nu = 4, nv = 4) => (i: number, j: number) => (i === 0 || i === nv + 1 || j === 1 || j === nu + 2 ? edge : top);

/** ボルトの頭 */
export const bolt = (p: Vector3, up: Vector3, r = 0.028, h = 0.02, kind: number = K.chrome) => rod(p.clone().addScaledVector(up, -0.01), p.clone().addScaledVector(up, h), r, 6, kind);

/** Z軸に沿う輪(断面は丸い管)。a0..a1 だけの弧にもできる。角度は真下が 0、右が π/2 */
export function hoop(c: Vector3, R: number, r: number, kind: LoftOpts['kind'], seg = 40, tube = 8, a0 = 0, a1 = Math.PI * 2) {
  const full = a1 - a0 > 6.28;
  const rings = range(a0, a1, seg).map((a) => Array.from({ length: tube }, (_, j) => {
    const b = (j / tube) * Math.PI * 2, d = R + Math.cos(b) * r;
    return V(c.x + Math.sin(a) * d, c.y - Math.cos(a) * d, c.z + Math.sin(b) * r);
  }));
  return outward(loft(rings, { kind, capA: !full, capB: !full }));
}

/** 羽根車。Z軸を向き、中心 c のまわりに回せる */
export function wheel(c: Vector3, r0: number, r1: number, blades: number, kind: number, other: number) {
  const n = blades * 2;
  return merge([
    loft([r0, r1].map((r) => Array.from({ length: n }, (_, j) => {
      const a = (j / n) * Math.PI * 2 + (r === r0 ? 0.3 : 0);
      return V(c.x + Math.sin(a) * r, c.y - Math.cos(a) * r, c.z + (j % 2 ? 0.03 : -0.03));
    })), { kind: (_, j) => (j % 2 ? kind : other) }),
    lathe([[0, c.z - 0.06], [r0 * 0.8, c.z - 0.03], [r0, c.z], [r0 * 0.8, c.z + 0.03], [0, c.z + 0.06]], 12, other, c.x, c.y),
  ]);
}

/** 点のまわりに回した複製 */
export function spun(g: BufferGeometry, c: Vector3, a: number) {
  return g.clone().applyMatrix4(new Matrix4().makeTranslation(c.x, c.y, c.z).multiply(new Matrix4().makeRotationZ(a)).multiply(new Matrix4().makeTranslation(-c.x, -c.y, -c.z)));
}
