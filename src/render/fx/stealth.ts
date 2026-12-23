import { Group, Object3D, Quaternion, Vector3 } from 'three';
import type { DuelEvent } from '../../sim/duel';
import { Ghost } from '../ghost';
import { ease, toward, type Fx, type Stage } from './fx';
import { bakeShape, Shades } from './shades';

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
    const c = g.d.player.craft, h = c.heading, pitch = c.pitch * 0.4, D = this.decoy;
    D.pos.copy(g.jet.object.position);
    D.quat.setFromAxisAngle(UP, -h).multiply(this.q.setFromAxisAngle(X, pitch));
    D.vel.set(0, 0, -Math.max(260, c.speed)).applyQuaternion(D.quat);
    D.k = 0.001;
  }

  update(g: Stage, dt: number) {
    const on = g.u.phase === 'active', D = this.decoy, { spec } = g;
    // 境目は 0.45 秒で機体を走り抜ける
    this.k = toward(this.k, on ? 1 : 0, 1 / 0.45, dt);
    this.ghost.set(g.cockpit ? 0 : ease(this.k), on, g.color, spec.extra > 0 ? 1 : 0, spec.power > 1 ? 1.35 : 1);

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
