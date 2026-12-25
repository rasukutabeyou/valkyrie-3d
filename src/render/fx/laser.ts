import { BufferAttribute, BufferGeometry, Color, Mesh, Quaternion, Vector3 } from 'three';
import { clamp, lerp } from '../../sim/noise';
import { atmo } from '../atmosphere';
import { toward, type Fx, type Stage } from './fx';
import { BALL, inkMaterial, RING, STAR, uPx } from './ink';
import { splash } from './splash';

const SEG = 44;
const EMBER = new Color(1, 0.5, 0.16), DUST = new Color(0.42, 0.36, 0.3);

/** 根元からの距離 s での、柱の太さ(半径)。機体のかげで開ききり、敵のいる先のほうでは当たる太さどおりになる */
const RADIUS = /* glsl */ `
  uniform float uR, uThin, uPx, uOpen;
  float radius(float s) { return uR * uThin * mix(0.2, 1.0, smoothstep(0.0, uOpen, s)); }`;

/** 閃光砲: 機首の先へ伸びる光の柱。根元は細く、少し先で spec.size の太さに開く */
export class LaserFx implements Fx {
  readonly group: Mesh;
  private readonly u = {
    uFrom: { value: new Vector3() }, uDir: { value: new Vector3(0, 0, -1) }, uLen: { value: 1 }, uR: { value: 5 }, uK: { value: 0 }, uThin: { value: 1 }, uOpen: { value: 9 },
    uStop: { value: 1e5 }, uPass: { value: 1 }, uColor: { value: new Color() }, uPx, uTime: atmo.uTime, uNoise: atmo.uNoise,
  };
  /** 光の強さ 0..1 と、敵に当たっている度合い */
  private k = 0;
  private burn = 0;
  private emit = 0;
  /** 柱の先が海や島に当たったところ。当たっていなければ null */
  private ground: 'sea' | 'land' | null = null;
  private readonly end = new Vector3();
  private readonly p = new Vector3();
  private readonly v = new Vector3();
  private readonly q = new Quaternion();

  constructor() {
    const g = new BufferGeometry(), pos = new Float32Array((SEG + 1) * 6), idx: number[] = [];
    for (let i = 0; i <= SEG; i++) {
      pos.set([-1, i / SEG, 0, 1, i / SEG, 0], i * 6);
      if (i < SEG) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    }
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setIndex(idx);
    this.group = new Mesh(g, inkMaterial({
      uniforms: this.u,
      vertexShader: /* glsl */ `
        uniform vec3 uFrom, uDir; uniform float uLen; varying vec3 vQ;
        ${RADIUS}
        void main() {
          // 手前ほど細かく区切る
          float s = uLen * pow(position.y, 2.6);
          vec3 P = uFrom + uDir * s, toC = P - cameraPosition, side = cross(uDir, toC);
          float d = length(toC), wide = position.x * max(radius(s) * 1.7, d * uPx * 4.0);
          vQ = vec3(wide, s, d);
          gl_Position = projectionMatrix * viewMatrix * vec4(P + side / max(length(side), 1e-4) * wide, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; uniform float uK, uTime, uStop, uPass, uLen; uniform sampler2D uNoise; varying vec3 vQ;
        ${RADIUS}
        void main() {
          // 模様は、遠近に合わせて間隔を広げる(等間隔だと、後ろから見たときに先のほうが詰まってぎざぎざになる)
          float s = vQ.y, e = vQ.x / max(radius(s), vQ.z * uPx * 1.6), x = abs(e), l = log2(1.0 + s / 26.0);
          float n = texture2D(uNoise, vec2(e * 0.1 + 0.2, l * 0.15 - uTime * 0.5)).a * 0.6 + texture2D(uNoise, vec2(e * 0.32, l * 0.27 - uTime * 1.2)).b * 0.4;
          float flow = smoothstep(0.45, 0.7, n);
          float halo = exp(-x * x * 1.4) * smoothstep(1.7, 0.9, x), body = smoothstep(1.02, 0.7, x), core = smoothstep(0.52, 0.14, x + (0.5 - n) * 0.35);
          float rim = smoothstep(0.55, 0.84, x) * smoothstep(1.06, 0.92, x);
          vec3 c = uColor * (halo * 0.5 + body * (0.6 + 0.9 * flow) + rim * 0.6) + vec3(core * 1.5);
          float a = halo * 0.28 + body * 0.36 + rim * 0.2 + core * 0.3;
          // 敵より先は弱め、いちばん遠くは空気に溶かす
          float k = uK * mix(1.0, uPass, smoothstep(uStop - 4.0, uStop + 10.0, s)) * (1.0 - smoothstep(0.72, 1.0, s / uLen) * step(3000.0, uLen) * 0.9);
          gl_FragColor = vec4(c, min(a, 0.92)) * k;
        }`,
    }));
    this.group.frustumCulled = false;
    this.group.renderOrder = 12;
    this.clear();
  }

