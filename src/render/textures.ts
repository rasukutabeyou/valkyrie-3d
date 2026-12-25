import { CanvasTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, RepeatWrapping, SRGBColorSpace, UnsignedByteType } from 'three';
import { rng } from '../sim/noise';
import { NOISE_SIZE, noiseMap, periodicNoise } from '../sim/noise-map';

const finish = (data: Uint8Array, size: number) => {
  const t = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
};

let noiseTex: DataTexture | null = null;
/** 端がつながる汎用ノイズ。中身は sim/noise-map.ts */
export const noiseTexture = () => (noiseTex ??= finish(noiseMap(), NOISE_SIZE));

let waterTex: DataTexture | null = null;
/** 海面のさざ波。xy = 傾き(0.5中心)、z = 高さ */
export function waterTexture() {
  if (waterTex) return waterTex;
  const S = 256;
  const r = rng(77);
  // 整数の波数だけを足すので端がつながる
  const waves = Array.from({ length: 46 }, () => {
    const k = 2 + Math.floor(Math.pow(r(), 1.6) * 22);
    const a = (r() - 0.5) * 2.4 + 0.6;
    const kx = Math.round(Math.cos(a) * k), ky = Math.round(Math.sin(a) * k);
    const len = Math.max(1, Math.hypot(kx, ky));
    return { kx, ky, amp: 1 / Math.pow(len, 1.15), ph: r() * 6.283 };
  });
  const h = new Float32Array(S * S);
  let max = 0;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let s = 0;
    for (const w of waves) {
      const t = Math.sin(((w.kx * x + w.ky * y) / S) * Math.PI * 2 + w.ph);
      s += w.amp * (1 - 2 * Math.pow(1 - (t * 0.5 + 0.5), 1.5));
    }
    h[y * S + x] = s;
    max = Math.max(max, Math.abs(s));
  }
  const d = new Uint8Array(S * S * 4);
  const at = (x: number, y: number) => h[((y + S) % S) * S + ((x + S) % S)] / max;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = (y * S + x) * 4;
    const dx = (at(x + 1, y) - at(x - 1, y)) * 4.5, dy = (at(x, y + 1) - at(x, y - 1)) * 4.5;
    d[i] = Math.max(0, Math.min(255, 127.5 + dx * 127.5));
    d[i + 1] = Math.max(0, Math.min(255, 127.5 + dy * 127.5));
    d[i + 2] = Math.max(0, Math.min(255, 127.5 + at(x, y) * 127.5));
    d[i + 3] = 255;
  }
  return (waterTex = finish(d, S));
}

/** 端がつながる、割れた板の敷き詰め。板の端までの距離(板の大きさが約1)を返し、板ごとの乱数を id に残す */
function periodicPlates(seed: number, period: number) {
  const r = rng(seed), p = Float32Array.from({ length: period * period * 3 }, (_, i) => (i % 3 === 2 ? r() : 0.12 + r() * 0.76)), out = { id: 0, edge };
  // 中心の番号を、端をまたいで引けるようにしておく
  const wrap = Int32Array.from({ length: period + 6 }, (_, i) => (i - 3 + period) % period);
  function edge(x: number, y: number) {
    const xi = Math.floor(x) % period, yi = Math.floor(y) % period, fx = x - Math.floor(x), fy = y - Math.floor(y);
    let near = 9, cx = 0, cy = 0, least = 9;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const o = (wrap[yi + j + 3] * period + wrap[xi + i + 3]) * 3, dx = i + p[o] - fx, dy = j + p[o + 1] - fy, d = dx * dx + dy * dy;
      if (d < near) {
        near = d;
        cx = dx;
        cy = dy;
        out.id = p[o + 2];
      }
    }
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
      const o = (wrap[yi + j + 3] * period + wrap[xi + i + 3]) * 3, dx = i + p[o] - fx, dy = j + p[o + 1] - fy, ex = dx - cx, ey = dy - cy, l = ex * ex + ey * ey;
      if (l > 1e-6) least = Math.min(least, ((dx + cx) * ex + (dy + cy) * ey) / 2 / Math.sqrt(l));
    }
    return least;
  }
  return out;
}

let platesTex: DataTexture | null = null;
/** 割れた板。流氷と溶岩の殻に使う。R: 大きな板の端までの距離(0 が割れ目) G: 板ごとの乱数 B: 中の細かいひびまでの距離 A: 表面のざらつき */
export function platesTexture() {
  if (platesTex) return platesTex;
  const S = 512, big = periodicPlates(311, 7), fine = periodicPlates(312, 23), bend = [periodicNoise(313, 14), periodicNoise(314, 14)], rough = [32, 64].map((p, i) => ({ p, n: periodicNoise(320 + i, p) }));
  const d = new Uint8Array(S * S * 4), q = (x: number) => Math.max(0, Math.min(255, Math.round(x * 255)));
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = (y * S + x) * 4, bx = bend[0](u * 14, v * 14) * 0.02, by = bend[1](u * 14, v * 14) * 0.02;
    // 端をまたいでも負にならないよう、1枚ぶん先で調べる
    d[i] = q(big.edge((u + bx + 1) * 7, (v + by + 1) * 7) * 1.9);
    d[i + 1] = q(big.id);
    d[i + 2] = q(fine.edge((u + bx + 1) * 23, (v + by + 1) * 23) * 1.9);
    d[i + 3] = q(0.5 + rough[0].n(u * 32, v * 32) * 0.4 + rough[1].n(u * 64, v * 64) * 0.22);
  }
  return (platesTex = finish(d, S));
}

/** Canvas に描いた絵をテクスチャにする。color=true なら sRGB */
export function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, color = true) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!, w, h);
  const t = new CanvasTexture(c);
  if (color) t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
