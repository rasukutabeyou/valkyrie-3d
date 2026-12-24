import { BufferAttribute, BufferGeometry, CatmullRomCurve3, Color, Group, Mesh, Quaternion, Vector3, type ShaderMaterial, type Object3D } from 'three';
import { clamp, damp, lerp, smoothstep } from '../../sim/noise';
import type { DuelEvent } from '../../sim/duel';
import { atmo } from '../atmosphere';
import { ease, toward, type Fx, type Stage } from './fx';
import { BALL, inkMaterial, RING } from './ink';
import { rand } from './laser';
import { Trace } from './trace';

const V = (x: number, y: number, z: number) => new Vector3(x, y, z);
/** 部位の番号。胴と首 / 翼 / 尾羽 / 冠羽 / くちばしと目 */
const BODY = 0, WING = 1, TAIL = 2, CREST = 3, BEAK = 4;

/** 炎の色。h: 0 暗い縁 → 1 白く光る芯 */
const FIRE = /* glsl */ `
  uniform vec3 uColor; uniform sampler2D uNoise; uniform float uTime;
  vec3 fire(float h) {
    vec3 deep = uColor * vec3(0.72, 0.16, 0.3), mid = uColor * 1.15 + vec3(0.05, 0.04, 0.0), hot = mix(uColor, vec3(1.0, 0.88, 0.5), 0.6) * 1.75;
    return h < 0.5 ? mix(deep, mid, h * 2.0) : mix(mid, hot, h * 2.0 - 1.0);
  }`;

/** 羽根や花びらのように、細長い板を並べた形。中心線の位置と、幅の向き(長さが幅の半分)を頂点に持つ */
class Blades {
  private readonly pos: number[] = [];
  private readonly dir: number[] = [];
  private readonly nor: number[] = [];
  private readonly info: number[] = [];
  private readonly kind: number[] = [];
  private readonly idx: number[] = [];

  private vert(p: Vector3, d: Vector3, n: Vector3, info: [number, number, number, number], kind: number) {
    this.pos.push(p.x, p.y, p.z);
    this.dir.push(d.x, d.y, d.z);
    this.nor.push(n.x, n.y, n.z);
    this.info.push(...info);
    this.kind.push(kind);
    return this.kind.length - 1;
  }
  /** root から dir へ伸びる1枚。curl は先の反り。s は翼の付け根からの位置など、side は左右 */
  blade(kind: number, root: Vector3, dir: Vector3, across: Vector3, curl: Vector3, wide: number, s: number, side: number, seg = 7) {
    const none = V(0, 1, 0);
    for (let i = 0; i <= seg; i++) {
      const v = i / seg, w = wide * smoothstep(-0.12, 0.3, v) * Math.sqrt(Math.max(0.0005, 1 - v ** 3.2));
      const p = root.clone().addScaledVector(dir, v).addScaledVector(curl, v * v), d = across.clone().multiplyScalar(w);
      const a = this.vert(p, d, none, [-1, v, s, side], kind);
      this.vert(p, d, none, [1, v, s, side], kind);
      if (i) this.idx.push(a - 2, a - 1, a, a - 1, a + 1, a);
    }
  }
  /** 断面が円の筒。path に沿って、半径 r の輪をつなぐ */
  tube(kind: number, path: Vector3[], r: [number, number][], n = 14) {
    const c = new CatmullRomCurve3(path), m = r.length - 1, first = this.kind.length;
    for (let i = 0; i <= m; i++) {
      const p = c.getPoint(i / m), t = c.getTangent(i / m), x = V(1, 0, 0), y = x.clone().cross(t).normalize();
      for (let j = 0; j <= n; j++) {
        const a = (j / n) * Math.PI * 2, out = x.clone().multiplyScalar(Math.cos(a) * r[i][0]).addScaledVector(y, Math.sin(a) * r[i][1]);
        this.vert(p.clone().add(out), V(0, 0, 0), out.clone().normalize(), [Math.cos(a), i / m, 0, 0], kind);
      }
    }
    for (let i = 0; i < m; i++) for (let j = 0; j < n; j++) {
      const a = first + i * (n + 1) + j;
      this.idx.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1);
    }
  }
  /** 平たい輪。v は内側 0 → 外側 1、s は1周で 0 → 1 */
  hoop(kind: number, r0: number, r1: number, n: number) {
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2, d = V(Math.cos(a), Math.sin(a), 0);
      const k = this.vert(d.clone().multiplyScalar(r0), V(0, 0, 0), V(0, 0, 1), [0, 0, i / n, 0], kind);
      this.vert(d.multiplyScalar(r1), V(0, 0, 0), V(0, 0, 1), [0, 1, i / n, 0], kind);
      if (i) this.idx.push(k - 2, k - 1, k, k - 1, k + 1, k);
    }
  }
  build() {
    const g = new BufferGeometry(), f = (a: number[], n: number) => new BufferAttribute(new Float32Array(a), n);
    g.setAttribute('position', f(this.pos, 3));
    g.setAttribute('normal', f(this.nor, 3));
    g.setAttribute('aDir', f(this.dir, 3));
    g.setAttribute('aInfo', f(this.info, 4));
    g.setAttribute('aKind', f(this.kind, 1));
    g.setIndex(this.idx);
    return g;
  }
}

