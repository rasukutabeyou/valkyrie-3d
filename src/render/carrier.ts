import {
  BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Object3D, PlaneGeometry,
  RepeatWrapping, Shape, ShapeGeometry, SphereGeometry, Vector3,
} from 'three';
import { CAT_END, CAT_START, CAT_X, DECK_Y } from '../sim/session';
import { clamp, lerp, smoothstep } from '../sim/noise';
import { patchMaterial } from './atmosphere';
import { CAT2_X, OUTLINE, RUNWAY, TILE_L, TILE_W, deckTexture, runwayAngle, runwayX } from './carrier-deck';
import { Kit, digit8, type P2 } from './carrier-kit';
import { JetModel } from './jet';
import { canvasTexture } from './textures';

const Y = DECK_Y;
const GREY = 0x8b969d, GREY_D = 0x6b757c, GREY_L = 0xa3adb2, DARK = 0x23282b, BLACK = 0x111315, WHITE = 0xd9dcd8, YELLOW = 0xd9a714, RED = 0xa8301f;
const WALL_B = Y - 3.2;
const SLOPE_B = 9;
/** 舷側エレベーターの開口 [side, z0, z1] */
const LIFTS: [number, number, number][] = [[1, -62, -38], [1, -26, -2], [1, 76, 100], [-1, 76, 100]];

/* ---------- 船体 ---------- */
const lvl = (y: number) => clamp((y + 10) / 27, 0, 1); // -10..17 → 0..1
const bowZ = (y: number) => lerp(-136, -153, Math.pow(lvl(y), 1.3));
const sternZ = (y: number) => lerp(146, 155, lvl(y));
function hullHalf(z: number, y: number) {
  const k = lvl(y);
  const u = clamp((z - bowZ(y)) / (sternZ(y) - bowZ(y)), 0, 1);
  const nose = 13.5 * smoothstep(0.5, 1, k) + 0.4;
  const full = lerp(17, 21.5, k);
  const p = lerp(0.95, 0.62, k);
  const body = Math.pow(clamp(u / 0.44, 0, 1), p);
  const run = 1 - 0.2 * smoothstep(0.75, 1, u) * (1 - k * 0.6);
  return lerp(nose, full, body) * run;
}

function hullGeometry() {
  const ys = [-10, -5, -1, 1.5, 4, 7, 10, 13, 15, WALL_B + 0.2];
  const N = 64;
  const pos: number[] = [], idx: number[] = [];
  for (const side of [-1, 1]) {
    const base = pos.length / 3;
    for (const y of ys) for (let i = 0; i <= N; i++) {
      const t = i / N, z = lerp(bowZ(y), sternZ(y), Math.pow(t, 1.25));
      pos.push(side * hullHalf(z, y), y, z);
    }
    for (let j = 0; j < ys.length - 1; j++) for (let i = 0; i < N; i++) {
      const a = base + j * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1;
      if (side > 0) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
    }
  }
  // 艦首と艦尾のふた
  for (const end of [0, 1]) for (let j = 0; j < ys.length - 1; j++) {
    const b = pos.length / 3;
    for (const y of [ys[j], ys[j + 1]]) {
      const z = end ? sternZ(y) : bowZ(y), w = hullHalf(z, y);
      for (let i = 0; i <= 6; i++) {
        const s = (i / 3 - 1);
        pos.push(s * w, y, z - (end ? 0 : (1 - s * s) * w * 0.32));
      }
    }
    for (let i = 0; i < 6; i++) {
      const a = b + i, c = a + 7;
      if (end) idx.push(a, a + 1, c, a + 1, c + 1, c); else idx.push(a, c, a + 1, a + 1, c, c + 1);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** 甲板の輪郭を細かく割った周回路 */
function perimeter(step = 5): P2[] {
  const out: P2[] = [];
  OUTLINE.forEach((a, i) => {
    const b = OUTLINE[(i + 1) % OUTLINE.length];
    const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    const cuts = new Set(Array.from({ length: n }, (_, k) => k / n));
    // 開口の端に必ず点を置く
    for (const [s, z0, z1] of LIFTS) for (const z of [z0, z1]) {
      const t = (z - a[1]) / (b[1] - a[1]);
      if (Math.sign(a[0]) === s && Math.sign(b[0]) === s && t > 0 && t < 1) cuts.add(t);
    }
    for (const t of [...cuts].sort((p, q) => p - q)) out.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t)]);
  });
  return out;
}
const inLift = (x: number, z: number) => LIFTS.some(([s, a, b]) => Math.sign(x) === s && Math.abs(x) > 30 && z > a && z < b);

