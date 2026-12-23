import { Color, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, Quaternion, Vector3 } from 'three';
import type { DuelEvent } from '../../sim/duel';
import { toward, type Fx, type Stage } from './fx';
import { inkMaterial, STAR } from './ink';

const N = 150;

/** 狂い咲き: 弾と発射炎が ULT の色に変わり、翼から花びらのような火の粉が後ろへ流れる */
export class FrenzyFx implements Fx {
  readonly group: Mesh;
  private readonly u = { uK: { value: 0 }, uFlow: { value: 0 }, uColor: { value: new Color() }, uBend: { value: new Vector3() }, uAhead: { value: 0 } };
  private k = 0;
  /** 始まりに開く、花の輪郭(経過 0..1) */
  private bloom = 1;
  private readonly p = new Vector3();
  private readonly v = new Vector3();
  private readonly q = new Quaternion();

  constructor() {
    const g = new InstancedBufferGeometry(), q = new PlaneGeometry(1, 1);
    g.index = q.index;
    g.setAttribute('position', q.attributes.position);
    g.setAttribute('aSeed', new InstancedBufferAttribute(Float32Array.from({ length: N * 4 }, () => Math.random()), 4));
    g.instanceCount = N;
    this.group = new Mesh(g, inkMaterial({
      uniforms: this.u,
      vertexShader: /* glsl */ `
        attribute vec4 aSeed; uniform float uK, uFlow, uAhead; uniform vec3 uBend; varying vec2 vQ; varying float vK, vHot;
        void main() {
          float q = fract(uFlow * (0.75 + 0.5 * aSeed.w) + aSeed.x), side = aSeed.y * 2.0 - 1.0, w = abs(side);
          // 翼の前縁と背中から生まれ、渦を巻きながら後ろへ流れる
          vec3 p = vec3(side * 6.0, 0.35 + 0.5 * aSeed.z - 0.2 * w, 3.0 * w - 1.6 - uAhead);
          p.z += 46.0 * q * (0.75 + 0.5 * aSeed.z);
          p.x += sin(q * 8.0 + aSeed.z * 6.3) * 2.6 * q + side * 5.0 * q * q;
          p.x *= 1.0 + 0.06 * uAhead; // 操縦席からは、照準のある真ん中を空ける
          p.y += cos(q * 6.5 + aSeed.w * 6.3) * 2.2 * q - 1.2 * q;
          p += uBend * q * q;
          // ひらひらと裏返る
          float a = aSeed.x * 6.3 + uFlow * (9.0 + 8.0 * aSeed.z), b = aSeed.w * 6.3 + uFlow * (7.0 + 9.0 * aSeed.y);
          vec3 ux = vec3(cos(a), sin(a) * cos(b), sin(a) * sin(b)), uy = vec3(-sin(a), cos(a) * cos(b), cos(a) * sin(b));
          p += (ux * position.x * 0.72 + uy * position.y) * (0.5 + 0.55 * aSeed.w) * (0.6 + 0.9 * q);
          vec4 wp = modelMatrix * vec4(p, 1.0);
          float d = distance(wp.xyz, cameraPosition);
          vQ = position.xy * 2.0; vHot = 1.0 - q;
          vK = uK * smoothstep(0.0, 0.06, q) * smoothstep(1.0, 0.7, q) * smoothstep(2.5, 8.0, d);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; varying vec2 vQ; varying float vK, vHot;
        void main() {
          // 先が割れた花びらの形
          float v = clamp(vQ.y * 0.5 + 0.5, 0.0, 1.0), w = 0.92 * pow(max(sin(3.1416 * pow(v, 0.72)), 0.0), 0.7), x = abs(vQ.x);
          float edge = w - x - 0.5 * max(0.0, v - 0.82 - x * 0.5) * 6.0;
          float a = smoothstep(0.0, 0.22, edge) * vK;
          if (a < 0.01) discard;
          float vein = smoothstep(0.5, 0.0, x) * v;
          vec3 c = uColor * (0.75 + 1.4 * vHot * vHot + 0.4 * vein) + vec3(0.9 * vHot * vHot * vHot);
          gl_FragColor = vec4(c, 0.88) * a;
        }`,
    }));
    this.group.frustumCulled = false;
    this.group.renderOrder = 12;
    this.clear();
  }

  clear() {
    this.k = 0;
    this.bloom = 1;
    this.group.visible = false;
  }

  on(e: DuelEvent) {
    if (e.type === 'ult' && e.phase === 'start') this.bloom = 0;
  }

  update(g: Stage, dt: number) {
    const { u, kit, color, jet, arms, d } = g, on = u.phase === 'active', me = d.player;
    this.k = toward(this.k, on ? 1 : 0, on ? 3.5 : 1.8, dt);
    arms.blaze = on ? color : null;
    this.group.visible = this.k > 0.003;
    this.bloom = Math.min(1, this.bloom + dt / 0.7);
    if (this.bloom < 1) this.flower(g);
    if (!this.group.visible) return;
    // 撃っている間は、散る勢いが増す
    this.u.uFlow.value += dt * (me.firing ? 1.5 : 0.95);
    this.u.uK.value = this.k;
    this.u.uColor.value.copy(color);
    // 操縦席からも見えるよう、機首の先から流す
    this.u.uAhead.value = g.cockpit ? 24 : 0;
    // 旋回中は、通ったあとの側へ流れを曲げる
    this.v.copy(me.accel).multiplyScalar(-0.09).applyQuaternion(this.q.copy(jet.object.quaternion).invert());
    this.u.uBend.value.lerp(this.v.clampLength(0, 26), Math.min(1, dt * 4));
    this.group.position.copy(jet.object.position);
    this.group.quaternion.copy(jet.object.quaternion);
    // 赤く焼けた砲口
    if (on && !g.cockpit) kit.glows.add(g.at(0, g.nose.y, g.nose.z + 1.9, this.p), 1.9, color, 0.55, STAR, 0, 0, Math.PI / 4);
  }

  /** 5枚の花びらの輪郭が、機体を囲んで開く */
  private flower(g: Stage) {
    const t = this.bloom, k = Math.min(1, t * 6) * (1 - t) ** 1.2, r = 5 + 9.5 * (1 - (1 - t) ** 2.4), M = 80;
    if (g.cockpit) return;
    for (let i = 0; i <= M; i++) {
      const a = (i / M) * Math.PI * 2, x = r * (0.62 + 0.38 * Math.abs(Math.cos(2.5 * a)) ** 0.7);
      g.at(Math.cos(a + 0.94 + t * 0.4) * x, Math.sin(a + 0.94 + t * 0.4) * x, 0, this.p);
      g.kit.lines.point(this.p.x, this.p.y, this.p.z, 0.3, i, g.color, 0.9 * k);
    }
    g.kit.lines.cut();
  }
}
