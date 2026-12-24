import { Color, Group, Vector3, type Object3D } from 'three';
import type { DuelEvent } from '../../sim/duel';
import { lerp } from '../../sim/noise';
import { AIRFRAMES } from '../jet';
import { ease, toward, type Fx, type Stage } from './fx';
import { BALL } from './ink';
import { Sheen } from './sheen';
import { Trace } from './trace';

const SOULS = 26, TAIL = 10, THREAD = 18;
/** 火の玉1つぶんの損害。これだけたまるごとに、敵から1つ抜け出る */
const SHARE = 5;
const EMBER = new Color(1, 0.5, 0.3);

/** 敵から抜け出て、自機へ吸い込まれる火の玉 */
interface Soul {
  /** 抜け出たところ。敵が見えている間は、敵と一緒に動く */
  from: Object3D | null;
  at: Vector3;
  t: number;
  life: number;
  /** 弧のふくらみ(機体から見た左右と上下。距離に対する割合) */
  side: number;
  rise: number;
  size: number;
  /** 吸い込まれる場所(機体から見た座標) */
  to: Vector3;
}

/** 魂喰い: 当てた敵から火の玉が抜け出し、赤い糸を引いて自機へ流れ込む。昂るほど、機体の筋が濃く光る */
export class LeechFx implements Fx {
  readonly group = new Group();
  private sheen: Sheen | null = null;
  private readonly souls: Soul[] = Array.from({ length: SOULS }, () => ({ from: null, at: new Vector3(), t: 1, life: 1, side: 0, rise: 0, size: 1, to: new Vector3() }));
  /** 昂ったとき、翼の先に残る筋 */
  private readonly claws = Array.from({ length: 4 }, () => new Trace(12, 0.26));
  /** まだ火の玉にしていない損害。敵の絵ごと */
  private readonly owed = new Map<Object3D, number>();
  /** 最後に吸い取った敵と、自機をつなぐ赤い糸の濃さ 0..1 */
  private prey: Object3D | null = null;
  private thread = 0;
  /** 吸い込んだばかりの勢い 0..1 と、昂り 0..1 */
  private gulp = 0;
  private heat = 0;
  /** 始まりに閉じる顎(経過 0..1) */
  private bite = 1;
  private k = 0;
  private n = 0;
  private time = 0;
  private emit = 0;
  private readonly p = new Vector3();
  private readonly v = new Vector3();
  private readonly end = new Vector3();
  private readonly bow = new Vector3();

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
    this.k = this.gulp = this.heat = this.thread = 0;
    this.prey = null;
    this.bite = 1;
    this.owed.clear();
    for (const s of this.souls) s.t = 1;
    for (const c of this.claws) c.clear();
    this.sheen?.hide();
  }

  on(e: DuelEvent, g: Stage) {
    if (e.type === 'ult' && e.phase === 'start') this.bite = 0;
    if (e.type !== 'drain') return;
    const o = (g.foes.find((x) => x.foe === e.foe) ?? g.foe).object;
    let sum = (this.owed.get(o) ?? 0) + e.amount;
    // 一度に大きく削ったとき(ミサイル)は、大きな火の玉がいくつも出る
    const big = Math.min(2, Math.max(1, e.amount / 14));
    for (let i = 0; sum >= SHARE && i < 5; i++) {
      this.release(g, o, big);
      sum -= SHARE * big;
    }
    this.owed.set(o, Math.max(0, Math.min(sum, SHARE)));
    this.prey = o;
    this.thread = 1;
  }

  private release(g: Stage, o: Object3D, size: number) {
    const s = this.souls.find((x) => x.t >= 1);
    if (!s) return;
    const flip = this.n++ % 2 ? 1 : -1, { mounts, anchors } = AIRFRAMES[g.me.body];
    s.from = o;
    s.at.copy(o.position);
    s.t = 0;
    s.life = 0.7 + Math.random() * 0.22;
    // 照準の先を横切らないよう、左右と下へふくらませる
    s.side = flip * (0.11 + 0.13 * Math.random());
    s.rise = -0.02 - 0.1 * Math.random();
    s.size = size * (0.8 + 0.4 * Math.random());
    // 貪り: 砲口と噴射口へ入り、砲身と加速のタンクを満たす
    if (g.spec.extra > 0) s.to.copy(flip > 0 ? mounts.gun.at : mounts.nozzle.at);
    else s.to.set(flip * anchors.wingtipR.x * 0.3 * Math.random(), 0.5, 1 - 4 * Math.random());
  }

  update(g: Stage, dt: number) {
    const { u, spec, color, kit, cockpit } = g, o = g.jet.object, on = u.phase === 'active', rage = spec.size > 1, wing = AIRFRAMES[g.me.body].anchors.wingtipR;
    this.time += dt;
    this.k = toward(this.k, on ? 1 : 0, on ? 3 : 1.8, dt);
    this.gulp = Math.max(0, this.gulp - dt / 0.5);
    this.heat += ((on ? g.d.ult.surge : 0) - this.heat) * Math.min(1, dt * 5);
    this.bite = Math.min(1, this.bite + dt / 0.6);
    if (this.bite < 1 && !cockpit) this.jaws(g, wing.x);
    this.thread = Math.max(0, this.thread - dt / 0.6);
    if (this.prey?.visible && this.thread > 0) this.threads(g, this.prey.position);
    this.drink(g, dt);
    // 鼓動: 1秒に1回ほど、二度打つ
    const beat = (this.time * 1.1) % 1, thump = Math.exp(-(((beat - 0.12) / 0.07) ** 2)) + 0.6 * Math.exp(-(((beat - 0.36) / 0.08) ** 2));
    if (cockpit) this.sheen!.hide();
    else this.sheen!.set(o, color, this.k * (0.1 + 0.18 * this.gulp + 0.4 * this.heat), 0, 0, 1, this.k * ((rage ? 0.16 + 0.75 * this.heat : 0.34) + 0.12 * thump + 0.4 * this.gulp));

    const claw = on && !cockpit && this.heat > 0.2;
    this.claws.forEach((c, i) => {
      const s = i % 2 ? 1 : -1, j = i >> 1;
      g.at(s * (wing.x - 0.2 - j * 1.1), wing.y + 0.1, wing.z + 1 + j * 0.9, this.p);
      if (claw) c.push(this.p, this.time);
      c.draw(kit.lines, this.time, 0.2 * this.heat, color, 0.7 * this.heat * this.k, claw ? this.p : null);
    });
    // 昂りきると、翼から火の粉がこぼれる
    this.emit += dt * 46 * Math.max(0, this.heat - 0.35) * this.k;
    for (; this.emit > 1; this.emit--) {
      g.at((Math.random() * 2 - 1) * wing.x, 0.3, 1 + Math.random() * 4, this.p);
      kit.sparks.burst(this.p, this.v.copy(g.me.craft.vel).multiplyScalar(0.9), 1, 14, color, { life: 0.6, width: 1.4 });
    }
  }

  /** 当て続けている間、敵と自機を左右の赤い糸でつなぐ。照準の先は通さない */
  private threads(g: Stage, from: Vector3) {
    const o = g.jet.object, far = from.distanceTo(o.position), flow = this.time * 3.2;
    g.at(0, g.cockpit ? -3.5 : 0.3, g.cockpit ? -6 : -1, this.end);
    for (const s of [-1, 1]) {
      this.bow.set(s * 0.15 * far, -0.05 * far, 0).applyQuaternion(o.quaternion);
      for (let i = 0; i <= THREAD; i++) {
        const q = i / THREAD;
        this.p.lerpVectors(from, this.end, q).addScaledVector(this.bow, Math.sin(Math.PI * q));
        // 糸の上を、濃いところが自機へ流れていく
        const pulse = 0.45 + 0.55 * Math.max(0, Math.sin((q * 4 - flow) * Math.PI)) ** 2;
        g.kit.lines.point(this.p.x, this.p.y, this.p.z, 0.16 + this.p.distanceTo(g.camera.position) * 0.0011, i, g.color, 0.6 * this.thread * pulse * Math.sin(Math.PI * (0.06 + 0.9 * q)));
      }
      g.kit.lines.cut();
    }
  }

  /** 火の玉を進める */
  private drink(g: Stage, dt: number) {
    const { kit, color, cockpit } = g, o = g.jet.object;
    for (const s of this.souls) {
      if (s.t >= 1) continue;
      s.t += dt / s.life;
      if (s.from?.visible) s.at.copy(s.from.position);
      g.at(s.to.x, s.to.y - (cockpit ? 3.5 : 0), s.to.z - (cockpit ? 6 : 0), this.end);
      if (s.t >= 1) {
        this.gulp = Math.min(1, this.gulp + 0.3 * s.size);
        if (!cockpit) kit.flashes.add(this.end, o, 0.6, 2.6 + s.size, color, 0.28, 0.75);
        continue;
      }
      const far = s.at.distanceTo(this.end);
      this.bow.set(s.side * far, s.rise * far, 0).applyQuaternion(o.quaternion);
      const at = (x: number, out: Vector3) => {
        const q = Math.max(0, x) ** 1.7;
        return out.lerpVectors(s.at, this.end, q).addScaledVector(this.bow, Math.sin(Math.PI * Math.min(1, q * 1.05)));
      };
      // 遠くで抜け出たときも見える大きさにし、機体へ近づくほど細く引き込む
      const k = Math.min(1, s.t * 7), w = s.size * Math.max(0.8, at(s.t, this.p).distanceTo(g.camera.position) * 0.019);
      for (let j = TAIL - 1; j >= 0; j--) {
        at(s.t - j * 0.042, this.p);
        const f = 1 - j / TAIL;
        kit.lines.point(this.p.x, this.p.y, this.p.z, 0.5 * w * f, j, color, 0.95 * k * f);
      }
      kit.lines.cut();
      kit.glows.add(at(s.t, this.p), 1.25 * w, color, 0.95 * k, BALL, 2.6);
      kit.glows.add(this.p, 0.55 * w, EMBER, k, BALL, 1.4);
    }
  }

  /** 左右から牙が閉じる。照準のある上は通らない */
  private jaws(g: Stage, wing: number) {
    const t = this.bite, shut = ease(Math.min(1, t * 2.4)), k = Math.min(1, t * 8) * (1 - t) ** 0.9;
    for (const s of [-1, 1]) for (let i = 0; i < 5; i++) {
      const y = 2.6 - i * 1.75, long = i % 2 ? 2.6 : 4, x = wing + lerp(15, 3.4, shut) + Math.abs(i - 2) * -0.7, z = 2 - i * 0.4;
      for (const h of [-0.62, 0.62]) {
        g.at(s * x, y + h, z, this.p);
        g.at(s * (x - long), y - 0.3, z, this.v);
        g.kit.lines.line(this.p, this.v, 0.24, g.color, 0.95 * k, k, 0.05);
      }
    }
  }
}