  clear() {
    this.k = this.burn = 0;
    this.burned = [];
    this.group.visible = false;
  }

  update(g: Stage, dt: number) {
    const { u, spec, kit, color } = g, b = u.beam, me = g.me.craft, U = this.u, foe = g.side === 'enemy';
    if (u.phase === 'charge') {
      // 溜め: 光の玉が育つ
      const t = clamp(u.t / spec.charge, 0, 1), r = lerp(0.5, 1.6 + spec.size * 0.16, t * t);
      g.at(0, g.nose.y, g.nose.z, this.p);
      const near = g.cockpit ? 0.35 : 1;
      kit.glows.add(this.p, r * 1.9 * near, color, 0.4 + 0.5 * t, BALL, 2);
      kit.glows.add(this.p, r * 2.4 * near, color, 0.7 * t, STAR, 2, 0, Math.PI / 4 + 0.25 * Math.sin(u.t * 6));
      // ボス: 狙いの線を見せる。色が濃くなり、最後に太くなったら、撃ってくる
      if (foe && u.aim) {
        const far = Math.max(1, this.p.distanceTo(g.camera.position) / 260), locked = t > 0.82;
        kit.glows.add(this.p, (3 + 9 * t) * far, color, 0.5 + 0.4 * t, STAR, 3);
        this.v.copy(this.p).addScaledVector(u.aim, spec.reach);
        for (let i = 0; i <= 12; i++) {
          this.end.lerpVectors(this.p, this.v, (i / 12) ** 2);
          kit.lines.point(this.end.x, this.end.y, this.end.z, locked ? 1.1 : 0.45, i, color, (0.25 + 0.5 * t) * (1 - i / 13));
        }
        kit.lines.cut();
      }
    }
    // 出始めはすばやく、終わりは細くなりながら消える
    this.k = toward(this.k, b ? 1 : 0, b ? 14 : 3.6, dt);
    this.group.visible = this.k > 0.003;
    if (!this.group.visible) return;
    if (b) {
      this.q.copy(me.quat).invert().premultiply(g.jet.object.quaternion);
      U.uDir.value.copy(b.dir).applyQuaternion(this.q);
      g.at(0, g.nose.y, g.nose.z + (g.cockpit ? -5.5 : 0.9), U.uFrom.value);
      U.uR.value = spec.size * (g.cockpit ? 0.35 : 1);
      U.uOpen.value = g.cockpit ? 60 : 2 + spec.size;
      U.uColor.value.copy(color);
      this.reach(g, b.len);
    } else g.at(0, g.nose.y, g.nose.z + 0.9, U.uFrom.value);
    // 自機がのみ込まれても、画面が光で埋まらないようにする
    U.uK.value = this.k * (foe ? this.through(g) : 1);
    U.uThin.value = b ? 1 : 0.15 + 0.85 * this.k ** 2;
    this.burn = toward(this.burn, b?.hit ? 1 : 0, 9, dt);
    U.uPass.value = 1 - 0.72 * this.burn;
    // 何機にも当たっているときは、いちばん奥の敵より先を弱める
    if (b?.hit) this.burned = foe ? [g.foe.object.position] : b.on.map((x) => (g.foes.find((v) => v.foe === x) ?? g.foe).object.position);
    U.uStop.value = this.burn > 0 && this.burned.length ? Math.max(...this.burned.map((p) => this.v.subVectors(p, U.uFrom.value).dot(U.uDir.value))) : 1e5;

    const from = U.uFrom.value;
    // 奥へ並べた丸い光。帯だけでは平たく見えるので、柱に丸みを付ける
    if (!g.cockpit) for (let i = 0, s = 3 + spec.size * 0.6; i < 9; i++, s *= 1.75) {
      if (s < U.uLen.value && s < U.uStop.value) kit.glows.add(this.p.copy(from).addScaledVector(U.uDir.value, s), U.uR.value * U.uThin.value * 1.5, color, 0.2 * this.k, BALL, 3);
    }
    // 根元の光と、左右へ走る細い光。縦には伸ばさず、照準の先を空けておく
    const root = (1.6 + spec.size * 0.34) * (0.6 + 0.4 * this.k) * (g.cockpit ? 0.3 : 1);
    kit.glows.add(from, root * 1.3, color, 0.7 * this.k);
    if (!g.cockpit) for (const side of [-1, 1]) {
      const wide = 8 + spec.size * 1.5;
      kit.lines.point(from.x, from.y, from.z, 0.5 + spec.size * 0.05, 0, color, 0.75 * this.k);
      this.v.copy(from).addScaledVector(me.right, side * wide);
      kit.lines.point(this.v.x, this.v.y, this.v.z, 0.05, 1, color, 0);
      kit.lines.cut();
    }
    if (!b) return;
    // 柱のまわりを、先へ流れていく輪。向きと奥行きが分かる
    for (let i = 0; i < 4; i++) {
      const f = (u.t * 1.15 + i / 4) % 1, s = 18 + 760 * f ** 2.4;
      if (s < U.uLen.value && s < U.uStop.value) kit.glows.add(this.p.copy(from).addScaledVector(U.uDir.value, s), U.uR.value * (1.05 + 0.5 * f), color, 0.5 * Math.min(1, f * 7, (1 - f) * 3), RING, 3, 0.07);
    }
    this.emit += dt * 60;
    const steps = Math.min(4, Math.floor(this.emit));
    this.emit -= Math.floor(this.emit);
    if (b.hit) this.burned.forEach((p, i) => this.melt(g, p, foe ? g.opp.craft.vel : b.on[i].fighter.craft.vel, steps));
    if (this.ground) this.splash(g, steps);
  }

