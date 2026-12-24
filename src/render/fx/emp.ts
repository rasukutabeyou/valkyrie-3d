import { Color, Mesh, SphereGeometry, Vector3, type Object3D } from 'three';
import type { DuelEvent } from '../../sim/duel';
import type { Fighter } from '../../sim/fighter';
import { clamp, smoothstep } from '../../sim/noise';
import { atmo } from '../atmosphere';
import { AIRFRAMES } from '../jet';
import type { Fx, Stage } from './fx';
import { BALL, inkMaterial, RING, type Strips } from './ink';
import { rand } from './laser';

const EMBER = new Color(1, 0.5, 0.16);
const d = new Vector3(), n1 = new Vector3(), n2 = new Vector3(), q = new Vector3();

/** a から b へ走る稲妻。bow だけふくらみ、seed が同じなら同じ形になる */
export function bolt(out: Strips, a: Vector3, b: Vector3, seed: number, w: number, c: { r: number; g: number; b: number }, k: number, bow: Vector3 | null = null, seg = 9) {
  d.subVectors(b, a);
  const len = d.length();
  n1.set(d.y - d.z, d.z - d.x, d.x - d.y).normalize();
  n2.crossVectors(d, n1).normalize();
  for (let i = 0; i <= seg; i++) {
    const t = i / seg, mid = Math.sin(t * Math.PI), jag = len * 0.075 * Math.min(1, mid * 2);
    q.copy(a).addScaledVector(d, t).addScaledVector(n1, Math.sin(seed * 7.3 + i * 2.2 + Math.sin(i * 5.1 + seed) * 2) * jag).addScaledVector(n2, Math.sin(seed * 3.7 + i * 4.3) * jag);
    if (bow) q.addScaledVector(bow, mid);
    out.point(q.x, q.y, q.z, w * (0.35 + 0.65 * mid), t, c, k);
  }
  out.cut();
}

const BOLTS = 7;
interface Crawl { a: Vector3; b: Vector3; bow: Vector3; seed: number; t: number; life: number }

/** 麻痺網: 電気の網が球になって広がり、届いた敵に稲妻が絡みつく */
export class EmpFx implements Fx {
  readonly group: Mesh;
  private readonly u = {
    uR: { value: 0 }, uCell: { value: 90 }, uK: { value: 0 }, uColor: { value: new Color() }, uNoise: atmo.uNoise, uTime: atmo.uTime,
    uAxis: { value: new Vector3(0, 0, -1) }, uX: { value: new Vector3(1, 0, 0) }, uY: { value: new Vector3(0, 1, 0) },
  };
  private readonly crawls: Crawl[] = Array.from({ length: BOLTS }, (_, i) => ({ a: new Vector3(), b: new Vector3(), bow: new Vector3(), seed: i, t: 1, life: 0.3 }));
  /** 機体から放射状に走る、始まりの稲妻 */
  private spark = 1;
  private time = 0;
  private emit = 0;
  private readonly p = new Vector3();
  private readonly v = new Vector3();
  private readonly b = new Vector3();

