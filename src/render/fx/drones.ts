import { BufferAttribute, type BufferGeometry, Color, ConeGeometry, CylinderGeometry, ExtrudeGeometry, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, Shape, SphereGeometry, Vector3 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { DuelEvent } from '../../sim/duel';
import { clamp, damp } from '../../sim/noise';
import { patchMaterial } from '../atmosphere';
import type { Fx, Stage } from './fx';
import { BALL, RING, STAR } from './ink';
import { Trace } from './trace';

const MAX = 8;
/** 子機の形。機首 -Z、全長 4.4m、幅 4.6m の、尾翼を V 字に立てた無人機 */
function droneGeometry() {
  const list: BufferGeometry[] = [];
  // col: 塗りの明るさ  glow: 自分で光る強さ
  const add = (g: BufferGeometry, col: number, glow = 0) => {
    const plain = g.index ? g.toNonIndexed() : g, n = plain.getAttribute('position').count;
    plain.deleteAttribute('uv');
    plain.setAttribute('color', new BufferAttribute(new Float32Array(n * 3).fill(col), 3));
    plain.setAttribute('aGlow', new BufferAttribute(new Float32Array(n).fill(glow), 1));
    list.push(plain);
  };
  const flat = (pts: [number, number][], th: number) => {
    const s = new Shape();
    pts.forEach(([x, z], i) => (i ? s.lineTo(x, z) : s.moveTo(x, z)));
    // 板の面を水平(XZ)に寝かせる
    return new ExtrudeGeometry(s, { depth: th, bevelEnabled: false }).rotateX(Math.PI / 2).translate(0, th / 2, 0);
  };
  const FWD = -Math.PI / 2;
  // 胴: 六角の断面。先はとがり、後ろは排気口
  add(new ConeGeometry(0.5, 1.7, 6).rotateX(FWD).scale(1.15, 0.72, 1).translate(0, 0, -1.55), 0.3);
  add(new CylinderGeometry(0.5, 0.46, 1.9, 6).rotateX(FWD).scale(1.15, 0.72, 1).translate(0, 0, 0.25), 0.36);
  add(new CylinderGeometry(0.34, 0.4, 0.5, 12).rotateX(FWD).translate(0, 0, 1.4), 0.09);
  // 背中の吸気口と、機首のセンサー
  add(new CylinderGeometry(0.24, 0.32, 1.3, 6).rotateX(FWD).translate(0, 0.36, 0.1), 0.2);
  add(new SphereGeometry(0.17, 10, 8).translate(0, -0.2, -1.95), 0.05, 1.4);
  for (const s of [1, -1]) {
    const m = (p: [number, number][]) => p.map(([x, z]): [number, number] => [x * s, z]);
    // 後退した主翼と、翼端の光る縁
    add(flat(m([[0.4, -0.75], [2.25, 0.85], [2.25, 1.25], [0.4, 0.95]]), 0.09), 0.4);
    add(flat(m([[2.2, 0.78], [2.34, 0.9], [2.34, 1.5], [2.2, 1.36]]), 0.16), 0.3, 2.2);
    add(flat(m([[0.52, -0.68], [2.2, 0.77], [2.2, 0.87], [0.52, -0.52]]), 0.13), 0.3, 1.1);
    // V 字の尾翼
    add(flat(m([[0, 0.55], [1.0, 1.35], [1.0, 1.75], [0, 1.45]]), 0.07).rotateZ(s * 0.86).translate(s * 0.24, 0.2, 0), 0.32);
    // 下に吊った光線の筒
    add(new CylinderGeometry(0.07, 0.07, 1.5, 8).rotateX(FWD).translate(s * 0.62, -0.24, -0.75), 0.07);
  }
  const g = mergeGeometries(list);
  g.computeVertexNormals();
  return g;
}

/** 1機ぶんの、描くための覚え書き */
class Seen {
  readonly trace = new Trace(12, 0.42);
  readonly up = new Vector3(0, 1, 0);
  readonly last = new Vector3();
  alive = false;
  age = 0;
  wait = 0;
  /** 撃ち落とす光線を、短い間だけ残す(秒) */
  zap = 0;
  readonly zapAt = new Vector3();
}

/** 子機: 小型ドローンの編隊 */
export class DronesFx implements Fx {
  readonly group: InstancedMesh;
  private readonly glow = { value: new Color() };
  private readonly seen = Array.from({ length: MAX }, () => new Seen());
  private time = 0;
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly p = new Vector3();
  private readonly v = new Vector3();
  private readonly s = new Vector3();

  constructor() {
    this.group = new InstancedMesh(droneGeometry(), patchMaterial(new MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.35 }), {
      key: 'drone', uniforms: { uLamp: this.glow },
      vertexHead: 'attribute float aGlow; varying float vGlow;', vertex: 'vGlow = aGlow;',
      fragmentHead: 'varying float vGlow; uniform vec3 uLamp;', emissive: 'totalEmissiveRadiance += uLamp * vGlow;',
    }), MAX);
    this.group.frustumCulled = false;
    this.clear();
  }

  clear() {
    this.group.count = 0;
    this.group.visible = false;
    for (const x of this.seen) {
      x.alive = false;
      x.zap = 0;
      x.trace.clear();
    }
  }

  on(e: DuelEvent, g: Stage) {
    // 特攻の爆発に、子機の色の光を足す
    if (e.type !== 'boom' || !g.u.bits.some((b) => !b.alive && b.pos.distanceToSquared(e.pos) < 1)) return;
    const vel = g.d.enemy.craft.vel;
    g.kit.flashes.add(e.pos, vel, 5, 34, g.color, 0.45, 0.9, RING);
    g.kit.sparks.burst(e.pos, vel, 18, 130, g.color, { life: 0.7, fall: 30, width: 1.8 });
  }

  update(g: Stage, dt: number) {
    const { u, spec, kit, color, camera } = g, foe = g.foe.object.position;
    this.time += dt;
    this.glow.value.copy(color);
    let n = 0;
    u.bits.forEach((b, i) => {
      const x = this.seen[i];
      if (!x) return;
      if (b.alive !== x.alive) {
        x.alive = b.alive;
        x.age = 0;
        // 出たときと消えたときの、短い光
        kit.flashes.add(b.view, b.vel, 1, b.alive ? 5 : 7, color, 0.3, 0.8);
        if (b.alive) {
          x.trace.clear();
          x.up.set(0, 1, 0);
          x.last.copy(b.vel);
        } else kit.sparks.burst(b.view, b.vel, 7, 40, color, { life: 0.5 });
      }
      if (!b.alive) {
        x.trace.draw(kit.lines, this.time, 0.3, color, 0.5, null);
        return;
      }
      x.age += dt;
      const far = b.view.distanceTo(camera.position), scale = clamp(far / 110, 1, 3.4) * Math.min(1, 0.15 + x.age * 3.5);
      // 曲がる向きへ翼を傾ける
      if (dt > 0) x.up.lerp(this.v.subVectors(b.vel, x.last).multiplyScalar(0.012 / dt).setY(1).normalize(), damp(6, dt)).normalize();
      x.last.copy(b.vel);
      this.q.setFromRotationMatrix(this.m.lookAt(ZERO, b.dir, x.up));
      this.group.setMatrixAt(n++, this.m.compose(b.view, this.q, this.s.setScalar(scale)));

      // 噴射と、短い軌跡
      this.p.copy(b.view).addScaledVector(b.dir, -1.7 * scale);
      kit.beams.add(this.p, b.dir, (b.diving ? 11 : 4.5) * scale, color, 2.4 * scale ** 0.5, b.diving ? 1.3 : 1);
      kit.glows.add(this.p, (b.diving ? 1.5 : 0.8) * scale, color, 0.95, BALL, 1.6);
      x.trace.push(this.p, this.time);
      x.trace.draw(kit.lines, this.time, 0.07 + 0.11 * (scale - 1), color, (b.diving ? 0.9 : 0.5) * Math.min(1, 0.45 + 0.3 * scale), this.p);

      // 光線。敵へは撃っている間じゅう、ミサイルへは一瞬なので、少しだけ残す
      if (b.wait > x.wait + 0.5 && spec.extra === 1) {
        x.zap = 0.24;
        x.zapAt.copy(b.aim);
      }
      x.wait = b.wait;
      this.p.copy(b.view).addScaledVector(b.dir, 2.2 * scale);
      if (b.fire && x.zap <= 0) this.ray(g, this.p, this.v.copy(foe).addScaledVector(g.d.enemy.craft.fwd, Math.sin(i * 2.4 + u.t * 3) * 5), 0.09 + far * 0.0006, 0.9);
      if (x.zap > 0) {
        this.ray(g, this.p, x.zapAt, 0.16, x.zap / 0.24);
        x.zap -= dt;
      }
    });
    this.group.count = n;
    this.group.visible = n > 0;
    this.group.instanceMatrix.needsUpdate = true;
  }

  private ray({ kit, color }: Stage, from: Vector3, to: Vector3, w: number, k: number) {
    kit.lines.line(from, to, w, color, k);
    kit.glows.add(from, 0.4 + 5 * w, color, 0.9 * k, BALL, 2);
    kit.glows.add(to, 1 + 9 * w, color, 0.9 * k, STAR, 4, 0, this.time * 2);
  }
}
const ZERO = new Vector3();
