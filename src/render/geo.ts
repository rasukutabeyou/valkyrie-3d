import { BufferAttribute, BufferGeometry, CatmullRomCurve3, Matrix4, Quaternion, Vector3 } from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * 機体用の形状生成。どの関数も position と aKind(材質番号)だけを持つ三角形の列を返し、
 * finish() で法線を付ける。
 */
export type Ring = Vector3[];
type KindFn = number | ((i: number, j: number) => number);

export const V = (x: number, y: number, z: number) => new Vector3(x, y, z);

class Tris {
  pos: number[] = [];
  kind: number[] = [];
  private e1 = new Vector3();
  private e2 = new Vector3();
  add(a: Vector3, b: Vector3, c: Vector3, k: number) {
    if (this.e1.subVectors(b, a).cross(this.e2.subVectors(c, a)).lengthSq() < 1e-14) return;
    this.pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    this.kind.push(k, k, k);
  }
  build() {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('aKind', new BufferAttribute(new Float32Array(this.kind), 1));
    return g;
  }
}

export interface LoftOpts {
  kind?: KindFn;
  closed?: boolean;
  capA?: boolean | number;
  capB?: boolean | number;
}

/** 断面の輪を順につないだ面。closed の輪は +Z 側から見て反時計回りだと外向きになる */
export function loft(rings: Ring[], o: LoftOpts = {}) {
  const t = new Tris();
  const closed = o.closed ?? true;
  const kf = typeof o.kind === 'function' ? o.kind : () => (o.kind as number) ?? 0;
  const n = rings[0].length;
  for (let i = 0; i + 1 < rings.length; i++) {
    for (let j = 0; j < (closed ? n : n - 1); j++) {
      const a = rings[i][j], b = rings[i][(j + 1) % n], c = rings[i + 1][j], d = rings[i + 1][(j + 1) % n];
      const k = kf(i, j);
      t.add(a, b, c, k);
      t.add(b, d, c, k);
    }
  }
  const cap = (r: Ring, flip: boolean, k: number) => {
    const m = r.reduce((s, p) => s.add(p), new Vector3()).divideScalar(r.length);
    for (let j = 0; j < n; j++) flip ? t.add(m, r[(j + 1) % n], r[j], k) : t.add(m, r[j], r[(j + 1) % n], k);
  };
  if (o.capA !== undefined && o.capA !== false) cap(rings[0], true, o.capA === true ? kf(0, 0) : o.capA);
  if (o.capB !== undefined && o.capB !== false) cap(rings[rings.length - 1], false, o.capB === true ? kf(rings.length - 2, 0) : o.capB);
  return t.build();
}

/** 閉じた形の面の向きを外向きにそろえる */
export function outward(g: BufferGeometry) {
  const p = g.getAttribute('position');
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  let vol = 0;
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i);
    b.fromBufferAttribute(p, i + 1);
    c.fromBufferAttribute(p, i + 2);
    vol += a.dot(b.cross(c));
  }
  return vol < 0 ? flip(g) : g;
}

/** 三角形の表裏を反転する */
export function flip(g: BufferGeometry) {
  for (const name of Object.keys(g.attributes)) {
    const at = g.getAttribute(name) as BufferAttribute;
    const s = at.itemSize, d = at.array;
    for (let i = 0; i < at.count; i += 3) for (let k = 0; k < s; k++) {
      const x = d[(i + 1) * s + k];
      d[(i + 1) * s + k] = d[(i + 2) * s + k];
      d[(i + 2) * s + k] = x;
    }
  }
  return g;
}

/** 左右反転した複製 */
export function mirror(g: BufferGeometry) {
  return flip(g.clone().applyMatrix4(new Matrix4().makeScale(-1, 1, 1)));
}
export const both = (g: BufferGeometry) => [g, mirror(g)];