/** 翼を広げた鳥。機体と同じ座標(機首 -Z、上 +Y、単位 m)で、広げた幅は約 30m */
function birdGeometry() {
  const b = new Blades(), q = new Vector3();
  // 尾羽: 中央ほど長い
  for (let i = -3; i <= 3; i++) {
    const a = i * 0.1, len = 31 - Math.abs(i) * 3.6;
    b.blade(TAIL, V(i * 0.45, 0.3, 6.5), V(Math.sin(a) * len, -0.07 * len, Math.cos(a) * len), V(1, 0, 0), V(i * 0.8, -1.6, 0), 0.95 - Math.abs(i) * 0.05, (i + 3) / 6, 0, 22);
  }
  for (const side of [1, -1]) {
    const arm = new CatmullRomCurve3([V(0.8, 0.7, -3.4), V(3.6, 2.5, -2.4), V(7, 4.5, -3.6), V(10, 5.4, -2), V(12.2, 5.5, 0.6)].map((p) => p.setX(p.x * side)));
    // 風切羽: 内側は後ろ下へ垂れ、外側は指のように開く
    const N = 21;
    for (let i = 0; i < N; i++) {
      const s = i / (N - 1), k = s ** 1.7, root = arm.getPoint(0.04 + 0.96 * s);
      const dir = V(side * lerp(0.1, 0.9, k), lerp(-0.62, 0.34, k), lerp(0.78, 0.42, k)).normalize(), len = lerp(6.4, 9, smoothstep(0, 0.8, s)) * lerp(1, 0.78, smoothstep(0.85, 1, s));
      const across = arm.getTangent(0.04 + 0.96 * s).addScaledVector(dir, -arm.getTangent(0.04 + 0.96 * s).dot(dir)).normalize();
      b.blade(WING, root, dir.multiplyScalar(len), across, V(side * 0.5, 0.9 * k, 1.2), lerp(0.85, 0.7, s), s, side);
    }
    // 雨覆: 付け根を覆う、短く明るい羽
    for (let i = 0; i < 14; i++) {
      const s = i / 13, root = arm.getPoint(0.02 + 0.94 * s).add(q.set(0, 0.18, 0)), k = s ** 1.7;
      const dir = V(side * lerp(0.08, 0.75, k), lerp(-0.5, 0.2, k), lerp(0.8, 0.5, k)).normalize().multiplyScalar(lerp(3.2, 3.6, s));
      b.blade(CREST, root, dir, V(side, 0.25, 0).normalize(), V(0, 0.2, 0.3), 0.75, s, side, 4);
    }
  }
  // 胴、首、頭
  b.tube(BODY, [V(0, 0.2, 9.5), V(0, 0.1, 4), V(0, 0, -2), V(0, 0.1, -8), V(0, 0.7, -11.5), V(0, 1.5, -14.2), V(0, 1.5, -16.4)],
    [[0.7, 0.7], [1.5, 1.4], [2.5, 2], [2.9, 2.3], [2.7, 2.2], [2.3, 2], [1.7, 1.6], [1.2, 1.2], [0.95, 0.95], [0.95, 0.9], [1.05, 1], [0.85, 0.85], [0.3, 0.35]]);
  b.tube(BEAK, [V(0, 1.5, -16), V(0, 1.35, -17.6), V(0, 0.75, -18.9)], [[0.5, 0.5], [0.34, 0.4], [0.04, 0.05]], 8);
  for (const side of [1, -1]) b.tube(BEAK, [V(side * 0.72, 1.95, -15.9), V(side * 0.8, 1.95, -15.6), V(side * 0.72, 1.95, -15.2)], [[0.02, 0.02], [0.24, 0.2], [0.02, 0.02]], 6);
  // 冠羽
  for (const [x, len] of [[0, 3.4], [0.5, 2.9], [-0.5, 2.9]] as const) b.blade(WING, V(x * 0.4, 2.2, -15), V(x * len * 0.5, len * 0.12, len), V(1, 0, 0), V(0, 0.5, 0), 0.24, 0.2, 0, 6);
  return b.build();
}