/** 甲板の縁の壁と、そこから船体へ絞り込む張り出しの裏面 */
function skirtGeometry() {
  const p = perimeter();
  const pos: number[] = [];
  const inner = ([x, z]: P2): [number, number, number] => {
    const zz = clamp(z, bowZ(SLOPE_B) + 0.5, sternZ(SLOPE_B) - 0.3);
    const w = hullHalf(zz, SLOPE_B) - 0.15;
    return [clamp(x, -w, w), SLOPE_B, zz];
  };
  const quad = (a: number[], b: number[], c: number[], d: number[]) => pos.push(...a, ...c, ...b, ...a, ...d, ...c);
  p.forEach((a, i) => {
    const b = p[(i + 1) % p.length];
    const at = [a[0], Y, a[1]], bt = [b[0], Y, b[1]], ab = [a[0], WALL_B, a[1]], bb = [b[0], WALL_B, b[1]];
    quad(ab, bb, bt, at);
    if (!inLift((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)) quad(inner(a), inner(b), bb, ab);
  });
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

function deckGeometry(front: boolean) {
  // z=0 で前後に分ける
  const pts: P2[] = [];
  OUTLINE.forEach((a, i) => {
    const b = OUTLINE[(i + 1) % OUTLINE.length];
    if (front ? a[1] <= 0 : a[1] >= 0) pts.push(a);
    if ((a[1] < 0) !== (b[1] < 0)) pts.push([lerp(a[0], b[0], -a[1] / (b[1] - a[1])), 0]);
  });
  const s = new Shape();
  pts.forEach(([x, z], i) => (i ? s.lineTo(x, -z) : s.moveTo(x, -z)));
  const g = new ShapeGeometry(s).rotateX(-Math.PI / 2);
  g.translate(0, Y, 0);
  const pos = g.getAttribute('position'), uv = g.getAttribute('uv');
  const z0 = front ? -TILE_L : 0;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / TILE_W + 0.5, 1 - (pos.getZ(i) - z0) / TILE_L);
  return g;
}

/* ---------- 材質 ---------- */
const PLATES = /* glsl */ `
  { // 外板の継ぎ目と塗りむら、錆だれ
    float along = abs(vONormal.z) > 0.9 || vOPos.z < -152.0 ? vOPos.x : vOPos.z;
    vec2 cell = vec2(along / 9.0 + 0.5 * mod(floor(vOPos.y / 2.7), 2.0), vOPos.y / 2.7);
    vec2 id = floor(cell), f = abs(fract(cell) - 0.5);
    float tone = fract(sin(dot(id, vec2(12.98, 78.23))) * 43758.5);
    diffuseColor.rgb *= 0.95 + tone * 0.09;
    vec2 w = fwidth(cell);
    float seam = max(smoothstep(0.5 - w.x * 1.5, 0.5, f.x), smoothstep(0.5 - w.y * 1.5, 0.5, f.y)) * (1.0 - smoothstep(0.02, 0.2, max(w.x, w.y)));
    diffuseColor.rgb *= 1.0 - seam * 0.22;
    float run = texture2D(uNoise, vec2(along * 0.045, vOPos.y * 0.006)).b * texture2D(uNoise, vec2(along * 0.011, vOPos.y * 0.004)).r;
    float rust = smoothstep(0.29, 0.44, run) * smoothstep(19.0, 6.0, vOPos.y);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.085, 0.05), rust * 0.34);
    diffuseColor.rgb *= 0.9 + 0.2 * texture2D(uNoise, vec2(along, vOPos.y) * 0.013).r;
    float boot = smoothstep(1.75, 1.65, vOPos.y);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012, 0.014, 0.016), boot);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.03, 0.022), smoothstep(-0.35, -0.45, vOPos.y));
  }`;

const DECK_COLOR = /* glsl */ `
  { // 滑り止めのざらつきと係留金具
    vec2 p = vWPos.xz;
    float d = distance(vWPos, cameraPosition);
    float grit = texture2D(uNoise, p * 0.9).b * 0.6 + texture2D(uNoise, p * 0.31 + 0.2).b * 0.4;
    float grime = texture2D(uNoise, p * 0.021).r;
    float mid = texture2D(uNoise, p * 0.11).a;
    diffuseColor.rgb *= mix(1.0, 0.62 + grit * 0.76, 1.0 - smoothstep(25.0, 110.0, d));
    diffuseColor.rgb *= 0.86 + grime * 0.2 + mid * 0.08;
    vec2 q = (fract(p / 3.0) - 0.5) * 3.0;
    float rr = length(q), aa = fwidth(rr) + 0.004;
    float pad = 1.0 - smoothstep(0.17 - aa, 0.17 + aa, rr);
    float cross_ = min(abs(q.x), abs(q.y));
    float steel = pad * smoothstep(0.02, 0.035, cross_);
    float fade = 1.0 - smoothstep(35.0, 90.0, d);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012), pad * fade * 0.85);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.13), steel * fade * smoothstep(0.17, 0.1, rr) * 0.6);
  }`;
const DECK_ROUGH = /* glsl */ `
  { float wet = smoothstep(0.44, 0.84, texture2D(uNoise, vWPos.xz * 0.017 + 0.3).a);
    roughnessFactor = mix(0.9, 0.56, wet) - 0.12 * texture2D(uNoise, vWPos.xz * 0.35).b; }`;

/* ---------- 艦橋 ---------- */
const rect = (x0: number, z0: number, x1: number, z1: number, c = 0): P2[] =>
  c ? [[x0 + c, z0], [x1 - c, z0], [x1, z0 + c], [x1, z1 - c], [x1 - c, z1], [x0 + c, z1], [x0, z1 - c], [x0, z0 + c]] : [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];

/** 多角形の壁に沿って窓を並べる。poly は rect() の並び(外側が右手) */
function windows(kit: Kit, glass: Kit, poly: P2[], y0: number, y1: number, pitch: number) {
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n];
    const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
    if (len < 1.2) continue;
    const ux = dx / len, uz = dz / len, nx = uz, nz = -ux;
    const cnt = Math.max(1, Math.floor((len - 0.5) / pitch));
    const w = (len - 0.5) / cnt;
    const ry = Math.atan2(nx, nz);
    const mid = (y0 + y1) / 2, h = y1 - y0;
    for (let k = 0; k < cnt; k++) {
      const t = 0.25 + (k + 0.5) * w;
      glass.box(w - 0.2, h, 0.08, 0xffffff, a[0] + ux * t + nx * 0.03, mid, a[1] + uz * t + nz * 0.03, ry);
    }
    const cx = (a[0] + b[0]) / 2 + nx * 0.1, cz = (a[1] + b[1]) / 2 + nz * 0.1;
    kit.box(len + 0.2, 0.16, 0.34, GREY_L, cx, y1 + 0.1, cz, ry);
    kit.box(len + 0.2, 0.12, 0.24, GREY_L, cx, y0 - 0.08, cz, ry);
  }
}