/** crease 度より緩い角は滑らかに、きつい角は立てて法線を付ける */
export function finish(g: BufferGeometry, crease = 38) {
  const out = toCreasedNormals(g, (crease * Math.PI) / 180);
  // とがった先端では法線が打ち消し合って 0 になる。シェーダーで NaN になるので埋めておく
  const n = out.getAttribute('normal').array;
  for (let i = 0; i < n.length; i += 3) if (n[i] ** 2 + n[i + 1] ** 2 + n[i + 2] ** 2 < 0.25) { n[i] = 0; n[i + 1] = 1; n[i + 2] = 0; }
  return out;
}
export function merge(list: BufferGeometry[]) {
  return mergeGeometries(list, false)!;
}

/** Z軸に沿う回転体。profile は [半径, z] の列(zが増える向きで外向き) */
export function lathe(profile: [number, number][], seg: number, kind: KindFn = 0, cx = 0, cy = 0, o: LoftOpts = {}) {
  return loft(profile.map(([r, z]) => Array.from({ length: seg }, (_, j) => {
    const a = (j / seg) * Math.PI * 2;
    return V(cx + Math.sin(a) * r, cy - Math.cos(a) * r, z);
  })), { kind, ...o });
}

export function box(cx: number, cy: number, cz: number, w: number, h: number, d: number, kind = 0) {
  return taperBox(V(cx, cy, cz - d / 2), w, h, V(cx, cy, cz + d / 2), w, h, kind);
}
/** 前後で大きさの違う箱 */
export function taperBox(a: Vector3, wa: number, ha: number, b: Vector3, wb: number, hb: number, kind = 0) {
  const r = (c: Vector3, w: number, h: number) => [V(c.x - w / 2, c.y - h / 2, c.z), V(c.x + w / 2, c.y - h / 2, c.z), V(c.x + w / 2, c.y + h / 2, c.z), V(c.x - w / 2, c.y + h / 2, c.z)];
  return loft([r(a, wa, ha), r(b, wb, hb)], { kind, capA: true, capB: true });
}

/** 2点を結ぶ円柱 */
export function rod(a: Vector3, b: Vector3, r: number, seg = 8, kind = 0, r2 = r) {
  const len = a.distanceTo(b);
  const g = lathe([[r, 0], [r2, len]], seg, kind, 0, 0, { capA: true, capB: true });
  const q = new Quaternion().setFromUnitVectors(V(0, 0, 1), b.clone().sub(a).normalize());
  return g.applyMatrix4(new Matrix4().compose(a, q, V(1, 1, 1)));
}

/** 点列に沿う管 */
export function pipe(pts: Vector3[], r: number, steps: number, seg = 6, kind = 0) {
  const c = new CatmullRomCurve3(pts);
  const f = c.computeFrenetFrames(steps, false);
  const rings: Ring[] = [];
  for (let i = 0; i <= steps; i++) {
    const p = c.getPointAt(i / steps);
    rings.push(Array.from({ length: seg }, (_, j) => {
      const a = (j / seg) * Math.PI * 2;
      return p.clone().addScaledVector(f.normals[i], Math.cos(a) * r).addScaledVector(f.binormals[i], Math.sin(a) * r);
    }));
  }
  return outward(loft(rings, { kind, capA: true, capB: true }));
}

export function ball(c: Vector3, rx: number, ry: number, rz: number, seg: number, kind: KindFn = 0) {
  const n = Math.max(4, Math.round(seg * 0.6));
  const g = lathe(Array.from({ length: n + 1 }, (_, i) => {
    const a = (i / n) * Math.PI;
    return [Math.sin(a), -Math.cos(a)] as [number, number];
  }), seg, kind);
  return g.applyMatrix4(new Matrix4().makeScale(rx, ry, rz).setPosition(c));
}

// ---------------------------------------------------------------- 翼

