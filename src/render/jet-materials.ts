import { AdditiveBlending, Color, DoubleSide, MeshPhysicalMaterial, MeshStandardMaterial, RepeatWrapping, ShaderMaterial, Vector3, Vector4, type Texture } from 'three';
import { partById, type BodyId } from '../data/parts';
import { rng } from '../sim/noise';
import type { Airframe } from './airframe';
import { patchMaterial } from './atmosphere';
import { canvasTexture } from './textures';

/** 材質番号。頂点属性 aKind に入れ、1つのマテリアルで塗り分ける */
export const K = {
  paint: 0, accent: 1, dark: 2, black: 3, white: 4, tyre: 5, nozzle: 6, chrome: 7,
  screen: 8, red: 9, green: 10, lamp: 11, strip: 12, suit: 13, helmet: 14, visor: 15,
  band: 16, strobe: 17, seat: 18, missile: 19,
  // 外付けの部品用。hot は砲身の熱、reso と copper はアフターバーナーの強さ(vPower)で光り方が変わる
  steel: 20, copper: 21, coolant: 22, hot: 23, reso: 24,
} as const;

/** 色を15ビットに詰めた材質番号。tint はその色の塗料、glow はその色に光る面 */
const pack = (c: number) => (((c >> 19) & 31) << 10) | (((c >> 11) & 31) << 5) | ((c >> 3) & 31);
export const tint = (c: number) => 64 + pack(c);
export const glow = (c: number) => 64 + 32768 + pack(c);

/** パネルラインの敷き詰めテクスチャ。1枚 = 4m四方。R: 溝 G: パネルごとの濃淡 B: 汚れ */
let panelTex: Texture | null = null;
function panelTexture() {
  if (panelTex) return panelTex;
  const S = 1024;
  panelTex = canvasTexture(S, S, (g) => {
    const r = rng(4242);
    g.fillStyle = '#000';
    g.fillRect(0, 0, S, S);
    g.globalCompositeOperation = 'lighter';
    const cells: [number, number, number, number][] = [];
    const split = (x: number, y: number, w: number, h: number, d: number) => {
      const big = Math.max(w, h);
      if (d > 6 || big < 130 || (big < 330 && r() < 0.28)) { cells.push([x, y, w, h]); return; }
      const t = Math.round((0.3 + r() * 0.4) * (w > h ? w : h) / 16) * 16;
      if (w > h) { split(x, y, t, h, d + 1); split(x + t, y, w - t, h, d + 1); }
      else { split(x, y, w, t, d + 1); split(x, y + t, w, h - t, d + 1); }
    };
    split(0, 0, S, S, 0);
    for (const [x, y, w, h] of cells) {
      g.fillStyle = `rgb(0,${Math.round(96 + r() * 64)},0)`;
      g.fillRect(x, y, w, h);
      g.fillStyle = 'rgb(205,0,0)';
      g.fillRect(x, y, w, 2.4);
      g.fillRect(x, y, 2.4, h);
      // リベット
      g.fillStyle = 'rgb(82,0,0)';
      for (let i = 14; i < w - 8; i += 15) { g.fillRect(x + i, y + 9, 2.2, 2.2); if (h > 60) g.fillRect(x + i, y + h - 9, 2.2, 2.2); }
      for (let i = 14; i < h - 8; i += 15) { g.fillRect(x + 9, y + i, 2.2, 2.2); if (w > 60) g.fillRect(x + w - 9, y + i, 2.2, 2.2); }
      // 点検口
      if (w > 90 && h > 90 && r() < 0.5) {
        const cw = 34 + r() * 30, ch = 24 + r() * 26, cx = x + 24 + r() * (w - cw - 48), cy = y + 24 + r() * (h - ch - 48);
        g.strokeStyle = 'rgb(130,0,0)';
        g.lineWidth = 1.8;
        g.beginPath();
        g.roundRect(cx, cy, cw, ch, 7);
        g.stroke();
      }
    }
    // 汚れは端をまたいで描き、つなぎ目を消す
    const wrap = (f: (dx: number, dy: number) => void) => { for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) f(dx, dy); };
    for (let i = 0; i < 70; i++) {
      const x = r() * S, y = r() * S, rad = 40 + r() * 150, a = 0.08 + r() * 0.16;
      wrap((dx, dy) => {
        const q = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, rad);
        q.addColorStop(0, `rgba(0,0,255,${a})`);
        q.addColorStop(1, 'rgba(0,0,255,0)');
        g.fillStyle = q;
        g.fillRect(x + dx - rad, y + dy - rad, rad * 2, rad * 2);
      });
    }
    for (let i = 0; i < 90; i++) {
      const x = r() * S, y = r() * S, len = 40 + r() * 170, w = 2 + r() * 7;
      wrap((dx, dy) => {
        const q = g.createLinearGradient(0, y + dy, 0, y + dy + len);
        q.addColorStop(0, `rgba(0,0,255,${0.25 + r() * 0.2})`);
        q.addColorStop(1, 'rgba(0,0,255,0)');
        g.fillStyle = q;
        g.fillRect(x + dx, y + dy, w, len);
      });
    }
  }, false);
  panelTex.wrapS = panelTex.wrapT = RepeatWrapping;
  return panelTex;
}

