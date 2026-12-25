import type { Vector3 } from 'three';
import { neutralInput, type ControlInput } from './aircraft';
import type { Fighter } from './fighter';
import { clamp } from './noise';
import { Pilot, type Incoming } from './pilot';
import type { Terrain } from './terrain';

/** 撃つ間合い(m)、撃つときの高さ(m)、離れてから引き返す距離(m)、引き上げて戦場を離れる距離(m) */
const RUN = { drop: 2600, height: 420, turn: 4900, away: 8200 };

/**
 * 母艦を狙う攻撃機の操縦士。まっすぐ母艦へ向かい、間合いに入ると対艦ミサイルを放って離れ、また引き返してくる。決めた回数を撃つと、引き上げる。
 * 自機には向かってこない。後ろに付かれると蛇行し、ミサイルにはフレアを使うが、母艦へ向かうのはやめない
 */
export class Striker extends Pilot {
  /** このステップで放つ対艦ミサイルの数。Battle が受け取って 0 に戻す */
  drop = 0;
  private phase: 'run' | 'out' | 'home' = 'run';
  private runs = 0;
  /** 戦場を離れた。Battle が消す */
  gone = false;
  private weave = 0.2;
  private bank = 1;

  /** 対艦ミサイルを放つまでの見込み(秒)。離れていく間は Infinity */
  due = Infinity;
  /** 撃ち終えて、引き上げていくところか */
  get home() {
    return this.phase === 'home';
  }

  think(me: Fighter, ship: Fighter, incoming: Incoming | null, terrain: Terrain, dt: number, mates: { fighter: Fighter }[] = []): ControlInput {
    const c = me.craft, to = this.to.subVectors(ship.craft.pos, c.pos), want = this.want, input = neutralInput();
    this.t += dt;
    this.left -= dt;
    this.flaresLeft = me.flares;
    this.watchMissile(incoming, dt);
    if (this.mode === 'evade' || this.mode === 'rest') {
      if (this.left <= 0) this.start('attack', 0);
    } else this.mode = 'attack';

    const flat = Math.hypot(to.x, to.z);
    this.due = this.phase === 'run' ? Math.max(0, flat - RUN.drop) / Math.max(100, c.speed) : Infinity;
    to.setY(0).normalize();
    this.flat.set(c.fwd.x, 0, c.fwd.z).normalize();
    /** 追われているか。近くに自機がいて、こちらを向いているとき */
    const chased = this.chased(me, mates);
    this.weave += ((chased ? 0.75 : 0.2) - this.weave) * Math.min(1, dt * 1.6);
    let height = RUN.height;
    if (this.phase === 'run') {
      want.copy(to);
      // 撃つ前は、狙いを付けるために蛇行をやめる
      const aim = flat < RUN.drop + 500;
      if (!aim) want.addScaledVector(this.v.set(-to.z, 0, to.x), Math.sin(this.t * (chased ? 1.5 : 0.7) + this.seed) * this.weave);
      if (flat < RUN.drop && this.flat.angleTo(to) < 0.3) {
        this.drop = this.def.load ?? 1;
        this.phase = ++this.runs < (this.def.runs ?? 2) ? 'out' : 'home';
        this.bank = this.rand() < 0.5 ? 1 : -1;
      }
      // 向きが合わないまま近づきすぎたら、撃たずにやり直す
      else if (flat < 900) this.phase = 'out';
    } else {
      // 離れるときは、来た方へ大きく回る
      want.copy(to).negate().addScaledVector(this.v.set(-to.z, 0, to.x), this.bank * 0.7 + Math.sin(this.t * 1.3 + this.seed) * this.weave);
      height += this.home ? 380 : 160;
      if (this.home) this.gone = flat > RUN.away;
      else if (flat > RUN.turn) this.phase = 'run';
    }
    if (this.mode === 'evade') want.copy(c.right).setY(0).normalize().multiplyScalar(this.side).addScaledVector(this.flat, 0.4);
    want.setY(0).normalize();
    want.y = clamp((height - c.pos.y) / 700, -0.35, 0.35);
    input.boost = c.speed < (this.home ? 260 : 200) || this.mode === 'evade';
    input.brake = c.speed > (this.home ? 290 : 245);

    if (this.shot?.plan === 'flare' && !this.shot.done && incoming && incoming.time < 1.5) {
      this.shot.done = true;
      input.flare = true;
    }
    for (const { fighter: m } of mates) if (m !== me && m.alive) this.avoidFoe(want, c.pos, c.vel, m.craft.pos, m.craft.vel);
    this.avoidGround(want, c.pos, c.vel, c.pos.y - Math.max(0, terrain.heightAt(c.pos.x, c.pos.z)), terrain);
    this.steer(input, me, want, this.avoiding ? 1 : this.mode === 'rest' ? 0.12 : this.mode === 'evade' ? 1 : 0.55, dt);
    return input;
  }

  /** 自機が後ろの近くにいるか。位置は、Duel が hunter に入れておく */
  hunter: Fighter | null = null;
  private chased(me: Fighter, _mates: { fighter: Fighter }[]) {
    const h = this.hunter;
    if (!h?.alive || h.hidden) return false;
    const d: Vector3 = this.v.subVectors(me.craft.pos, h.craft.pos), dist = d.length();
    return dist < 1100 && d.dot(h.craft.fwd) > 0.92 * dist;
  }
}
