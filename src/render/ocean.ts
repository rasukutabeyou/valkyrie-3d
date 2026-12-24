import { BufferAttribute, BufferGeometry, Color, DataTexture, LinearFilter, Mesh, RedFormat, ShaderMaterial, UnsignedByteType, Vector3, Vector4 } from 'three';
import type { StageDef } from '../data/stages';
import type { Terrain } from '../sim/terrain';
import { ATMO_GLSL, atmo } from './atmosphere';
import { lavaMaterial } from './lava';
import { platesTexture, waterTexture } from './textures';

const MAP = 768;
/** 水深マップが覆う範囲。中心は z = MAP_CZ */
const MAP_SIZE = 15000;
const MAP_CZ = -3000;

/** カメラを中心にした同心円の格子。遠いほど粗い */
function polarGrid(rings: number, segs: number) {
  const pos = new Float32Array(((rings + 1) * segs + 1) * 3);
  const idx: number[] = [];
  let o = 3;
  for (let i = 0; i <= rings; i++) {
    const r = 1.5 * Math.pow(32000 / 1.5, i / rings);
    for (let j = 0; j < segs; j++) {
      const a = ((j + (i % 2) * 0.5) / segs) * Math.PI * 2;
      pos[o++] = Math.cos(a) * r;
      pos[o++] = 0;
      pos[o++] = Math.sin(a) * r;
    }
  }
  for (let j = 0; j < segs; j++) idx.push(0, 1 + ((j + 1) % segs), 1 + j);
  for (let i = 0; i < rings; i++) for (let j = 0; j < segs; j++) {
    const a = 1 + i * segs + j, b = 1 + i * segs + ((j + 1) % segs), c = a + segs, d = b + segs;
    idx.push(a, b, c, b, d, c);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

/** 足もとの面。ふつうは海で、流氷を浮かべられる。溶岩の空域では、溶岩になる */
export class Ocean {
  readonly mesh: Mesh;
  private readonly water: ShaderMaterial;
  private readonly waves: BufferGeometry;
  private lava: ShaderMaterial | null = null;
  /** 溶岩は波打たないので、粗い格子でよい */
  private readonly flat = polarGrid(36, 72);
  private readonly u = {
    ...atmo,
    uWater: { value: waterTexture() },
    uDepthMap: { value: null as DataTexture | null },
    uMapRect: { value: new Vector4(0, MAP_CZ, MAP_SIZE, 0) },
    uDeep: { value: new Color() },
    uShallow: { value: new Color() },
    uChop: { value: 1 },
    /** 母艦の大きさの倍率。いなければ 0 */
    uShip: { value: 1 },
    uIce: { value: 0 },
    uPlates: { value: null as DataTexture | null },
    /** 溶岩湖の中心(x, z)と半径 */
    uLake: { value: new Vector3(0, 0, 1e6) },
  };

  constructor(detail: number) {
    this.water = new ShaderMaterial({
      uniforms: this.u,
      vertexShader: /* glsl */ `
        uniform float uTime, uChop;
        varying vec3 vP;
        varying vec2 vXZ;
        ${WAVES}
        void main() {
          vec2 xz = position.xz + cameraPosition.xz;
          vXZ = xz;
          float fade = 1.0 - smoothstep(250.0, 2600.0, length(position.xz));
          vec3 off = fade > 0.0 ? waveOffset(xz) * fade * uChop : vec3(0.0);
          vP = vec3(xz.x, 0.0, xz.y) + off;
          gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uWater, uDepthMap;
        uniform vec4 uMapRect;
        uniform vec3 uDeep, uShallow;
        uniform float uChop, uShip;
        varying vec3 vP;
        varying vec2 vXZ;
        ${ATMO_GLSL}
        ${WAVES}
        ${FLOES}

        vec2 ripple(vec2 p, float scale, vec2 flow) {
          return texture2D(uWater, p / scale + flow * uTime).xy * 2.0 - 1.0;
        }

        // 反射した視線が空母の箱に当たるか
        float shipHit(vec3 o, vec3 d) {
          vec3 inv = 1.0 / (d + 1e-5);
          vec3 a = (vec3(-31.0, -1.0, -150.0) * uShip - o) * inv, b = (vec3(33.0, 21.0, 158.0) * uShip - o) * inv;
          vec3 lo = min(a, b), hi = max(a, b);
          float n = max(max(lo.x, lo.y), lo.z), f = min(min(hi.x, hi.y), hi.z);
          return step(max(n, 0.0), f);
        }

        void main() {
          vec3 toEye = cameraPosition - vP;
          float dist = length(toEye);
          vec3 V = toEye / dist;
          float farK = smoothstep(150.0, 5000.0, dist);

          vec2 slope = waveSlope(vXZ) * uChop * (1.0 - smoothstep(600.0, 5000.0, dist));
          slope += (ripple(vXZ, 11.0, vec2(0.05, 0.035)) * 0.16 + ripple(vXZ.yx, 29.0, vec2(-0.022, 0.03)) * 0.17) * uChop;
          slope += (ripple(vXZ, 97.0, vec2(0.011, 0.006)) * 0.16 + ripple(vXZ.yx, 410.0, vec2(0.003, -0.004)) * 0.13) * uChop;
          // 風の強弱で海面にむらを出す
          float gust = texture2D(uNoise, vXZ / 2600.0 + uTime * 0.0012).r;
          slope *= mix(0.65, 1.25, smoothstep(0.3, 0.7, gust));
          vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));

          float sigma = mix(0.1, 0.24, farK) * mix(0.8, 1.1, uChop);
          // 丸め誤差で1を超えると、このあとの累乗が壊れて、画面に白い円が出る
          float ndv = clamp(dot(N, V), 0.02, 1.0);
          float F = 0.02 + 0.98 * pow(1.0 - ndv, 5.0 * exp(-2.69 * sigma)) / (1.0 + 22.7 * pow(sigma, 1.5));

          float shade = cloudShadow(vP);

          // --- 反射 ---
          vec3 R = reflect(-V, N);
          R.y = abs(R.y) + sigma * 0.32;
          R = normalize(R);
          vec3 refl = skyColor(R);
          #ifdef ICE
            refl += auroraGlow(R);
          #endif
          refl *= mix(0.86, 1.0, shade);
          if (uShip > 0.5 && dot(vP.xz, vP.xz) < 3.6e5 * uShip * uShip) refl = mix(refl, uHorizon * 0.16, shipHit(vP, R) * 0.9);

          // 太陽のきらめき(傾きの分布から求める)
          vec3 H = normalize(V + uSunDir);
          H.y = max(H.y, 0.05);
          vec2 hs = -H.xz / H.y - slope;
          float s2 = mix(0.0032, 0.017, farK) * mix(0.7, 1.2, uChop);
          float pdf = exp(-dot(hs, hs) / (2.0 * s2)) / (6.2832 * s2);
          float Fh = 0.02 + 0.98 * pow(1.0 - clamp(dot(H, V), 0.0, 1.0), 5.0);
          float glint = min(pdf * Fh / (4.0 * pow(H.y, 4.0) * max(V.y, 0.06)), 1e4);
          // 低い太陽では光の帯が太くなりすぎるので、高さに応じて弱める
          vec3 sun = uSunColor * (0.42 * glint / (1.0 + glint * mix(0.2, 0.95, farK))) * shade * mix(0.42, 1.0, smoothstep(0.05, 0.5, uSunDir.y));

          // --- 水の色 ---
          float ndl = max(dot(N, uSunDir), 0.0);
          vec3 light = uZenith * 0.7 + uHorizon * 0.35 + uSunColor * (0.10 + 0.22 * ndl) * shade;
          vec3 body = uDeep * light;
          float crest = clamp(waveHeight(vXZ) * 0.5 + 0.2, 0.0, 1.0) * (1.0 - farK);
          float through = pow(max(dot(-V, normalize(uSunDir + vec3(0.0, 0.25, 0.0))), 0.0), 3.0);
          body += uShallow * uSunColor * crest * (0.018 + 0.09 * through) * shade;

          // --- 岸辺 ---
          vec2 uv = (vXZ - uMapRect.xy) / uMapRect.z + 0.5;
          float ground = texture2D(uDepthMap, uv).r * 60.0 - 54.0;
          vec2 e = smoothstep(vec2(0.5), vec2(0.47), abs(uv - 0.5));
          float depth = mix(60.0, -ground, e.x * e.y);
          float n1 = texture2D(uNoise, vXZ / 60.0 + uTime * 0.008).g;
          float n2 = texture2D(uNoise, vXZ / 17.0 - uTime * 0.02).g;
          float shoal = exp(-max(depth, 0.0) / 13.0);
          body = mix(body, uShallow * light * 0.72, shoal * 0.85);
          float swash = sin(depth * 1.1 + uTime * 0.9 + n1 * 5.0) * 0.5 + 0.5;
          float foam = smoothstep(7.0, 0.0, depth) * smoothstep(0.42, 0.7, n2 * 0.6 + n1 * 0.4 + swash * 0.22);

          // --- 白波 ---
          float cap = texture2D(uNoise, vXZ / 230.0 + uTime * vec2(0.004, 0.002)).b;
          foam += smoothstep(0.66, 0.8, cap * 0.55 + n2 * 0.35 + crest * 0.24 * uChop) * 0.75 * uChop * (1.0 - smoothstep(900.0, 4500.0, dist));

          // --- 空母の航跡 ---
          float churn = 0.0;
          if (uShip > 0.5) {
            vec2 flow = vec2(0.0, -uTime * 13.0);
            float w1 = texture2D(uNoise, (vXZ + flow) / vec2(38.0, 74.0)).g;
            float w2 = texture2D(uNoise, (vXZ + flow) / 13.0).g;
            vec2 q = vXZ / uShip;
            float aft = q.y - 152.0;
            float width = 21.0 + max(aft, 0.0) * 0.035;
            float wake = smoothstep(width, width * 0.55, abs(q.x)) * smoothstep(-6.0, 10.0, aft) * exp(-max(aft, 0.0) / 620.0);
            float beam = 20.0 * smoothstep(-152.0, -70.0, q.y);
            float along = step(-152.0, q.y) * step(q.y, 158.0);
            float bow = (q.y + 152.0);
            float skirt = along * smoothstep(beam + 9.0 + bow * 0.02, beam + 0.5, abs(q.x));
            float arm = abs(abs(q.x) - (4.0 + bow * 0.30));
            float kelvin = step(0.0, bow) * smoothstep(5.0 + bow * 0.03, 0.0, arm) * exp(-bow / 330.0);
            float wf = max(max(wake * 1.25, skirt), kelvin * 0.8);
            body = mix(body, uShallow * light * 0.5, clamp(wake * 1.3, 0.0, 0.75));
            churn = wf * smoothstep(0.26, 0.62, w1 * 0.55 + w2 * 0.45 + wf * 0.16);
            foam += churn;
          }
          foam = clamp(foam, 0.0, 1.0);

          #ifdef ICE
            vec4 floe = floes(vXZ, V, dist, depth);
            // 板の縁の、水に沈んだところが、青緑に透ける
            body = mix(body, uShallow * light * 0.36, floe.w * (1.0 - farK * 0.7));
            foam = max(foam * 0.35, min(churn, 1.0));
          #endif
          vec3 col = mix(body, refl, F) + sun;
          vec3 foamCol = (uHorizon * 0.42 + uSunColor * 0.2 * (0.35 + ndl) * shade);
          #ifdef ICE
            // 岸の泡は、細かく砕けた氷になる
            foamCol = vec3(0.6, 0.76, 0.9) * (uHorizon * 0.5 + uZenith);
          #endif
          col = mix(col, foamCol, foam * 0.88);
          #ifdef ICE
            col = floeColor(col, floe, vP, V, shade);
          #endif
          gl_FragColor = vec4(applyHaze(col, vP, cameraPosition), 1.0);
        }`,
    });
    this.waves = polarGrid(Math.round(230 * detail), Math.round(288 * detail));
    this.mesh = new Mesh(this.waves, this.water);
    this.mesh.frustumCulled = false;
  }

  /** 母艦の大きさの倍率。航跡と、水面への映り込みを合わせる。0 なら描かない */
  setShip(k: number) {
    this.u.uShip.value = k;
  }
  get ship() {
    return this.u.uShip.value;
  }

  dispose() {
    for (const x of [this.waves, this.flat, this.water, this.lava, this.u.uDepthMap.value]) x?.dispose();
  }

  setStage(s: StageDef, terrain: Terrain) {
    const lava = s.surface === 'lava', ice = !!s.sea.ice;
    if (ice) this.u.uPlates.value ??= platesTexture();
    this.u.uIce.value = s.sea.ice ?? 0;
    if (!!this.water.defines.ICE !== ice) {
      this.water.defines = ice ? { ICE: 1 } : {};
      this.water.needsUpdate = true;
    }
    this.mesh.geometry = lava ? this.flat : this.waves;
    const rim = s.islands.find((d) => d.kind === 'rim');
    if (rim) this.u.uLake.value.set(rim.x - Math.sin(rim.rot!) * rim.rz!, rim.z + Math.cos(rim.rot!) * rim.rz!, rim.rz!);
    this.mesh.material = lava ? (this.lava ??= lavaMaterial(this.u)) : this.water;
    this.u.uDeep.value.set(s.sea.deep);
    this.u.uShallow.value.set(s.sea.shallow);
    this.u.uChop.value = s.sea.chop;
    this.u.uDepthMap.value?.dispose();
    const d = new Uint8Array(MAP * MAP);
    for (let y = 0; y < MAP; y++) for (let x = 0; x < MAP; x++) {
      const h = terrain.heightAt(((x + 0.5) / MAP - 0.5) * MAP_SIZE, MAP_CZ + ((y + 0.5) / MAP - 0.5) * MAP_SIZE);
      d[y * MAP + x] = Math.max(0, Math.min(255, ((h + 54) / 60) * 255));
    }
    const t = new DataTexture(d, MAP, MAP, RedFormat, UnsignedByteType);
    t.magFilter = t.minFilter = LinearFilter;
    t.needsUpdate = true;
    this.u.uDepthMap.value = t;
  }
}

/** うねり5本。x: 向き(rad) y: 波長(m) z: 振幅(m) */
const WAVES = /* glsl */ `
const vec3 WV[5] = vec3[5](
  vec3(0.55, 118.0, 0.95), vec3(0.10, 71.0, 0.52), vec3(1.05, 43.0, 0.30), vec3(-0.35, 27.0, 0.17), vec3(0.80, 17.0, 0.10));
vec3 waveOffset(vec2 p) {
  vec3 o = vec3(0.0);
  for (int i = 0; i < 5; i++) {
    vec2 d = vec2(cos(WV[i].x), sin(WV[i].x));
    float k = 6.28318 / WV[i].y;
    float f = k * dot(d, p) - sqrt(9.8 * k) * uTime;
    o += vec3(d.x * cos(f) * WV[i].z * 0.8, sin(f) * WV[i].z, d.y * cos(f) * WV[i].z * 0.8);
  }
  return o;
}
float waveHeight(vec2 p) {
  float h = 0.0;
  for (int i = 0; i < 5; i++) {
    float k = 6.28318 / WV[i].y;
    h += sin(k * dot(vec2(cos(WV[i].x), sin(WV[i].x)), p) - sqrt(9.8 * k) * uTime) * WV[i].z;
  }
  return h;
}
vec2 waveSlope(vec2 p) {
  vec2 s = vec2(0.0);
  for (int i = 0; i < 5; i++) {
    vec2 d = vec2(cos(WV[i].x), sin(WV[i].x));
    float k = 6.28318 / WV[i].y;
    s += d * k * cos(k * dot(d, p) - sqrt(9.8 * k) * uTime) * WV[i].z;
  }
  return s;
}
`;

/** 流氷。割れた板の模様を、海面に重ねる。少し離れた2か所で模様を調べて、板の厚みを見せる */
const FLOES = /* glsl */ `
#ifdef ICE
uniform sampler2D uPlates;
uniform float uIce;

/** 板があるところ。x: 大きな板 y: 小さなかけら(0 より大きければ氷の上) z: 板ごとの乱数 w: ざらつき */
vec4 floeField(vec2 p, vec2 open) {
  vec4 a = texture2D(uPlates, p / 1600.0), b = texture2D(uPlates, p.yx / 390.0 + 0.37);
  return vec4(a.r - open.x * (0.7 + 0.6 * a.g), b.r - open.y * (0.55 + 0.9 * b.g), a.g, b.a);
}
/** x: 上の面 y: 側面 z: 明るさのむら w: 縁の、水に沈んだ棚 */
vec4 floes(vec2 p, vec3 V, float dist, float depth) {
  // 氷の多いところと、開けた水路。母艦のまわりと、通ったあとには、水路が開く
  float pack = texture2D(uNoise, p / 7400.0 + 0.62).r * 0.62 + texture2D(uNoise, p / 2300.0 + 0.5).a * 0.38;
  float close = smoothstep(0.72, 0.4, pack + (0.5 - uIce) * 0.5);
  if (uShip > 0.5) {
    vec2 q = p / uShip;
    float lane = smoothstep(120.0, 46.0, abs(q.x)) * smoothstep(-420.0, -230.0, q.y) * smoothstep(3800.0, 1200.0, q.y);
    close *= 1.0 - lane;
  }
  vec2 open = vec2(mix(1.15, 0.045, close), mix(1.25, 0.2, close));
  vec4 low = floeField(p, open);
  vec2 lean = V.xz / max(V.y, 0.06);
  vec4 top = floeField(p + lean * 1.3, open);
  float aa = 0.012 + dist * 1.5e-5, lie = smoothstep(-1.0, 3.0, depth);
  float big = smoothstep(-aa * 0.5, aa, top.x), bit = smoothstep(-aa, aa * 2.4, top.y) * 0.92;
  // 遠くの細かいかけらは、見分けられずにちらつくので、平均の濃さにする
  bit = mix(bit, 0.5 * smoothstep(0.75, 0.15, open.y), smoothstep(700.0, 2400.0, dist));
  float side = max(smoothstep(0.0, aa, low.x), smoothstep(0.0, aa * 2.4, low.y) * 0.8);
  float up = max(big, bit);
  return vec4(up, side * (1.0 - up), mix(top.w, 0.35 + 0.9 * top.z, big * 0.6) + 0.25 * smoothstep(0.14, 0.0, top.x) * big, max(smoothstep(-0.07, 0.0, low.x), 0.5 * smoothstep(-0.12, 0.0, low.y))) * lie;
}
vec3 floeColor(vec3 col, vec4 f, vec3 p, vec3 V, float shade) {
  // 風の向きに伸びた、雪の吹きだまり
  vec2 q = vec2(p.x * 0.8 + p.z * 0.6, p.z * 0.8 - p.x * 0.6);
  vec4 d0 = texture2D(uNoise, q / vec2(260.0, 58.0)), d1 = texture2D(uNoise, q / vec2(47.0, 13.0));
  float rise = (d0.a - 0.5) * 0.42 + (d1.a - 0.5) * 0.3 + (d1.b - 0.5) * 0.1;
  vec3 lit = uZenith * 1.3 + uHorizon * 0.64 + uAurora * 0.16 + uSunColor * max(0.036 + rise * 0.1, 0.0) * shade;
  vec3 snow = vec3(0.74, 0.82, 0.92) * (0.62 + 0.2 * f.z + 0.16 * d0.r + 0.1 * d1.a) * lit;
  vec3 wall = vec3(0.16, 0.36, 0.46) * lit;
  return mix(mix(col, wall, f.y), snow, f.x);
}
#endif
`;