const birdMaterial = (u: Record<string, { value: unknown }>) => inkMaterial({
  uniforms: u,
  vertexShader: /* glsl */ `
    attribute vec3 aDir; attribute vec4 aInfo; attribute float aKind;
    uniform float uTime, uBeat, uFlap, uLift, uSweep, uGrow; uniform vec3 uBend;
    varying vec4 vI; varying float vKind, vNear; varying vec3 vN, vV;
    mat2 rot(float a) { return mat2(cos(a), sin(a), -sin(a), cos(a)); }
    void main() {
      vec3 p = position;
      float s = aInfo.z, v = aInfo.y, side = aInfo.w;
      if (aKind > 1.5 && aKind < 2.5) {
        // 尾羽: 波打ちながら、曲がる向きの外へ流れる。どこから見ても細くならないよう、カメラへ向ける
        float t = v * v;
        p.x += (sin(uTime * 7.0 - v * 6.0 + s * 9.0) * 1.1 + uBend.x) * t;
        p.y += (sin(uTime * 6.1 - v * 5.0 + s * 14.0) * 0.8 + uBend.y) * t;
        p.z = mix(6.5, p.z, uGrow);
        vec3 ax = normalize(mat3(modelMatrix) * vec3(uBend.xy * v * 0.06, 1.0)), w = (modelMatrix * vec4(p, 1.0)).xyz, across = cross(ax, w - cameraPosition);
        p += (vec4(across / max(length(across), 1e-3), 0.0) * modelMatrix).xyz * length(aDir) * aInfo.x / dot(modelMatrix[0].xyz, modelMatrix[0].xyz);
      } else p += aDir * aInfo.x;
      if (side != 0.0) {
        // 羽ばたき: 付け根から先へ、遅れて伝わる。急降下では翼を後ろへたたむ
        vec3 o = vec3(side * 0.8, 0.5, -3.2);
        p -= o;
        p.xy = rot(side * (uLift + uFlap * sin(uBeat - s * 1.25)) * (0.45 + 0.8 * s)) * p.xy;
        p.xz = rot(side * uSweep * (0.35 + 0.75 * s)) * p.xz;
        p = p * mix(0.25, 1.0, uGrow) + o;
      }
      vI = aInfo; vKind = aKind;
      vec4 w = modelMatrix * vec4(p, 1.0);
      vN = mat3(modelMatrix) * normal; vV = cameraPosition - w.xyz;
      vNear = smoothstep(3.0, 20.0, length(vV));
      gl_Position = projectionMatrix * viewMatrix * w;
    }`,
  fragmentShader: /* glsl */ `
    uniform float uK, uInside; varying vec4 vI; varying float vKind, vNear; varying vec3 vN, vV;
    ${FIRE}
    void main() {
      // 操縦席からは、鳥の頭が照準をふさぐので、翼と尾羽だけにする
      if (uInside > 0.5 && (vKind < 0.5 || vKind > 3.5 || vI.w == 0.0)) discard;
      float u = vI.x, v = vI.y, seed = vI.z * 1.7 + vI.w * 0.31, a, h;
      // 炎は、先へ向かって流れる
      float n = texture2D(uNoise, vec2(u * 0.09 + seed, v * 0.42 - uTime * 0.75)).g * 0.6 + texture2D(uNoise, vec2(u * 0.22 + seed * 1.9, v * 1.05 - uTime * 1.7)).a * 0.4;
      if (vKind < 0.5) {
        float f = max(0.0, 1.0 - abs(dot(normalize(vN), normalize(vV))));
        a = 0.16 + 0.84 * f * smoothstep(0.25, 0.6, n + f * 0.3);
        h = 0.16 + 0.4 * f + (n - 0.5) * 1.2;
      } else if (vKind < 3.5) {
        float edge = 1.0 - abs(u), tip = vKind > 1.5 && vKind < 2.5 ? v * 0.55 : v * v * 0.5;
        a = smoothstep(0.0, 0.28, edge * 0.85 + (n - 0.5) * 1.25 - tip + 0.1);
        h = (vKind > 2.5 ? 0.8 : 0.58) - v * 0.5 + edge * 0.2 + (n - 0.5) * 1.1 + exp(-u * u * 30.0) * (1.0 - v) * 0.3;
      } else { a = 0.95; h = 0.96; }
      // 消えるときは、ほどけるように穴があいていく
      a *= smoothstep(0.0, 0.35, uK * 1.35 - (1.0 - n) * (1.0 - uK)) * vNear;
      if (a < 0.004) discard;
      gl_FragColor = vec4(fire(clamp(h, 0.0, 1.0)), 0.9) * a;
    }`,
});