function buildIsland(kit: Kit, glass: Kit, rail: RailKit) {
  const base = rect(23.4, 7, 35.4, 60, 1.2);
  kit.prism(base, Y, 29.5, GREY);
  kit.prism(rect(24, 9, 35, 47, 1.2), 29.5, 37.5, GREY);
  // 司令艦橋・航海艦橋: 前面を斜めに落とす
  const fb = rect(22.9, 7.6, 35.6, 28, 2.6), nb = rect(22.3, 6.6, 35.9, 27, 3);
  kit.prism(rect(24, 9, 35, 28, 2.4), 37.5, 38.3, GREY_D, fb);
  kit.prism(fb, 38.3, 41.4, GREY);
  windows(kit, glass, fb, 39.4, 40.7, 1.35);
  kit.prism(fb, 41.4, 42.1, GREY_D, nb);
  kit.prism(nb, 42.1, 45.6, GREY);
  windows(kit, glass, nb, 43.3, 44.9, 1.4);
  kit.prism(rect(21.9, 6.2, 36, 27.6, 3), 45.6, 46, GREY_L);
  rail.path([...rect(22.1, 6.4, 35.9, 27.4, 3), [25.1, 6.4]], 46);
  kit.prism(rect(25, 11, 33.4, 24, 1.4), 46, 50, GREY);
  windows(kit, glass, rect(25, 11, 33.4, 24, 1.4), 47.9, 48.7, 2.1);
  kit.prism(rect(24.4, 10.4, 34, 24.6, 1.4), 50, 50.35, GREY_L);
  rail.path([...rect(24.5, 10.5, 33.9, 24.5, 1.4), [25.9, 10.5]], 50.35);
  // 飛行管制所: 甲板側に張り出す
  const pf = rect(22.05, 32, 31, 43, 1.5);
  kit.prism(rect(24, 33, 31, 42, 1), 36.2, 38, GREY_D, pf);
  kit.prism(pf, 38, 42, GREY);
  windows(kit, glass, pf, 39.2, 41, 1.5);
  kit.prism(rect(21.8, 31.6, 31.4, 43.4, 1.5), 42, 42.35, GREY_L);
  rail.path([...rect(21.9, 31.8, 31.2, 43.2, 1.5), [23.4, 31.8]], 42.35);
  kit.prism(rect(24, 28, 34.6, 47, 0.6), 37.5, 38.2, GREY_L);
  rail.path([[34.5, 28], [34.5, 47], [24.1, 47], [24.1, 43.5]], 38.2);
  // 煙突
  const st = rect(25.4, 47.5, 34, 58.5, 1.6), sm = rect(26.4, 50, 33.4, 59.4, 1.6);
  kit.prism(st, 29.5, 41, GREY, sm);
  kit.prism(sm, 41, 44.6, BLACK, rect(26.6, 50.8, 33.2, 59.6, 1.6));
  for (let i = 0; i < 3; i++) kit.cyl(0.8, 0.8, 1.6, 0x1b1d1e, 30, 45, 52.8 + i * 2.6, 0, 0, 14);
  for (let i = 0; i < 6; i++) kit.box(0.14, 1.1, 1.3, DARK, 25.52 + i * 0.0, 32 + (i % 2) * 2.1, 50 + Math.floor(i / 2) * 2.4);
  // 各階の帯、扉、通風口、配管、灯具
  for (const y of [23.1, 26.3]) kit.prism(rect(23.25, 6.85, 35.55, 60.15, 1.2), y, y + 0.14, GREY_L);
  for (const y of [32.2, 34.9]) kit.prism(rect(23.88, 8.88, 35.12, 47.12, 1.2), y, y + 0.12, GREY_L);
  for (const [z, y] of [[12, 20], [21, 20], [38, 20], [52, 20], [18, 29.5], [36, 29.5]] as P2[]) {
    const x = y > 25 ? 23.95 : 23.35;
    kit.box(0.14, 2.2, 1.15, GREY_D, x, y + 1.35, z);
    kit.box(0.2, 0.1, 1.4, GREY_L, x - 0.02, y + 2.55, z);
    kit.box(0.1, 0.1, 0.24, 0xc8ccc8, x - 0.08, y + 1.35, z + 0.36);
  }
  for (let i = 0; i < 9; i++) kit.box(0.2, 0.9, 1.5, i % 3 ? GREY_D : DARK, 23.36, 24.5 + (i % 2) * 3.0, 10 + i * 5.6);
  for (const z of [9.6, 29.6, 30.1, 46.4]) kit.rod([23.28, Y, z], [23.28, 29.4, z], 0.09, GREY_D);
  for (const z of [29, 45.5]) kit.rod([23.88, 29.5, z], [23.88, 37.4, z], 0.08, GREY_L);
  kit.box(1.5, 0.12, 38, GREY_L, 23.4, 29.5, 28);
  rail.path([[22.7, 9], [22.7, 47]], 29.56);
  // 消火器材と箱
  for (const z of [15, 27, 45]) { kit.box(0.5, 1.2, 1, RED, 23.1, 20.75, z); kit.cyl(0.35, 0.35, 0.25, RED, 23.1, 22.2, z, 0, Math.PI / 2); }
  kit.box(1.1, 1, 2.6, GREY_D, 22.8, 20.5, 33); kit.box(1.1, 0.8, 1.8, YELLOW, 22.8, 20.4, 56);

  // アンテナ類
  kit.ball(1.35, WHITE, 32.8, 47.4, 9.2); kit.cyl(0.5, 0.7, 0.9, GREY, 32.8, 46.2, 9.2);
  kit.ball(1.0, WHITE, 25.2, 47.0, 9.4); kit.cyl(0.4, 0.5, 0.7, GREY, 25.2, 46.2, 9.4);
  kit.ball(1.25, WHITE, 29.5, 44.4, 39); kit.cyl(0.5, 0.7, 1.2, GREY, 29.5, 42.8, 39);
  kit.ball(0.9, WHITE, 33, 39.7, 31.5); kit.cyl(0.4, 0.5, 0.8, GREY, 33, 38.6, 31.5);
  for (const [x, z, h, b] of [[23.2, 25.5, 8, 46], [35, 25.5, 9, 46], [24.6, 45.8, 9, 38.2], [34, 45.8, 7, 38.2], [30.6, 42.6, 6, 42.3]]) kit.rod([x, b, z], [x, b + h, z], 0.045, WHITE, 5);
  for (const z of [30, 44.6]) { kit.cyl(0.5, 0.5, 0.35, GREY_L, 22.2, 38.6 + (z > 40 ? 4.6 : 0), z, 0, Math.PI / 2); }

  // トラスマスト
  const mx = 29.2, mz = 17.5, m0 = 50.3, m1 = 71;
  const leg = (sx: number, sz: number, y: number): [number, number, number] => {
    const k = lerp(1.7, 0.42, (y - m0) / (m1 - m0));
    return [mx + sx * k, y, mz + sz * k];
  };
  const cs: P2[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (const [a, b] of cs) kit.rod(leg(a, b, m0), leg(a, b, m1), 0.13, GREY);
  for (let y = m0; y < m1 - 0.5; y += 2.3) {
    const y2 = Math.min(m1, y + 2.3);
    cs.forEach((c, i) => {
      const d = cs[(i + 1) % 4];
      kit.rod(leg(c[0], c[1], y2), leg(d[0], d[1], y2), 0.06, GREY);
      kit.rod(leg(c[0], c[1], y), leg(d[0], d[1], y2), 0.055, GREY);
    });
  }
  kit.cyl(1.7, 1.4, 0.3, GREY_L, mx, 60.6, mz, 0, 0, 16);
  kit.cyl(1.3, 1.0, 0.3, GREY_L, mx, 71, mz, 0, 0, 16);
  kit.rod([mx, 71, mz], [mx, 81, mz], 0.16, GREY);
  kit.cyl(0.75, 0.75, 1.5, WHITE, mx, 77.4, mz, 0, 0, 14); kit.ball(0.75, WHITE, mx, 78.15, mz, 0.7, true);
  for (const [y, w] of [[66, 5.2], [69, 3.6], [74.6, 2.6]]) {
    kit.rod([mx - w, y, mz], [mx + w, y, mz], 0.09, GREY);
    for (const s of [-1, 1]) for (const k of [1, 0.62]) kit.rod([mx + s * w * k, y - 0.5, mz], [mx + s * w * k, y + 1.2, mz], 0.05, WHITE, 5);
  }
  // 後部マスト(回転レーダーの台)
  kit.cyl(0.45, 0.8, 9, GREY, 29.8, 42.5 + 4.4, 46.2, 0, 0, 10);
  kit.cyl(1.2, 0.9, 0.35, GREY_L, 29.8, 51.4, 46.2, 0, 0, 14);
}

/** 手すりと網。透過テクスチャの帯で描く */
class RailKit {
  pos: number[] = [];
  uv: number[] = [];
  strip(a: number[], b: number[], c: number[], d: number[], len: number, v0 = 0, v1 = 1) {
    this.pos.push(...a, ...b, ...c, ...a, ...c, ...d);
    const u = len / 1.5;
    this.uv.push(0, v0, u, v0, u, v1, 0, v0, u, v1, 0, v1);
  }
  path(p: P2[], y: number, h = 1.1) {
    for (let i = 0; i < p.length - 1; i++) {
      const [a, b] = [p[i], p[i + 1]];
      this.strip([a[0], y, a[1]], [b[0], y, b[1]], [b[0], y + h, b[1]], [a[0], y + h, a[1]], Math.hypot(b[0] - a[0], b[1] - a[1]), 0, 0.5);
    }
  }
  mesh() {
    const tex = canvasTexture(128, 256, (g) => {
      g.strokeStyle = '#fff'; g.fillStyle = '#fff';
      // 下半分(v 0..0.5): 手すり
      for (const y of [131, 172, 212]) g.fillRect(0, y, 128, 6);
      g.fillRect(0, 128, 8, 128); g.fillRect(64, 172, 4, 84);
      // 上半分: 網
      g.lineWidth = 3;
      for (let i = -8; i < 16; i++) {
        g.beginPath(); g.moveTo(i * 16, 0); g.lineTo(i * 16 + 128, 128); g.stroke();
        g.beginPath(); g.moveTo(i * 16, 128); g.lineTo(i * 16 + 128, 0); g.stroke();
      }
      g.fillRect(0, 0, 128, 7); g.fillRect(0, 0, 7, 128);
      g.clearRect(0, 127, 128, 1);
    });
    tex.wrapS = RepeatWrapping;
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new Float32BufferAttribute(this.uv, 2));
    g.computeVertexNormals();
    const m = new Mesh(g, patchMaterial(new MeshStandardMaterial({ color: GREY_L, map: tex, alphaTest: 0.35, side: DoubleSide, roughness: 0.7 }), { key: 'carrier-rail' }));
    m.receiveShadow = true;
    return m;
  }
}

