import { BufferAttribute, BufferGeometry, Color, ConeGeometry, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, Quaternion, TorusGeometry, Vector3, type Object3D } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { DuelEvent } from '../../sim/duel';
import { atmo } from '../atmosphere';
import { AIRFRAMES } from '../jet';
import { near } from './emp';
import { ease, toward, type Fx, type FoeView, type Stage } from './fx';
import { BALL, inkMaterial, RING, STAR } from './ink';
import { Sheen } from './sheen';
import { Trace } from './trace';

const RINGS = 5, BOUND = 12, MOTES = 13;
/** 輪が降りきるまでと、波が広がりきるまでの秒数 */
const FALL = 1.05, WAVE = 1.1;
/** 呪いの、締めつける茨と、敵が引く影の色 */
const THORN = new Color(0.1, 0.02, 0.2), SHADE = new Color(0.09, 0.015, 0.17);

/** 水平な輪。内側の縁 0 → 外側の縁 1 を y に、1周 0 → 1 を x に持つ */
function hoopGeometry() {
  const N = 96, g = new BufferGeometry(), pos: number[] = [], idx: number[] = [];
  for (let i = 0; i <= N; i++) {
    pos.push(i / N, 0, 0, i / N, 1, 0);
    if (i) idx.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2 - 1, i * 2 + 1, i * 2);
  }
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  return g;
}

/** 茨の輪。傾きの違う3本のつるに、とげを付けたもの(半径 1) */
function thornGeometry() {
  const list: BufferGeometry[] = [], m = new Matrix4(), q = new Quaternion();
  for (const [tilt, turn, r] of [[0.5, 0, 1], [-0.62, 1.9, 0.93], [1.35, 3.6, 0.86]]) {
    const vine: BufferGeometry[] = [new TorusGeometry(r, 0.03, 5, 44)];
    for (let i = 0; i < 15; i++) {
      // とげは、つるの外と内へ、互い違いに出る
      const a = (i / 15) * Math.PI * 2 + 0.1 * Math.sin(i * 7), out = i % 3 ? 1 : -1, dir = new Vector3(Math.cos(a + 0.5 * out) * out, Math.sin(a + 0.5 * out) * out, 0.35 * Math.sin(i * 5)).normalize();
      vine.push(new ConeGeometry(0.036, 0.24, 4).translate(0, 0.11, 0).applyMatrix4(m.makeRotationFromQuaternion(q.setFromUnitVectors(new Vector3(0, 1, 0), dir))).translate(Math.cos(a) * r, Math.sin(a) * r, 0));
    }
    const g = mergeGeometries(vine.map((x) => x.toNonIndexed()))!;
    // つるを、まっすぐな輪ではなく波打たせる
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const a = Math.atan2(p.getY(i), p.getX(i));
      p.setZ(i, p.getZ(i) + 0.13 * Math.sin(a * 3 + turn));
    }
    list.push(g.rotateX(Math.PI / 2).rotateZ(tilt).rotateY(turn));
  }
  const g = mergeGeometries(list)!;
  g.computeVertexNormals();
  return g;
}

/** 呪われた敵1つぶんの覚え書き */
interface Bound { view: FoeView; k: number; trace: Trace }

/** 祝福: 鐘が鳴るたびに、頭上から光の輪が降り、淡い波が広がる。呪いでは、敵に茨が絡みつき、暗い影を引く */
export class BlessFx implements Fx {
  readonly group = new Group();
  private sheen: Sheen | null = null;
  private readonly u = { uColor: { value: new Color() }, uKind: { value: 0 }, uTime: atmo.uTime, uRing: { value: Array.from({ length: RINGS }, () => [0, 0, 0, 0]).flat() } };
  private readonly hoops: Mesh;
  private readonly thorns: InstancedMesh;
  private readonly grip = new InstancedBufferAttribute(new Float32Array(BOUND), 1);
  private readonly tint = { value: new Color() };
  /** 降りてくる輪と、広がる波(経過 0..1。1 なら空き) */
  private readonly drops = Array.from({ length: 3 }, () => 1);
  private readonly waves = Array.from({ length: 2 }, () => 1);
  private next = 0;
  private band = 1;
  /** 施し: 翼へ届く光(経過 0..1) */
  private gift = 1;
  private k = 0;
  private time = 0;
  private bound: Bound[] = [];
  private readonly p = new Vector3();
  private readonly v = new Vector3();
  private readonly q = new Quaternion();
  private readonly m = new Matrix4();
  private readonly s = new Vector3();