/** 進む向きに正面を向けた、火の花(花びら)または火の輪 */
function burstMesh(kind: 'flower' | 'ring', u: Record<string, { value: unknown }>) {
  const b = new Blades();
  if (kind === 'flower') {
    for (const [n, r0, len, wide] of [[14, 0.36, 0.64, 0.13], [10, 0.28, 0.4, 0.12]] as const) {
      for (let i = 0; i < n; i++) {
        const a = ((i + (n === 10 ? 0.5 : 0)) / n) * Math.PI * 2, d = V(Math.cos(a), Math.sin(a), 0);
        b.blade(n === 14 ? 0 : 1, d.clone().multiplyScalar(r0), d.clone().multiplyScalar(len), V(-d.y, d.x, 0), V(0, 0, 0.35), wide, i * 0.37, 0, 9);
      }
    }
  } else {
    b.hoop(2, 0.9, 1.16, 72);
  }
  const m = new Mesh(b.build(), inkMaterial({
    uniforms: u,
    vertexShader: /* glsl */ `
      attribute vec3 aDir; attribute vec4 aInfo; attribute float aKind; varying vec4 vI; varying float vKind, vNear;
      void main() {
        vI = aInfo; vKind = aKind;
        vec4 w = modelMatrix * vec4(position + aDir * aInfo.x, 1.0);
        vNear = smoothstep(4.0, 26.0, distance(w.xyz, cameraPosition));
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uK; varying vec4 vI; varying float vKind, vNear;
      ${FIRE}
      void main() {
        // 輪は、内側が明るく、外へ炎の舌が伸びる
        float u = vI.x, v = vI.y, ring = step(1.5, vKind), edge = mix(1.0 - abs(u), 0.95 - v, ring);
        float n = texture2D(uNoise, vec2(vI.z * mix(1.0, 4.0, ring) + u * 0.08, v * mix(0.4, 0.16, ring) - uTime * 0.6)).g * 0.6 + texture2D(uNoise, vec2(vI.z * mix(2.3, 9.0, ring) + u * 0.2, v * mix(0.8, 0.3, ring) - uTime * 1.3)).a * 0.4;
        float a = smoothstep(0.0, 0.3, edge * 0.8 + (n - 0.5) * mix(1.3, 2.4, ring) - v * v * 0.35 + 0.05) * mix(1.0, smoothstep(0.0, 0.2, v), ring);
        a *= smoothstep(0.0, 0.4, uK * 1.4 - (1.0 - n) * (1.0 - uK)) * vNear;
        if (a < 0.004) discard;
        gl_FragColor = vec4(fire(clamp(0.95 - v * 0.75 + (n - 0.5) * 0.9 + 0.15 * vKind * (1.0 - ring), 0.0, 1.0)), 0.85) * a;
      }`,
  }));
  m.frustumCulled = false;
  m.renderOrder = 12;
  m.visible = false;
  return m;
}

