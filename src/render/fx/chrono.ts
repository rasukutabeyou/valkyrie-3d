import { Group, Quaternion, Vector3, type Color } from 'three';
import type { DuelEvent } from '../../sim/duel';
import { clamp } from '../../sim/noise';
import type { JetModel } from '../jet';
import type { Fx, Stage } from './fx';
import { BALL } from './ink';
import { bakeShape, Shades } from './shades';

interface Pose { pos: Vector3; quat: Quaternion; age: number }
const KEEP = 9, LIFE = 1.25;

/** 敵1機ぶんの残像。少し進むごとに、姿を1つ残す */
class Trail {
  readonly shades: Shades;
  private readonly poses: Pose[] = Array.from({ length: KEEP }, () => ({ pos: new Vector3(), quat: new Quaternion(), age: LIFE }));
  private next = 0;
  private readonly last = new Vector3();
  private since = 0;

  constructor(private readonly jet: JetModel) {
    this.shades = new Shades(bakeShape(jet.object));
  }
  clear() {
    for (const x of this.poses) x.age = LIFE;
    this.shades.clear();
  }
  dispose() {
    this.shades.mesh.removeFromParent();
    this.shades.dispose();
  }
  update(color: Color, slow: number, dt: number) {
    const o = this.jet.object;
    this.since += dt;
    if (slow > 0.2 && o.visible && (o.position.distanceTo(this.last) > 34 || this.since > 0.6)) {
      const x = this.poses[(this.next = (this.next + 1) % KEEP)];
      x.pos.copy(o.position);
      x.quat.copy(o.quaternion);
      x.age = 0;
      this.last.copy(o.position);
      this.since = 0;
    }
    this.shades.begin(color);
    for (const x of this.poses) {
      if (x.age >= LIFE) continue;
      x.age += dt;
      // 本体に重なっている間は出さない
      const away = Math.min(1, x.pos.distanceTo(o.position) / 26);
      this.shades.add(x.pos, x.quat, o.scale.x, 0.7 * (1 - x.age / LIFE) * away);
    }
    this.shades.end();
  }
}

/** 刻止め: 色の抜けた世界で、敵と敵の弾が、ゆっくり消える残像を引く */
export class ChronoFx implements Fx {
  readonly group = new Group();
  private trails: Trail[] = [];
  /** 時計の文字盤(経過 0..1)。始まりは広がり、終わりは縮む */
  private dial = 1;
  private opening = true;
  private readonly p = new Vector3();
  private readonly v = new Vector3();

  swap(g: Stage) {
    this.prepare(g);
  }
  prepare(g: Stage) {
    this.dispose();
    // まだ受け持つ敵のいない絵にも用意しておく。母艦戦では、戦いの途中で敵に割り当てられる
    this.trails = g.foes.flatMap((x) => (x.jet ? [new Trail(x.jet)] : []));
    for (const t of this.trails) this.group.add(t.shades.mesh);
  }
  clear() {
    this.dial = 1;
    for (const t of this.trails) t.clear();
  }
  dispose() {
    for (const t of this.trails) t.dispose();
    this.trails = [];
  }

  on(e: DuelEvent) {
    if (e.type !== 'ult' || e.phase === 'charge') return;
    this.dial = 0;
    this.opening = e.phase === 'start';
  }

  update(g: Stage, dt: number) {
    const { d, spec, kit, color, screen } = g;
    /** 遅くなっている度合い 0..1 */
    const slow = clamp((1 - d.paceOf('enemy')) / (1 - spec.extra), 0, 1);
    // 遅くなるほど、色を深く抜く
    screen.mono = Math.min(0.55, slow * (0.3 + 0.29 * (1 - spec.extra)));
    for (const t of this.trails) t.update(color, slow, dt);

    if (slow > 0.02) {
      const late = g.lag * d.paceOf('enemy');
      for (const b of d.bullets) {
        if (b.side !== 'enemy') continue;
        this.v.copy(b.vel).normalize();
        this.p.copy(b.pos).addScaledVector(b.vel, -late);
        kit.beams.add(this.p, this.v, Math.min(b.flown, 42), color, 1.5, 0.45 * slow);
        kit.glows.add(this.p, 1.5, color, 0.8 * slow, BALL, 2.6);
      }
      for (const m of d.missiles) if (m.side === 'enemy') {
        this.p.copy(m.pos).addScaledVector(m.dir, -m.speed * late);
        kit.glows.add(this.p, 6, color, 0.5 * slow, BALL, 4);
        kit.beams.add(this.p, m.dir, 46, color, 3, 0.5 * slow);
      }
    }
    this.clock(g, dt);
  }

  /** 機体を囲む時計の文字盤。長針だけが、ゆっくり止まっていく */
  private clock(g: Stage, dt: number) {
    this.dial = Math.min(1, this.dial + dt / 0.95);
    const t = this.dial, { lines } = g.kit;
    if (t >= 1 || g.cockpit) return;
    const k = Math.min(1, t * 7) * (1 - t) ** 1.1, open = 1 - (1 - t) ** 2.6, r = this.opening ? 7 + 9 * open : 14 - 6 * open;
    const mark = (a: number, r0: number, r1: number, w: number, a0: number) => {
      g.at(Math.sin(a) * r0, Math.cos(a) * r0, 0, this.p);
      g.at(Math.sin(a) * r1, Math.cos(a) * r1, 0, this.v);
      lines.line(this.p, this.v, w, g.color, a0 * k);
    };
    for (let i = 0; i < 12; i++) mark((i / 12) * Math.PI * 2, r * (i % 3 ? 0.9 : 0.8), r * 1.0, i % 3 ? 0.13 : 0.24, 0.95);
    mark(this.opening ? 1.6 * open : 1.6 + 2.4 * open, 0, r * 0.72, 0.2, 0.8);
    mark(this.opening ? 5.2 : 5.2 + 0.4 * open, 0, r * 0.45, 0.26, 0.8);
  }
}
