import { rng } from './noise';

/** 絵(雲、海、機体の汚れ)と計算(雲の中にいるか)の両方で使う、端がつながるノイズの画像 */

/** 端がつながる勾配ノイズ */
export function periodicNoise(seed: number, period: number) {
  const r = rng(seed);
  const g = Array.from({ length: period * period }, () => r() * Math.PI * 2);
  const f = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  return (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const at = (ix: number, iy: number) => {
      const a = g[(((yi + iy) % period + period) % period) * period + (((xi + ix) % period) + period) % period];
      return Math.cos(a) * (xf - ix) + Math.sin(a) * (yf - iy);
    };
    const u = f(xf), v = f(yf);
    const a = at(0, 0), b = at(1, 0), c = at(0, 1), d = at(1, 1);
    return 1.5 * (a + (b - a) * u + (c - a + (a - b - c + d) * u) * v);
  };
}

function periodicWorley(seed: number, period: number) {
  const r = rng(seed);
  const p = Array.from({ length: period * period }, () => [r(), r()]);
  return (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    let m = 9;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const c = p[(((yi + j) % period + period) % period) * period + (((xi + i) % period) + period) % period];
      const dx = xi + i + c[0] - x, dy = yi + j + c[1] - y;
      m = Math.min(m, dx * dx + dy * dy);
    }
    return Math.sqrt(m);
  };
}

/** ノイズの画像の1辺 */
export const NOISE_SIZE = 256;
let map: Uint8Array | null = null;
/** R: 大きなうねり / G: 粒状(Worley fbm) / B: 細かいざらつき / A: 中くらい。どれも平均は約0.5 */
export function noiseMap() {
  if (map) return map;
  const S = NOISE_SIZE;
  const per = [4, 8, 16, 32, 64].map((p, i) => ({ p, n: periodicNoise(100 + i, p) }));
  const wor = [6, 12, 24].map((p, i) => ({ p, n: periodicWorley(200 + i, p) }));
  const d = new Uint8Array(S * S * 4);
  const oct = (u: number, v: number, a: number, b: number) => {
    let s = 0, amp = 0.6;
    for (let i = a; i < b; i++) { s += per[i].n(u * per[i].p, v * per[i].p) * amp; amp *= 0.5; }
    return s;
  };
  const q = (x: number) => Math.max(0, Math.min(255, Math.round(x * 255)));
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = (y * S + x) * 4;
    let w = 0, amp = 0.6;
    for (const o of wor) { w += (1 - o.n(u * o.p, v * o.p)) * amp; amp *= 0.45; }
    d[i] = q(0.5 + oct(u, v, 0, 5) * 0.62);
    d[i + 1] = q((w - 0.25) * 1.05);
    d[i + 2] = q(0.5 + oct(u, v, 3, 5) * 0.75);
    d[i + 3] = q(0.5 + oct(u, v, 1, 5) * 0.65);
  }
  return (map = d);
}

/** 画像の c 番目の色を、つながった面として読む(シェーダーの texture2D と同じ読み方) */
export function readNoise(u: number, v: number, c: number) {
  const S = NOISE_SIZE, d = noiseMap(), x = u * S - 0.5, y = v * S - 0.5, xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const at = (i: number, j: number) => d[((((yi + j) % S) + S) % S * S + (((xi + i) % S) + S) % S) * 4 + c];
  return ((at(0, 0) * (1 - fx) + at(1, 0) * fx) * (1 - fy) + (at(0, 1) * (1 - fx) + at(1, 1) * fx) * fy) / 255;
}