/** 神鳥: 機体を包む炎の鳥。突進の間だけ現れる */
export class BirdFx implements Fx {
  readonly group = new Group();
  private readonly color = { value: new Color() };
  private readonly shared = { uColor: this.color, uNoise: atmo.uNoise, uTime: atmo.uTime };
  private readonly u = { ...this.shared, uBeat: { value: 0 }, uFlap: { value: 0.4 }, uLift: { value: 0 }, uSweep: { value: 0 }, uGrow: { value: 0 }, uBend: { value: new Vector3() }, uK: { value: 0 }, uInside: { value: 0 } };
  private readonly bird = new Mesh(birdGeometry(), birdMaterial(this.u));
  private readonly flower = burstMesh('flower', { ...this.shared, uK: { value: 0 } });
  /** 爆炎: 当たる範囲を見せる火の輪 */
  private readonly rings = [0, 1].map(() => burstMesh('ring', { ...this.shared, uK: { value: 0 } }));
  private readonly traces = [new Trace(30, 1.3), new Trace(30, 1.3)];
  private k = 0;
  private time = 0;
  private bloom = 1;
  /** 敵の爆発を出すまでの秒数。0 以下なら待っていない */
  private blastIn = 0;
  private ringT = 0;
  private emit = 0;
  private readonly prev = new Quaternion();
  private readonly dq = new Quaternion();
  private readonly spin = new Vector3();
  private readonly p = new Vector3();
  private readonly v = new Vector3();

  constructor() {
    this.bird.frustumCulled = false;
    this.bird.renderOrder = 12;
    this.group.add(this.bird, this.flower, ...this.rings);
    this.clear();
  }

  clear() {
    this.k = this.blastIn = 0;
    this.bloom = 1;
    for (const m of this.group.children) m.visible = false;
    for (const t of this.traces) t.clear();
  }

  on(e: DuelEvent, g: Stage) {
    if (e.type !== 'ram') return;
    if (g.side === 'enemy') {
      // 自機が貫かれた: 目の前で光らせず、火花だけにする
      g.kit.sparks.burst(e.pos, this.v.copy(g.opp.craft.vel).multiplyScalar(0.9), 30, 120, g.color, { life: 0.8, width: 1.8 });
      return;
    }
    // 貫いた: 前方に火の花が開き、その真ん中をくぐり抜ける
    this.bloom = 0;
    this.blastIn = 0.1;
    this.hit = { jet: (g.foes.find((x) => x.foe === e.foe)?.jet ?? g.foe).object, vel: e.foe.fighter.craft.vel };
    g.kit.sparks.burst(e.pos, this.v.copy(g.me.craft.vel).multiplyScalar(0.8), 24, 150, g.color, { life: 0.6, width: 2 });
  }

  private hit: { jet: Object3D; vel: Vector3 } | null = null;
  /** 貫かれた敵の爆発。カメラが中を通り抜けると画面が染まるので、通り過ぎてから出す */
  private blast({ kit, color, spec }: Stage) {
    const at = this.hit!.jet.position, vel = this.v.copy(this.hit!.vel).multiplyScalar(0.8), size = Math.min(1.6, 0.8 + spec.size / 40);
    kit.flashes.add(at, vel, 8 * size, 46 * size, color, 0.5, 0.9);
    kit.flashes.add(at, vel, 10 * size, 80 * size, color, 0.7, 0.8, RING);
    kit.sparks.burst(at, vel, 40, 230, color, { life: 1.1, fall: 40, width: 2.4 });
    for (let i = 0; i < 34; i++) kit.particles.add({ pos: at, vel: rand(70).add(vel), size: 7 * size, grow: 16, life: 0.6 + Math.random() * 0.8, color, alpha: 0.9, glow: 1, drag: 1.8 });
  }

