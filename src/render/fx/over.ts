import { BufferAttribute, BufferGeometry, Color, Group, Mesh, Quaternion, Vector3 } from 'three';
import { RAY_GUN } from '../../data/guns';
import { METEOR } from '../../data/missiles';
import type { DuelEvent } from '../../sim/duel';
import { damp } from '../../sim/noise';
import { atmo } from '../atmosphere';
import { ease, toward, type Fx, type Stage } from './fx';
import { BALL, inkMaterial, RING, STAR } from './ink';
import { Sheen } from './sheen';

/** 片側の羽の枚数と、1枚の区切り */
const FEATHERS = 8, SEG = 9;

/** 光の羽。aInfo は [幅 -1..1, 根元 0 → 先 1, 内側 0 → 外側 1, 左右 ±1] */
function wingGeometry() {
  const info: number[] = [], idx: number[] = [];
  for (const side of [1, -1]) for (let i = 0; i < FEATHERS; i++) for (let j = 0; j <= SEG; j++) {
    const n = info.length / 4;
    info.push(-1, j / SEG, i / (FEATHERS - 1), side, 1, j / SEG, i / (FEATHERS - 1), side);
    if (j) idx.push(n - 2, n - 1, n, n - 1, n + 1, n);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array((info.length / 4) * 3), 3));
  g.setAttribute('aInfo', new BufferAttribute(new Float32Array(info), 4));
  g.setIndex(idx);
  return g;
}

/** 超化: 機体の輪郭に光が走り、翼から光の羽が広がる。光弾はまっすぐな光の翼、流星は炎の羽になる */
export class OverFx implements Fx {
  readonly group = new Group();
  private sheen: Sheen | null = null;
  private readonly u = {
    uColor: { value: new Color() }, uGrow: { value: 0 }, uK: { value: 0 }, uKind: { value: 0 }, uInside: { value: 0 }, uTip: { value: new Vector3() }, uBend: { value: new Vector3() },
    uTime: atmo.uTime, uNoise: atmo.uNoise,
  };
  private readonly wings: Mesh;
  private k = 0;
  private time = 0;
  private readonly p = new Vector3();
  private readonly v = new Vector3();
  private readonly q = new Quaternion();