  /** 焼いている相手の場所 */
  private burned: Vector3[] = [];

  /** カメラが光の柱の中にいるとき、薄くする割合 */
  private through(g: Stage) {
    const U = this.u, to = this.v.subVectors(g.camera.position, U.uFrom.value), along = to.dot(U.uDir.value);
    if (along < 0 || along > U.uLen.value) return 1;
    return lerp(0.22, 1, clamp(to.addScaledVector(U.uDir.value, -along).length() / (U.uR.value * 3) - 0.25, 0, 1));
  }

  /** 柱が届く先。海面や島では、当たる場所を細かく求める */
  private reach(g: Stage, len: number) {
    const from = this.u.uFrom.value, dir = this.u.uDir.value;
    this.ground = null;
    let hi = len;
    if (len < g.spec.reach) {
      const over = (s: number) => {
        this.p.copy(from).addScaledVector(dir, s);
        return this.p.y - Math.max(0, g.terrain.heightAt(this.p.x, this.p.z));
      };
      let lo = Math.max(0, len - 90);
      hi = len + 30;
      for (let i = 0; i < 9; i++) {
        const mid = (lo + hi) / 2;
        if (over(mid) > 0) lo = mid;
        else hi = mid;
      }
      over(hi);
      this.end.copy(this.p);
      this.ground = g.terrain.heightAt(this.p.x, this.p.z) > 0 ? 'land' : 'sea';
    }
    this.u.uLen.value = hi;
  }

  /** 敵に当たっている所: 白く焼ける光と、溶けて飛び散る火花 */
  private melt(g: Stage, p: Vector3, vel: Vector3, steps: number) {
    const { kit, spec, color } = g, at = this.p.copy(p).addScaledVector(this.u.uDir.value, -3);
    if (g.side === 'enemy') {
      // 自機が焼かれている: 視界をふさがないよう、火花だけにする
      if (steps && Math.random() < 0.5) kit.sparks.burst(at, vel, 2, 60, EMBER, { life: 0.5, fall: 60, width: 1.2 });
      return;
    }
    // 遠くの敵でも、当たっているのが分かる大きさにする
    const r = Math.max(6 + spec.size, at.distanceTo(g.camera.position) * 0.02);
    kit.glows.add(at, r, color, 0.7);
    kit.glows.add(at, r * 1.7, color, 0.6, STAR, 0, 0, g.u.t * 1.7);
    for (let i = 0; i < steps; i++) {
      kit.sparks.burst(at, vel, 1, 130, EMBER, { life: 0.75, fall: 90, width: 1.7, dir: this.v.copy(this.u.uDir.value).negate(), cone: 1.3 });
      if (i % 2 === 0) kit.particles.add({ pos: at, vel: this.v.copy(vel).multiplyScalar(0.75).add(rand(26)), size: 3.4, grow: 5, life: 0.4, color: EMBER, alpha: 0.9, glow: 1 });
    }
  }

  /** 海なら水柱と湯気、島なら土ぼこりと火花 */
  private splash(g: Stage, steps: number) {
    const { kit, spec, color } = g, far = this.end.distanceTo(g.camera.position), big = Math.max(1, far / 190) * (0.8 + spec.size * 0.04);
    kit.glows.add(this.end, 6 * big, color, 0.8, BALL, 4);
    for (let i = 0; i < steps; i++) {
      const sea = this.ground === 'sea';
      this.v.set((Math.random() - 0.5) * 22, 26 + Math.random() * 44, (Math.random() - 0.5) * 22).multiplyScalar(big ** 0.6);
      const p = { pos: this.end, vel: this.v, size: 5 * big, grow: 11 * big, life: 1 + Math.random() * 0.7, alpha: 0.7, drag: 1.7 };
      kit.particles.add(sea ? splash(p) : { ...p, color: DUST });
      if (!sea) kit.sparks.burst(this.end, null, 1, 90 * big, EMBER, { life: 0.8, fall: 80, width: 2 });
    }
  }
}
const tmp = new Vector3();
/** 長さ r までの、でたらめな向き */
export const rand = (r: number) => tmp.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(2 * r);