  constructor() {
    this.group = new Mesh(new SphereGeometry(1, 48, 28), inkMaterial({
      uniforms: this.u,
      vertexShader: 'varying vec3 vN; void main() { vN = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
        uniform vec3 uColor, uAxis, uX, uY; uniform float uR, uCell, uK, uTime; uniform sampler2D uNoise; varying vec3 vN;
        void main() {
          // 網目の大きさは変えずに球だけが広がるので、遠ざかっていく網に見える
          vec3 n = normalize(vN);
          vec2 side = vec2(dot(n, uX), dot(n, uY));
          vec2 p = side / max(length(side), 1e-4) * acos(clamp(dot(n, uAxis), -1.0, 1.0)) * uR / uCell;
          p += (vec2(texture2D(uNoise, p * 0.21 + uTime * 0.35).a, texture2D(uNoise, p * 0.19 + 0.5 - uTime * 0.3).a) - 0.5) * 1.1;
          const vec2 r = vec2(1.0, 1.7320508);
          vec2 a = mod(p, r) - r * 0.5, b = mod(p - r * 0.5, r) - r * 0.5, g = abs(dot(a, a) < dot(b, b) ? a : b);
          float edge = 0.5 - max(dot(g, r * 0.5), g.x), px = max(fwidth(edge), 1e-4);
          float line = smoothstep(max(0.036, px * 1.5), 0.0, edge), glow = smoothstep(0.3, 0.0, edge);
          float pulse = 0.55 + 0.45 * texture2D(uNoise, p * 0.07 - uTime * 0.2).r * 2.0;
          vec3 c = uColor * (line * 1.5 + glow * 0.35 + 0.05) + vec3(line * line * 0.8);
          float al = line * 0.8 + glow * 0.16 + 0.03;
          gl_FragColor = vec4(c, al) * uK * pulse;
        }`,
    }));
    this.group.frustumCulled = false;
    this.group.renderOrder = 10;
    this.clear();
  }

  clear() {
    this.group.visible = false;
    this.spark = 1;
    for (const c of this.crawls) c.t = c.life;
  }

  on(e: DuelEvent, g: Stage) {
    if (e.type === 'ult' && e.phase === 'start') {
      this.spark = 0;
      const o = g.jet.object;
      this.u.uAxis.value.set(0, 0, -1).applyQuaternion(o.quaternion);
      this.u.uX.value.set(1, 0, 0).applyQuaternion(o.quaternion);
      this.u.uY.value.set(0, 1, 0).applyQuaternion(o.quaternion);
    } else if (e.type === 'shock') {
      const o = (g.foes.find((x) => x.foe === e.foe)?.jet ?? g.foe).object, at = o.position, vel = e.foe.fighter.craft.vel, s = near(g, o);
      g.kit.flashes.add(at, vel, 4 * s, 17 * s, g.color, 0.4, 0.9);
      g.kit.flashes.add(at, vel, 5 * s, 34 * s, g.color, 0.5, 0.9, RING);
      g.kit.sparks.burst(at, vel, 26, 120, g.color, { life: 0.6, width: 1.6 });
    }
  }

  update(g: Stage, dt: number) {
    const { u, color } = g, w = u.wave;
    this.time += dt;
    this.group.visible = !!w;
    if (w) {
      const f = clamp(w.r / w.max, 0, 1);
      this.group.position.copy(w.center);
      this.group.scale.setScalar(w.r);
      this.u.uR.value = w.r;
      this.u.uCell.value = 40 + w.max * 0.035;
      this.u.uColor.value.copy(color);
      // カメラの中を通り抜ける間は見せず、届く限界に近づくほど薄れる
      this.u.uK.value = 0.62 * smoothstep(60, 320, w.r) * (1 - f ** 3);
      this.shore(g, w.center, w.r, 1 - f ** 2);
    }
    this.spark += dt / 0.32;
    if (this.spark < 1) this.radiate(g);
    const caught = g.foes.filter((x) => x.foe && x.foe.fighter.shocked > 0 && x.jet.object.visible);
    if (!caught.length) return;
    this.crawl(caught[0].foe!.fighter, dt);
    if (g.spec.power > 0) this.emit += dt * 34;
    const embers = Math.floor(this.emit);
    this.emit -= embers;
    for (const x of caught) this.bind(g, x.foe!.fighter, x.jet.object, embers);
  }

  /** 球が海面に触れているところを走る輪。どこまで届いたかが分かる */
  private shore(g: Stage, c: Vector3, r: number, k: number) {
    const h = c.y - 2;
    if (r < h * 1.05) return;
    const R = Math.sqrt(r * r - h * h), N = 72, w = 1.5 + R * 0.004;
    for (let i = 0; i <= N; i++) {
      const a = ((i % N) / N) * Math.PI * 2, x = R + Math.sin(i * 7.7 + Math.floor(this.time * 9)) * R * 0.006;
      g.kit.lines.point(c.x + Math.cos(a) * x, 2, c.z + Math.sin(a) * x, w, i, g.color, 0.8 * k);
    }
    g.kit.lines.cut();
  }

  private radiate(g: Stage) {
    const k = (1 - this.spark) ** 1.3 * Math.min(1, this.spark * 8), r = 14 + 34 * this.spark;
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + 0.3, z = Math.sin(i * 2.1) * 0.5;
      g.at(Math.cos(a) * r, Math.sin(a) * r, z * r, this.p);
      g.at(Math.cos(a) * 3, Math.sin(a) * 1.5, z * 6, this.v);
      bolt(g.kit.lines, this.v, this.p, i * 3.1, 0.24, g.color, 0.8 * k, null, 13);
    }
  }

  /** 絡みつく稲妻の形を進める。数本が少しずつずれて生まれ変わるので、明るさは変わらない */
  private crawl(foe: Fighter, dt: number) {
    const tip = AIRFRAMES[foe.body].anchors.wingtipR.x;
    const point = (out: Vector3) => {
      const a = Math.random() * Math.PI * 2, z = Math.random() * 2 - 1;
      return out.set(Math.cos(a) * tip * 1.05 * (1 - 0.55 * Math.abs(z)), Math.sin(a) * 3.2, z * 9);
    };
    for (const c of this.crawls) {
      c.t += dt;
      if (c.t >= c.life) {
        c.t = 0;
        c.life = 0.24 + Math.random() * 0.2;
        c.seed = Math.random() * 50;
        point(c.a);
        point(c.b);
        c.bow.addVectors(c.a, c.b).setZ(0).normalize().multiplyScalar(3 + Math.random() * 4);
      }
    }
  }

  /** 敵1機に絡みつく稲妻 */
  private bind(g: Stage, foe: Fighter, o: Object3D, embers: number) {
    const { kit, color } = g, s = near(g, o), left = Math.min(1, foe.shocked / 0.4);
    for (const c of this.crawls) {
      const place = (v: Vector3, out: Vector3) => out.copy(v).multiplyScalar(1.3 * s).applyQuaternion(o.quaternion);
      const a = place(c.a, this.p).add(o.position), b = place(c.b, this.b).add(o.position), bow = place(c.bow, this.v);
      bolt(kit.lines, a, b, c.seed, 0.26 * s, color, 1.1 * left * Math.sin((c.t / c.life) * Math.PI) ** 0.6, bow, 12);
    }
    kit.glows.add(o.position, 13 * s, color, 0.3 * left, BALL);
    // ゆっくり脈打つ輪
    const f = (this.time * 1.1) % 1;
    kit.glows.add(o.position, (7 + 12 * f) * s, color, 0.55 * left * Math.min(1, f * 5) * (1 - f), RING, 0, 0.07);
    // 過負荷: 機体が焼けていく
    for (let i = 0; i < embers; i++) {
      kit.sparks.burst(this.p.copy(o.position).add(rand(5)), foe.craft.vel, 1, 45, EMBER, { life: 0.7, fall: 60, width: 1.5 * s ** 0.5 });
      if (Math.random() < 0.6) kit.particles.add({ pos: this.p, vel: this.v.copy(foe.craft.vel).multiplyScalar(0.85), size: 2.6 * s, grow: 5, life: 0.45, color: EMBER, alpha: 0.85, glow: 1 });
    }
  }
}

/** 遠くの敵でも読み取れるよう、離れるほど演出を大きくする倍率 */
export const near = (g: Stage, o: Object3D = g.foe.object) => clamp(o.position.distanceTo(g.camera.position) / 260, 1, 4.5);
