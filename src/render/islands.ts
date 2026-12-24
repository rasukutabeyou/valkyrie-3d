import {
  BufferAttribute, BufferGeometry, Color, Group, IcosahedronGeometry, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Quaternion, Vector3,
} from 'three';
import type { StageDef } from '../data/stages';
import { clamp, noise2, rng } from '../sim/noise';
import { Terrain } from '../sim/terrain';
import { atmo, patchMaterial } from './atmosphere';
import { OCCLUDER_LAYER } from './clouds';

const groundMaterial = () =>
  patchMaterial(new MeshStandardMaterial({ roughness: 0.95, metalness: 0, vertexColors: false }), {
    key: 'ground',
    vertexHead: 'attribute vec2 aBake; varying vec2 vBake; attribute float aKind; varying float vKind;',
    vertex: 'vBake = aBake; vKind = aKind;',
    fragmentHead: /* glsl */ `
      varying vec2 vBake; varying float vKind;
      // 崖用: 東西と南北の2面から投影して混ぜる。縦に伸びたり渦を巻いたりしない
      vec4 cliffTex(vec3 p, vec2 scale, vec3 n) {
        float k = smoothstep(0.25, 0.75, abs(n.z) / (abs(n.x) + abs(n.z) + 1e-4));
        return mix(texture2D(uNoise, p.zy / scale), texture2D(uNoise, p.xy / scale + 0.31), k);
      }`,
    color: /* glsl */ `
      {
        vec3 wn = normalize(vONormal);
        float steep = 1.0 - wn.y;
        float n1 = texture2D(uNoise, vWPos.xz / 310.0).r;
        float n2 = texture2D(uNoise, vWPos.xz / 47.0).a;
        float n3 = texture2D(uNoise, vWPos.xz / 9.0).b;
        float r1 = cliffTex(vWPos, vec2(150.0, 260.0), wn).a;
        float r2 = cliffTex(vWPos, vec2(46.0, 90.0), wn).g;
        float bed = vWPos.y / 46.0 + n1 * 2.4 + (r1 - 0.5) * 0.35;
        float strata = texture2D(uNoise, vec2(bed * 0.31, 0.37)).b * 0.55 + texture2D(uNoise, vec2(0.71, bed * 0.09)).a * 0.45;
        strata = mix(0.5, smoothstep(0.3, 0.7, strata), mix(0.35, 1.0, vKind));

        vec3 rockA = mix(vec3(0.23, 0.205, 0.18), vec3(0.36, 0.315, 0.26), strata);
        vec3 rockB = mix(vec3(0.30, 0.25, 0.20), vec3(0.50, 0.40, 0.29), strata);
        vec3 rock = mix(rockA, rockB, vKind) * (0.55 + 0.75 * r1) * (0.72 + 0.5 * r2);
        vec3 grass = mix(vec3(0.075, 0.125, 0.032), vec3(0.17, 0.19, 0.06), smoothstep(0.35, 0.7, n1 * 0.6 + n2 * 0.4));
        grass *= 0.7 + 0.6 * n3;
        vec3 sand = vec3(0.62, 0.53, 0.38) * (0.85 + 0.25 * n3);

        float rockK = smoothstep(0.20, 0.36, steep + (n2 - 0.5) * 0.22 + (r1 - 0.5) * 0.1);
        vec3 c = mix(grass, rock, rockK);
        float beach = 1.0 - smoothstep(3.0, 6.5, vWPos.y + (n2 - 0.5) * 4.0);
        c = mix(c, sand, beach * (1.0 - rockK * 0.85));
        c *= mix(0.42, 1.0, smoothstep(-0.4, 1.6, vWPos.y));
        diffuseColor.rgb = c * vBake.y;
      }`,
    normal: /* glsl */ `
      {
        float e = 1.4;
        vec3 wn = normalize(vONormal);
        float k = smoothstep(0.2, 0.4, 1.0 - wn.y);
        vec2 sc = vec2(62.0, 95.0);
        float g0 = texture2D(uNoise, vWPos.xz / 23.0).g, gx = texture2D(uNoise, (vWPos.xz + vec2(e, 0.0)) / 23.0).g, gz = texture2D(uNoise, (vWPos.xz + vec2(0.0, e)) / 23.0).g;
        float c0 = cliffTex(vWPos, sc, wn).g;
        vec3 cd = vec3(cliffTex(vWPos + vec3(e, 0.0, 0.0), sc, wn).g, cliffTex(vWPos + vec3(0.0, e, 0.0), sc, wn).g, cliffTex(vWPos + vec3(0.0, 0.0, e), sc, wn).g);
        vec3 bump = mix(vec3(g0 - gx, 0.0, g0 - gz) * 0.7, (c0 - cd) * 3.4, k);
        bump *= 1.0 - smoothstep(600.0, 3500.0, distance(vWPos, cameraPosition));
        normal = normalize(normal + (viewMatrix * vec4(bump, 0.0)).xyz);
      }`,
  });

