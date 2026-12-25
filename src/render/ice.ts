import { MeshStandardMaterial } from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { IslandDef } from '../data/stages';
import { Terrain } from '../sim/terrain';
import { patchMaterial } from './atmosphere';
import { platesTexture } from './textures';
import { bakeLight, CLIFF_GLSL, field, gridTriangles, splitCliffs } from './island-mesh';

/** 格子の点を、いちばん近い折れ目へ寄せる。動かすのは、升目の半分まで */
function snap(t: Terrain, i: number, x: number, z: number, cell: number): [number, number] {
  for (let k = 0; k < 2; k++) {
    const c = t.creases(i, x, z), n = c.reduce((a, v, j) => (Math.abs(v) < Math.abs(c[a]) ? j : a), 0), v = c[n];
    if (Math.abs(v) > cell * 0.56) break;
    const e = 0.5, gx = (t.creases(i, x + e, z)[n] - v) / e, gz = (t.creases(i, x, z + e)[n] - v) / e, l = gx * gx + gz * gz;
    // 折れ目が込み入っていて、向きが定まらないところは動かさない
    if (!(l > 0.2 && l < 4)) break;
    x -= (v * gx) / l;
    z -= (v * gz) / l;
  }
  return [x, z];
}

/** 戦場から離れた、景色としての氷山か。近くを飛ぶことはまれなので、粗く作る */
const scenery = (d: IslandDef) => Math.hypot(d.x, d.z + 3000) > 5000;

/** 氷山1つぶんの形 */
export function iceGeometry(t: Terrain, index: number, detail: number) {
  const d = t.islands[index], ext = Terrain.extent(d), cell = ((d.kind === 'berg' ? 11 : Math.min(10, 4 + d.rx / 55)) * (scenery(d) ? 2.4 : 1)) / detail, n = Math.ceil((ext * 2) / cell);
  const f = field((x, z) => t.land(x, z), d.x - ext, d.z - ext, ext * 2, n), N = n + 1, pos = new Float32Array(N * N * 3), h = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i;
    let x = d.x - ext + i * f.step, z = d.z - ext + j * f.step;
    if (f.h[k] > -30) [x, z] = snap(t, index, x, z, f.step);
    h[k] = t.land(x, z);
    pos.set([x, h[k], z], k * 3);
  }
  const tris = splitCliffs(pos, gridTriangles(h, n, n)), g = d.kind === 'berg' ? tris : toCreasedNormals(tris, 0.4);
  g.setAttribute('aBake', bakeLight(g.attributes.position.array, f, 60));
  g.computeBoundingSphere();
  return g;
}