/** デカール1枚の中の区画 [x, y, w, h] (px, 1024四方) */
export const DECAL = {
  modex: [0, 0, 512, 384],
  tail: [512, 0, 512, 512],
  name: [0, 384, 512, 96],
  unit: [0, 480, 512, 80],
  emblem: [0, 576, 256, 256],
  rescue: [256, 576, 256, 96],
  danger: [256, 672, 256, 96],
  nostep: [512, 512, 256, 64],
  tick: [512, 576, 256, 64],
  smallModex: [256, 768, 256, 192],
} as const;
export type DecalId = keyof typeof DECAL;

let decalTex: Texture | null = null;
/** R: 識別色のインク G: 下面色のインク(抜き) */
function decalTexture() {
  if (decalTex) return decalTex;
  decalTex = canvasTexture(1024, 1024, (g) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, 1024, 1024);
    const ink = '#f00';
    const within = (id: DecalId, f: (w: number, h: number) => void) => {
      const [x, y, w, h] = DECAL[id];
      g.save();
      g.translate(x, y);
      g.beginPath();
      g.rect(0, 0, w, h);
      g.clip();
      g.fillStyle = g.strokeStyle = ink;
      f(w, h);
      g.restore();
    };
    // 軍用の角ばった数字「8」。フォントに頼らず形で描く
    const eight = (x: number, y: number, w: number, h: number, t: number) => {
      const c = w * 0.2;
      const oct = (x0: number, y0: number, w0: number, h0: number, k: number) => {
        g.moveTo(x0 + k, y0); g.lineTo(x0 + w0 - k, y0); g.lineTo(x0 + w0, y0 + k); g.lineTo(x0 + w0, y0 + h0 - k);
        g.lineTo(x0 + w0 - k, y0 + h0); g.lineTo(x0 + k, y0 + h0); g.lineTo(x0, y0 + h0 - k); g.lineTo(x0, y0 + k); g.closePath();
      };
      const mid = h * 0.5;
      g.beginPath();
      oct(x, y, w, mid + t / 2, c);
      oct(x + t, y + t, w - t * 2, mid - t * 1.5, c * 0.45);
      oct(x, y + mid - t / 2, w, mid + t / 2, c);
      oct(x + t, y + mid + t / 2, w - t * 2, mid - t * 1.5, c * 0.45);
      g.fill('evenodd');
      g.beginPath();
      g.rect(x + c, y + mid - t / 2, w - c * 2, t);
      g.fill();
    };
    const modex = (w: number, h: number) => { eight(w * 0.07, h * 0.06, w * 0.4, h * 0.88, w * 0.105); eight(w * 0.53, h * 0.06, w * 0.4, h * 0.88, w * 0.105); };
    within('modex', modex);
    within('smallModex', modex);
    /** 羽根の紋章。戦乙女の兜の翼 */
    const wing = (cx: number, cy: number, s: number) => {
      for (let i = 0; i < 5; i++) {
        const y = cy - s * 0.42 + i * s * 0.2, len = s * (1.05 - i * 0.17);
        g.beginPath();
        g.moveTo(cx - s * 0.42 + i * s * 0.02, y + s * 0.13);
        g.lineTo(cx - s * 0.36 + len, y - s * 0.12 + i * s * 0.03);
        g.lineTo(cx - s * 0.42 + len * 0.78, y + s * 0.13);
        g.closePath();
        g.fill();
      }
    };
    within('tail', (w, h) => {
      g.save();
      g.translate(w * 0.5, h * 0.5);
      wing(-w * 0.06, 0, w * 0.62);
      g.restore();
    });
    within('emblem', (w, h) => {
      g.lineWidth = 16;
      g.beginPath();
      g.arc(w / 2, h / 2, w * 0.42, 0, 7);
      g.stroke();
      wing(w * 0.45, h * 0.52, w * 0.52);
    });
    const text = (s: string, size: number, x: number, y: number, max: number, weight = 700) => {
      g.font = `${weight} ${size}px "Barlow Condensed","Arial Narrow","Helvetica Neue",Arial,sans-serif`;
      g.textBaseline = 'middle';
      g.fillText(s, x, y, max);
    };
    within('name', (w, h) => text('VALKYRIE', 92, 10, h * 0.54, w - 20));
    within('unit', (w, h) => text('VFA-88  CVN-88', 66, 10, h * 0.54, w - 20));
    within('rescue', (w, h) => {
      g.beginPath();
      g.moveTo(4, h / 2); g.lineTo(58, 12); g.lineTo(58, 32); g.lineTo(w - 6, 32); g.lineTo(w - 6, h - 32); g.lineTo(58, h - 32); g.lineTo(58, h - 12);
      g.closePath();
      g.fill();
      g.globalCompositeOperation = 'destination-out';
      g.globalCompositeOperation = 'source-over';
      g.fillStyle = '#000';
      text('RESCUE', 30, 84, h / 2 + 1, 140);
    });
    within('danger', (w, h) => {
      g.lineWidth = 5;
      g.beginPath();
      g.moveTo(44, 14); g.lineTo(78, h - 16); g.lineTo(10, h - 16); g.closePath();
      g.stroke();
      text('DANGER', 38, 92, h * 0.38, 150);
      text('JET INTAKE', 24, 92, h * 0.72, 150, 600);
    });
    within('nostep', (w, h) => text('NO STEP', 48, 12, h * 0.55, w - 20));
    within('tick', (w) => { for (let i = 0; i < 8; i++) g.fillRect(12 + i * 30, 22, 18, i % 3 ? 6 : 14); g.fillRect(12, 50, w * 0.6, 3); });
  }, false);
  return decalTex;
}