  constructor() {
    this.wings = new Mesh(wingGeometry(), inkMaterial({
      uniforms: this.u,
      vertexShader: /* glsl */ `
        attribute vec4 aInfo; uniform float uGrow, uKind, uTime, uInside; uniform vec3 uTip, uBend; varying vec4 vI; varying float vNear;
        void main() {
          float v = aInfo.y, s = aInfo.z, side = aInfo.w, ray = step(0.5, uKind) * step(uKind, 1.5), fire = step(1.5, uKind);
          // 翼の後ろの縁から、外側ほど長く、上へ反って広がる
          vec3 root = vec3(uTip.x * mix(0.5, 1.02, s), uTip.y + 0.15, uTip.z + mix(1.6, 0.2, s));
          vec3 dir = normalize(mix(vec3(mix(0.8, 0.72, s), mix(-0.12, 0.95, s), mix(0.75, 0.02, s)), mix(vec3(0.12, 0.0, 1.0), vec3(1.0, 0.2, 0.75), s * s), ray));
          float len = mix(mix(3.8, 7.2, smoothstep(0.0, 0.8, s)), mix(3.0, 9.0, s * s), ray) * uGrow;
          vec3 p = root + dir * len * v;
          // 先ほど反り、ゆっくり波打つ
          p.y += (1.0 - ray) * (v * v * len * 0.16 + sin(uTime * 3.1 - v * 2.6 + s * 4.0) * 0.32 * v);
          p.x *= side;
          p += uBend * v * v * (0.5 + 0.5 * s);
          p.z -= uInside * 17.0; p.x *= 1.0 + uInside * 0.35;
          vec3 ax = normalize(mat3(modelMatrix) * vec3(dir.x * side, dir.y + (1.0 - ray) * v * 0.3, dir.z)), w = (modelMatrix * vec4(p, 1.0)).xyz, toC = w - cameraPosition;
          float d = length(toC), wide = mix(0.62, 0.2, ray) * mix(1.0, 1.25, fire) * (0.55 + 0.45 * s) * mix(sqrt(max(0.0, 1.0 - pow(v, 2.4))) * smoothstep(-0.2, 0.25, v), 1.0 - v * 0.75, ray);
          w += cross(ax, toC) / max(length(cross(ax, toC)), 1e-3) * aInfo.x * max(wide, d * 0.0012);
          vI = aInfo; vNear = smoothstep(4.0, 12.0, d);
          gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; uniform float uK, uKind, uTime, uInside; uniform sampler2D uNoise; varying vec4 vI; varying float vNear;
        void main() {
          float u = abs(vI.x), v = vI.y, seed = vI.z * 1.9 + vI.w * 0.4, ray = step(0.5, uKind) * step(uKind, 1.5), fire = step(1.5, uKind);
          float n = texture2D(uNoise, vec2(vI.x * 0.12 + seed, v * 0.5 - uTime * mix(0.35, 0.9, fire))).g * 0.6 + texture2D(uNoise, vec2(vI.x * 0.3 + seed * 1.7, v * 1.2 - uTime * mix(0.6, 1.8, fire))).a * 0.4;
          // 羽の軸と、斜めに走る細かな筋
          float shaft = smoothstep(0.2, 0.0, u), barb = 0.72 + 0.28 * sin((v * 26.0 - u * 7.0) + seed * 5.0);
          float body = smoothstep(1.0, 0.55, u + fire * ((n - 0.5) * 1.5 + v * 0.35) + (1.0 - fire) * (1.0 - ray) * (n - 0.5) * 0.35);
          float beam = pow(max(0.0, 1.0 - u), 1.6);
          float a = mix(body * mix(barb, 1.0, fire) * (0.95 - 0.7 * v), beam * (1.0 - v * v), ray);
          // 光が、根元から先へ流れる
          float run = pow(max(0.0, sin((v * 0.8 - uTime * mix(0.9, 1.5, ray) + vI.z * 0.35) * 6.28318)), 6.0);
          a *= smoothstep(0.0, 0.4, uK * 1.4 - (1.0 - n) * (1.0 - uK)) * vNear * mix(1.0, 0.55, uInside);
          if (a < 0.004) discard;
          float hot = (shaft * 0.6 + 0.5 * run + (1.0 - v) * (1.0 - v) * 0.4) * (1.0 - 0.4 * v);
          gl_FragColor = vec4(uColor * (0.75 + 0.9 * hot) + vec3(hot * hot * 0.75), 0.72) * a;
        }`,
    }));
    this.wings.frustumCulled = false;
    this.wings.renderOrder = 12;
    this.group.add(this.wings);
    this.clear();
  }

  prepare(g: Stage) {
    this.dispose();
    this.sheen = new Sheen(g.jet);
    this.group.add(this.sheen.mesh);
  }
  dispose() {
    this.sheen?.dispose();
    this.sheen = null;
  }
  clear() {
    this.k = this.u.uGrow.value = 0;
    this.wings.visible = false;
    this.sheen?.hide();
  }

  on(e: DuelEvent, g: Stage) {
    const { kit, color, spec, jet } = g, o = jet.object, vel = g.me.craft.vel;
    if (e.type === 'ult' && e.phase === 'start') {
      // 翼の後ろへ、光の粒が一気にこぼれる
      for (const s of [-1, 1]) kit.sparks.burst(g.at(s * 4, 0.4, 3, this.p), vel, 16, 46, color, { life: 0.9, width: 1.7, dir: this.v.set(s * 0.7, 0.35, 0.6).applyQuaternion(o.quaternion), cone: 0.7 });
      if (!g.cockpit) kit.flashes.add(o.position, o, 9, 30, color, 0.6, 0.5, RING);
    } else if (e.type === 'hit' && e.by === 'gun' && spec.size === 1) {
      // 光弾: 当たった先へ、突き抜けた光が伸びる
      const s = Math.max(1, e.pos.distanceTo(g.camera.position) / 260);
      kit.sparks.burst(e.pos, e.foe.fighter.craft.vel, 4, 190 * s ** 0.5, color, { life: 0.3, width: 2 * s ** 0.5, dir: g.me.nose.fwd, cone: 0.22 });
      kit.flashes.add(e.pos, e.foe.fighter.craft.vel, 1.5 * s, 7 * s, color, 0.25, 0.8, RING);
    } else if (e.type === 'boom' && e.hit && spec.size === 2 && e.pos.distanceTo(o.position) > 70) {
      // 流星: 落ちた所に、炎の輪が開く
      const s = Math.max(1, e.pos.distanceTo(g.camera.position) / 320);
      kit.flashes.add(e.pos, null, 6 * s, 34 * s, color, 0.5, 0.9, RING);
      kit.sparks.burst(e.pos, null, 14, 130, color, { life: 0.9, fall: 60, width: 2 });
    }
  }