/** 氷。日陰は青く沈み、割れ目の奥と水ぎわが青緑に透ける */
export const iceMaterial = () =>
  patchMaterial(new MeshStandardMaterial({ roughness: 0.62, metalness: 0 }), {
    key: 'ice',
    uniforms: { uPlates: { get value() { return platesTexture(); } } },
    vertexHead: 'attribute vec2 aBake; varying vec2 vBake;',
    vertex: 'vBake = aBake;',
    fragmentHead: /* glsl */ `
      varying vec2 vBake; uniform sampler2D uPlates;
      ${CLIFF_GLSL}
      float iceDeep, iceWall; vec4 iceFace;`,
    color: /* glsl */ `
      {
        vec3 wn = normalize(vONormal), p = vWPos;
        iceWall = smoothstep(0.28, 0.5, 1.0 - wn.y);
        float n1 = texture2D(uNoise, p.xz / 460.0).r, n2 = texture2D(uNoise, vec2(p.x * 0.8 + p.z * 0.6, p.z * 0.8 - p.x * 0.6) / vec2(120.0, 31.0)).a;
        // 壁: 縦長に割れ落ちた面が並ぶ。面ごとに向きと明るさが違い、境目の奥が青い
        float along = smoothstep(0.25, 0.75, abs(wn.z) / (abs(wn.x) + abs(wn.z) + 1e-4));
        vec2 w = (along > 0.5 ? p.xy + 90.0 : p.zy) + (n1 - 0.5) * vec2(60.0, 0.0);
        iceFace = texture2D(uPlates, w / vec2(330.0, 1050.0));
        vec4 w2 = cliffTex(p, vec2(61.0, 190.0), wn);
        float layer = texture2D(uNoise, vec2(p.y / 260.0 + n1 * 0.3 + iceFace.g * 0.02, 0.37)).a;
        float crack = smoothstep(0.16, 0.02, iceFace.r) * 0.85 + smoothstep(0.14, 0.0, iceFace.b) * 0.22;
        iceDeep = iceWall * clamp(crack * (0.5 + w2.g) + smoothstep(0.5, 0.36, layer) * 0.3, 0.0, 1.0);
        vec3 wall = mix(vec3(0.63, 0.755, 0.85), vec3(0.09, 0.33, 0.52), iceDeep) * (0.8 + 0.2 * iceFace.g + 0.16 * (w2.a - 0.5));
        // 水ぎわは、波に溶かされて、なめらかにえぐれている
        float wet = 1.0 - smoothstep(6.0, 15.0, p.y + (w2.a - 0.5) * 9.0);
        wall = mix(wall, vec3(0.045, 0.24, 0.31), wet * 0.86);
        // 上: 風に削られた雪と、細い割れ目
        float vein = abs(texture2D(uNoise, p.xz / 640.0 + 0.4).a - 0.5);
        vec3 snow = vec3(0.74, 0.82, 0.90) * (0.84 + 0.2 * n2 + 0.16 * (n1 - 0.5));
        snow = mix(snow, vec3(0.13, 0.38, 0.55), smoothstep(0.011, 0.004, vein) * smoothstep(0.35, 0.6, n1) * 0.8);
        diffuseColor.rgb = mix(snow, wall, iceWall) * mix(0.62, 1.0, vBake.y);
      }`,
    roughness: 'roughnessFactor = mix(0.86, mix(0.58, 0.45, iceDeep), iceWall);',
    normal: /* glsl */ `
      {
        vec3 wn = normalize(vONormal), side = normalize(vec3(-wn.z, 0.0, wn.x) + 1e-5);
        float e = 1.6, fade = 1.0 - smoothstep(900.0, 4200.0, distance(vWPos, cameraPosition));
        // 上の雪は、風の向きに伸びた風紋になる(流氷と同じ向き)
        vec2 q = vec2(vWPos.x * 0.8 + vWPos.z * 0.6, vWPos.z * 0.8 - vWPos.x * 0.6), wave = vec2(290.0, 74.0);
        float g0 = texture2D(uNoise, q / wave).a, gx = texture2D(uNoise, (q + vec2(e, 0.0)) / wave).a, gz = texture2D(uNoise, (q + vec2(0.0, e)) / wave).a;
        vec2 drift = vec2(g0 - gx, g0 - gz) * 0.75;
        vec2 sc = vec2(64.0, 150.0);
        float c0 = cliffTex(vWPos, sc, wn).g;
        vec3 cd = vec3(cliffTex(vWPos + vec3(e, 0.0, 0.0), sc, wn).g, cliffTex(vWPos + vec3(0.0, e, 0.0), sc, wn).g, cliffTex(vWPos + vec3(0.0, 0.0, e), sc, wn).g);
        // 割れ落ちた面ごとに、壁の向きを少しずつ変える。境目では戻す(隣の面の値と混ざって、点々と光るため)
        vec3 tilt = (side * (iceFace.g - 0.5) * 0.6 + vec3(0.0, fract(iceFace.g * 7.3) - 0.42, 0.0) * 0.4) * smoothstep(0.01, 0.07, iceFace.r);
        vec3 bump = mix(vec3(drift.x * 0.8 - drift.y * 0.6, 0.0, drift.x * 0.6 + drift.y * 0.8) * fade, tilt + (c0 - cd) * 1.8 * fade, iceWall);
        normal = normalize(normal + (viewMatrix * vec4(bump, 0.0)).xyz);
      }`,
    // 氷の中を通ってくる光。日陰でも、割れ目の奥が青く見える
    emissive: 'totalEmissiveRadiance += (uZenith * 1.6 + uHorizon * 0.35 + uAurora * 0.3) * vec3(0.10, 0.52, 0.78) * iceDeep * 0.5 * vBake.y;',
  });