  update(g: Stage, dt: number) {
    const { u, spec, kit, color, jet } = g, o = jet.object, me = g.me.craft, U = this.u;
    this.time += dt;
    this.color.value.copy(color);
    const on = u.phase !== null, charging = u.phase === 'charge';
    this.k = on ? toward(this.k, charging ? 0.75 : 1, 3.2, dt) : toward(this.k, 0, 2.2, dt);
    // ボスの鳥は、遠くからでも分かるよう大きくし、すれ違うときは薄くして画面をふさがない
    const big = g.side === 'enemy' ? 1.9 : lerp(1, 1.3, smoothstep(16, 55, spec.size)), thin = g.side === 'enemy' ? smoothstep(25, 130, o.position.distanceTo(g.camera.position)) : 1;
    this.bird.visible = this.k > 0.003;

    if (this.bird.visible) {
      // 曲がる速さ(機体から見たもの)。尾羽を外へなびかせる
      this.dq.copy(this.prev).invert().multiply(o.quaternion);
      const turn = dt > 0 ? 2 / dt : 0;
      this.spin.lerp(this.v.set(clamp(this.dq.x * turn, -4, 4), clamp(this.dq.y * turn, -4, 4), 0), damp(5, dt));
      U.uBend.value.set(this.spin.y * 5.5, -this.spin.x * 5.5, 0);
      // 舞い上がるときは大きく羽ばたき、急降下では翼をたたむ
      const up = smoothstep(0.15, 0.7, me.fwd.y), down = smoothstep(0.2, 0.75, -me.fwd.y);
      U.uBeat.value += dt * lerp(11, 15, up) * (1 - 0.6 * down);
      U.uFlap.value = lerp(0.3, 0.46, up) * (1 - 0.75 * down);
      U.uLift.value += (lerp(0.06, 0.2, up) - 0.12 * down - U.uLift.value) * damp(5, dt);
      U.uSweep.value += (0.95 * down - 0.08 * up - U.uSweep.value) * damp(5, dt);
      U.uGrow.value = ease(charging ? (u.t / spec.charge) * 0.75 : Math.max(0.75, this.k));
      U.uK.value = this.k * thin;
      this.bird.position.copy(o.position);
      this.bird.quaternion.copy(o.quaternion);
      this.bird.scale.setScalar(big);
      U.uInside.value = g.cockpit ? 1 : 0;
      if (!g.cockpit) kit.glows.add(o.position, 16 * big, color, 0.2 * this.k * thin, BALL);
    }
    this.prev.copy(o.quaternion);

    // 翼の先に残る、燃える軌跡
    const flying = on && !charging, lift = Math.sin(U.uBeat.value - 1.25) * U.uFlap.value;
    this.traces.forEach((t, i) => {
      g.at((i * 2 - 1) * 14 * big * (1 - 0.35 * U.uSweep.value), (6 + 11 * lift) * big, 5, this.p);
      if (flying) t.push(this.p, this.time);
      t.draw(kit.lines, this.time, 0.5, color, 0.6, flying ? this.p : null);
    });
    if (flying) {
      this.emit += dt * 70;
      for (; this.emit > 1; this.emit--) {
        const side = Math.random() < 0.5 ? -1 : 1;
        g.at(side * (4 + Math.random() * 10) * big, (1 + Math.random() * 5) * big, 2 + Math.random() * 5, this.p);
        kit.sparks.burst(this.p, this.v.copy(me.vel).multiplyScalar(0.9), 1, 16, color, { life: 0.7, width: 1.5 });
      }
    }
    if (this.blastIn > 0 && (this.blastIn -= dt) <= 0) this.blast(g);
    this.rim(g, flying && spec.size > 30, dt);
    this.open(g, dt);
  }

  /** 爆炎: 前へ広がっていく火の輪。広がりきった大きさが、当たる範囲 */
  private rim(g: Stage, on: boolean, dt: number) {
    this.ringT += dt / 0.75;
    this.rings.forEach((m, i) => {
      const f = (this.ringT + i / 2) % 1;
      m.visible = on;
      if (!on) return;
      m.position.copy(g.jet.object.position).addScaledVector(g.me.craft.fwd, 14 + 96 * f);
      m.quaternion.copy(g.jet.object.quaternion);
      m.scale.setScalar(g.spec.size * (0.2 + 0.8 * ease(f * 1.15)));
      (m.material as ShaderMaterial).uniforms.uK.value = 0.85 * Math.min(1, f * 6, (1 - f) * 3.2);
    });
    if (!on) this.ringT = 0;
  }

  /** 火の花が開く。機体と一緒に動きながら近づき、画面の外へ抜けていく */
  private open(g: Stage, dt: number) {
    this.bloom = Math.min(1, this.bloom + dt / 0.85);
    const m = this.flower, t = this.bloom, r = Math.min(60, 34 + g.spec.size * 0.5);
    m.visible = t < 1;
    if (!m.visible) return;
    m.position.copy(g.jet.object.position).addScaledVector(g.me.craft.fwd, lerp(75, 4, t ** 1.6));
    m.quaternion.copy(g.jet.object.quaternion);
    m.rotateZ(t * 0.35);
    m.scale.setScalar(r * (0.25 + 0.75 * (1 - (1 - t) ** 2.6)));
    (m.material as ShaderMaterial).uniforms.uK.value = Math.min(1, t * 9) * (1 - t) ** 0.8;
  }
}