  constructor() {
    this.hoops = new Mesh(hoopGeometry(), inkMaterial({
      uniforms: this.u,
      vertexShader: /* glsl */ `
        attribute float aRing; uniform float uRing[${RINGS * 4}]; varying vec2 vQ; varying float vK, vWave, vR;
        void main() {
          int i = int(aRing + 0.5) * 4;
          // [半径, 高さ, 濃さ, 波か]
          float R = uRing[i], a = position.x * 6.28318;
          vWave = uRing[i + 3]; vK = uRing[i + 2]; vQ = position.xy; vR = R;
          float r = R * mix(mix(0.78, 0.93, vWave), 1.0, position.y);
          vec4 w = modelMatrix * vec4(sin(a) * r, uRing[i + 1], cos(a) * r, 1.0);
          vK *= smoothstep(2.0, 9.0, distance(w.xyz, cameraPosition));
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; uniform float uKind, uTime; varying vec2 vQ; varying float vK, vWave, vR;
        void main() {
          float y = vQ.y, px = fwidth(y), n = uKind > 0.5 ? 26.0 : 36.0, x = fract(vQ.x * n + uTime * (uKind > 0.5 ? 0.5 : -0.35)) - 0.5;
          float edge = smoothstep(0.1 + px, 0.03, abs(y - 0.93)) + 0.75 * smoothstep(0.08 + px, 0.02, abs(y - 0.12));
          // 光背の刻み。施しでは、月桂樹のような葉の形
          float tick = smoothstep(0.16, 0.06, abs(x)) * smoothstep(0.2, 0.32, y) * smoothstep(0.82, 0.7, y) * 0.6;
          float lx = x + (y - 0.5) * 0.55, leaf = smoothstep(0.02, -0.06, abs(lx) - 0.26 * sin(3.1416 * clamp((y - 0.16) / 0.7, 0.0, 1.0)));
          float ornament = mix(tick, leaf * 0.7, step(0.5, uKind));
          float wave = smoothstep(0.0, 0.8, y) * smoothstep(1.0, 0.86, y);
          float a = mix(edge + ornament + 0.12, wave * 0.8, vWave) * vK;
          gl_FragColor = vec4(uColor * a * 1.5 + vec3(edge * vK * (1.0 - vWave) * 0.7), min(a, 1.0) * 0.6);
        }`,
    }));
    // 輪の数だけ同じ形を並べ、1回の描画で出す
    const one = this.hoops.geometry, all = mergeGeometries(Array.from({ length: RINGS }, (_, i) => {
      const g = one.clone();
      g.setAttribute('aRing', new BufferAttribute(new Float32Array(g.getAttribute('position').count).fill(i), 1));
      return g;
    }))!;
    this.hoops.geometry = all;
    const thorn = thornGeometry();
    thorn.setAttribute('aGrip', this.grip);
    this.thorns = new InstancedMesh(thorn, inkMaterial({
      uniforms: { uColor: this.tint, uDark: { value: THORN }, uTime: atmo.uTime },
      vertexShader: /* glsl */ `
        attribute float aGrip; varying vec3 vN, vV; varying float vK, vS;
        void main() {
          // 外から巻きつき、締めつける。解けるときは、ほどけて広がる
          vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vN = mat3(instanceMatrix) * normal; vV = cameraPosition - w.xyz; vK = aGrip; vS = position.x + position.z * 0.7;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor, uDark; uniform float uTime; varying vec3 vN, vV; varying float vK, vS;
        void main() {
          float f = clamp(1.0 - abs(dot(vN, vV)) / max(length(vN) * length(vV), 1e-4), 0.0, 1.0);
          float pulse = 0.5 + 0.5 * sin(vS * 5.0 - uTime * 3.0);
          vec3 c = uDark + uColor * (0.25 + 1.3 * f * f + 0.55 * pulse * pulse);
          gl_FragColor = vec4(c, 0.95) * vK;
        }`,
    }), BOUND);
    this.thorns.renderOrder = 8;
    this.hoops.renderOrder = 12;
    this.hoops.frustumCulled = this.thorns.frustumCulled = false;
    this.group.add(this.hoops, this.thorns);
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
    this.k = 0;
    this.drops.fill(1);
    this.waves.fill(1);
    this.band = this.gift = 1;
    this.bound = [];
    this.hoops.visible = this.thorns.visible = false;
    this.thorns.count = 0;
    this.sheen?.hide();
  }