export interface Foil {
  le: Vector3;
  chord: number;
  /** 翼弦に対する厚み */
  th: number;
}
export const foilAt = (a: Foil, b: Foil, t: number): Foil => ({ le: a.le.clone().lerp(b.le, t), chord: a.chord + (b.chord - a.chord) * t, th: a.th + (b.th - a.th) * t });

/** 対称翼型の半厚(翼弦比) */
export const halfThick = (f: number, th: number) => 5 * th * (0.2969 * Math.sqrt(f) - 0.126 * f - 0.3516 * f * f + 0.2843 * f ** 3 - 0.1036 * f ** 4) + 0.0012;

/** 翼面の点。side=+1 で上面(翼幅が +X のとき) */
export function foilPoint(s: Foil, f: number, side: number, up: Vector3, lift = 0) {
  return V(s.le.x, s.le.y, s.le.z + s.chord * f).addScaledVector(up, side * (s.chord * halfThick(f, s.th) + lift));
}

/** 翼弦の f0..f1 の範囲だけを取り出した翼。舵面と固定部を同じ形から切り分けられる */
export function foilPiece(secs: Foil[], f0: number, f1: number, nf: number, kind: KindFn = 0, up?: Vector3) {
  const span = secs[secs.length - 1].le.clone().sub(secs[0].le).setZ(0).normalize();
  const u = up ?? V(0, 0, 1).cross(span).normalize();
  const fs = Array.from({ length: nf + 1 }, (_, i) => {
    const t = i / nf;
    return f0 + (f1 - f0) * (f0 === 0 ? 1 - Math.cos((t * Math.PI) / 2) : t);
  });
  const rings = secs.map((s) => [
    ...fs.map((f) => foilPoint(s, f, 1, u)),
    ...fs.slice(f0 === 0 ? 1 : 0).reverse().map((f) => foilPoint(s, f, -1, u)),
  ]);
  return outward(loft(rings, { kind, capA: true, capB: true }));
}

// ---------------------------------------------------------------- 補間

/** 単調3次補間。rows[i] = [z, 値...] から任意の z の値の列を返す。行き過ぎの膨らみが出ない */
export function profile(rows: number[][]) {
  const n = rows.length, m = rows[0].length;
  const tan: number[][] = rows.map(() => new Array(m).fill(0));
  for (let k = 1; k < m; k++) {
    const s = rows.slice(1).map((r, i) => (r[k] - rows[i][k]) / (r[0] - rows[i][0]));
    for (let i = 0; i < n; i++) {
      if (i === 0) tan[i][k] = s[0];
      else if (i === n - 1) tan[i][k] = s[n - 2];
      else tan[i][k] = s[i - 1] * s[i] <= 0 ? 0 : (2 * s[i - 1] * s[i]) / (s[i - 1] + s[i]);
    }
  }
  return (z: number) => {
    let i = 0;
    while (i < n - 2 && z > rows[i + 1][0]) i++;
    const a = rows[i], b = rows[i + 1], h = b[0] - a[0];
    const t = Math.min(1, Math.max(0, (z - a[0]) / h));
    const t2 = t * t, t3 = t2 * t;
    return a.map((_, k) => k === 0 ? z : (2 * t3 - 3 * t2 + 1) * a[k] + (t3 - 2 * t2 + t) * h * tan[i][k] + (3 * t2 - 2 * t3) * b[k] + (t3 - t2) * h * tan[i + 1][k]);
  };
}

/** 超楕円の断面。j=0 が真下、右→上→左の順 */
export function superRing(z: number, cx: number, cy: number, w: number, top: number, bot: number, e: number, n: number, rake = 0): Ring {
  return Array.from({ length: n }, (_, j) => {
    const a = (j / n) * Math.PI * 2;
    const s = Math.sin(a), c = -Math.cos(a);
    const x = Math.sign(s) * Math.abs(s) ** (2 / e) * w;
    const y = Math.sign(c) * Math.abs(c) ** (2 / e) * (c > 0 ? top : bot);
    return V(cx + x, cy + y, z - rake * y);
  });
}