const HEAD = /* glsl */ `
varying float vKind; varying float vPower;
uniform sampler2D uPanel;
uniform vec3 uTop; uniform vec3 uBottom; uniform vec3 uAccent; uniform vec3 uSecond; uniform int uStyle;
// 機体の寸法。どの形の機体でも、同じ部位に同じ塗り分けが来るようにする
uniform vec3 uFore; // 銃口の z、機首の半径、操縦士の目の z
uniform vec3 uAft; // 排気口の x、z、半径
uniform vec4 uRoot, uTip; // 主翼の付け根と翼端: 前縁の x、y、z と、翼弦
uniform vec3 uNose; // レドームの後端の z、操縦席前のつや消しの始まりと終わりの z
uniform vec4 uSoot; // すすの z の範囲と、|x| の範囲
uniform vec3 uBurn; // ノズルの焼け色の z の範囲と、翼の帯の |x|
vec3 gPanel; float gMetal; float gRough; float gGlow;
vec3 triPanel(vec3 p, vec3 n) {
  vec3 w = pow(abs(n) + 1e-3, vec3(6.0)); w /= (w.x + w.y + w.z);
  p.x = abs(p.x);
  return texture2D(uPanel, p.zy * 0.25 + vec2(0.13, 0.31)).rgb * w.x
       + texture2D(uPanel, p.xz * 0.25).rgb * w.y
       + texture2D(uPanel, p.xy * 0.25 + 0.57).rgb * w.z;
}
float hash21(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
/** 直線で割った迷彩。0..1 */
float splinter(vec2 p) {
  float a = 0.0;
  a += step(0.0, sin(p.x * 1.1 + p.y * 0.55 + 0.6) + 0.35 * sin(p.y * 1.9 - p.x * 0.7));
  a += step(0.35, sin(p.x * -0.8 + p.y * 1.25 + 2.1));
  return mod(a, 2.0);
}
/** 丸みのある二色迷彩。0..1 */
float blotch(vec2 p) {
  p += 0.7 * sin(p.yx * vec2(1.05, 1.25) + vec2(0.4, 2.1));
  float a = sin(p.x * 1.2 + 0.7) + sin(p.y * 1.05 - 0.9) + 0.6 * sin(p.x * 1.9 - p.y * 1.6);
  return smoothstep(-0.04, 0.04 + fwidth(a), a);
}
/** 1マスに1枚の花びら。x: 花びらの上か 0..1、y: 付け根 0 → 先 1 */
vec2 petal(vec2 p, float seed, float many) {
  vec2 id = floor(p), q = p - id - 0.5;
  float r = hash21(id + seed), r2 = hash21(id * 1.7 + seed + 3.1), r3 = hash21(id * 2.3 + seed + 7.7);
  float a = r2 * 6.283, size = mix(0.42, 0.72, r3);
  q -= vec2(sin(a * 3.0), cos(a * 2.0)) * (0.5 - size * 0.5);
  q = mat2(cos(a), sin(a), -sin(a), cos(a)) * q / size;
  // 付け根から先までの形。先はくぼむ
  q.y += 0.5;
  float w = atan(q.x, q.y), len = pow(max(cos(w * 1.75), 0.0), 0.55) * (0.95 - 0.2 * exp(-w * w * 90.0)), d = length(q);
  return vec2((1.0 - smoothstep(-0.03, 0.03 + fwidth(d), d - len)) * step(r, many) * step(abs(w), 0.88), d);
}
/** s は線の中心からの距離、w は太さの半分(m)。x: 芯、y: まわりへのにじみ。遠くでは1画素より細くせず、そのぶん薄くしてちらつきを防ぐ */
vec2 beam(float s, float w) {
  float px = fwidth(s), k = max(w, px * 0.75), d = abs(s);
  return vec2((1.0 - smoothstep(k * 0.6, k * 1.3, d)) * w / k, exp(-d * 9.0));
}
/** 夜光の線。背中、機首、主翼のふち、排気口の手前 */
vec2 trace(vec3 P, vec3 N) {
  float x = abs(P.x);
  vec2 g = beam(x - uFore.y * 0.83, 0.03) * step(uFore.z + 2.5, P.z) * step(0.5, N.y);
  g = max(g, beam(x - uFore.y, 0.022) * step(uNose.y, P.z) * step(P.z, uNose.z) * step(0.2, N.y));
  g = max(g, beam(P.z - uBurn.x + 0.15, 0.035) * step(length(vec2(x - uAft.x, P.y)), uAft.z * 1.27));
  float t = (x - uRoot.x) / (uTip.x - uRoot.x), le = mix(uRoot.z, uTip.z, t) + 0.2, te = le + mix(uRoot.w, uTip.w, t) * 0.74 - 0.2, end = uTip.x - 0.24;
  if (t > 0.0 && t < 1.0 && abs(N.y) > 0.6 && abs(P.y - mix(uRoot.y, uTip.y, t)) < 0.3) {
    vec2 rim = max(beam(P.z - le, 0.03), beam(P.z - te, 0.03)) * step(x, end + 0.03);
    g = max(g, max(rim, beam(x - end, 0.03) * step(le - 0.03, P.z) * step(P.z, te + 0.03)));
  }
  return g;
}
`;

