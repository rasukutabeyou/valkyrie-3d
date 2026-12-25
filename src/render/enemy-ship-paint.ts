import { MeshStandardMaterial } from 'three';
import { ENEMY_SHIP } from '../data/fleet';
import { patchMaterial, type Patch } from './atmosphere';
import { deckTexture } from './enemy-ship-deck';

/** 敵艦の材質。動く部分の骨、傷み、装甲板の継ぎ目、船の上に落ちる影を、シェーダーで付ける */

/** 船全体で共有する値。part は部位ごとの x: 傷み 0..1(1 で残骸) y: 灯りのちらつき */
export interface ShipUniforms {
  [k: string]: { value: unknown };
  uBone: { value: unknown[] };
  uPart: { value: unknown[] };
  /** 装甲の開き具合、夜の深さ、鼓動 0..1、塔の高さ(m) */
  uOpen: { value: number };
  uNight: { value: number };
  uBeat: { value: number };
  uTall: { value: number };
  /** 溶岩に浮いているか(0 か 1) */
  uLava: { value: number };
}

const f = (x: number) => x.toFixed(2);
const HEART_AT = ENEMY_SHIP.parts.find((p) => p.kind === 'bridge')!.at;
const CORE_AT = `vec2(${f(HEART_AT[0])}, ${f(HEART_AT[2])})`;
/** 影を落とす柱: 砲台、発射機、塔。塔だけは、開閉と崩壊で太さと高さが変わる */
const POSTS = ENEMY_SHIP.parts.map(({ at, kind }) => kind === 'bridge'
  ? `k *= post(p, s, vec3(${f(at[0])}, ${f(at[2])}, mix(9.0, 6.2, uOpen)), 20.0, uTall);`
  : `k *= post(p, s, vec3(${f(at[0])}, ${f(at[2])}, 4.2), 20.0, 27.8);`).join('\n');

/**
 * 太陽の影。影の地図は自機のまわりにしか無いので、船の形を柱と箱に見立てて、画素ごとに直接求める。
 * p: 船の座標  s: 船の座標での太陽の向き
 */
export const SHADE = /* glsl */ `
  varying vec3 vShip, vSunS; uniform float uOpen, uNight, uBeat, uTall;
  float post(vec3 p, vec3 s, vec3 c, float lo, float hi) {
    vec2 d = c.xy - p.xz; float h = max(dot(s.xz, s.xz), 1e-4), t = dot(d, s.xz) / h;
    if (t < 0.0) return 1.0;
    float miss = abs(d.x * s.z - d.y * s.x) / sqrt(h) - c.z, y = p.y + t * s.y, soft = 0.25 + t * 0.02;
    return 1.0 - smoothstep(soft, -soft, miss) * smoothstep(soft, -soft, y - hi) * smoothstep(-soft, soft, y - lo);
  }
  float block(vec3 p, vec3 s, vec3 lo, vec3 hi) {
    vec3 inv = 1.0 / (s + 1e-4), a = (lo - p) * inv, b = (hi - p) * inv, n = min(a, b), g = max(a, b);
    return 1.0 - smoothstep(0.0, 1.6, min(min(g.x, g.y), g.z) - max(max(max(n.x, n.y), n.z), 0.4));
  }
  float shipSun(vec3 p, vec3 s) {
    float k = block(p, s, vec3(13.5, 19.0, -17.0), vec3(33.5, 25.0, 62.0)) * block(p, s, vec3(19.0, 27.0, 47.0), vec3(28.0, 41.5, 61.0));
    k *= block(p, s, vec3(-31.0, 17.4, -97.0), vec3(31.0, 19.4, 155.0));
    ${POSTS}
    return k;
  }`;

/** 直接の光には船の影を、空の光には焼き込んだ暗さ(ao)を掛ける */
const lit = (mat: MeshStandardMaterial, patch: Patch, ao: string) => {
  patchMaterial(mat, patch);
  const base = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    base(sh, r);
    sh.fragmentShader = sh.fragmentShader.replace('#include <aomap_fragment>', /* glsl */ `#include <aomap_fragment>
      { float sun = shipSun(vShip, normalize(vSunS)), sky = ${ao};
        reflectedLight.directDiffuse *= sun; reflectedLight.directSpecular *= sun;
        reflectedLight.indirectDiffuse *= sky; reflectedLight.indirectSpecular *= sky * mix(0.6, 1.0, sky); }`);
  };
  return mat;
};

