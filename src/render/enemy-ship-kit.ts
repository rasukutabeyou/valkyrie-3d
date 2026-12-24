import { BufferAttribute, BufferGeometry, Color, Matrix4, Object3D, ShapeUtils, Vector2, Vector3 } from 'three';
import { Kit, type P2 } from './carrier-kit';
import { loft, outward, V, type Ring } from './geo';

/** 敵艦を組み立てる道具。形は船の座標(艦首が -Z、右舷が +X、海面が y=0)で作る */

/** 塗りの色 */
export const C = {
  steel: 0x4b535a, dark: 0x343a40, light: 0x68727a, rim: 0x59636b, edge: 0x7f8a92, black: 0x101214, pit: 0x1b1f22, blood: 0x7c1d15, bone: 0xaab0ae, brass: 0x8a6a34,
  hot: 0xff7a24, ember: 0xff3a10, furnace: 0xd8551a,
};

/** 仕上げ。シェーダーが、この番号で描き分ける */
export const ARMOR = 0, PLAIN = 1, GLASS = 2, CORE = 3, VENT = 4;
/** 出る場面。いつも / 部位が壊れるまで / 壊れたあと */
export const ALWAYS = 0, WHOLE = 1, WRECK = 2;

/** 灯り方。いつも / 装甲が閉じている間 / 開いている間 / ゆっくり点滅 */
export const STEADY = 0, SEAM = 1, HEART = 2, BLINK = 3;
/**
 * 灯り。a から b への光の帯か、a = b の丸い光。w: 芯の太さの半分(m) halo: にじみの半径(m)
 * reach: 見える距離(m)。飾りの灯りを遠くで消し、砲台と艦橋の灯りだけを残す
 */
export interface Lamp { a: Vector3; b: Vector3; w: number; halo: number; color: number; k: number; bone: number; part: number; mode: number; reach: number }

interface Lot { geo: BufferGeometry; bone: number; part: number; finish: number; when: number }

/** 部品を、動かし方(骨)、部位の番号、仕上げごとに受け取り、最後に1つの形へまとめる */
export class Yard {
  readonly lamps: Lamp[] = [];
  private readonly lots: Lot[] = [];

  lamp(a: Vector3, b: Vector3, w: number, halo: number, color: number, k = 1, o: Partial<Lamp> = {}) {
    this.lamps.push({ a, b, w, halo, color, k, bone: 0, part: 0, mode: STEADY, reach: o.part ? 9000 : 1500, ...o });
  }

  lay(o: Partial<Omit<Lot, 'geo'>>, draw: (k: Kit) => void) {
    const k = new Kit();
    draw(k);
    this.lots.push({ geo: k.geometry(), bone: 0, part: 0, finish: ARMOR, when: ALWAYS, ...o });
    return this;
  }

  /** ao: その点の明るさ 0..1。飛行中の影は船には落ちないので、奥まった所の暗さをここで焼き込む */
  build(ao: (p: Vector3, n: Vector3) => number) {
    const n = this.lots.reduce((s, l) => s + l.geo.getAttribute('position').count, 0);
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Uint16Array(n * 4), rig = new Uint8Array(n * 4);
    const p = new Vector3(), q = new Vector3();
    let o = 0;
    for (const { geo, bone, part, finish, when } of this.lots) {
      const gp = geo.getAttribute('position'), gn = geo.getAttribute('normal'), gc = geo.getAttribute('color');
      for (let i = 0; i < gp.count; i++, o++) {
        p.fromBufferAttribute(gp, i).toArray(pos, o * 3);
        q.fromBufferAttribute(gn, i).toArray(nor, o * 3);
        col.set([gc.getX(i) * 65535, gc.getY(i) * 65535, gc.getZ(i) * 65535, Math.min(1, Math.max(0, ao(p, q))) * 65535], o * 4);
        rig.set([bone, part, finish, when], o * 4);
      }
      geo.dispose();
    }
    this.lots.length = 0;
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setAttribute('normal', new BufferAttribute(nor, 3));
    g.setAttribute('color', new BufferAttribute(col, 4, true));
    g.setAttribute('aRig', new BufferAttribute(rig, 4));
    return g;
  }
}

/**
 * 動く部分の骨組み。頂点は骨を1つだけ選び、頂点シェーダーで動かす。
 * 砲台や装甲板がいくつあっても、船全体を1回の描画で出せる
 */
export class Bones {
  readonly root = new Object3D();
  readonly nodes: Object3D[] = [this.root];
  private readonly rest: Vector3[] = [new Vector3()];
  readonly uniform = { value: [new Matrix4()] };

  /** 船の座標 at を軸に動く骨を足す。parent と一緒に動く */
  add(at: Vector3, parent = 0) {
    const o = new Object3D();
    o.position.copy(at).sub(this.rest[parent]);
    this.nodes[parent].add(o);
    this.rest.push(at.clone());
    this.uniform.value.push(new Matrix4());
    return this.nodes.push(o) - 1;
  }
  /** 骨 i の姿勢を、船の座標で作った形に掛ける行列にする */
  update() {
    this.root.updateMatrixWorld(true);
    this.nodes.forEach((o, i) => {
      const { x, y, z } = this.rest[i];
      this.uniform.value[i].makeTranslation(-x, -y, -z).premultiply(o.matrixWorld);
    });
  }
  /** 船の座標の点 p が、骨 i と一緒に動いた先 */
  carry(i: number, p: Vector3) {
    return p.applyMatrix4(this.uniform.value[i]);
  }
}