/* ---------- 人 ---------- */
type Pose = 'stand' | 'signal' | 'crouch';
function figure(pose: Pose) {
  const k = new Kit();
  const J = 0xffffff, T = 0x2b3038, S = 0x141618, G = 0xb9a08c;
  const lo = pose === 'crouch' ? -0.44 : 0;
  const hip = 0.9 + lo;
  if (pose === 'crouch') {
    k.rod([-0.11, hip, 0.05], [-0.13, 0.52, -0.4], 0.085, T, 7, true); k.rod([-0.13, 0.52, -0.4], [-0.13, 0.12, -0.36], 0.07, T, 7, true);
    k.rod([0.11, hip, 0.05], [0.14, 0.1, -0.12], 0.085, T, 7, true); k.rod([0.14, 0.1, -0.1], [0.14, 0.1, 0.32], 0.07, T, 7, true);
    k.box(0.11, 0.1, 0.28, S, -0.13, 0.05, -0.42); k.box(0.11, 0.24, 0.1, S, 0.14, 0.12, 0.42);
  } else {
    for (const s of [-1, 1]) {
      k.rod([s * 0.1, hip, 0], [s * 0.15, 0.48, -0.02], 0.085, T, 7, true);
      k.rod([s * 0.15, 0.48, -0.02], [s * 0.16, 0.12, 0.02], 0.07, T, 7, true);
      k.box(0.11, 0.1, 0.28, S, s * 0.16, 0.05, -0.04);
    }
  }
  const lean = pose === 'crouch' ? -0.16 : 0;
  k.rod([0, hip + 0.08, 0], [0, 1.36 + lo, lean], 0.165, J, 9, true);
  k.box(0.4, 0.36, 0.27, J, 0, 1.24 + lo, lean * 0.85);
  k.rod([0, 1.45 + lo, lean], [0, 1.52 + lo, lean], 0.06, G, 7);
  k.ball(0.135, J, 0, 1.64 + lo, lean, 1.08);
  k.box(0.2, 0.08, 0.06, S, 0, 1.63 + lo, lean - 0.12);
  for (const s of [-1, 1]) k.ball(0.042, 0x5a6066, s * 0.128, 1.62 + lo, lean);
  const sh = 1.4 + lo;
  const arm = (s: number, el: [number, number, number], ha: [number, number, number]) => {
    k.rod([s * 0.22, sh, lean], el, 0.055, J, 7, true); k.rod(el, ha, 0.048, J, 7, true); k.ball(0.055, 0x3a3226, ...ha);
  };
  if (pose === 'stand') { arm(-1, [-0.32, 1.12, 0.05], [-0.26, 0.88, -0.1]); arm(1, [0.32, 1.12, 0.05], [0.26, 0.88, -0.1]); }
  if (pose === 'signal') { arm(-1, [-0.48, 1.52, -0.06], [-0.42, 1.86, -0.1]); arm(1, [0.48, 1.46, -0.06], [0.74, 1.62, -0.12]); }
  if (pose === 'crouch') { arm(-1, [-0.34, 0.8, -0.32], [-0.2, 0.66, -0.42]); arm(1, [0.32, 1.02, -0.44], [0.32, 1.08, -0.84]); }
  return k.geometry();
}

const JERSEY = { yellow: 0xe2ac12, green: 0x2f8a45, purple: 0x6d3f99, red: 0xb52b22, white: 0xdadcd6, blue: 0x2a5ca8, brown: 0x6e4a2c };
/** 姿勢, 色, x, z, 向き(0=艦首) */
const CREW: [Pose, keyof typeof JERSEY, number, number, number][] = [
  ['crouch', 'yellow', 0.2, -60, 0],
  ['stand', 'green', 0.4, -45.5, -1.3], ['stand', 'green', 17.4, -51, 1.4], ['signal', 'yellow', 18.6, -61, 2.5],
  ['stand', 'white', 18.2, -43, 1.2], ['crouch', 'green', -1.4, -50, -1.5], ['stand', 'red', 19.6, -36, 0.9],
  ['stand', 'blue', 20.5, -17, 2.2], ['stand', 'purple', 21.2, 1.8, 0.4], ['stand', 'purple', 20.2, 1.2, -1.2],
  ['signal', 'yellow', 16, 4, 0.6], ['stand', 'brown', 19.4, 76, 2], ['stand', 'blue', 17.6, 92, -0.6], ['stand', 'red', 18.4, 70, 1],
  ['stand', 'brown', 18.4, 111, 2.6], ['stand', 'green', -26.5, 66, -0.8], ['stand', 'white', -33.5, 122, 1.4], ['stand', 'white', -32.4, 123, 1.2],
  ['signal', 'yellow', -15, -33, 0.2], ['stand', 'green', -17, -52, -1.2],
];

