import { Color, Vector3 } from 'three';
import type { DuelEvent } from '../../sim/duel';
import type { Fx, Stage } from './fx';
import { near } from './emp';
import { RING } from './ink';

const PUFF = new Color(0.95, 0.94, 0.92);

/** 全弾斉射: 主役はミサイルの煙(arms-fx の帯)。ここでは、狙いを付ける輪と、撃ち出す瞬間の光を足す */
export class BarrageFx implements Fx {
  /** 次に撃ち出す側 */
  private side = 1;
  private readonly p = new Vector3();
  private readonly v = new Vector3();

  clear() {}

  on(e: DuelEvent, g: Stage) {
    const { kit, color, jet, foe } = g, vel = g.me.craft.vel;
    if (e.type === 'ult' && e.phase === 'start') {
      const s = g.side === 'enemy' ? 0.5 : near(g);
      for (let i = 0; i < 2; i++) kit.flashes.add(foe.object.position, g.opp.craft.vel, (46 - i * 14) * s, 11 * s, color, 0.55 + i * 0.15, 0.8, RING);
    }
    if (e.type !== 'missile' || !e.small) return;
    this.side = -this.side;
    g.at(this.side * 3.2, -0.7, 0.5, this.p);
    if (!g.cockpit) kit.flashes.add(this.p, jet.object, 1, 4.2, color, 0.2, 0.75);
    kit.sparks.burst(this.p, vel, 3, 34, color, { life: 0.3 });
    // 撃ち出しの煙は、機体の速さで後ろへ残していく
    kit.particles.add({ pos: this.p, vel: this.v.copy(vel).multiplyScalar(0.72), size: 1.6, grow: 6, life: 0.6, color: PUFF, alpha: 0.4 });
  }

  update() {}
}