const COLOR = /* glsl */ `
{
  int kd = int(vKind + 0.5);
  vec3 P = vOPos; vec3 N = vONormal / max(length(vONormal), 1e-4);
  gPanel = triPanel(P, N);
  gMetal = 0.0; gRough = 0.6; gGlow = 0.0;
  vec3 c = vec3(0.5);
  float grime = 1.0, lines = 0.0;
  if (kd <= 1) {
    float up = smoothstep(-0.34, 0.1, N.y + (P.y + 0.12) * 0.55), side = abs(P.x);
    /** 機首 0 → 排気口 1 */
    float along = (P.z - uFore.x) / (uAft.y - uFore.x);
    if (uStyle == 4) up = smoothstep(-0.03, 0.03, P.y - 0.02 - 0.05 * (P.z + 2.0) * step(side, uAft.x + 1.14) + (abs(N.y) > 0.75 ? sign(N.y) * 2.0 : 0.0));
    c = mix(uBottom, uTop, up);
    if (uStyle == 0) c = mix(c, c * 0.86, up * smoothstep(0.3, 0.9, N.y) * (1.0 - smoothstep(uTip.x - 1.4, uTip.x - 0.4, side)));
    else if (uStyle == 1) c = mix(c, vec3(0.055, 0.095, 0.16), up * splinter(P.xz * vec2(0.9, 0.62) + P.y * 0.5));
    else if (uStyle == 2) {
      // 背中を通る帯
      float s = (1.0 - smoothstep(0.0, 0.02, abs(side - 0.30) - 0.055)) * step(uFore.z + 2.5, P.z) * step(0.55, N.y);
      c = mix(c, uAccent, s);
    } else if (uStyle == 3) {
      float s = step(abs(side - uBurn.z), 0.17);
      c = mix(c, uAccent, s * step(0.6, abs(N.y)));
    } else if (uStyle == 5) {
      // 橙から、桃色を通って紫へ
      vec3 rose = mix(uTop, uSecond, 0.5) * 1.1 + vec3(0.1, 0.0, 0.09);
      c = mix(mix(uTop, rose, smoothstep(0.36, 0.72, along)), uSecond, smoothstep(0.66, 1.0, along));
      c = mix(uBottom, c, up);
    } else if (uStyle == 6) c = mix(c, uSecond, up * blotch(vec2(P.x * 1.5 + P.y * 1.2, P.z * 1.15 + P.y * 0.8)));
    else if (uStyle == 7) {
      // 後ろへ行くほど、花びらが増える
      vec2 q = abs(N.y) > 0.62 ? P.xz : vec2(P.y + sign(P.x) * 7.0, P.z);
      float many = mix(0.2, 0.75, clamp(along * 1.1, 0.0, 1.0));
      vec2 f = petal(q * vec2(1.35, 1.1), 1.0, many), h = petal(q * vec2(1.0, 0.82) + 0.43, 9.0, many * 0.8);
      c = mix(c, mix(uAccent, uSecond, 0.55 + 0.45 * h.y), h.x);
      c = mix(c, mix(uSecond * 0.85, uTop * 1.05, 0.55 * f.y), f.x);
    }
    // 機首先端のレドームと、操縦席前のつや消し
    c = mix(c, c * 0.8 + 0.012, (1.0 - smoothstep(uNose.x - 0.01, uNose.x + 0.01, P.z)));
    float glare = step(side, uFore.y) * step(0.35, N.y) * step(uNose.y, P.z) * step(P.z, uNose.z);
    if (kd == 1) { c = uAccent; glare = 0.0; }
    c = mix(c, vec3(0.018), glare);
    c *= mix(0.88, 1.1, gPanel.g * 1.7 - 0.15);
    lines = gPanel.r;
    grime = 1.0 - 0.26 * gPanel.b * (0.6 + 0.6 * smoothstep(uAft.y - 10.05, uAft.y - 2.05, P.z));
    // 排気まわりのすす
    grime *= 1.0 - 0.38 * smoothstep(uSoot.x, uSoot.y, P.z) * step(uSoot.z, side) * step(side, uSoot.w);
    gRough = mix(0.44, 0.58, gPanel.b) + glare * 0.3;
    if (uStyle == 3) gRough += 0.12;
    if (uStyle == 4) gRough -= 0.14;
    gMetal = 0.18;
    if (uStyle == 8) {
      // 光のにじみも一緒に塗り、bloom が無くても光って見せる
      vec2 g = kd == 1 ? vec2(0.3, 0.8) : trace(P, N);
      float k = clamp(g.x + g.y * 0.32, 0.0, 1.0);
      c = mix(c, mix(uSecond, vec3(1.0), 0.45 * g.x), k);
      gGlow = g.x * 0.9 + g.y * 0.12;
      grime = mix(grime, 1.0, g.x);
      lines *= 1.0 - g.x;
    }
  }
  else if (kd == 2) { c = vec3(0.075, 0.08, 0.086); gRough = 0.55; gMetal = 0.5; lines = gPanel.r * 0.5; }
  else if (kd == 3) { c = vec3(0.008); gRough = 0.95; }
  else if (kd == 4) { c = vec3(0.62, 0.63, 0.62); gRough = 0.38; grime = 1.0 - 0.3 * gPanel.b; }
  else if (kd == 5) { c = vec3(0.022); gRough = 0.88; }
  else if (kd == 6) {
    float h = smoothstep(uBurn.x, uBurn.y, P.z);
    c = mix(vec3(0.33, 0.31, 0.29), vec3(0.23, 0.17, 0.135), h);
    c = mix(c, vec3(0.2, 0.22, 0.32), 0.45 * (1.0 - smoothstep(0.0, 0.35, abs(h - 0.55))));
    c *= 0.72 + gPanel.g * 0.7; gRough = 0.4; gMetal = 0.85; grime = 1.0 - 0.4 * gPanel.b;
  }
  else if (kd == 7) { c = vec3(0.75); gRough = 0.18; gMetal = 1.0; }
  else if (kd == 8) { c = vec3(0.02, 0.05, 0.035); gRough = 0.3; gGlow = 0.9; }
  else if (kd == 9) { c = vec3(0.5, 0.02, 0.01); gGlow = 5.0; }
  else if (kd == 10) { c = vec3(0.01, 0.4, 0.1); gGlow = 4.0; }
  else if (kd == 11) { c = vec3(0.8); gGlow = 3.0; }
  else if (kd == 12) { c = vec3(0.36, 0.4, 0.29); gGlow = 0.08; }
  else if (kd == 13) { c = vec3(0.085, 0.095, 0.05); gRough = 0.9; }
  else if (kd == 14) { c = vec3(0.7, 0.7, 0.67); gRough = 0.3; }
  else if (kd == 15) { c = vec3(0.03, 0.028, 0.02); gRough = 0.06; gMetal = 0.9; }
  else if (kd == 16) { c = vec3(0.55, 0.36, 0.02); gRough = 0.5; }
  else if (kd == 17) { c = vec3(0.4, 0.02, 0.01); gGlow = 9.0 * step(0.93, fract(uTime * 0.9)); }
  else if (kd == 18) { c = vec3(0.05, 0.055, 0.05); gRough = 0.8; }
  else if (kd == 20) { c = vec3(0.27, 0.285, 0.3); gRough = 0.44; gMetal = 0.45; lines = gPanel.r * 0.3; grime = 1.0 - 0.3 * gPanel.b; }
  else if (kd == 21) { c = vec3(0.56, 0.16, 0.05); gRough = 0.34; gMetal = 0.75; grime = 1.0 - 0.35 * gPanel.b; gGlow = 0.45 * vPower; }
  else if (kd == 22) {
    // 管の中を、明るい所がゆっくり流れる
    c = vec3(0.015, 0.2, 0.8); gRough = 0.22;
    gGlow = 0.22 + 0.5 * pow(0.5 + 0.5 * sin(P.z * 3.2 - uTime * 3.0), 6.0);
  }
  else if (kd == 23) {
    // 焼けた砲身。番号の小数部が砲口への近さで、熱は砲口から根元へ広がる
    float h = clamp(vPower * 1.25 - 0.3 * (1.0 - (vKind - 23.0) * 2.5), 0.0, 1.0);
    c = mix(vec3(0.1, 0.1, 0.105), mix(vec3(0.75, 0.018, 0.004), vec3(1.0, 0.24, 0.02), smoothstep(0.5, 1.0, h)), smoothstep(0.1, 0.45, h));
    gRough = 0.38; gMetal = 0.7 * (1.0 - h); gGlow = 1.3 * h * h;
  }
  else if (kd == 24) { c = mix(vec3(0.36, 0.13, 0.85), vec3(0.62, 0.34, 1.0), vPower); gGlow = 0.6 + 0.75 * vPower + 0.15 * sin(uTime * 2.2 + P.z * 3.0); }
  else if (kd >= 64) {
    int v = kd - 64;
    c = vec3(float((v >> 10) & 31), float((v >> 5) & 31), float(v & 31)) / 31.0;
    c *= c; gRough = 0.42;
    if (v >= 32768) gGlow = 0.5 + vPower; else grime = 1.0 - 0.2 * gPanel.b;
  }
  else { c = vec3(0.4, 0.42, 0.43); gRough = 0.45; gMetal = 0.1; grime = 1.0 - 0.25 * gPanel.b; }
  c *= grime * (1.0 - 0.5 * lines);
  diffuseColor.rgb = c;
}
`;

