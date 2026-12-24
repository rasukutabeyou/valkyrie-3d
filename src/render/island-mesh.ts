import { BufferAttribute, BufferGeometry } from 'three';
import { clamp } from '../sim/noise';
import { atmo } from './atmosphere';

/** 崖用: 東西と南北の2面から投影して混ぜる。縦に伸びたり渦を巻いたりしない */
export const CLIFF_GLSL = /* glsl */ `
vec4 cliffTex(vec3 p, vec2 scale, vec3 n) {
  float k = smoothstep(0.25, 0.75, abs(n.z) / (abs(n.x) + abs(n.z) + 1e-4));
  return mix(texture2D(uNoise, p.zy / scale), texture2D(uNoise, p.xy / scale + 0.31), k);
}`;

/** 島1つの高さを、正方形の格子で調べたもの。n は1辺の升目の数、step は升目の大きさ(m) */
export interface Field {
  n: number;
  step: number;
  h: Float32Array;
  /** 格子の間は、なめらかに補う */
  sample(x: number, z: number): number;
}

export function field(at: (x: number, z: number) => number, x0: number, z0: number, size: number, n: number): Field {
  const N = n + 1, step = size / n, h = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) h[j * N + i] = at(x0 + i * step, z0 + j * step);
  return {
    n, step, h,
    sample(x, z) {
      const fx = clamp((x - x0) / step, 0, n - 0.001), fz = clamp((z - z0) / step, 0, n - 0.001), i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
      const a = h[j * N + i], b = h[j * N + i + 1], c = h[(j + 1) * N + i], e = h[(j + 1) * N + i + 1];
      return a + (b - a) * u + (c - a) * v + (a - b - c + e) * u * v;
    },
  };
}

/** 日の当たり方(1 で日なた)と、まわりに囲まれた暗さ(1 で開けた所)を、頂点ごとに求める。R: 囲まれ具合を見る半径(m) */
export function bakeLight(pos: ArrayLike<number>, f: Field, R: number) {
  const sun = atmo.uSunDir.value, count = pos.length / 3, out = new Float32Array(count * 2);
  for (let k = 0; k < count; k++) {
    const x = pos[k * 3], y = pos[k * 3 + 1], z = pos[k * 3 + 2];
    let lit = 1, occ = 0;
    if (y > -9) for (let s = 1; s <= 22; s++) {
      const r = s * s * f.step * 0.32, over = f.sample(x + sun.x * r, z + sun.z * r) - (y + 1 + sun.y * r);
      if (over > 0) lit = Math.min(lit, 1 - clamp(over / (2 + r * 0.05), 0, 1));
      if (lit <= 0) break;
    }
    if (y > -2) for (let a = 0; a < 8; a++) {
      const q = (a / 8) * Math.PI * 2;
      occ += clamp((f.sample(x + Math.cos(q) * R, z + Math.sin(q) * R) - y) / R, 0, 1.4);
    }
    out[k * 2] = lit;
    out[k * 2 + 1] = 1 - clamp(occ / 8, 0, 1) * 0.72;
  }
  return new BufferAttribute(out, 2);
}

/** 急な面と緩い面で、頂点を分ける。崖の縁で法線が混ざらず、角がはっきり立つ。steep: 急とみなす法線の上向き成分 */
export function splitCliffs(pos: Float32Array, tris: number[], steep = 0.62) {
  const out: number[] = [], idx: number[] = [], seen = new Map<number, number>();
  for (let i = 0; i < tris.length; i += 3) {
    const [a, b, c] = [tris[i] * 3, tris[i + 1] * 3, tris[i + 2] * 3];
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz);
    if (l < 1e-6) continue;
    const kind = ny / l < steep ? 1 : 0;
    for (let k = 0; k < 3; k++) {
      const key = tris[i + k] * 2 + kind;
      let v = seen.get(key);
      if (v === undefined) {
        seen.set(key, (v = out.length / 3));
        out.push(pos[tris[i + k] * 3], pos[tris[i + k] * 3 + 1], pos[tris[i + k] * 3 + 2]);
      }
      idx.push(v);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(out), 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** 格子を三角形に分ける。対角線は、高さの差が小さいほうに引く。海の中の升目は描かない */
export function gridTriangles(h: ArrayLike<number>, nu: number, nv: number, wrap = false) {
  const N = nu + 1, idx: number[] = [];
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * N + i, b = wrap && i === nu - 1 ? j * N : a + 1, c = a + N, e = b + N;
    if (Math.max(h[a], h[b], h[c], h[e]) < -9) continue;
    if (Math.abs(h[a] - h[e]) < Math.abs(h[b] - h[c])) idx.push(a, c, e, a, e, b);
    else idx.push(a, c, b, b, c, e);
  }
  return idx;
}
