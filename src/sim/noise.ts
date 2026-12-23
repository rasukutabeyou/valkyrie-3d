/** 乱数とノイズ。シードが同じなら必ず同じ地形になる。 */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hash = (x: number, y: number, s: number) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
};

const grad = (h: number, x: number, y: number) => {
  const a = (h & 255) * (Math.PI / 128);
  return Math.cos(a) * x + Math.sin(a) * y;
};

/** 2D 勾配ノイズ。おおむね -1..1 */
export function noise2(x: number, y: number, seed = 0) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
  const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
  const a = grad(hash(xi, yi, seed), xf, yf);
  const b = grad(hash(xi + 1, yi, seed), xf - 1, yf);
  const c = grad(hash(xi, yi + 1, seed), xf, yf - 1);
  const d = grad(hash(xi + 1, yi + 1, seed), xf - 1, yf - 1);
  return 1.5 * (a + (b - a) * u + (c - a + (a - b - c + d) * u) * v);
}

export function fbm(x: number, y: number, oct: number, seed = 0) {
  let sum = 0, amp = 0.5, f = 1;
  for (let i = 0; i < oct; i++) {
    sum += amp * noise2(x * f, y * f, seed + i * 17);
    amp *= 0.5;
    f *= 2.03;
  }
  return sum;
}

/** 尾根のとがったノイズ 0..1 */
export function ridged(x: number, y: number, oct: number, seed = 0) {
  let sum = 0, amp = 0.55, f = 1, w = 1;
  for (let i = 0; i < oct; i++) {
    const n = 1 - Math.abs(noise2(x * f, y * f, seed + i * 31));
    const r = n * n * w;
    w = Math.min(1, r * 1.6);
    sum += r * amp;
    amp *= 0.5;
    f *= 2.07;
  }
  return Math.min(1, sum);
}

export const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** フレームレートに左右されない指数追従の係数 */
export const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