const NORMAL = /* glsl */ `
metalnessFactor = gMetal; roughnessFactor = clamp(gRough, 0.05, 1.0);
if (vKind < 2.5) {
  // パネルの溝をわずかにくぼませる。遠くではテクスチャ側が平均化されて自然に消える
  vec3 sp = -vViewPosition;
  vec3 sx = dFdx(sp), sy = dFdy(sp);
  float hx = dFdx(gPanel.r), hy = dFdy(gPanel.r);
  vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
  float det = dot(sx, r1);
  vec3 g = sign(det) * (hx * r1 + hy * r2) * -0.0035;
  // 面を真横から見ると両方 0 になり得るので、そのときは元の法線を使う
  vec3 bumped = abs(det) * normal - g;
  float bl = dot(bumped, bumped);
  if (bl > 1e-20) normal = bumped * inversesqrt(bl);
}
`;

/** 塗り分けの種類。シェーダーの uStyle */
const STYLE: Record<string, number> = { 'liv-navy': 0, 'liv-aggressor': 1, 'liv-crimson': 2, 'liv-night': 3, 'liv-show': 4, fade: 5, camo: 6, petal: 7, line: 8 };

/** 塗り分けの範囲(m)。取り付け位置からは決まらないものを、機体ごとに、描いた形に合わせて書く */
const FIT: Record<BodyId, { nose: [number, number, number]; soot: [number, number, number, number]; burn: [number, number]; band: number }> = {
  std: { nose: [-8.03, -8, -5.2], soot: [5.2, 6.7, 0, 2], burn: [6.5, 8.1], band: 5.6 },
  swallow: { nose: [-6.7, -6.6, -5.3], soot: [4, 5.2, 0, 0.9], burn: [5.15, 6.58], band: 4.52 },
  eagle: { nose: [-9.4, -9.4, -7.2], soot: [6.3, 7.9, 1.8, 3.5], burn: [7.85, 9.57], band: 7.7 },
};

