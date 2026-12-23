import {
  BoxGeometry, BufferGeometry, CapsuleGeometry, Color, CylinderGeometry, Euler, Float32BufferAttribute, Matrix4, Mesh, Quaternion,
  ShapeUtils, SphereGeometry, Vector2, Vector3, type ColorRepresentation, type Material,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type P2 = [number, number];
const UP = new Vector3(0, 1, 0);

/** 小さな部品を頂点カラー付きで溜めて、最後に1つのメッシュへまとめる。空母と格納庫で共用する。 */
export class Kit {
  private readonly parts: BufferGeometry[] = [];
  private base = new Matrix4();
  private readonly col = new Color();

  /** fn の中で足した部品を、まとめて移動・回転する */
  at(x: number, y: number, z: number, ry: number, fn: () => void, scale = 1) {
    const old = this.base;
    this.base = old.clone().multiply(new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromAxisAngle(UP, ry), new Vector3(scale, scale, scale)));
    fn();
    this.base = old;
  }

  add(geo: BufferGeometry, color: ColorRepresentation, m?: Matrix4) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    if (m) g.applyMatrix4(m);
    g.applyMatrix4(this.base);
    const n = g.getAttribute('position').count;
    this.col.set(color);
    const c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) this.col.toArray(c, i * 3);
    g.setAttribute('color', new Float32BufferAttribute(c, 3));
    this.parts.push(g);
    return this;
  }

  private place(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
    return new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromEuler(new Euler(rx, ry, rz)), new Vector3(1, 1, 1));
  }

  /** 中心座標で置く直方体 */
  box(w: number, h: number, d: number, color: ColorRepresentation, x: number, y: number, z: number, ry = 0, rx = 0, rz = 0) {
    return this.add(new BoxGeometry(w, h, d), color, this.place(x, y, z, rx, ry, rz));
  }
  cyl(r0: number, r1: number, h: number, color: ColorRepresentation, x: number, y: number, z: number, rx = 0, rz = 0, seg = 12) {
    return this.add(new CylinderGeometry(r0, r1, h, seg), color, this.place(x, y, z, rx, 0, rz));
  }
  ball(r: number, color: ColorRepresentation, x: number, y: number, z: number, sy = 1, half = false) {
    const g = new SphereGeometry(r, 16, half ? 7 : 11, 0, Math.PI * 2, 0, half ? Math.PI / 2 : Math.PI);
    g.scale(1, sy, 1);
    return this.add(g, color, this.place(x, y, z));
  }
  /** a から b へ渡す丸棒 */
  rod(a: [number, number, number], b: [number, number, number], r: number, color: ColorRepresentation, seg = 6, caps = false) {
    const A = new Vector3(...a), B = new Vector3(...b), d = B.clone().sub(A), len = d.length();
    const g = caps ? new CapsuleGeometry(r, len, 3, seg) : new CylinderGeometry(r, r, len, seg);
    return this.add(g, color, new Matrix4().compose(A.add(B).multiplyScalar(0.5), new Quaternion().setFromUnitVectors(UP, d.normalize()), new Vector3(1, 1, 1)));
  }
  /** xz 平面の多角形を立ち上げた柱。top を渡すと上面の形を変えられる */
  prism(poly: P2[], y0: number, y1: number, color: ColorRepresentation, top: P2[] = poly) {
    const v2 = poly.map((p) => new Vector2(...p));
    let bot = poly, tp = top;
    if (ShapeUtils.area(v2) < 0) { bot = [...poly].reverse(); tp = [...top].reverse(); }
    const pos: number[] = [];
    const n = bot.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const a = [bot[i][0], y0, bot[i][1]], b = [bot[j][0], y0, bot[j][1]], c = [tp[j][0], y1, tp[j][1]], d = [tp[i][0], y1, tp[i][1]];
      pos.push(...a, ...c, ...b, ...a, ...d, ...c);
    }
    for (const [a, b, c] of ShapeUtils.triangulateShape(tp.map((p) => new Vector2(...p)), [])) pos.push(tp[a][0], y1, tp[a][1], tp[c][0], y1, tp[c][1], tp[b][0], y1, tp[b][1]);
    for (const [a, b, c] of ShapeUtils.triangulateShape(bot.map((p) => new Vector2(...p)), [])) pos.push(bot[a][0], y0, bot[a][1], bot[b][0], y0, bot[b][1], bot[c][0], y0, bot[c][1]);
    return this.tris(pos, color);
  }
  tris(pos: number[], color: ColorRepresentation) {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    return this.add(g, color);
  }

  geometry() {
    const g = mergeGeometries(this.parts);
    this.parts.length = 0;
    return g;
  }
  mesh(mat: Material, cast = true, receive = true) {
    const m = new Mesh(this.geometry(), mat);
    m.castShadow = cast;
    m.receiveShadow = receive;
    return m;
  }
}

/** 角張った "8"。船体番号用 */
export function digit8(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, t: number) {
  const cham = (x0: number, y0: number, x1: number, y1: number, c: number) => {
    g.moveTo(x0 + c, y0); g.lineTo(x1 - c, y0); g.lineTo(x1, y0 + c); g.lineTo(x1, y1 - c);
    g.lineTo(x1 - c, y1); g.lineTo(x0 + c, y1); g.lineTo(x0, y1 - c); g.lineTo(x0, y0 + c); g.closePath();
  };
  const hole = (h - 3 * t) / 2;
  g.beginPath();
  cham(x, y, x + w, y + h, t * 0.9);
  cham(x + t, y + t, x + w - t, y + t + hole, t * 0.35);
  cham(x + t, y + h - t - hole, x + w - t, y + h - t, t * 0.35);
  g.fill('evenodd');
}