  on(e: DuelEvent, g: Stage) {
    if (e.type === 'bell') {
      this.drops[this.next % this.drops.length] = 0;
      this.waves[this.next++ % this.waves.length] = 0;
      this.band = 0;
      if (e.gift) this.gift = 0;
    } else if (e.type === 'ult' && e.phase === 'start' && g.spec.reach) this.waves[0] = 0;
    else if (e.type === 'curse') {
      const o = (g.foes.find((x) => x.foe === e.foe) ?? g.foe).object, vel = e.foe.fighter.craft.vel, s = near(g, o);
      g.kit.flashes.add(o.position, vel, 24 * s, 9 * s, g.color, 0.45, 0.8, RING);
      g.kit.sparks.burst(o.position, vel, 14, 70, g.color, { life: 0.6, width: 1.6 });
    }
  }

  update(g: Stage, dt: number) {
    const { u, spec, color, kit } = g, o = g.jet.object, on = u.phase === 'active', curse = spec.reach > 0, U = this.u;
    this.time += dt;
    this.k = toward(this.k, on ? 1 : 0, on ? 3 : 1.6, dt);
    this.drops.forEach((t, i) => { this.drops[i] = Math.min(1, t + dt / FALL); });
    this.waves.forEach((t, i) => { this.waves[i] = Math.min(1, t + dt / WAVE); });
    this.band = Math.min(1, this.band + dt / 0.85);
    U.uColor.value.copy(color);
    U.uKind.value = spec.size > 0 ? 1 : 0;
    const wing = AIRFRAMES[g.me.body].anchors.wingtipR.x, R = U.uRing.value;
    let shown = false;
    const put = (i: number, r: number, y: number, k: number, wave: number) => {
      [R[i * 4], R[i * 4 + 1], R[i * 4 + 2], R[i * 4 + 3]] = [r, y, k, wave];
      shown ||= k > 0.004;
    };
    // 輪は、カメラの高さより下だけを通す。照準の先を横切らせない
    this.drops.forEach((t, i) => put(i, (wing + 1.5) * (0.72 + 0.5 * ease(t)), 3.3 - 6.4 * ease(t), g.cockpit ? 0 : Math.sin(Math.PI * t) ** 0.8 * 0.95, 0));
    this.waves.forEach((t, i) => put(3 + i, curse ? 20 + 500 * t : 12 + 85 * (1 - (1 - t) ** 2), -1, (1 - t) ** 1.4 * Math.min(1, t * 6) * (curse ? 0.8 : 0.5), 1));
    this.hoops.visible = shown;
    this.hoops.position.copy(o.position);
    // 輪は、機体が傾いても、世界の水平に近い向きで降りてくる
    this.hoops.quaternion.identity().slerp(o.quaternion, 0.35);

    if (g.cockpit) this.sheen!.hide();
    else this.sheen!.set(o, color, this.k * (curse ? 0.22 + 0.08 * Math.sin(this.time * 2.4) : 0.2), curse ? 0 : 0.65 * Math.sin(Math.PI * this.band) * Math.min(1, this.k * 2), this.band);
    if (this.k > 0.01 && !curse) this.motes(g, wing);
    if (this.gift < 1) this.give(g, dt);
    if (curse || this.bound.length) this.bind(g, dt);
    else if (this.thorns.visible) this.thorns.visible = false;
    if (curse && this.k > 0.01 && !g.cockpit) for (const s of [-1, 1]) {
      // 呪う側の翼端から、暗い煙がにじむ
      if (Math.random() < dt * 26) kit.particles.add({ pos: g.at(s * wing, 0.2, 2 + Math.random() * 2, this.p), vel: this.v.copy(g.me.craft.vel).multiplyScalar(0.72), size: 1, grow: 3.4, life: 0.8, color: SHADE, alpha: 0.6 });
    }
  }