export interface LiveryMaterials { body: MeshStandardMaterial; decal: MeshStandardMaterial }
const liveries = new Map<string, LiveryMaterials>();

/** 塗装と機体の形の組み合わせごとに1組だけ作り、同じ組み合わせの機体で共有する */
export function liveryMaterials(id: string, frame: Airframe): LiveryMaterials {
  const key = `${frame.id}/${id}`, hit = liveries.get(key);
  if (hit) return hit;
  const look = partById(id).look ?? {}, { gun, nozzle, wing } = frame.mounts, fit = FIT[frame.id];
  const u = {
    uPanel: { value: panelTexture() },
    uDecal: { value: decalTexture() },
    uTop: { value: new Color(look.top as number) },
    uBottom: { value: new Color(look.bottom as number) },
    uAccent: { value: new Color(look.accent as number) },
    uSecond: { value: new Color((look.second ?? look.accent) as number) },
    uStyle: { value: STYLE[look.pattern ?? id] ?? 0 },
    uFore: { value: new Vector3(gun.at.z, gun.r, frame.anchors.eye.z) },
    uAft: { value: new Vector3(nozzle.at.x, nozzle.at.z, nozzle.r) },
    uRoot: { value: new Vector4(...wing.root, wing.rootChord) },
    uTip: { value: new Vector4(...wing.tip, wing.tipChord) },
    uNose: { value: new Vector3(...fit.nose) },
    uSoot: { value: new Vector4(...fit.soot) },
    uBurn: { value: new Vector3(...fit.burn, fit.band) },
  };
  const body = patchMaterial(new MeshStandardMaterial({ roughness: 0.5, metalness: 0.2 }), {
    key: 'jet-body',
    uniforms: u,
    vertexHead: 'attribute float aKind; varying float vKind; varying float vPower;',
    // 部品ごとの強さは、モーフの値に載せて渡す(addons/kit.ts の powered)
    vertex: 'vKind = aKind; vPower = 0.0;\n#ifdef USE_MORPHTARGETS\nvPower = morphTargetInfluences[0];\n#endif\n',
    fragmentHead: HEAD,
    color: COLOR,
    normal: NORMAL,
    emissive: 'totalEmissiveRadiance += diffuseColor.rgb * gGlow * 2.0;',
  });
  const decal = patchMaterial(new MeshStandardMaterial({
    transparent: true, depthWrite: false, side: DoubleSide, roughness: 0.55, metalness: 0.1,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  }), {
    key: 'jet-decal',
    uniforms: u,
    vertexHead: 'attribute vec2 aDecal; varying vec2 vDecal;',
    vertex: 'vDecal = aDecal;',
    fragmentHead: 'varying vec2 vDecal; uniform sampler2D uDecal; uniform vec3 uAccent;',
    color: 'diffuseColor.rgb = uAccent * 0.94; diffuseColor.a = smoothstep(0.3, 0.7, texture2D(uDecal, vDecal).r) * 0.95; if (diffuseColor.a < 0.01) discard;',
  });
  const set = { body, decal };
  liveries.set(key, set);
  return set;
}