/** 骨と部位の宣言 */
export const rigHead = (bones: number) => `uniform mat4 uBone[${bones}]; uniform vec4 uPart[${ENEMY_SHIP.parts.length + 1}];`;

export function paintMaterial(u: ShipUniforms) {
  return lit(new MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.42 }), {
    key: 'enemy-ship',
    uniforms: u,
    vertexHead: `attribute vec4 aRig; ${rigHead(u.uBone.value.length)} uniform vec3 uSunDir; varying vec3 vShip, vSunS; flat varying vec4 vFin;`,
    // 頂点を、自分の骨と一緒に動かす。残骸と無事な姿は、出番でないほうを1点につぶして消す
    vertex: /* glsl */ `
      { mat4 B = uBone[int(aRig.x + 0.5)];
        vec4 st = uPart[int(aRig.y + 0.5)];
        transformed = (B * vec4(transformed, 1.0)).xyz;
        if (aRig.w > 0.5 && (aRig.w > 1.5) != (st.x > 0.999)) transformed = vec3(0.0);
        vNormal = normalize(normalMatrix * (mat3(B) * objectNormal));
        vShip = transformed; vSunS = uSunDir * mat3(modelMatrix);
        vFin = vec4(aRig.yz, st.xy); }`,
    fragmentHead: /* glsl */ `
      flat varying vec4 vFin; ${SHADE}
      float hash(vec2 p) { return fract(sin(dot(p, vec2(12.98, 78.23))) * 43758.5); }
      float gTone = 0.5, gChar = 0.0; vec2 gAt;`,
    color: /* glsl */ `
      { vec3 an = abs(vONormal);
        bool flatTop = an.y > 0.75;
        vec2 q = flatTop ? vOPos.xz : an.x > an.z ? vOPos.zy : vOPos.xy;
        gAt = q;
        float big = texture2D(uNoise, q * 0.011).r, mid = texture2D(uNoise, q * 0.07).a;
        if (vFin.y < 0.5) { // 装甲板: 段ごとに長さの違う板、継ぎ目、雨だれの汚れ
          float px = max(length(dFdx(q)), length(dFdy(q))), rowH = flatTop ? 7.0 : 3.8, row = floor(q.y / rowH), face = floor(an.y * 4.6 + an.x * 2.6 + 0.3);
          float w = mix(6.0, 13.0, hash(vec2(row, face))), cx = q.x / w + hash(vec2(row, face + 3.7)) * 9.0, cy = q.y / rowH;
          vec2 e = (0.5 - abs(vec2(fract(cx), fract(cy)) - 0.5)) * vec2(w, rowH); // 板の縁までの長さ(m)
          gTone = hash(vec2(floor(cx), row + face * 13.0));
          float clear = 1.0 - smoothstep(0.12, 0.9, px), seam = smoothstep(0.09 + px, 0.03, min(e.x, e.y)) * clear;
          float lip = smoothstep(0.3 + px, 0.16, e.y) * step(fract(cy), 0.5) * clear;
          diffuseColor.rgb *= (0.88 + 0.24 * gTone) * (1.0 + 0.22 * lip) * (1.0 - 0.55 * seam) * (0.78 + 0.42 * big);
          float run = texture2D(uNoise, vec2(q.x * 0.034, row * 0.37 + q.y * 0.006)).b * texture2D(uNoise, vec2(q.x * 0.011, row * 0.13)).r;
          float drip = flatTop ? 0.25 : smoothstep(0.0, 1.0, fract(cy)) * (1.0 - 0.5 * smoothstep(0.3, 1.2, px));
          diffuseColor.rgb *= 1.0 - 0.42 * drip * smoothstep(0.25, 0.45, run);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.10, 0.045, 0.022), 0.34 * drip * smoothstep(0.3, 0.48, run) * smoothstep(0.45, 0.7, mid));
        } else diffuseColor.rgb *= 0.8 + 0.4 * mid;
        if (vFin.x < 0.5) { // 水線の下は、黒い帯と赤い船底
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012, 0.012, 0.013), smoothstep(2.1, 1.9, vOPos.y));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.11, 0.018, 0.012), smoothstep(0.35, 0.2, vOPos.y));
        }
        // 傷むほど、すすが広がる。壊れると全体が焦げる
        float n = mid * 0.6 + big * 0.4;
        gChar = vFin.z > 0.999 ? 0.82 + 0.18 * n : smoothstep(0.78 - 0.5 * vFin.z, 0.95 - 0.5 * vFin.z, n) * min(1.0, vFin.z * 3.0);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012, 0.011, 0.0105), gChar);
      }`,
    roughness: 'roughnessFactor = clamp(roughnessFactor + (gTone - 0.5) * 0.26 + gChar * 0.4, 0.2, 1.0);',
    emissive: /* glsl */ `
      { float on = vFin.z > 0.999 ? 0.0 : vFin.w;
        if (vFin.y > 3.5) { totalEmissiveRadiance += vColor.rgb * mix(1.1, 1.6, uNight) * on * (0.55 + 0.45 * vColor.a); diffuseColor.rgb *= 0.1; }
        else if (vFin.y > 2.5) { // 炉心。中ほどほど白く熱い
          if (vColor.r > 0.5) { // 八角の柱。面の中央ほど熱く、炎が立ちのぼる
            vec2 ax = normalize(vOPos.xz - ${CORE_AT}); float ang = atan(ax.x, ax.y) * 1.27324, face = 1.0 - abs(fract(ang + 0.5) - 0.5) * 2.0;
            float rise = texture2D(uNoise, vec2(ang * 0.19, vOPos.y * 0.021 - uTime * 0.11)).g * 0.6 + texture2D(uNoise, vec2(ang * 0.5, vOPos.y * 0.055 - uTime * 0.24)).a * 0.4;
            float heat = smoothstep(0.1, 1.0, face) * 0.62 + (rise - 0.42) * 1.1 + 0.16;
            totalEmissiveRadiance += mix(vec3(0.62, 0.07, 0.008), vec3(2.2, 0.78, 0.13), clamp(heat, 0.0, 1.0)) * uOpen * on * (0.88 + 0.12 * uBeat);
          } else { float g = clamp(1.0 - (vOPos.y - 32.4) / 21.6, 0.0, 1.0); totalEmissiveRadiance += vColor.rgb * mix(0.3, 3.6, g * g) * uOpen * on; } // 花びらの内側。根元ほど炉心に照らされる
          diffuseColor.rgb *= 0.12;
        } else if (vFin.y > 1.5) totalEmissiveRadiance += vec3(1.0, 0.62, 0.3) * uNight * 0.8 * step(0.4, hash(floor(gAt * 0.7)));
        // 残骸のすきまに残る火
        if (vFin.z > 0.999) {
          float e = texture2D(uNoise, gAt * 0.09 + vec2(uTime * 0.004, 0.0)).g * 0.65 + texture2D(uNoise, gAt * 0.31).a * 0.35;
          totalEmissiveRadiance += vec3(1.0, 0.2, 0.03) * smoothstep(0.6, 0.76, e) * (0.75 + 0.25 * sin(uTime * 3.1 + gAt.x)) * mix(0.6, 1.0, uNight);
        } }`,
  }, 'vColor.a');
}

export function deckMaterial(u: ShipUniforms) {
  return lit(new MeshStandardMaterial({ map: deckTexture(), roughness: 0.86, metalness: 0.05 }), {
    key: 'enemy-deck',
    uniforms: u,
    vertexHead: 'uniform vec3 uSunDir; varying vec3 vShip, vSunS;',
    vertex: 'vShip = position; vSunS = uSunDir * mat3(modelMatrix);',
    fragmentHead: SHADE,
    color: /* glsl */ `
      { float d = distance(vWPos, cameraPosition), near = 1.0 - smoothstep(30.0, 160.0, d);
        float grit = texture2D(uNoise, vOPos.xz * 0.8).b * 0.6 + texture2D(uNoise, vOPos.xz * 0.27 + 0.2).b * 0.4;
        diffuseColor.rgb *= mix(1.0, 0.6 + grit * 0.8, near) * (0.84 + 0.32 * texture2D(uNoise, vOPos.xz * 0.019).r); }`,
    roughness: 'roughnessFactor = mix(0.92, 0.58, smoothstep(0.46, 0.84, texture2D(uNoise, vOPos.xz * 0.016 + 0.3).a));',
  }, '1.0');
}