  /** 機体のまわりを、ゆっくり昇っていく光の粒 */
  private motes(g: Stage, wing: number) {
    for (let i = 0; i < MOTES; i++) {
      const f = (this.time * 0.34 + i * 0.618) % 1, a = i * 2.4 + this.time * 0.35, r = wing * (0.85 + 0.35 * Math.sin(i * 1.7));
      // 操縦席からも見えるよう、前へずらす
      g.at(Math.sin(a) * r, -2.6 + 5.6 * f, Math.cos(a) * r * 1.15 + (g.cockpit ? -19 : 1), this.p);
      g.kit.glows.add(this.p, 0.62 + 0.3 * Math.sin(i * 3.1), g.color, 0.85 * Math.sin(Math.PI * f) * this.k * (g.cockpit ? 0.6 : 1), STAR, 2.4, 0, Math.PI / 4);
    }
  }

  /** 施し: 頭上から左右の翼へ、光が2つずつ降りて収まる */
  private give(g: Stage, dt: number) {
    this.gift = Math.min(1, this.gift + dt / 0.7);
    const t = this.gift, { pylons } = AIRFRAMES[g.me.body].mounts, at = pylons[0];
    if (g.cockpit || !at) return;
    for (const s of [-1, 1]) for (const j of [0, 1]) {
      const f = Math.min(1, Math.max(0, t * 1.25 - j * 0.25)), y = at.y + 3.2 * (1 - ease(f));
      if (f <= 0 || f >= 1) continue;
      g.at(s * (at.x + 1.6 * j + 2.4 * (1 - f)), y, at.z + 1.5 * j, this.p);
      g.kit.glows.add(this.p, 1.1, g.color, 0.9 * Math.sin(Math.PI * Math.min(1, f + 0.15)), BALL, 2);
      g.kit.glows.add(this.p, 1.9, g.color, 0.8 * Math.sin(Math.PI * f), STAR, 2);
    }
    if (t >= 1) for (const s of [-1, 1]) g.kit.flashes.add(g.at(s * at.x, at.y, at.z, this.p), g.jet.object, 0.6, 3.4, g.color, 0.35, 0.8, RING);
  }

  /** 呪われた敵それぞれに茨を絡ませ、後ろへ暗い影を引かせる */
  private bind(g: Stage, dt: number) {
    const { kit, color } = g;
    this.tint.value.copy(color);
    for (const view of g.foes) if (view.foe && view.foe.fighter.weak < 1 && view.foe.alive && !this.bound.some((b) => b.view === view && b.k > 0) && this.bound.length < BOUND) this.bound.push({ view, k: 0.001, trace: new Trace(16, 0.8) });
    let n = 0;
    this.bound = this.bound.filter((b) => {
      const { foe, object: o, jet } = b.view, held = !!foe && foe.fighter.weak < 1 && foe.alive;
      b.k = toward(b.k, held ? 1 : 0, held ? 2.2 : 3, dt);
      if (b.k <= 0) return false;
      if (!o.visible || !foe) return true;
      const s = near(g, o) * (jet ? o.scale.x : foe.def.role === 'torpedo' ? 0.55 : 0.95), grip = ease(b.k);
      // 巻きつくときは外から締まり、ほどけるときは広がって消える
      this.q.setFromAxisAngle(UP, this.time * 0.7 + (1 - grip) * 3 + n);
      this.thorns.setMatrixAt(n, this.m.compose(o.position, jet ? this.q.premultiply(o.quaternion) : this.q, this.s.setScalar(7.6 * s * (held ? 2.3 - 1.3 * grip : 1.5 - 0.5 * grip))));
      this.grip.setX(n++, Math.min(1, b.k * 1.6));
      kit.glows.add(o.position, 11 * s, color, 0.22 * grip, BALL);
      if (!jet && foe.def.role !== 'torpedo') return true;
      this.tail(b, kit.smoke, o, s, grip);
      return true;
    });
    this.thorns.count = n;
    this.thorns.visible = n > 0;
    this.thorns.instanceMatrix.needsUpdate = this.grip.needsUpdate = true;
  }
  private tail(b: Bound, smoke: Stage['kit']['smoke'], o: Object3D, s: number, k: number) {
    this.p.set(0, 0.3, 6).applyQuaternion(o.quaternion).add(o.position);
    b.trace.push(this.p, this.time);
    b.trace.draw(smoke, this.time, 2.6 * s, SHADE, 0.8 * k, this.p);
  }
}
const UP = new Vector3(0, 1, 0);