/** 輪(点の数が同じ)を順につないだ、角ばった立体。paint(i, j) で、i 番目の帯の j 番目の面だけ色を変えられる(ふたは i = -1 と、輪の数-1) */
export function solid(k: Kit, rings: Ring[], color: number, paint?: (i: number, j: number) => number | undefined) {
  const pal = [color];
  const at = (i: number, j: number) => {
    const c = paint?.(i, j) ?? color, n = pal.indexOf(c);
    return n < 0 ? pal.push(c) - 1 : n;
  };
  const g = outward(loft(rings, { kind: at, capA: at(-1, 0), capB: at(rings.length - 1, 0) }));
  const p = g.getAttribute('position').array, kind = g.getAttribute('aKind').array;
  pal.forEach((c, n) => {
    const out: number[] = [];
    for (let i = 0; i < kind.length; i += 3) if (kind[i] === n) for (let q = 0; q < 9; q++) out.push(p[i * 3 + q]);
    if (out.length) k.tris(out, c);
  });
}

/** 断面(x, y)を z 方向へ通した角材。s = -1 で左舷側に写す。両端は bevel だけ絞って面を取る */
export function bar(k: Kit, sec: P2[], s: number, z0: number, z1: number, bevel: number, color: number, paint?: (i: number, j: number) => number | undefined) {
  const cx = sec.reduce((a, p) => a + p[0], 0) / sec.length, cy = sec.reduce((a, p) => a + p[1], 0) / sec.length;
  const ring = (z: number, f: number) => sec.map(([x, y]) => V(s * (cx + (x - cx) * f), cy + (y - cy) * f, z));
  solid(k, bevel ? [ring(z0, 0.8), ring(z0 + bevel, 1), ring(z1 - bevel, 1), ring(z1, 0.8)] : [ring(z0, 1), ring(z1, 1)], color, paint);
}

/** 板。(u, v) の多角形に厚みを付け、表の縁を面取りする。m で船の中に置く。w=0 が裏で、表が +w */
export function plate(k: Kit, poly: P2[], thick: number, bevel: number, m: Matrix4, color: number, edge = color) {
  const cx = poly.reduce((a, p) => a + p[0], 0) / poly.length, cy = poly.reduce((a, p) => a + p[1], 0) / poly.length;
  const ring = (w: number, inset: number) => poly.map(([u, v]) => {
    const du = u - cx, dv = v - cy, f = 1 - inset / Math.max(0.01, Math.hypot(du, dv));
    return V(cx + du * f, cy + dv * f, w).applyMatrix4(m);
  });
  solid(k, [ring(0, 0), ring(thick - bevel, 0), ring(thick, bevel * 1.4)], color, (i) => (i === 1 ? edge : undefined));
}

/** 多角形に沿った壁だけ(ふたなし)。上端の高さは場所で変えられる */
export function wall(k: Kit, poly: P2[], y0: number, top: (x: number, z: number) => number, color: number) {
  const p = ShapeUtils.area(poly.map((q) => new Vector2(...q))) < 0 ? [...poly].reverse() : poly, pos: number[] = [];
  p.forEach((a, i) => {
    const b = p[(i + 1) % p.length];
    const A = [a[0], y0, a[1]], B = [b[0], y0, b[1]], D = [a[0], top(...a), a[1]], E = [b[0], top(...b), b[1]];
    pos.push(...A, ...E, ...B, ...A, ...D, ...E);
  });
  k.tris(pos, color);
}
/** 多角形の面。up なら上向き */
export function lid(k: Kit, poly: P2[], y: number, up: boolean, color: number) {
  const pos: number[] = [];
  for (const t of ShapeUtils.triangulateShape(poly.map((q) => new Vector2(...q)), [])) {
    const [a, b, c] = t.map((i) => poly[i]), cw = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0;
    for (const q of cw === up ? [a, c, b] : [a, b, c]) pos.push(q[0], y, q[1]);
  }
  k.tris(pos, color);
}

export const mirrored = (p: P2[]) => p.map(([x, z]) => [-x, z] as P2);
export const shifted = (p: P2[], x: number, z: number) => p.map((q) => [q[0] + x, q[1] + z] as P2);
/** 正 n 角形。r は中心から辺までの長さ。最初の辺が艦首を向く */
export const ngon = (n: number, r: number, x = 0, z = 0): P2[] => Array.from({ length: n }, (_, i) => {
  const a = ((i - 0.5) / n) * Math.PI * 2, R = r / Math.cos(Math.PI / n);
  return [x + Math.sin(a) * R, z - Math.cos(a) * R];
});

const hex = new Color();
/** 光の帯や粒に使う、明るさを掛けた色 */
export const glow = (c: number, k = 1): [number, number, number] => {
  hex.set(c);
  return [hex.r * k, hex.g * k, hex.b * k];
};
