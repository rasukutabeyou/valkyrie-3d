import { Group, Object3D, Quaternion, Vector3 } from 'three';
import type { DuelEvent } from '../../sim/duel';
import { Ghost } from '../ghost';
import { ease, toward, type Fx, type Stage } from './fx';
import { bakeShape, Shades } from './shades';
import { Trace } from './trace';

const UP = new Vector3(0, 1, 0), X = new Vector3(1, 0, 0);

/** 幻影: 自機が揺らぐ半透明になり、消えた場所からは、まっすぐ飛び続ける残像が離れていく。敵はその残像を追って撃つ */
export class StealthFx implements Fx {
  readonly group = new Group();
  private readonly ghost = new Ghost();
  private shades: Shades | null = null;
  private k = 0;
  /** 敵が思い描いている自機。計算(Duel.trace)と同じ飛び方をする */
  private readonly decoy = { pos: new Vector3(), vel: new Vector3(), quat: new Quaternion(), k: 0 };
  private readonly q = new Quaternion();
  /** 疾影: 翼端に残る光の筋 */
  private readonly tips = [new Trace(16, 0.34), new Trace(16, 0.34)];
  private readonly p = new Vector3();
  private time = 0;

  prepare(g: Stage, compile: (o: Object3D) => void) {
    this.dispose();
    this.shades = new Shades(bakeShape(g.jet.object));
    this.group.add(this.shades.mesh);
    this.ghost.attach(g.jet.object);
    // 途中の姿にして、元の材質の写しまで組み立てておく
    this.ghost.set(0.5, true, g.color);
    compile(g.jet.object);
    this.ghost.clear();
  }

  clear() {
    this.k = this.decoy.k = 0;
    for (const t of this.tips) t.clear();
    this.ghost.clear();
    this.shades?.clear();
  }
  dispose() {
    this.ghost.detach();
    this.shades?.mesh.removeFromParent();
    this.shades?.dispose();
    this.shades = null;
  }

  on(e: DuelEvent, g: Stage) {
    if (e.type !== 'ult' || e.phase !== 'start') return;
    const c = g.me.craft, h = c.heading, pitch = c.pitch * 0.4, D = this.decoy;
    D.pos.copy(g.jet.object.position);
    D.quat.setFromAxisAngle(UP, -h).multiply(this.q.setFromAxisAngle(X, pitch));
    D.vel.set(0, 0, -Math.max(260, c.speed)).applyQuaternion(D.quat);
    D.k = 0.001;
  }

  private gust(g: Stage, on: boolean, dt: number) {
    const { wingtipR: w } = g.jet.anchors;
    this.time += dt;
    this.tips.forEach((t, i) => {
      g.at((i * 2 - 1) * w.x, w.y, w.z + 1, this.p);
      if (on) t.push(this.p, this.time);
      t.draw(g.kit.lines, this.time, 0.14, g.color, 0.55 * this.k, on ? this.p : null);
    });
  }

  update(g: Stage, dt: number) {
    const on = g.u.phase === 'active', D = this.decoy, { spec } = g;
    // 境目は 0.45 秒で機体を走り抜ける
    this.k = toward(this.k, on ? 1 : 0, 1 / 0.45, dt);
    this.ghost.set(g.cockpit ? 0 : ease(this.k), on, g.color, spec.extra > 1 ? 1 : 0, spec.power > 1 ? 1.35 : 1);
    if (spec.extra > 1) this.gust(g, on && !g.cockpit, dt);

    const S = this.shades!;
    S.begin(g.color);
    if (D.k > 0) {
      D.k = on ? Math.min(0.8, D.k + dt * 2.6) : Math.max(0, D.k - dt * 1.6);
      D.pos.addScaledVector(D.vel, dt);
      D.pos.y = Math.max(D.pos.y, Math.max(0, g.terrain.heightAt(D.pos.x, D.pos.z)) + 150);
      S.add(D.pos, D.quat, 1, D.k);
    }
    S.end();
  }
}
