import type { IslandDef, StageDef } from '../data/stages';
import { noise2, rng, smoothstep } from '../sim/noise';
import { Terrain } from '../sim/terrain';

/** 絵の大きさ(画素)と、左右に見える角度(rad) */
const W = 184, H = 112, WIDE = 0.86;
type Rgb = [number, number, number];
const rgb = (c: number): Rgb => [(c >> 16) & 255, (c >> 8) & 255, c & 255];
const mix = (a: Rgb, b: Rgb, k: number): Rgb => [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * k) as Rgb;
const css = (c: Rgb, a = 1) => `rgba(${c.map((v) => Math.max(0, Math.min(255, Math.round(v)))).join(',')},${a})`;

/** 岩肌の色。明るい面と、暗い面 */
const SKIN: Record<IslandDef['kind'], [Rgb, Rgb]> = {
  green: [[132, 146, 84], [58, 78, 52]], ridge: [[176, 134, 104], [88, 66, 62]], stack: [[176, 134, 104], [88, 66, 62]],
  berg: [[238, 226, 226], [112, 156, 192]], horn: [[238, 226, 226], [112, 156, 192]],
  basalt: [[76, 62, 62], [26, 21, 23]], slag: [[70, 56, 56], [30, 23, 24]], cone: [[72, 54, 52], [32, 23, 24]], rim: [[62, 40, 38], [40, 25, 25]],
};

const drawn = new Map<string, string>();

/** 空域の小さな絵。母艦から北を見た眺めを、その空域の地形と空の色から描く。同じ空域なら、描くのは1回だけ */
export function stageArt(s: StageDef) {
  const img = document.createElement('img');
  img.alt = '';
  img.width = W / 2;
  img.height = H / 2;
  if (!drawn.has(s.id)) drawn.set(s.id, paint(s).toDataURL());
  img.src = drawn.get(s.id)!;
  return img;
}

function paint(s: StageDef) {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!, r = rng(s.seed), lava = s.surface === 'lava', ice = !!s.sea.ice, line = Math.round(H * (s.sky.aurora || lava ? 0.66 : 0.6));
  const top = rgb(s.sky.zenith), low = rgb(s.sky.horizon), glow = rgb(s.sky.glow), px = (a: number) => (0.5 + a / WIDE / 2) * W;
  const sky = g.createLinearGradient(0, 0, 0, line);
  sky.addColorStop(0, css(mix(top, low, 0.12)));
  sky.addColorStop(1, css(low));
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);

  // 太陽。絵の外にあるときは、近いほうの端を染める
  const az = Math.atan2(Math.sin((s.sun.azimuth * Math.PI) / 180), Math.cos((s.sun.azimuth * Math.PI) / 180)), sx = Math.max(-W * 0.1, Math.min(W * 1.1, px(az))), sy = line - Math.min(line * 0.72, s.sun.elevation * 2.1);
  if (!lava) {
    const halo = g.createRadialGradient(sx, sy, 0, sx, sy, W * 0.62);
    halo.addColorStop(0, css(mix(glow, [255, 255, 255], 0.35), 0.95));
    halo.addColorStop(0.3, css(glow, 0.5));
    halo.addColorStop(1, css(glow, 0));
    g.fillStyle = halo;
    g.fillRect(0, 0, W, line);
    g.fillStyle = '#fffbe9';
    g.beginPath();
    g.arc(sx, sy, 7, 0, 7);
    g.fill();
  }
  if (s.sky.aurora) aurora(g, line);
  clouds(g, s, r, line);

  // 足もとの面
  const near = lava ? [30, 18, 18] as Rgb : mix(rgb(s.sea.deep), rgb(s.sea.shallow), 0.3), sea = g.createLinearGradient(0, line, 0, H);
  sea.addColorStop(0, css(mix(near, lava ? [190, 70, 24] : low, lava ? 0.55 : 0.55)));
  sea.addColorStop(0.55, css(near));
  g.fillStyle = sea;
  g.fillRect(0, line, W, H - line);
  if (lava || ice) plates(g, r, line, lava);
  else if (sx > 0 && sx < W) for (let y = line + 1; y < H; y += 3) {
    // 日の光の帯
    g.fillStyle = css(mix(glow, [255, 255, 255], 0.5), 0.75 * (1 - (y - line) / (H - line)) + 0.12);
    const w = 5 + (y - line) * 0.3 + r() * 5;
    g.fillRect(sx - w + (r() - 0.5) * 7, y, w * 2, 1.7);
  }
  land(g, s, line, sx, low);
  return c;
}