/** 島1つぶんのメッシュ。日陰と谷の暗さを頂点に焼き込む */
function buildIsland(t: Terrain, index: number, detail: number) {
  const d = t.islands[index];
  const ext = Terrain.extent(d);
  const cell = ({ stack: 4.2, berg: 14, horn: 9, basalt: 7, cone: 40, rim: 90 }[d.kind as string] ?? 12.5) / detail;
  const n = Math.min(300, Math.ceil((ext * 2) / cell));
  const size = ext * 2, step = size / n, N = n + 1;
  const h = new Float32Array(N * N);
  const pos = new Float32Array(N * N * 3);
  // 1つの島だけを評価すれば速い
  const only = new Terrain(t.islands, t.seed);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = d.x - ext + i * step, z = d.z - ext + j * step;
    const y = only.heightAt(x, z);
    h[j * N + i] = y;
    pos.set([x, y, z], (j * N + i) * 3);
  }
  const idx: number[] = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = j * N + i, b = a + 1, c = a + N, e = c + 1;
    if (Math.max(h[a], h[b], h[c], h[e]) < -9) continue;
    if (Math.abs(h[a] - h[e]) < Math.abs(h[b] - h[c])) idx.push(a, c, e, a, e, b);
    else idx.push(a, c, b, b, c, e);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();

  const sample = (x: number, z: number) => {
    const fx = clamp((x - d.x + ext) / step, 0, n - 0.001), fz = clamp((z - d.z + ext) / step, 0, n - 0.001);
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
    const a = h[j * N + i], b = h[j * N + i + 1], c = h[(j + 1) * N + i], e = h[(j + 1) * N + i + 1];
    return a + (b - a) * u + (c - a) * v + (a - b - c + e) * u * v;
  };
  const sun = atmo.uSunDir.value;
  const bake = new Float32Array(N * N * 2);
  const kind = new Float32Array(N * N).fill(d.kind === 'green' ? 0 : 1);
  const R = d.kind === 'stack' ? 26 : 70;
  for (let k = 0; k < N * N; k++) {
    const x = pos[k * 3], y = pos[k * 3 + 1], z = pos[k * 3 + 2];
    let lit = 1;
    if (y > -9) {
      for (let s = 1; s <= 22; s++) {
        const r = s * s * step * 0.32;
        const over = sample(x + sun.x * r, z + sun.z * r) - (y + 1 + sun.y * r);
        if (over > 0) lit = Math.min(lit, 1 - clamp(over / (2 + r * 0.05), 0, 1));
        if (lit <= 0) break;
      }
    }
    let occ = 0;
    if (y > -2) for (let a = 0; a < 8; a++) {
      const q = (a / 8) * Math.PI * 2;
      occ += clamp((sample(x + Math.cos(q) * R, z + Math.sin(q) * R) - y) / R, 0, 1.4);
    }
    bake[k * 2] = lit;
    bake[k * 2 + 1] = 1 - clamp(occ / 8, 0, 1) * 0.72;
  }
  g.setAttribute('aBake', new BufferAttribute(bake, 2));
  g.setAttribute('aKind', new BufferAttribute(kind, 1));
  g.computeBoundingSphere();
  return { geo: g, sample, lit: (x: number, z: number) => {
    const i = clamp(Math.round((x - d.x + ext) / step), 0, n), j = clamp(Math.round((z - d.z + ext) / step), 0, n);
    return bake[(j * N + i) * 2];
  } };
}

