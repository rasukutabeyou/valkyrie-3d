import { Color, Vector3, type Material, type WebGLProgramParametersWithUniforms } from 'three';
import type { StageDef } from '../data/stages';
import { noiseTexture } from './textures';

/** 空・海・地形・機体が共有する大気の値。オブジェクトを共有しているので、書き換えると全部に反映される。 */
export const atmo = {
  uSunDir: { value: new Vector3(0.4, 0.4, -0.8).normalize() },
  uSunColor: { value: new Color(4, 3.6, 3) },
  uZenith: { value: new Color() },
  uHorizon: { value: new Color() },
  uGlow: { value: new Color() },
  uHaze: { value: 1 },
  uTime: { value: 0 },
  uNoise: { value: null as unknown },
  /** x: 被覆率 y: 雲底 z: 雲頂 w は未使用のため vec3 */
  uCloud: { value: new Vector3(0.4, 900, 1800) },
  uCloudDensity: { value: 1 },
  /** 溶岩の照り返し。空の下半分と、雲の底を照らす色。溶岩がなければ黒 */
  uUnder: { value: new Color(0, 0, 0) },
  /** オーロラの色。出ない空域では黒 */
  uAurora: { value: new Color(0, 0, 0) },
};

export function setAtmosphere(s: StageDef) {
  const az = (s.sun.azimuth * Math.PI) / 180, el = (s.sun.elevation * Math.PI) / 180;
  atmo.uSunDir.value.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
  atmo.uSunColor.value.set(s.sun.color).multiplyScalar(s.sun.intensity);
  atmo.uZenith.value.set(s.sky.zenith);
  atmo.uHorizon.value.set(s.sky.horizon);
  atmo.uGlow.value.set(s.sky.glow);
  atmo.uHaze.value = s.sky.haze;
  atmo.uCloud.value.set(s.cloud.coverage, s.cloud.base, s.cloud.top);
  atmo.uCloudDensity.value = s.cloud.density;
  atmo.uUnder.value.set(s.sky.under ?? 0);
  atmo.uAurora.value.set(s.sky.aurora ?? 0);
  atmo.uNoise.value = noiseTexture();
}

/** 大気の GLSL。skyColor(向き) と applyHaze(色, 世界座標) を提供する */
export const ATMO_GLSL = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGlow;
uniform float uHaze;
uniform float uTime;
uniform sampler2D uNoise;
uniform vec3 uCloud;
uniform float uCloudDensity;
uniform vec3 uUnder;
uniform vec3 uAurora;

/** 空の色。mu: 太陽との近さ  side: 太陽の側か(1)、反対側か(0) */
vec3 skyTone(vec3 d, float mu, float side) {
  float h = max(d.y, 0.0);
  float low = 1.0 - smoothstep(0.05, 0.55, uSunDir.y);
  vec3 c = mix(uHorizon * 1.05, uZenith, 1.0 - exp(-h * mix(4.6, 3.0, low)));
  // 太陽側の地平線は色づき、反対側はわずかに沈む
  float band = exp(-h * 5.5);
  c = mix(c, uGlow * 0.95, band * low * pow(side, 2.5) * 0.7);
  c *= mix(1.0, 0.82, band * low * (1.0 - side));
  c += uGlow * (pow(mu, 9.0) * 0.16 + pow(mu, 90.0) * 0.34 + pow(mu, 1100.0) * 1.8) * mix(0.55, 1.0, low);
  return c;
}
float sunSide(vec3 d) {
  return clamp(dot(normalize(d.xz + 1e-5), normalize(uSunDir.xz + 1e-5)) * 0.5 + 0.5, 0.0, 1.0);
}
vec3 skyColor(vec3 d) {
  return skyTone(d, max(dot(d, uSunDir), 0.0), sunSide(d));
}

/** 北の空に広がる、オーロラのぼんやりした明かり。空の地の色と、海への映り込みに使う(幕の形は aurora.ts が描く) */
vec3 auroraGlow(vec3 d) {
  float north = smoothstep(-0.15, 0.9, -d.z / (length(d.xz) + 1e-4));
  float wave = texture2D(uNoise, vec2(d.x / (abs(d.z) + 0.4) * 0.16 + uTime * 0.0016, 0.31 + uTime * 0.0007)).r;
  float up = d.y - 0.05 - 0.16 * wave;
  return uAurora * north * smoothstep(0.0, 0.2, up) * exp(-max(up, 0.0) * 4.6) * smoothstep(0.3, 0.75, wave) * 0.75;
}