/** 島の並び。手前から奥へたどり、見えているところだけを塗る */
function land(g: CanvasRenderingContext2D, s: StageDef, line: number, sx: number, low: Rgb) {
  const t = new Terrain(s.islands, s.seed), eye = { x: 0, y: 60, z: -500 }, tall = (W / WIDE) * 1.7;
  const kindAt = (x: number, z: number) => s.islands.reduce((a, d) => {
    const k = d.kind === 'rim' ? 3 : Math.hypot(x - d.x, z - d.z) / Math.max(d.rx, d.rz ?? d.rx);
    return k < a.k ? { k, kind: d.kind } : a;
  }, { k: 9, kind: s.islands[0].kind }).kind;
  for (let i = 0; i < W; i++) {
    const a = ((i + 0.5) / W - 0.5) * WIDE * 2, sin = Math.sin(a), cos = Math.cos(a);
    let top = line;
    for (let d = 500; d < 12500; d *= 1.028) {
      const x = eye.x + sin * d, z = eye.z - cos * d, h = t.land(x, z);
      if (h <= 0) continue;
      const y = line - ((h - eye.y) / d) * tall, foot = Math.min(line + (eye.y / d) * tall, H);
      if (y >= top && top < line) continue;
      const [light, dark] = SKIN[kindAt(x, z)], turn = (t.land(x + cos * 14, z + sin * 14) - t.land(x - cos * 14, z - sin * 14)) / 28;
      const lit = Math.max(0, Math.min(1, 0.5 - Math.max(-1.2, Math.min(1.2, turn)) * 0.38 * Math.sign(sx - i))), far = smoothstep(2200, 11000, d) * 0.62;
      const from = top === line ? foot : top;
      if (from <= y) continue;
      g.fillStyle = css(mix(mix(dark, light, lit), low, far));
      g.fillRect(i, y, 1, from - y);
      // 溶岩に触れるところは、赤く光る
      if (s.surface === 'lava' && top === line) {
        g.fillStyle = css([255, 122, 38], 0.95 - far * 0.5);
        g.fillRect(i, foot - 2, 1, 2.4);
      }
      top = Math.min(top, y);
    }
  }
}

/** 流氷か、溶岩の割れ目。遠くほど平たく細かい */
function plates(g: CanvasRenderingContext2D, r: () => number, line: number, lava: boolean) {
  for (let k = 0; k < (lava ? 30 : 46); k++) {
    const v = r() ** 0.7, y = line + 2 + v * (H - line - 2), x = r() * W * 1.2 - W * 0.1, w = 5 + v * 34 * (0.6 + r() * 0.8), h = w * (0.12 + v * 0.16);
    g.beginPath();
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2, q = 0.72 + r() * 0.4;
      g.lineTo(x + Math.cos(a) * w * q, y + Math.sin(a) * h * q);
    }
    g.closePath();
    if (lava) {
      g.strokeStyle = css(mix([255, 96, 20], [255, 190, 74], r()), 0.5 + v * 0.45);
      g.lineWidth = 0.7 + v * 1.5;
      g.stroke();
    } else {
      g.fillStyle = css(mix([120, 144, 184], [206, 218, 236], 0.25 + v * 0.75));
      g.fill();
    }
  }
}

function aurora(g: CanvasRenderingContext2D, line: number) {
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < W; i++) {
    const u = i / W, y = line * (0.62 - 0.16 * Math.sin(u * 5.2 + 0.4) - 0.07 * Math.sin(u * 13)), k = 0.35 + 0.65 * smoothstep(-0.25, 0.5, noise2(u * 17, 3, 5)), h = line * (0.42 + 0.2 * noise2(u * 6, 9, 5));
    const beam = g.createLinearGradient(0, y - h, 0, y);
    beam.addColorStop(0, 'rgba(110,60,190,0)');
    beam.addColorStop(0.45, `rgba(70,110,170,${0.3 * k})`);
    beam.addColorStop(0.93, `rgba(70,226,160,${0.82 * k})`);
    beam.addColorStop(1, 'rgba(60,200,150,0)');
    g.fillStyle = beam;
    g.fillRect(i, y - h, 1, h);
  }
  g.globalCompositeOperation = 'source-over';
}

function clouds(g: CanvasRenderingContext2D, s: StageDef, r: () => number, line: number) {
  const n = Math.round(s.cloud.coverage * 16), under = s.surface === 'lava' ? [214, 88, 44] as Rgb : mix(rgb(s.sky.glow), [255, 255, 255], 0.55), shade = s.surface === 'lava' ? [70, 40, 38] as Rgb : mix(rgb(s.sky.horizon), rgb(s.sky.zenith), 0.22);
  for (let k = 0; k < n; k++) {
    const x = r() * W, y = line * (0.16 + 0.6 * r()), w = (9 + r() * 15) * (s.cloud.coverage > 0.5 ? 1.35 : 1);
    for (let i = 0; i < 6; i++) {
      const bx = x + (i - 2.5) * w * 0.42, b = w * (0.34 + 0.2 * Math.sin(i * 1.3 + k)), fill = g.createLinearGradient(0, y - b, 0, y + b * 0.6);
      fill.addColorStop(0, css(s.surface === 'lava' ? shade : [255, 252, 246], 0.92));
      fill.addColorStop(1, css(s.surface === 'lava' ? under : mix(under, shade, 0.6), 0.88));
      g.fillStyle = fill;
      g.beginPath();
      g.ellipse(bx, y, b * 1.25, b * 0.66, 0, 0, 7);
      g.fill();
    }
  }
}