const treeGeo = () => {
  const g = new IcosahedronGeometry(1, 1);
  const p = g.attributes.position;
  const v = new Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    v.multiplyScalar(1 + noise2(v.x * 2.3 + v.y, v.z * 2.3 - v.y, 5) * 0.32);
    p.setXYZ(i, v.x, v.y * 0.95 + 0.5, v.z);
  }
  g.computeVertexNormals();
  return g;
};

export class Islands {
  readonly group = new Group();
  private readonly mat = groundMaterial();
  private readonly treeMat = patchMaterial(new MeshStandardMaterial({ roughness: 1, color: 0xffffff }), {
    key: 'tree',
    color: 'diffuseColor.rgb *= mix(0.32, 1.15, smoothstep(-0.6, 1.3, vOPos.y));',
  });
  private readonly tree = treeGeo();

  constructor() {
    // 焼き込んだ日陰を直射光にだけ掛ける
    const base = this.mat.onBeforeCompile;
    this.mat.onBeforeCompile = (sh, r) => {
      base.call(this.mat, sh, r);
      sh.fragmentShader = sh.fragmentShader.replace('reflectedLight.directDiffuse *= cloudShadow(vWPos);', 'reflectedLight.directDiffuse *= cloudShadow(vWPos) * vBake.x;');
    };
  }

  setStage(s: StageDef, terrain: Terrain, detail: number) {
    for (const c of [...this.group.children]) {
      this.group.remove(c);
      if (c instanceof InstancedMesh) c.dispose();
      else (c as Mesh).geometry.dispose();
    }
    const m = new Matrix4(), q = new Quaternion(), p = new Vector3(), sc = new Vector3(), up = new Vector3(0, 1, 0), col = new Color();
    s.islands.forEach((d, i) => {
      const { geo, sample, lit } = buildIsland(terrain, i, detail);
      const mesh = new Mesh(geo, this.mat);
      mesh.layers.enable(OCCLUDER_LAYER);
      this.group.add(mesh);

      const r = rng(s.seed * 50 + i);
      const ext = Terrain.extent(d);
      const want = Math.round(({ green: 3400, ridge: 1700, stack: 130 }[d.kind as string] ?? 0) * detail * detail);
      const list: { m: Matrix4; c: Color }[] = [];
      for (let k = 0; k < want * 4 && list.length < want; k++) {
        const x = d.x + (r() * 2 - 1) * ext, z = d.z + (r() * 2 - 1) * ext;
        const y = sample(x, z);
        if (y < 7) continue;
        const slope = Math.hypot(sample(x + 6, z) - sample(x - 6, z), sample(x, z + 6) - sample(x, z - 6)) / 12;
        if (slope > 0.72 || noise2(x / 210, z / 210, s.seed) < -0.16 + r() * 0.2) continue;
        const k2 = 4 + r() * r() * 7;
        m.compose(p.set(x, y, z), q.setFromAxisAngle(up, r() * 6.28), sc.set(k2, k2 * (0.8 + r() * 0.5), k2));
        const shade = 0.45 + 0.55 * lit(x, z);
        list.push({ m: m.clone(), c: col.setHSL(0.24 + r() * 0.07, 0.42, (0.09 + r() * 0.06) * shade).clone() });
      }
      if (!list.length) return;
      const trees = new InstancedMesh(this.tree, this.treeMat, list.length);
      list.forEach((e, k) => { trees.setMatrixAt(k, e.m); trees.setColorAt(k, e.c); });
      trees.computeBoundingSphere();
      this.group.add(trees);
    });
  }
}