/** 雲の濃い場所 0..1。雲本体と、海や地面に落ちる影で共用する */
float cloudCover(vec2 p) {
  vec2 q = p + vec2(uTime * 6.0, uTime * 2.0);
  float a = texture2D(uNoise, q / 9200.0).r;
  float b = texture2D(uNoise, q / 3100.0 + 0.37).a;
  float n = a * 0.68 + b * 0.32;
  float t = mix(0.72, 0.30, uCloud.x);
  return smoothstep(t, t + 0.25, n);
}

float cloudShadow(vec3 p) {
  float up = max(uSunDir.y, 0.12);
  vec2 q = p.xz + uSunDir.xz / up * (uCloud.y - p.y);
  return p.y > uCloud.y ? 1.0 : 1.0 - 0.62 * cloudCover(q);
}

float hazeAmount(vec3 worldPos, vec3 eye) {
  float dist = distance(worldPos, eye);
  float hAvg = max(0.0, (worldPos.y + eye.y) * 0.5);
  float dens = uHaze / 19000.0 * mix(0.45, 1.0, exp(-hAvg / 1100.0));
  float f = 1.0 - exp(-dist * dens);
  return max(f, smoothstep(17000.0, 30000.0, dist));
}

vec3 applyHaze(vec3 col, vec3 worldPos, vec3 eye) {
  vec3 d = normalize(worldPos - eye);
  vec3 h = normalize(vec3(d.x, max(d.y, 0.015), d.z));
  // 真下を見るときは、太陽の方角を気にしない。そのままだと、足もとから太陽のほうへ、明るい筋が1本走る
  float down = smoothstep(-0.12, -0.45, d.y);
  vec3 sky = skyTone(h, max(mix(dot(h, uSunDir), dot(d, uSunDir), down), 0.0), mix(sunSide(h), 0.5, down));
  return mix(col, sky, hazeAmount(worldPos, eye));
}
`;

export interface Patch {
  /** このパッチの識別子。中身が違えば必ず変える(シェーダーのキャッシュに使われる) */
  key: string;
  uniforms?: Record<string, { value: unknown }>;
  /** 宣言部に足す GLSL */
  vertexHead?: string;
  fragmentHead?: string;
  /** #include <begin_vertex> の直後 */
  vertex?: string;
  /** #include <color_fragment> の直後。diffuseColor を触れる */
  color?: string;
  /** #include <roughnessmap_fragment> の直後。roughnessFactor を触れる */
  roughness?: string;
  /** #include <normal_fragment_maps> の直後。normal(ビュー空間)を触れる */
  normal?: string;
  /** #include <emissivemap_fragment> の直後。totalEmissiveRadiance を触れる */
  emissive?: string;
}

/**
 * 標準マテリアルに、このゲームの大気(かすみ、雲の影)と追加の GLSL を差し込む。
 * フラグメント側では vWPos(世界座標)、vOPos / vONormal(モデル座標)が使える。
 */
export function patchMaterial<T extends Material>(mat: T, patch: Patch = { key: 'plain' }, haze = true): T {
  mat.onBeforeCompile = (sh: WebGLProgramParametersWithUniforms) => {
    Object.assign(sh.uniforms, atmo, patch.uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWPos; varying vec3 vOPos; varying vec3 vONormal;\n${patch.vertexHead ?? ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvOPos = position; vONormal = normal;\n${patch.vertex ?? ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        { vec4 wp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            wp = instanceMatrix * wp;
          #endif
          vWPos = (modelMatrix * wp).xyz; }`);
    let f = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWPos; varying vec3 vOPos; varying vec3 vONormal;\n${ATMO_GLSL}\n${patch.fragmentHead ?? ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${patch.color ?? ''}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${patch.roughness ?? ''}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${patch.normal ?? ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${patch.emissive ?? ''}`);
    if (haze) {
      f = f
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\nreflectedLight.directDiffuse *= cloudShadow(vWPos); reflectedLight.directSpecular *= cloudShadow(vWPos);`)
        .replace('#include <opaque_fragment>', `#include <opaque_fragment>\ngl_FragColor.rgb = applyHaze(gl_FragColor.rgb, vWPos, cameraPosition);`);
    }
    sh.fragmentShader = f;
  };
  mat.customProgramCacheKey = () => `${patch.key}|${haze}`;
  return mat;
}