/** 航空母艦。原点が船体中心、艦首が -Z、海面が y=0 */
export class CarrierModel {
  readonly object = new Group();
  private readonly shuttle = new Group();
  private readonly deflector: Object3D[] = [];
  private readonly radars: { o: Object3D; rate: number }[] = [];
  private readonly lamp: MeshStandardMaterial;
  private readonly glass: MeshStandardMaterial;
  private readonly bay: MeshStandardMaterial;

  constructor() {
    const o = this.object;
    const add = <T extends Mesh>(m: T, cast = true, receive = true) => {
      m.castShadow = cast;
      m.receiveShadow = receive;
      o.add(m);
      return m;
    };
    const hullMat = patchMaterial(new MeshStandardMaterial({ color: 0x7f8b93, roughness: 0.62, metalness: 0.15 }), { key: 'carrier-hull', color: PLATES });
    add(new Mesh(hullGeometry(), hullMat));
    add(new Mesh(skirtGeometry(), hullMat));
    for (const front of [true, false]) {
      const mat = patchMaterial(new MeshStandardMaterial({ map: deckTexture(front ? -TILE_L : 0), roughness: 0.88, metalness: 0.05 }), { key: 'carrier-deck', color: DECK_COLOR, roughness: DECK_ROUGH });
      add(new Mesh(deckGeometry(front), mat));
    }

    const paint = patchMaterial(new MeshStandardMaterial({ vertexColors: true, roughness: 0.58, metalness: 0.15 }), {
      key: 'carrier-paint',
      color: 'diffuseColor.rgb *= 0.86 + 0.28 * texture2D(uNoise, vec2(vWPos.x + vWPos.z, vWPos.y * 0.45) * 0.045).a;',
    });
    this.glass = patchMaterial(new MeshStandardMaterial({ color: 0x0d1a20, roughness: 0.08, metalness: 0.6, emissive: 0xffc98a, emissiveIntensity: 0 }));
    this.lamp = patchMaterial(new MeshStandardMaterial({ color: 0x222222, vertexColors: true, emissive: 0xffffff, emissiveIntensity: 1 }), {
      key: 'carrier-lamp', emissive: 'totalEmissiveRadiance *= vColor.rgb;',
    });
    this.bay = patchMaterial(new MeshStandardMaterial({ color: 0x111111, emissive: 0xffe2b8, emissiveIntensity: 3 }));

    const kit = new Kit(), glass = new Kit(), lamps = new Kit(), bay = new Kit(), rail = new RailKit();
    buildIsland(kit, glass, rail);
    this.buildEdges(kit, rail, bay, lamps);
    this.buildDeckGear(kit);
    add(kit.mesh(paint));
    add(glass.mesh(this.glass), false);
    add(lamps.mesh(this.lamp), false, false);
    add(bay.mesh(this.bay), false, false);
    o.add(rail.mesh());

    this.buildNumbers();
    this.buildCatapult(paint);
    this.buildRadars(paint);
    this.buildCrew();
    this.buildParked();
    this.setNight(0);
    this.setDeflector(0);
    this.setCatapult(0);
  }

  update(dt: number) {
    for (const r of this.radars) r.o.rotation.y += r.rate * dt;
  }

  setCatapult(t: number) {
    this.shuttle.position.z = lerp(CAT_START - 5.6, CAT_END - 2, clamp(t, 0, 1));
  }

  setDeflector(t: number) {
    const a = clamp(t, 0, 1) * 0.93;
    for (const p of this.deflector) p.rotation.x = -a;
  }

  setNight(k: number) {
    this.lamp.emissiveIntensity = lerp(0.6, 9, k);
    this.glass.emissiveIntensity = k * 0.8;
    this.bay.emissiveIntensity = lerp(2.5, 5, k);
  }

