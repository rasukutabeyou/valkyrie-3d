import { BufferAttribute, BufferGeometry, MeshStandardMaterial } from 'three';
import type { IslandDef } from '../data/stages';
import { noise2 } from '../sim/noise';
import { COLUMN, columnAt, Terrain } from '../sim/terrain';
import { patchMaterial } from './atmosphere';
import { bakeLight, CLIFF_GLSL, field, gridTriangles } from './island-mesh';
import { HEAT_GLSL } from './lava';

/** 岩の種類。頂点の aRock.z に入れる */
const COLUMNS = 0, SLAG = 1, PEAK = 2;

/** aRock は [柱の側面での横の位置(m), 柱ごとの乱数, 種類, 溶岩の流れ]。峰と外輪山では [火口からの遠さ, 1 なら溶岩湖の外側, 種類, 溶岩の流れ] */
const rockOf = (count: number, kind: number) => {
  const a = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) a[i * 4 + 2] = kind;
  return new BufferAttribute(a, 4);
};

/** 六角の柱の塊。柱ごとに、上の面と、隣の柱より高いぶんの側面を作る */
export function basaltGeometry(t: Terrain, index: number, detail: number) {
  const d = t.islands[index], ext = Terrain.extent(d), R = COLUMN / Math.sqrt(3), bevel = detail > 0.7 ? 1.3 : 0;
  const pos: number[] = [], nor: number[] = [], rock: number[] = [], idx: number[] = [];
  const corner = Array.from({ length: 6 }, (_, k) => [Math.cos(((k * 60 - 30) * Math.PI) / 180), Math.sin(((k * 60 - 30) * Math.PI) / 180)]);
  const put = (x: number, y: number, z: number, n: number[], u: number, id: number) => {
    pos.push(x, y, z);
    nor.push(...n);
    rock.push(u, id, COLUMNS, 0);
    return pos.length / 3 - 1;
  };
  const row = (COLUMN * Math.sqrt(3)) / 2, j0 = Math.floor((d.z - ext) / row), j1 = Math.ceil((d.z + ext) / row);
  for (let j = j0; j <= j1; j++) for (let i = Math.floor((d.x - ext) / COLUMN); i <= Math.ceil((d.x + ext) / COLUMN); i++) {
    const [cx, cz] = columnAt((i + (j & 1) * 0.5) * COLUMN, j * row), y = t.land(cx, cz);
    if (y <= 0) continue;
    const id = noise2(cx * 0.71 + 0.3, cz * 0.67 + 0.9, 5) * 0.5 + 0.5, r = R - bevel;
    // 角を落とした、上の面
    const top = corner.map(([c, s]) => put(cx + c * r, y, cz + s * r, [0, 1, 0], 0, id));
    for (let k = 1; k < 5; k++) idx.push(top[0], top[k + 1], top[k]);
    corner.forEach(([c, s], k) => {
      const [c2, s2] = corner[(k + 1) % 6], a = (k * Math.PI) / 3, n = [Math.cos(a), 0, Math.sin(a)], h = t.land(cx + n[0] * COLUMN, cz + n[2] * COLUMN), lip = y - bevel;
      if (bevel) {
        const m = [n[0] * 0.7, 0.7, n[2] * 0.7], v = [put(cx + c * r, y, cz + s * r, m, 0, id), put(cx + c2 * r, y, cz + s2 * r, m, 0, id), put(cx + c * R, lip, cz + s * R, m, 0, id), put(cx + c2 * R, lip, cz + s2 * R, m, 0, id)];
        idx.push(v[0], v[1], v[2], v[2], v[1], v[3]);
      }
      if (h > y - 0.5) return;
      const low = Math.max(h - bevel, -10), v = [put(cx + c * R, lip, cz + s * R, n, -R / 2, id), put(cx + c2 * R, lip, cz + s2 * R, n, R / 2, id), put(cx + c * R, low, cz + s * R, n, -R / 2, id), put(cx + c2 * R, low, cz + s2 * R, n, R / 2, id)];
      idx.push(v[0], v[1], v[2], v[2], v[1], v[3]);
    });
  }
  const g = new BufferGeometry(), p = new Float32Array(pos);
  g.setAttribute('position', new BufferAttribute(p, 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
  g.setAttribute('aRock', new BufferAttribute(new Float32Array(rock), 4));
  g.setAttribute('aBake', bakeLight(p, field((x, z) => t.land(x, z), d.x - ext, d.z - ext, ext * 2, Math.ceil((ext * 2) / 13)), 60));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

/** 溶けて固まった、低い岩 */
export function slagGeometry(t: Terrain, index: number, detail: number) {
  const d = t.islands[index], ext = Terrain.extent(d), n = Math.min(110, Math.ceil(((ext * 2) / 14) * detail)), f = field((x, z) => t.land(x, z), d.x - ext, d.z - ext, ext * 2, n);
  return sheet(n, n, (i, j) => [d.x - ext + i * f.step, d.z - ext + j * f.step], (x, z) => t.land(x, z), SLAG, (pos) => bakeLight(pos, f, 70));
}

/** 噴煙を上げる峰。中心から放射状の格子で作る。溶岩が、筋になって流れ下る */
export function coneGeometry(t: Terrain, index: number, detail: number) {
  const d = t.islands[index], nu = Math.round(150 * detail), nv = Math.round(44 * detail);
  const g = sheet(nu, nv, (i, j) => {
    const a = (i / nu) * Math.PI * 2, r = d.rx * Terrain.extent({ ...d, rx: 1 }) * (j / nv) ** 1.5;
    return [d.x + Math.cos(a) * r, d.z + Math.sin(a) * r];
  }, (x, z) => t.land(x, z), PEAK);
  const p = g.attributes.position, rock = g.attributes.aRock;
  for (let i = 0; i < p.count; i++) {
    const x = (p.getX(i) - d.x) / d.rx, z = (p.getZ(i) - d.z) / d.rx, r = Math.hypot(x, z) + 1e-4;
    // 向きごとに決まる値が、ちょうど 0 になる筋を、溶岩が流れる。流れるうちに少し曲がる
    rock.setX(i, r);
    rock.setW(i, noise2((x / r) * 1.9 + noise2(r * 5, 3, 7) * 0.22, (z / r) * 1.9 + noise2(r * 5, 9, 7) * 0.22, 21));
  }
  return g;
}

/** 外輪山の一区切り */
export function rimGeometry(t: Terrain, index: number, detail: number) {
  const d = t.islands[index], R = d.rz!, half = d.rx / R, nu = Math.round(52 * detail), nv = Math.round(40 * detail), cx = d.x - Math.sin(d.rot!) * R, cz = d.z + Math.cos(d.rot!) * R;
  // 隣の区切りとのすき間に海がのぞかないよう、端の点は、少しだけ内側の高さを使う
  const inner = (x: number, z: number) => {
    const px = x - cx, pz = z - cz, a = Math.atan2(px, -pz) - d.rot!, off = Math.atan2(Math.sin(a), Math.cos(a)), r = Math.hypot(px, pz), b = d.rot! + off * 0.9999;
    return t.land(cx + Math.sin(b) * r, cz - Math.cos(b) * r);
  };
  const g = sheet(nu, nv, (i, j) => {
    const a = d.rot! + (i / nu - 0.5) * 2 * half, r = R - 1500 + 3500 * (j / nv);
    return [cx + Math.sin(a) * r, cz - Math.cos(a) * r];
  }, inner, PEAK), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) g.attributes.aRock.setY(i, Math.hypot(p.getX(i) - cx, p.getZ(i) - cz) > R + 300 ? 1 : 0);
  return g;
}

/** 好きな並びの格子から、起伏のある面を作る */
function sheet(nu: number, nv: number, at: (i: number, j: number) => [number, number], land: (x: number, z: number) => number, kind: number, bake?: (pos: Float32Array) => BufferAttribute) {
  const N = nu + 1, count = N * (nv + 1), pos = new Float32Array(count * 3), h = new Float32Array(count);
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const k = j * N + i, [x, z] = at(i, j);
    h[k] = land(x, z);
    pos.set([x, h[k], z], k * 3);
  }
  const g = new BufferGeometry(), idx = gridTriangles(h, nu, nv);
  // 表が上を向くように、並びの向きをそろえる
  const [ax, az] = at(0, 1), [bx, bz] = at(1, 1), [cx, cz] = at(0, 2);
  if ((bx - ax) * (cz - az) - (bz - az) * (cx - ax) < 0) for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.setAttribute('aRock', rockOf(count, kind));
  g.setAttribute('aBake', bake?.(pos) ?? new BufferAttribute(new Float32Array(count * 2).fill(1), 2));
  g.computeBoundingSphere();
  return g;
}

/** 黒い岩。溶岩に近いほど、赤く照らされ、すき間が赤く光る */
export const rockMaterial = () =>
  patchMaterial(new MeshStandardMaterial({ roughness: 0.82, metalness: 0 }), {
    key: 'rock',
    vertexHead: 'attribute vec2 aBake; varying vec2 vBake; attribute vec4 aRock; varying vec4 vRock;',
    vertex: 'vBake = aBake; vRock = aRock;',
    fragmentHead: `varying vec2 vBake; varying vec4 vRock; ${CLIFF_GLSL} ${HEAT_GLSL} float rockGap; vec3 rockTex;`,
    color: /* glsl */ `
      {
        vec3 wn = normalize(vONormal), p = vWPos;
        float side = 1.0 - smoothstep(0.35, 0.6, wn.y), pillar = 1.0 - step(0.5, vRock.z);
        rockTex = vec3(cliffTex(p, vec2(19.0, 33.0), wn).g, texture2D(uNoise, p.xz / 24.0).a, texture2D(uNoise, p.xz / 190.0).r);
        // 柱の側面: 柱の境目と、その中の細い縦の割れ目。ところどころ、横に折れた跡
        float u = abs(vRock.x), joint = smoothstep(6.4, 7.5, u) + 0.45 * smoothstep(0.55, 0.1, abs(u - 2.5 - (vRock.y - 0.5) * 1.6));
        float snapped = smoothstep(0.46, 0.5, fract(p.y / 26.0 + vRock.y * 7.0 + floor(u / 2.6) * 0.37)) * smoothstep(0.54, 0.5, fract(p.y / 26.0 + vRock.y * 7.0 + floor(u / 2.6) * 0.37));
        float rough = side * smoothstep(0.42, 0.2, rockTex.x) * (1.0 - pillar);
        rockGap = clamp(pillar * side * (joint + snapped * 0.5) + rough, 0.0, 1.0);
        // 低い岩: まだ熱い割れ目が、網の目に走る
        float slag = step(0.5, vRock.z) * step(vRock.z, 1.5);
        rockGap = max(rockGap, slag * smoothstep(0.035, 0.006, abs(texture2D(uNoise, p.xz / 420.0 + 0.13).a - 0.5)));
        vec3 c = mix(vec3(0.050, 0.050, 0.055), vec3(0.098, 0.096, 0.101), rockTex.x * 0.6 + rockTex.y * 0.4) * (0.72 + 0.5 * vRock.y * pillar + 0.3 * (1.0 - pillar));
        // 上の面には、灰が積もる
        c = mix(c, vec3(0.125, 0.112, 0.108) * (0.7 + 0.6 * rockTex.y), (1.0 - side) * smoothstep(30.0, 120.0, p.y) * 0.7);
        c *= mix(1.0, 0.3 + 1.1 * smoothstep(0.3, 0.7, rockTex.z * 0.6 + rockTex.x * 0.4), slag);
        c *= 1.0 - rockGap * 0.72;
        if (vRock.z > 1.5) {
          // 遠くから見る大きな山肌。崩れた筋と、溶岩が積み重なった層
          float ribs = cliffTex(p, vec2(560.0, 1500.0), wn).g * 0.55 + cliffTex(p, vec2(1750.0, 2300.0), wn).g * 0.45, bed = texture2D(uNoise, vec2(p.y / 900.0 + rockTex.z * 0.12, 0.21)).b;
          c *= 0.25 + 0.75 * smoothstep(0.25, 0.75, ribs * 0.65 + bed * 0.35);
        }
        diffuseColor.rgb = c * mix(0.5, 1.0, vBake.y);
      }`,
    normal: /* glsl */ `
      {
        vec3 wn = normalize(vONormal);
        float e = 0.9, k = 1.0 - smoothstep(0.35, 0.6, wn.y), fade = 1.0 - smoothstep(500.0, 2600.0, distance(vWPos, cameraPosition));
        vec2 sc = vec2(23.0, 41.0);
        float c0 = cliffTex(vWPos, sc, wn).g, g0 = texture2D(uNoise, vWPos.xz / 31.0).g;
        vec3 cd = vec3(cliffTex(vWPos + vec3(e, 0.0, 0.0), sc, wn).g, cliffTex(vWPos + vec3(0.0, e, 0.0), sc, wn).g, cliffTex(vWPos + vec3(0.0, 0.0, e), sc, wn).g);
        vec3 bump = mix(vec3(g0 - texture2D(uNoise, (vWPos.xz + vec2(e, 0.0)) / 31.0).g, 0.0, g0 - texture2D(uNoise, (vWPos.xz + vec2(0.0, e)) / 31.0).g), c0 - cd, k) * 2.6 * fade;
        normal = normalize(normal + (viewMatrix * vec4(bump, 0.0)).xyz);
      }`,
    emissive: /* glsl */ `
      {
        vec3 wn = normalize(vONormal);
        float y = max(vWPos.y, 0.0), down = 0.5 - 0.5 * wn.y;
        // 溶岩に照らされる。低いところと、下を向いた面ほど強い
        totalEmissiveRadiance += diffuseColor.rgb * uUnder * vec3(1.0, 0.5, 0.5) * down * (8.0 * exp(-y / 38.0) + 0.6 * exp(-y / 190.0));
        // 溶岩に触れているところと、すき間の奥が、熱で光る
        float hot = exp(-y / 7.5) * (0.75 + 0.5 * rockTex.x) + exp(-y / 34.0) * rockGap * 0.62;
        if (vRock.z > 0.5 && vRock.z < 1.5) hot = max(hot, rockGap * (0.62 - y / 260.0));
        if (vRock.z > 1.5) {
          hot *= 1.0 - vRock.y;
          totalEmissiveRadiance += diffuseColor.rgb * uUnder * vec3(1.0, 0.5, 0.5) * exp(-y / 330.0) * (1.0 - vRock.y) * 1.6;
        }
        if (vRock.z > 1.5 && vRock.x > 0.0) {
          // 峰を流れ下る溶岩と、火口
          float run = smoothstep(0.055, 0.0, abs(vRock.w)) * smoothstep(0.92, 0.3, vRock.x);
          hot = max(hot, max(run * (0.62 + 0.4 * rockTex.x), smoothstep(0.075, 0.05, vRock.x)));
        }
        totalEmissiveRadiance += heatColor(clamp(hot, 0.0, 1.0)) * step(0.02, hot);
      }`,
  });

/** 峰の火口の場所(噴煙の根元) */
export const ventOf = (d: IslandDef) => ({ x: d.x, y: d.height * 0.86, z: d.z });