  update(g: Stage, dt: number) {
    const { u, spec, color, cockpit } = g, o = g.jet.object, on = u.phase === 'active', U = this.u, { wingtipR } = g.jet.anchors;
    this.time += dt;
    this.k = toward(this.k, on ? 1 : 0, on ? 2.8 : 1.5, dt);
    this.wings.visible = this.k > 0.003;
    U.uGrow.value = on ? Math.min(1, U.uGrow.value + dt / 0.45) : U.uGrow.value;
    if (!this.wings.visible) U.uGrow.value = 0;
    else {
      U.uK.value = this.k;
      U.uColor.value.copy(color);
      U.uKind.value = spec.size;
      U.uInside.value = cockpit ? 1 : 0;
      U.uTip.value.copy(wingtipR);
      // 旋回中は、羽の先が外へ流れる
      this.v.copy(g.me.accel).multiplyScalar(-0.03).applyQuaternion(this.q.copy(o.quaternion).invert());
      U.uBend.value.lerp(this.v.clampLength(0, 4), damp(6, dt));
      // 出るときは、付け根から先へ勢いよく伸びる
      this.wings.scale.setScalar(0.7 + 0.3 * ease(U.uGrow.value));
      this.wings.position.copy(o.position);
      this.wings.quaternion.copy(o.quaternion);
    }
    if (cockpit) this.sheen!.hide();
    else this.sheen!.set(o, color, this.k * 0.42, this.k * 0.55, (this.time * 0.85) % 1.25, 1.9);
    if (spec.size === 1) this.lances(g);
    if (spec.size === 2) this.meteors(g);
  }

  /** 光弾: 弾が速くて見えないので、通ったところに光の槍を残す */
  private lances({ d, kit, color, lag }: Stage) {
    for (const b of d.bullets) {
      const flown = b.flown - b.gun.speed * lag, k = 1 - flown / 1500;
      if (b.gun !== RAY_GUN || k <= 0 || flown < 20) continue;
      this.p.copy(b.pos).addScaledVector(b.vel, -lag);
      this.v.copy(b.vel).normalize().multiplyScalar(-Math.min(1100, flown)).add(this.p);
      kit.lines.line(this.v, this.p, 0.12 + 0.3 * k, color, 0.35 * k, 0.95 * k, 0.5);
    }
  }

  /** 流星: 光る頭と、長い炎の尾。ふつうのミサイルと見分けられる */
  private meteors({ d, kit, color, lag, camera, jet }: Stage) {
    for (const m of d.missiles) {
      if (m.spec !== METEOR) continue;
      this.p.copy(m.pos).addScaledVector(m.dir, -m.speed * lag);
      const s = Math.max(1, this.p.distanceTo(camera.position) / 240) ** 0.7, k = Math.min(1, m.age * 6);
      // 尾は、自機から離れるほど長くする。撃った直後から長いと、カメラの下を横切る
      kit.beams.add(this.p, m.dir, Math.min(70 * s, Math.max(3, this.p.distanceTo(jet.object.position) * 0.6)), color, 5.5, 1.1 * k);
      kit.glows.add(this.p, 2.3 * s, color, 0.9 * k, BALL, 3);
      kit.glows.add(this.p, 3.8 * s, color, 0.85 * k, STAR, 3, 0, this.time * 1.5 + m.pos.x);
    }
  }
}