let glassMat: MeshPhysicalMaterial | null = null;
/** 風防。正面は透け、縁に向かうほど映り込みが濃くなる */
export function glassMaterial() {
  return (glassMat ??= patchMaterial(new MeshPhysicalMaterial({
    color: 0x2a2110, transparent: true, opacity: 1, depthWrite: false, roughness: 0.035, metalness: 0.55, clearcoat: 1, clearcoatRoughness: 0.02,
  }), {
    key: 'jet-glass',
    normal: 'float gFr = pow(clamp(1.0 - abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 2.2); diffuseColor.a = mix(0.26, 0.93, gFr);',
  }));
}

let hudMat: MeshStandardMaterial | null = null;
export function hudGlassMaterial() {
  return (hudMat ??= new MeshStandardMaterial({ color: 0x86d6a8, transparent: true, opacity: 0.16, depthWrite: false, side: DoubleSide, roughness: 0.05, metalness: 0.3 }));
}

/** 排気炎。uPower 0: 火なし(ノズル奥の赤熱だけ) 1: 全開 */
export function flameMaterial() {
  return new ShaderMaterial({
    transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending,
    uniforms: { uPower: { value: 0 }, uTime: { value: 0 }, uColor: { value: new Color(0xff8a3c) }, uFlat: { value: 0 }, uPitch: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute vec4 aFlame; // x: 種類(0 奥の円盤 / 1 外炎 / 2 芯 / 3 断面) y: 後方への位置 z: 半径方向 w: 左右
      attribute vec2 aDir;
      uniform float uPower, uTime, uFlat, uPitch;
      varying vec4 vF; varying vec3 vN; varying vec3 vP; varying vec2 vD;
      void main() {
        vF = aFlame; vD = aDir;
        float t = aFlame.y, p = clamp(uPower, 0.0, 1.4);
        float len = (aFlame.x > 1.5 ? 4.6 : 6.2) * (0.35 + 0.65 * p) * (1.0 + 0.05 * sin(uTime * 47.0 + aFlame.w * 2.0) + 0.03 * sin(uTime * 91.0));
        vec3 c = position;
        float r = aFlame.z;
        if (aFlame.x > 0.5) {
          c.z += t * len;
          float bulge = 1.0 + 0.10 * sin(t * 3.14159 * 7.0) * (1.0 - t);
          float taper = aFlame.x < 1.5 ? mix(1.0, 0.34, pow(t, 0.85)) : mix(1.0, 0.12, pow(t, 0.8));
          r *= taper * bulge;
          r *= 1.0 + 0.05 * sin(uTime * 60.0 - t * 22.0 + atan(aDir.y, aDir.x) * 3.0) * t;
          c.y -= uPitch * t * len * 0.35;
        }
        vec2 d = aDir * r;
        d *= mix(vec2(1.0), vec2(1.12, 0.62), uFlat);
        vec4 mv = modelViewMatrix * vec4(c + vec3(d, 0.0), 1.0);
        vP = -mv.xyz;
        vN = normalMatrix * vec3(aDir, 0.08);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uPower, uTime; uniform vec3 uColor;
      varying vec4 vF; varying vec3 vN; varying vec3 vP; varying vec2 vD;
      void main() {
        // 補間で範囲をわずかに外れると pow が NaN になるため、先に収める
        float t = clamp(vF.y, 0.0, 1.0), p = clamp(uPower, 0.0, 1.4);
        float facing = clamp(abs(dot(vN, vP)) / max(length(vN) * length(vP), 1e-5), 0.0, 1.0);
        vec3 hot = mix(uColor, vec3(1.0), 0.45);
        vec3 col;
        if (vF.x < 0.5) {
          float r = length(vD);
          float rings = 0.86 + 0.14 * sin(r * 22.0) * (0.6 + 0.4 * sin(atan(vD.y, vD.x) * 14.0));
          col = mix(vec3(0.5, 0.09, 0.02) * 0.5, hot * 2.6, smoothstep(0.0, 0.5, p)) * rings * (1.0 - 0.55 * r);
        } else if (vF.x < 1.5) {
          float n = 0.75 + 0.25 * sin(t * 30.0 - uTime * 70.0 + vD.x * 4.0);
          col = uColor * pow(facing, 1.6) * pow(1.0 - t, 1.7) * n * 0.6 * smoothstep(0.02, 0.35, p) * p;
        } else {
          float dia = pow(abs(cos(t * 3.14159 * 5.0)), 5.0);
          float fade = pow(1.0 - t, 1.25) * smoothstep(0.1, 0.7, p) * p;
          if (vF.x < 2.5) col = mix(uColor, hot, dia) * pow(facing, 1.3) * fade * (0.12 + 1.5 * dia);
          else {
            float r = length(vD);
            col = mix(uColor, hot, 0.5) * fade * exp(-r * r * 3.2) * (1.0 - smoothstep(0.75, 1.0, r)) * (0.10 + 0.32 * dia);
          }
        }
        gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}