  /** 舷側: 通路、網、エレベーター開口、武装の張り出し */
  private buildEdges(kit: Kit, rail: RailKit, bay: Kit, lamps: Kit) {
    const p = perimeter(6);
    const n = p.length;
    const norm = p.map((_, i) => {
      const a = p[(i + n - 1) % n], b = p[(i + 1) % n];
      const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz);
      return [-dz / l, dx / l].map((v) => -v) as P2;
    });
    const off = (i: number, d: number): P2 => [p[i][0] + norm[i][0] * d, p[i][1] + norm[i][1] * d];
    const walk = 18.55;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const mx = (p[i][0] + p[j][0]) / 2, mz = (p[i][1] + p[j][1]) / 2;
      const len = Math.hypot(p[j][0] - p[i][0], p[j][1] - p[i][1]);
      if (len < 0.1) continue;
      const open = inLift(mx, mz);
      const side = Math.abs(norm[i][0]) > 0.8 && mz > -118 && mz < 146;
      const a0 = off(i, 0), b0 = off(j, 0), a1 = off(i, 1.7), b1 = off(j, 1.7);
      if (open) continue;
      if (side) {
        // 通路
        const up = (q: P2, y: number) => [q[0], y, q[1]];
        kit.tris([...up(a0, walk), ...up(a1, walk), ...up(b1, walk), ...up(a0, walk), ...up(b1, walk), ...up(b0, walk),
          ...up(a0, walk - 0.18), ...up(b1, walk - 0.18), ...up(a1, walk - 0.18), ...up(a0, walk - 0.18), ...up(b0, walk - 0.18), ...up(b1, walk - 0.18),
          ...up(a1, walk), ...up(a1, walk - 0.18), ...up(b1, walk - 0.18), ...up(a1, walk), ...up(b1, walk - 0.18), ...up(b1, walk)], GREY_D);
        rail.path([a1, b1], walk);
        kit.rod([a0[0], WALL_B + 0.4, a0[1]], [a1[0], walk - 0.1, a1[1]], 0.07, GREY_D);
        // 救命筏と箱
        const c = off(i, 0.35);
        if (i % 3 === 0) for (let k = 0; k < 3; k++) kit.cyl(0.32, 0.32, 1.25, WHITE, c[0] + (p[j][0] - p[i][0]) * (0.2 + k * 0.28), 17.7, c[1] + (p[j][1] - p[i][1]) * (0.2 + k * 0.28), Math.PI / 2, 0, 10);
        else if (i % 3 === 1) kit.box(0.45, 0.9, 1.5, i % 2 ? GREY_L : RED, c[0], 19, c[1]);
      } else {
        // 転落防止の網
        const y0 = Y - 0.15, y1 = Y - 0.75;
        rail.strip([a0[0], y0, a0[1]], [b0[0], y0, b0[1]], [b1[0], y1, b1[1]], [a1[0], y1, a1[1]], len, 0.52, 1);
        kit.rod([a1[0], y1, a1[1]], [b1[0], y1, b1[1]], 0.05, GREY_D, 5);
        kit.rod([a0[0], y0 - 0.1, a0[1]], [a1[0], y1, a1[1]], 0.05, GREY_D, 5);
      }
      const l = off(i, -0.45);
      lamps.box(0.16, 0.09, 0.16, i % 2 ? 0x6fb7ff : 0xfff0cc, l[0], Y + 0.04, l[1]);
    }

    for (const [s, z0, z1] of LIFTS) {
      const zc = (z0 + z1) / 2, L = z1 - z0, xo = s > 0 ? 36 : 38, xi = 20.5, w = xo - xi, xc = s * (xi + w / 2);
      kit.box(w + 0.4, 0.7, L + 1.6, GREY_D, xc, SLOPE_B - 0.1, zc);
      for (const z of [z0 - 0.3, z1 + 0.3]) kit.box(w + 0.3, WALL_B - SLOPE_B + 0.5, 0.7, GREY, xc, (WALL_B + SLOPE_B) / 2, z);
      kit.box(0.5, 1.2, L + 1.4, GREY_L, s * (xo + 0.15), Y - 1, zc);
      kit.box(w + 0.2, 0.3, L + 1, 0x59636a, xc, WALL_B + 0.05, zc);
      for (let i = 0; i < 5; i++) kit.box(w - 1, 0.45, 0.3, 0x6b757c, xc, WALL_B - 0.3, z0 + 1.5 + i * ((L - 3) / 4));
      kit.box(0.4, 7.6, L, 0x2a3033, s * (xi + 1.2), (WALL_B + SLOPE_B) / 2, zc);
      for (let i = 0; i < 6; i++) kit.box(0.3, 7.4, 0.35, 0x3a4246, s * (xi + 1.55), (WALL_B + SLOPE_B) / 2, z0 + 2 + i * ((L - 4) / 5));
      for (let i = 0; i < 4; i++) bay.box(0.5, 0.16, 2.6, 0xffffff, s * (xi + 5), WALL_B - 0.62, z0 + 3.5 + i * ((L - 7) / 3));
      // 昇降用の柱
      for (const z of [z0 + 0.6, z1 - 0.6]) kit.box(0.8, 8, 0.6, GREY_L, s * (xo - 0.5), (WALL_B + SLOPE_B) / 2, z);
      for (let i = 0; i < 5; i++) kit.rod([s * (xi - 0.3), 3.2, z0 + 2 + i * 5], [s * (xo - 3), SLOPE_B - 0.4, z0 + 2 + i * 5], 0.22, GREY_D);
    }

    // 武装の張り出し
    const sponson = (x: number, z: number, s: number, kind: 'ciws' | 'msl') => {
      kit.prism([[x - 3.4, z - 4.4], [x + 3.4, z - 4.4], [x + 3.4, z + 4.4], [x - 3.4, z + 4.4]], 16.9, 17.5, GREY_L);
      kit.prism([[x - s * 3, z - 2], [x - s * 1, z - 2], [x - s * 1, z + 2], [x - s * 3, z + 2]], 12, 16.9, GREY_D, [[x - 3.2, z - 4.2], [x + 3.2, z - 4.2], [x + 3.2, z + 4.2], [x - 3.2, z + 4.2]]);
      rail.path([[x - s * 3.4, z - 4.4], [x + s * 3.4, z - 4.4], [x + s * 3.4, z + 4.4], [x - s * 3.4, z + 4.4]], 17.5);
      if (kind === 'ciws') {
        kit.cyl(1.05, 1.2, 1.1, GREY, x, 18.05, z, 0, 0, 16); kit.box(1.5, 1.7, 1.5, GREY_L, x, 19.3, z);
        kit.cyl(0.62, 0.62, 1.5, WHITE, x, 20.9, z, 0, 0, 16); kit.ball(0.62, WHITE, x, 21.65, z, 1, true);
        kit.rod([x + s * 0.4, 19.4, z], [x + s * 2.4, 19.7, z], 0.13, DARK, 8);
      } else {
        kit.cyl(0.9, 1.1, 1.4, GREY, x, 18.2, z, 0, 0, 14);
        for (const a of [-1, 1]) kit.box(2.8, 1.5, 1.35, GREY_L, x + s * 0.3, 19.9, z + a * 0.95, 0, 0, s * 0.2);
      }
    };
    sponson(38.2, 112, 1, 'ciws'); sponson(38.2, -92 + 14, 1, 'msl'); sponson(-40, 60, -1, 'ciws'); sponson(-40, -16, -1, 'msl');
    // 艦尾の開口と艇
    for (const x of [-9, 0, 9]) kit.box(6, 3.6, 0.4, DARK, x, 11.5, 154.2);
    for (const x of [-9, 0, 9]) bay.box(4, 0.14, 0.2, 0xffffff, x, 12.9, 154.5);
    // 錨
    for (const s of [-1, 1]) {
      const z = -138, y = 9.5, x = s * (hullHalf(z, y) + 0.12);
      kit.box(0.4, 2.8, 0.5, DARK, x, y, z, s * 0.35); kit.box(0.5, 0.5, 2.4, DARK, x, y - 1.3, z, s * 0.35);
    }
    // 舷窓の列と配管
    for (const s of [-1, 1]) for (let z = -70; z < 140; z += 4.5) {
      if (LIFTS.some(([ls, a, b]) => ls === s && z > a - 2 && z < b + 2)) continue;
      kit.box(0.12, 0.45, 0.45, BLACK, s * (hullHalf(z, 6.2) + 0.03), 6.2, z);
    }
  }

  private buildDeckGear(kit: Kit) {
    // 着艦拘束索
    for (const z of [84, 97, 110, 123]) {
      const c = Math.cos(runwayAngle), s = Math.sin(runwayAngle), cx = runwayX(z), h = RUNWAY.half + 1;
      const a: [number, number, number] = [cx - c * h, Y + 0.09, z + s * h], b: [number, number, number] = [cx + c * h, Y + 0.09, z - s * h];
      kit.rod(a, b, 0.045, 0x1c1e1f, 6);
      for (const e of [a, b]) { kit.box(1.5, 0.16, 0.9, GREY_D, e[0], Y + 0.06, e[2], -runwayAngle); kit.cyl(0.24, 0.24, 0.22, YELLOW, e[0], Y + 0.2, e[2]); }
    }
    // 着艦誘導灯の台
    kit.at(-37, Y, 40, 0, () => {
      kit.box(1.2, 0.3, 4.6, GREY_D, 0, 0.15, 0); kit.box(0.35, 2.2, 0.7, DARK, 0, 1.4, 0);
      kit.box(0.2, 0.35, 5.4, DARK, 0, 1.4, 0); kit.rod([0.5, 0.2, -1.8], [0, 1.4, -1.8], 0.06, GREY); kit.rod([0.5, 0.2, 1.8], [0, 1.4, 1.8], 0.06, GREY);
    });

    const tractor = (x: number, z: number, ry: number) => kit.at(x, Y, z, ry, () => {
      kit.box(1.6, 0.55, 3.3, YELLOW, 0, 0.68, 0);
      kit.box(1.5, 0.25, 1.2, YELLOW, 0, 1.05, -0.95);
      kit.box(1.62, 0.12, 0.5, BLACK, 0, 0.5, -1.62); kit.box(0.6, 0.12, 0.55, BLACK, -0.3, 1.0, 0.35); kit.box(0.6, 0.5, 0.12, BLACK, -0.3, 1.25, 0.65);
      kit.rod([-0.3, 1.0, -0.4], [-0.3, 1.4, -0.15], 0.03, BLACK); kit.cyl(0.18, 0.18, 0.03, BLACK, -0.3, 1.41, -0.14, 0.5, 0, 12);
      kit.box(0.5, 0.35, 1.0, GREY_D, 0.45, 1.1, 0.9);
      for (const sx of [-1, 1]) for (const wz of [-1.05, 1.05]) { kit.cyl(0.42, 0.42, 0.34, BLACK, sx * 0.76, 0.42, wz, 0, Math.PI / 2, 14); kit.cyl(0.2, 0.2, 0.36, GREY_L, sx * 0.76, 0.42, wz, 0, Math.PI / 2, 10); }
    });
    tractor(20.6, -31.2, 0.35); tractor(18.6, 66.5, -0.5); tractor(-24.4, 87, 0.15); tractor(20.4, 68.8, 1.2);

    // クレーン車
    kit.at(29, Y, 70.5, Math.PI / 2 + 0.05, () => {
      kit.box(2.9, 1.0, 9.6, YELLOW, 0, 1.25, 0); kit.box(2.7, 1.9, 2.1, YELLOW, 0, 2.6, -3.4);
      kit.box(2.3, 0.85, 0.1, BLACK, 0, 3.0, -4.46); kit.box(2.74, 0.7, 1.3, BLACK, 0, 3.0, -3.4);
      kit.box(2.4, 1.6, 3, 0xc39512, 0, 2.5, 2.9);
      kit.box(0.95, 0.95, 11, YELLOW, 0, 5.4, -1.6, 0, 0.2); kit.rod([0, 2.6, 0.6], [0, 5.1, -1.2], 0.2, GREY_L, 8);
      kit.rod([0, 6.35, -6.8], [0, 3.8, -6.8], 0.04, BLACK); kit.box(0.4, 0.6, 0.4, RED, 0, 3.6, -6.8);
      for (const sx of [-1, 1]) for (const wz of [-3.5, 0, 3.2]) kit.cyl(0.78, 0.78, 0.6, BLACK, sx * 1.35, 0.78, wz, 0, Math.PI / 2, 16);
    });
    // 消火車と台車、輪止め
    kit.at(20.9, Y, -7.5, 0.1, () => {
      kit.box(1.7, 0.8, 3.6, 0xb5341f, 0, 0.85, 0); kit.box(1.6, 0.8, 1.1, 0xb5341f, 0, 1.6, -1); kit.box(1.3, 0.45, 0.06, BLACK, 0, 1.7, -1.56);
      kit.rod([0, 1.6, 0.9], [0, 2.3, -0.2], 0.08, GREY_L);
      for (const sx of [-1, 1]) for (const wz of [-1.1, 1.1]) kit.cyl(0.42, 0.42, 0.34, BLACK, sx * 0.78, 0.42, wz, 0, Math.PI / 2, 14);
    });
    for (const [x, z, ry] of [[21.2, 10, 0.1], [20.9, 15.5, -0.08]]) kit.at(x, Y, z, ry, () => {
      kit.box(1, 0.16, 3, GREY_D, 0, 0.5, 0);
      for (const sx of [-0.28, 0.28]) { kit.cyl(0.14, 0.14, 2.8, WHITE, sx, 0.75, -0.1, Math.PI / 2, 0, 10); kit.cyl(0.01, 0.14, 0.45, GREY_D, sx, 0.75, -1.72, -Math.PI / 2, 0, 10); for (const f of [0.9, -0.6]) { kit.box(0.5, 0.02, 0.24, GREY_L, sx, 0.75, f); kit.box(0.02, 0.5, 0.24, GREY_L, sx, 0.75, f); } }
      for (const sx of [-1, 1]) for (const wz of [-1, 1]) kit.cyl(0.2, 0.2, 0.12, BLACK, sx * 0.5, 0.2, wz, 0, Math.PI / 2, 10);
    });
    // 射出管制の張り出し窓(甲板中央の低い小屋)
    kit.at(-0.2, Y, -38, 0, () => { kit.prism(rect(-1.4, -1.8, 1.4, 1.8, 0.7), 0, 0.55, GREY_D, rect(-1.1, -1.5, 1.1, 1.5, 0.6)); kit.prism(rect(-1.05, -1.45, 1.05, 1.45, 0.6), 0.55, 0.82, 0x10181c, rect(-0.9, -1.3, 0.9, 1.3, 0.5)); kit.prism(rect(-1, -1.4, 1, 1.4, 0.55), 0.82, 0.92, GREY_L); });
  }

  private buildNumbers() {
    const tex = canvasTexture(256, 160, (g) => {
      g.clearRect(0, 0, 256, 160);
      g.fillStyle = '#14181b';
      g.strokeStyle = '#e6e8e4';
      g.lineWidth = 11;
      for (const x of [18, 138]) { digit8(g, x, 11, 100, 138, 28); g.stroke(); digit8(g, x, 11, 100, 138, 28); }
    });
    const mat = patchMaterial(new MeshStandardMaterial({ map: tex, transparent: true, alphaTest: 0.4, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    const g = new PlaneGeometry(9.4, 5.9);
    for (const [x, ry] of [[23.86, -Math.PI / 2], [35.14, Math.PI / 2]]) {
      const m = new Mesh(g, mat);
      m.position.set(x, 33.6, 23);
      m.rotation.y = ry;
      m.receiveShadow = true;
      this.object.add(m);
    }
  }

  private buildCatapult(paint: MeshStandardMaterial) {
    // レールは甲板より2cm高い鋼板。遠くで甲板とちらつかないよう手前に寄せる
    const steel = patchMaterial(new MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.75, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), {
      key: 'carrier-steel', color: 'diffuseColor.rgb *= 0.6 + 0.8 * texture2D(uNoise, vWPos.xz * vec2(0.6, 0.05)).b;',
    });
    const k = new Kit();
    const track = (x: number, z0: number, z1: number) => {
      const L = z0 - z1, zc = (z0 + z1) / 2;
      for (const s of [-1, 1]) { k.box(0.62, 0.05, L, 0x8d9496, x + s * 0.46, Y, zc); k.box(0.05, 0.07, L, 0xb7bcbb, x + s * 0.13, Y, zc); }
      k.box(0.22, 0.04, L, 0x050606, x, Y, zc);
      for (let z = z0 - 1.5; z > z1; z -= 3) for (const s of [-1, 1]) k.box(0.58, 0.056, 0.035, 0x1a1c1d, x + s * 0.46, Y, z);
      k.box(1.9, 0.06, 1.1, 0x565d60, x, Y, z1 - 0.3);
    };
    track(CAT_X, CAT_START + 5, CAT_END - 5);
    track(CAT2_X, CAT_START + 11, CAT_END + 4);
    // 偏向板の枠
    for (const [x, z] of [[CAT_X, CAT_START + 15], [CAT2_X, CAT_START + 21]]) {
      for (const sx of [-1, 1]) k.box(0.3, 0.05, 4.7, 0x4a5154, x + sx * 6.62, Y, z + 2.2);
      for (const dz of [-0.2, 4.45]) k.box(13.5, 0.05, 0.26, 0x4a5154, x, Y, z + dz);
    }
    const m = k.mesh(steel, false);
    this.object.add(m);

    const s = new Kit();
    s.box(0.5, 0.26, 1.5, 0xc7a01a, 0, 0.16, 0); s.box(0.24, 0.24, 0.5, 0x33383a, 0, 0.34, 0.2); s.box(0.9, 0.08, 1.0, 0x5b6265, 0, 0.07, 0);
    this.shuttle.add(s.mesh(paint));
    this.shuttle.position.set(CAT_X, Y, CAT_START - 5.6);
    this.object.add(this.shuttle);

    // ブラスト・ディフレクター。前縁を軸に立ち上がり、後ろへ傾く
    for (const [x, z] of [[CAT_X, CAT_START + 15], [CAT2_X, CAT_START + 21]]) {
      const d = new Kit();
      for (let i = 0; i < 3; i++) {
        const px = (i - 1) * 4.3;
        d.box(4.16, 0.14, 4.2, 0x5d6669, px, -0.03, 2.1);
        for (let r = 0; r < 5; r++) d.box(3.9, 0.05, 0.09, 0x42494c, px, 0.05, 0.5 + r * 0.8);
        for (const sx of [-1, 1]) d.box(0.18, 0.06, 4.1, 0x8c9699, px + sx * 1.95, 0.05, 2.1);
        d.box(4.16, 0.05, 0.34, i % 2 ? WHITE : RED, px, 0.055, 4.0);
        // 支え。板の裏に付くので、寝ているときは甲板の下に隠れる
        for (const sx of [-1.2, 1.2]) d.rod([px + sx, -0.1, 2.9], [px + sx, -2.5, 1.95], 0.11, GREY_L, 6);
      }
      const g = new Group();
      g.add(d.mesh(paint));
      g.position.set(x, Y, z);
      this.object.add(g);
      if (x === CAT_X) this.deflector.push(g);
    }
  }

  private buildRadars(paint: MeshStandardMaterial) {
    // 湾曲した網のアンテナ
    const a = new Kit();
    const pt = (i: number, y: number): [number, number, number] => { const t = i / 6; return [t * 4.2, y, 0.9 - t * t * 1.3 - Math.abs(y - 1.2) * 0.12]; };
    for (let j = 0; j <= 4; j++) for (let i = -6; i < 6; i++) a.rod(pt(i, 0.3 + j * 0.45), pt(i + 1, 0.3 + j * 0.45), 0.045, GREY_L, 5);
    for (let i = -6; i <= 6; i++) a.rod(pt(i, 0.3), pt(i, 2.1), 0.045, GREY_L, 5);
    a.cyl(0.35, 0.45, 0.9, GREY, 0, 0, 0); a.rod([0, 0.4, 0], [0, 0.5, 0.9], 0.12, GREY); a.rod([0, 0.2, 0], [0, 0.4, -1.7], 0.07, GREY); a.box(1.4, 0.35, 0.25, GREY, 0, 0.55, -1.7);
    const r1 = new Group();
    r1.add(a.mesh(paint));
    r1.position.set(29.8, 52, 46.2);
    // 平板アンテナ。マストの中段を囲む円環台の外で回す
    const b = new Kit();
    b.box(5.4, 3.2, 0.35, GREY_L, 0, 1.7, -0.9, 0, 0.2);
    for (let i = 0; i < 7; i++) b.box(5.2, 0.05, 0.1, GREY_D, 0, 0.45 + i * 0.42, -1.18 + i * 0.085, 0, 0.2);
    b.cyl(0.5, 0.7, 0.9, GREY, 0, 0, 0); b.box(0.5, 0.5, 1.2, GREY, 0, 0.9, -0.4);
    const r2 = new Group();
    r2.add(b.mesh(paint));
    r2.position.set(29.2, 72.2 - 0.6, 17.5);
    r2.scale.setScalar(0.8);
    this.object.add(r1, r2);
    this.radars.push({ o: r1, rate: 1.1 }, { o: r2, rate: -1.7 });
  }

  private buildCrew() {
    const mat = patchMaterial(new MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), { key: 'carrier-crew' });
    const m = new Matrix4(), c = new Color();
    for (const pose of ['stand', 'signal', 'crouch'] as Pose[]) {
      const list = CREW.filter((x) => x[0] === pose);
      const im = new InstancedMesh(figure(pose), mat, list.length);
      list.forEach(([, col, x, z, ry], i) => {
        m.makeRotationY(-ry).setPosition(new Vector3(x, Y, z));
        im.setMatrixAt(i, m);
        im.setColorAt(i, c.set(JERSEY[col]));
      });
      im.castShadow = im.receiveShadow = true;
      this.object.add(im);
    }
    // 甲板中央線の灯火
    const n = 17;
    const dome = new InstancedMesh(new SphereGeometry(0.1, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), patchMaterial(new MeshStandardMaterial({ color: 0x999999, roughness: 0.4 })), n * 2);
    for (let i = 0; i < n; i++) for (const s of [0, 1]) {
      const z = -30 + i * 11;
      m.makeTranslation(runwayX(z) + (s ? 1 : -1) * (RUNWAY.half + 0.8), Y, z);
      dome.setMatrixAt(i * 2 + s, m);
    }
    this.object.add(dome);
  }

  private buildParked() {
    const spots: [number, number, number][] = [
      [28, -74, 0.12], [27.6, -50, 0.42], [27.4, -17, 0.5],
      [26, 87, 0.8], [25.8, 104, 0.8], [25, 121, 0.8], [23, 138, 0.8], [-31, 73, 0.1],
    ];
    for (const [x, z, h] of spots) {
      const j = new JetModel('parked');
      j.setGear(1);
      j.object.position.set(x, Y + 2.35, z);
      j.object.rotation.y = h; // 正で左へ機首を振る
      this.object.add(j.object);
    }
  }
}
