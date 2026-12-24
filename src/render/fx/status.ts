import { Color, Vector3, type Object3D } from 'three';
import type { Duel } from '../../sim/duel';
import type { Fighter } from '../../sim/fighter';
import { clamp } from '../../sim/noise';
import { AIRFRAMES } from '../jet';
import { tint } from './arms-fx';
import { bolt } from './emp';
import type { FoeView } from './fx';
import { BALL, type Kit } from './ink';

const DAZE = new Color(1, 0.78, 0.3);
/** 舵の鈍りの上限(Duel の JAM.max)。ここで火花がいちばん多くなる */
const JAM_MAX = 0.35;

/** 敵の状態が、見た目で分かるようにする。舵の鈍り(撹乱弾)は点々と散る火花、ひるみは頭の上を回る光 */
export class StatusFx {
  private time = 0;
  private emit = 0;
  private readonly p = new Vector3();
  private readonly q = new Vector3();

  constructor(private readonly kit: Kit) {}

  /** eye: カメラの位置。遠くの敵ほど大きく描く */
  update(d: Duel, foes: readonly FoeView[], eye: Vector3, dt: number) {
    this.time += dt;
    for (const { foe, jet: { object: o } } of foes) {
      if (!foe || !o.visible || foe.dying >= 0) continue;
      const e = foe.fighter, s = clamp(o.position.distanceTo(eye) / 260, 1, 4);
      if (e.jam > 0.01) this.jammed(d, e, o, s, e.jam / JAM_MAX, dt);
      if (e.dazed > 0) this.dazed(o, s, Math.min(1, e.dazed / 0.3));
    }
  }

  /** 機体の表面のどこか */
  private spot(e: Fighter, foe: Object3D, out: Vector3) {
    const tip = AIRFRAMES[e.body].anchors.wingtipR.x, x = Math.random() * 2 - 1;
    return out.set(x * tip, 0.4 + Math.random() * 0.8, (Math.random() * 2 - 1) * 7.5 * (1 - 0.6 * Math.abs(x)) + 1).applyMatrix4(foe.matrixWorld);
  }

  private jammed(d: Duel, e: Fighter, foe: Object3D, s: number, k: number, dt: number) {
    const { sparks, flashes, lines } = this.kit, c = tint(d.player.gun.look.color), vel = e.craft.vel;
    this.emit += dt * (4 + 22 * k);
    for (; this.emit > 1; this.emit--) {
      this.spot(e, foe, this.p);
      flashes.add(this.p, vel, 0.5 * s, 2.4 * s, c, 0.2, 0.9);
      sparks.burst(this.p, vel, 2, 26 * s ** 0.5, c, { life: 0.4, width: 1.2 * s ** 0.5 });
      if (Math.random() < 0.3) {
        bolt(lines, this.p, this.spot(e, foe, this.q), Math.random() * 40, 0.14 * s, c, 0.8, null, 7);
      }
    }
  }

  /** 目を回したように、機体の上を光が3つ回る */
  private dazed(foe: Object3D, s: number, k: number) {
    const { lines, glows } = this.kit, r = 7.5 * s, N = 9;
    for (let j = 0; j < 3; j++) {
      for (let i = 0; i <= N; i++) {
        const a = this.time * 6.5 + (j / 3) * Math.PI * 2 - ((N - i) / N) * 1.25;
        this.p.set(foe.position.x + Math.cos(a) * r, foe.position.y + 5.5 * s + Math.sin(a * 1.0 + 0.6) * r * 0.12, foe.position.z + Math.sin(a) * r);
        lines.point(this.p.x, this.p.y, this.p.z, 0.32 * s * (i / N), i, DAZE, 0.9 * k * (i / N));
      }
      lines.cut();
      glows.add(this.p, 1.1 * s, DAZE, k, BALL, 2);
    }
  }
}
