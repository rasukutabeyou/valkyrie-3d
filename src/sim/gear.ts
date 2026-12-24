import { Quaternion, Vector3 } from 'three';
import type { Duel, DuelEvent } from './duel';
import { leadPoint } from './fighter';
import type { Foe } from './foe';
import { clamp, noise2 } from './noise';

/** 飛行機ではない敵の動き。対艦ミサイル、対空砲、発射機、艦橋 */
export interface Gear {
  step(d: Duel, x: Foe, dt: number, out: DuelEvent[]): void;
}

const UP = new Vector3(0, 1, 0);
const a = new Vector3();
const b = new Vector3();
const c3 = new Vector3();
const q = new Quaternion();

/** 対艦ミサイル。海面近くまで下りてから、母艦の横腹へ向かう。撃てば落とせる */
export class Torpedo implements Gear {
  /** 母艦に届くまでの見込み(秒) */
  eta = 99;
  private age = 0;

  step(d: Duel, x: Foe, dt: number, out: DuelEvent[]) {
    const c = x.fighter.craft, ship = d.ship!, spec = x.def.torpedo!;
    this.age += dt;
    const to = a.subVectors(ship.craft.pos, c.pos), flat = Math.hypot(to.x, to.z), far = to.length();
    this.eta = Math.max(0, far - 30) / Math.max(60, c.speed);
    if (far < 34 || flat < 24) {
      this.eta = 0;
      x.lose(c.pos.y < 2 ? 'ground' : 'crash');
      out.push({ type: 'impact', foe: x, pos: c.pos.clone(), big: spec.big });
      d.damage(ship, spec.damage, c.pos, 'missile', out, x.fighter);
      return;
    }
    // 島を越えるときは高く、海の上では低く飛ぶ。最後は、船体の高さへ合わせる
    const land = (s: number) => d.terrain.land(c.pos.x + c.vel.x * s, c.pos.z + c.vel.z * s);
    const floor = Math.max(0, land(0.4), land(1.2), land(2.2)), height = floor > 0 ? floor + 70 : Math.max(18, Math.min(45, flat * 0.05));
    to.setY(0).normalize();
    to.y = clamp((height - c.pos.y) / 260, -0.5, 0.7);
    to.normalize();
    const angle = c.fwd.angleTo(to), turn = Math.min(angle, (this.age < 0.5 ? 0.15 : 0.7) * dt), fwd = b.copy(c.fwd);
    if (angle > 1e-4) fwd.applyAxisAngle(c3.crossVectors(fwd, to).normalize().lengthSq() > 0.5 ? c3 : UP, turn).normalize();
    c.speed += (spec.speed * x.fighter.weak - c.speed) * Math.min(1, dt * 1.2);
    c.steerTo(fwd, 0, dt);
    if (c.pos.y < 1) c.pos.y = 1;
  }
}

/** 砲身や発射機の向きを、dir へ rate(rad/s)までの速さで回す。狙いとのずれ(rad)を返す */
function slew(x: Foe, dir: Vector3, rate: number, dt: number) {
  const c = x.fighter.craft, off = c.fwd.angleTo(dir);
  if (off > 1e-4) {
    a.copy(c.fwd).lerp(dir, Math.min(1, (rate * dt) / off)).normalize();
    // 真後ろを向くときは、間を通って回す
    if (off > 3) a.applyAxisAngle(UP, rate * dt);
    c.quat.setFromAxisAngle(UP, -Math.atan2(a.x, -a.z)).multiply(q.setFromAxisAngle(b.set(1, 0, 0), Math.asin(clamp(a.y, -0.1, 1))));
    c.syncAxes();
  }
  return c.fwd.angleTo(dir);
}

/** 敵艦の部位に共通する、動かない土台 */
abstract class Mount implements Gear {
  abstract step(d: Duel, x: Foe, dt: number, out: DuelEvent[]): void;
  /** 自機を撃てる状況か */
  protected ready(d: Duel, x: Foe, range: number) {
    const f = x.fighter, me = d.player;
    return !d.away && !d.outcome && me.alive && !me.hidden && f.shocked <= 0 && f.dazed <= 0 && me.craft.pos.distanceTo(f.craft.pos) < range;
  }
}

/** 対空砲。自機の行く先へ弾を流す。読みは「まっすぐ飛び続けたら」なので、曲がっていれば当たりにくい */
export class AntiAir extends Mount {
  /** 撃ってよいか。同時に撃つ数を絞るため、Battle が番を回す */
  free = false;
  private burst = 0;
  private pause = 0.8;
  private t = 0;
  constructor(private readonly seed: number) {
    super();
  }

  step(d: Duel, x: Foe, dt: number, out: DuelEvent[]) {
    const f = x.fighter, g = f.gun, D = x.def;
    this.t += dt;
    this.pause -= dt;
    this.burst -= dt;
    const on = this.ready(d, x, g.range), aim = leadPoint(f, d.player, c3).sub(f.craft.pos).normalize();
    // 休んでいる間も、自機を目で追うように砲身を向けておく
    const off = on || (!d.away && d.player.alive && !d.player.hidden) ? slew(x, aim, 1.5 * (1 - f.jam) * f.weak, dt) : 9;
    if (on && this.free && this.burst <= 0 && this.pause <= 0 && off < 0.12) {
      this.burst = D.burst;
      this.pause = D.burst + D.pause * (0.7 + d.random() * 0.6);
    }
    if (!f.trigger(on && this.burst > 0 && off < 0.3, dt)) return;
    const err = (D.aim * Math.PI) / 180, dir = b.copy(f.craft.fwd);
    dir.addScaledVector(f.craft.right, noise2(this.t * 1.3, this.seed) * err).addScaledVector(f.craft.up, noise2(this.t * 1.3, this.seed + 40) * err);
    dir.x += (d.random() - 0.5) * g.spread;
    dir.y += (d.random() - 0.5) * g.spread;
    dir.z += (d.random() - 0.5) * g.spread;
    const at = f.craft.pos.clone().addScaledVector(f.craft.fwd, 7);
    d.shoot(f, at, dir.normalize().multiplyScalar(g.speed), g.damage);
    out.push({ type: 'flash', foe: x, pos: at.clone(), dir: f.craft.fwd.clone() });
  }
}

/** 対空ミサイルの発射機。捕捉に時間をかけ、1発ずつ撃つ。避け方は、敵機のミサイルと同じ */
export class Launcher extends Mount {
  private wait: number;
  constructor(first: number) {
    super();
    this.wait = first;
  }

  step(d: Duel, x: Foe, dt: number, out: DuelEvent[]) {
    const f = x.fighter, on = this.ready(d, x, f.missile.range) && x.pilot.armed;
    this.wait -= dt;
    const dir = a.subVectors(d.player.craft.pos, f.craft.pos).normalize().clone();
    if (on) slew(x, dir, 1.1, dt);
    f.lock = clamp(f.lock + (on && this.wait <= 0 ? dt / x.def.lockTime : -dt * 1.5), 0, 1);
    if (f.lock < 1) return;
    f.lock = 0;
    this.wait = x.def.missileGap * (0.8 + d.random() * 0.4);
    // 真上へ近い角度で打ち出し、そこから追いかけさせる
    d.launch(f, f.craft.pos.clone().addScaledVector(UP, 6), dir.addScaledVector(UP, 0.8).normalize(), 260);
    d.quiet();
    out.push({ type: 'missile', side: 'enemy', small: false });
  }
}

/** 艦橋。自分からは何もしない */
export class Bridge implements Gear {
  step() {}
}
