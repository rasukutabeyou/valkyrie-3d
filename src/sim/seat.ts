import { Quaternion, Vector3 } from 'three';
import { SCALE } from '../data/fleet';
import { TURRET_GUN } from '../data/guns';
import { Aircraft, neutralInput, type AimHelp, type ControlInput } from './aircraft';
import type { Battle } from './battle';
import type { Duel, DuelEvent, Missile } from './duel';
import { DODGE, type Fighter } from './fighter';
import type { Foe } from './foe';
import { Torpedo } from './gear';
import { clamp, damp, lerp, smoothstep } from './noise';
import type { Pointer } from './pointer';
import { Striker } from './striker';

/** turret: 母艦の砲座から、対艦ミサイルを撃ち落とす  orbit: 機体が敵艦のまわりを自動で回り、横を向いて砲台を撃つ */
export type SeatId = 'turret' | 'orbit';

/** 迎撃砲座。lead: 射程に入る何秒前から席に着けるか  late: もう間に合わないところ(着弾までの秒数)  linger: 最後の1発を落としてから、機体へ戻るまで(秒) */
const TURRET = { lead: 2.6, late: 0.9, linger: 0.8 };
/** 旋回射撃。from: 席に着ける距離(m)  reach: 射程の倍率  height: 回る高さ(m)  speed: 速さ(m/s) */
export const ORBIT = { from: 2600, reach: 1.6, height: 370, speed: 250 };
/**
 * 砲座から操縦へ戻る所。behind: 次に追う攻撃機の後ろ(m)  off / height: 敵艦強襲では、敵艦からの距離と高さ(m)
 * near / pace: 機体は、着いていた秒数で飛べるぶん(near + 秒数 × pace)までしか、そこへ寄せない
 */
const RETURN = { behind: 700, off: 1900, height: 480, near: 500, pace: 700 };
/** 席を立ったあとの、攻撃が当たらない秒数と、旋回射撃でそれを受け取るのに要る、着いていた秒数。立ったり着いたりを繰り返しても、無敵にはならない */
const COVER = { time: 1, after: 2.5 };
/** 席に着いた直後や、砲を向け直した直後に、倒したままの操縦桿が効き始めるまでと、効ききるまで(秒) */
const EASE = { from: 0.12, to: 0.5 };
/** 対空砲に動きを読まれる速さ。wait: 読まれ始めるまで  shed: ロールで外せる割合  rest: 次に外せるまで(秒) */
const READ = { wait: 1.5, shed: 0.8, rest: 3 };
/** 砲を回す速さ(rad/s)と、上下に向けられる範囲(rad) */
const TURN = { yaw: 1.25, pitch: 0.95 };
const TILT: Record<SeatId, [number, number]> = { turret: [-0.3, 1.2], orbit: [-1.35, 0.5] };

/** 母艦の砲座の場所(船の絵の座標)。左右の舷に2つずつ */
export const TURRETS = [[41, 24, -78], [41, 24, 112], [-43, 24, -16], [-43, 24, 60]].map(([x, y, z]) => new Vector3(x, y, z).multiplyScalar(SCALE.own));

const wrap = (a: number) => a - Math.round(a / (Math.PI * 2)) * Math.PI * 2;
const v = new Vector3();
const w = new Vector3();

/**
 * 向きだけを動かす砲。場所と速さは、載っているもの(船か機体)に合わせる。
 * 載っている機体が動いても、見ている所を見続けるので、操作したぶんだけ照準が動く
 */
export class Mount extends Aircraft {
  /** いま見ている所と、そこまでの距離(m) */
  private readonly spot = new Vector3();
  private far = 1000;
  /** 操作による動きの速さ(rad/s) */
  private readonly rate = { x: 0, y: 0 };
  tilt: [number, number] = TILT.turret;

  /** to のほうへ、一度で向ける */
  face(to: Vector3) {
    v.subVectors(to, this.pos);
    this.rate.x = this.rate.y = 0;
    this.set(Math.atan2(v.x, -v.z), Math.asin(clamp(v.y / (v.length() || 1), -1, 1)));
  }

  /** at と vel は、載っているものの場所と速さ。far は、見ている相手までの距離 */
  ride(at: Vector3, vel: Vector3, far: number) {
    this.pos.copy(at);
    this.vel.copy(vel);
    this.speed = vel.length();
    this.far = far;
  }

  /** 1歩進める。mouse を渡すと、指した向きへ動かす。ease は、操縦桿の効き 0..1 */
  turn(input: ControlInput, dt: number, help: AimHelp | null, mouse: Pointer | null, ease = 1) {
    const h = this.heading, p = this.pitch, to = v.subVectors(this.spot, this.pos), d = to.length() || 1, grip = help?.grip ?? 0;
    // 載っているものが動いたぶん。照準の補助が敵を追っている割合だけ、補助に任せる
    const keep = (1 - (help ? help.share * grip : 0)) / dt;
    const base = { x: (Math.asin(clamp(to.y / d, -1, 1)) - p) * keep, y: wrap(Math.atan2(to.x, -to.z) - h) * keep };
    this.turnRate.yaw = this.turnRate.pitch = 7;
    if (mouse) {
      const s = mouse.update(this, help, input.look?.x ?? 0, input.look?.y ?? 0, dt, base);
      this.set(h + s.y * dt, p + s.x * dt);
      this.rate.x = this.rate.y = 0;
      return;
    }
    // 照準が的に近いときは細かく、倒しきったときはそのままの速さで動かす
    const soft = (n: number) => (help ? lerp(1, lerp(help.sens, 1, smoothstep(0.6, 0.95, Math.abs(n))), grip) : 1);
    const nx = clamp(input.pitch * this.sensitivity, -1, 1) * ease, ny = clamp(input.roll * this.sensitivity, -1, 1) * ease;
    this.rate.x += (nx * soft(nx) * TURN.pitch - this.rate.x) * damp(nx ? 14 : 24, dt);
    this.rate.y += (ny * soft(ny) * TURN.yaw - this.rate.y) * damp(ny ? 14 : 24, dt);
    const follow = (k: 'x' | 'y') => (help ? (help.follow[k] + help.pull[k]) * grip : 0);
    this.set(h + (base.y + this.rate.y + follow('y')) * dt, p + (base.x + this.rate.x + follow('x')) * dt);
  }

  private set(heading: number, pitch: number) {
    pitch = clamp(pitch, ...this.tilt);
    this.quat.setFromAxisAngle(v.set(0, 1, 0), -heading).multiply(this.dq.setFromAxisAngle(v.set(1, 0, 0), pitch));
    this.syncAxes();
    this.spot.copy(this.pos).addScaledVector(this.fwd, this.far);
  }
}

const etaOf = (x: Foe) => (x.gear as Torpedo).eta;
/** 母艦へ向かっている対艦ミサイル。着弾の早い順 */
export const inbound = (d: Duel) => d.foes.filter((x) => x.alive && x.gear instanceof Torpedo).sort((a, b) => etaOf(a) - etaOf(b));

/** 砲手の席の出入りと、着いている間の動き。機体は自動で飛ぶ */
export class Gunner {
  /** 着いている席。操縦しているときは null */
  id: SeatId | null = null;
  /** 席に着いてからの秒数 */
  t = 0;
  /** 対空砲に、旋回の動きを読まれた度合い 0..1 と、次にロールで外せるまでの秒数 */
  read = 0;
  shedIn = 0;
  mount: Mount;
  /** 直前の計算の場所と向き(prev)と、計算の端数を補間した、表示用のもの(view) */
  readonly prevPos = new Vector3();
  readonly prevQuat = new Quaternion();
  readonly viewPos = new Vector3();
  readonly viewQuat = new Quaternion();
  /** 迎撃砲座に着く前の席と、そのとき狙っていた敵艦の部位 */
  private back: SeatId | null = null;
  private goal: Foe | null = null;
  /** 的がなくなってからの秒数と、砲を向け直してからの秒数 */
  private idle = 0;
  private fresh = 0;
  /** 旋回の向き(1: 時計回り)と、ロールで変えた高さ */
  private way = 1;
  private lift = 0;
  private readonly steer = { x: 0, y: 0 };

  constructor(private readonly d: Duel, private readonly b: Battle) {
    this.mount = new Mount(d.player.craft.spec);
  }

  /** いま着ける席。なければ null */
  get offer(): SeatId | null {
    const { d, b, threat: x } = this;
    if (b.outcome || d.ult.flying || d.ult.phase === 'charge') return null;
    if (this.id !== 'turret' && x && etaOf(x) < TURRET.lead + TURRET_GUN.range / x.def.torpedo!.speed) return 'turret';
    return !this.id && b.target && this.gap < ORBIT.from ? 'orbit' : null;
  }
  /** いちばん早く着弾する対艦ミサイル。もう間に合わないものは除く */
  private get threat(): Foe | undefined {
    return inbound(this.d).find((x) => etaOf(x) > TURRET.late);
  }
  /** 敵艦までの、水平の距離 */
  private get gap() {
    const p = this.d.player.craft.pos, t = this.b.target!.pos;
    return Math.hypot(p.x - t.x, p.z - t.z);
  }

  /** 席に着く。着けないなら false */
  sit() {
    const { d, offer: id } = this, me = d.player, m = this.mount;
    if (!id) return false;
    if (id === 'turret') {
      const x = this.threat!, at = x.fighter.craft.pos;
      this.back = this.id;
      this.goal = this.b.target?.parts.includes(d.focus) ? d.focus : null;
      if (this.b.target && !this.back) this.wind();
      me.stowed = { gun: me.gun, heat: me.heat, overheated: me.overheated };
      me.gun = me.sight = TURRET_GUN;
      me.heat = 0;
      me.overheated = false;
      m.ride(TURRETS.reduce((a, p) => (p.distanceToSquared(at) < a.distanceToSquared(at) ? p : a)), v.set(0, 0, 0).clone(), at.length());
      m.tilt = TILT.turret;
      d.select(x);
      m.face(at);
      d.shakeOff();
    } else {
      const c = me.craft, t = this.b.target!.pos;
      this.back = null;
      this.wind();
      this.lift = this.read = this.shedIn = 0;
      m.tilt = TILT.orbit;
      m.ride(c.pos, c.vel, c.pos.distanceTo(t));
      this.enter(id);
      const parts = d.live.filter((x) => d.fits(x) && !x.fighter.sealed), near = parts.includes(d.focus) ? d.focus : parts.sort((a, b2) => a.fighter.craft.pos.distanceTo(c.pos) - b2.fighter.craft.pos.distanceTo(c.pos))[0];
      if (near) d.select(near);
      m.face(near?.fighter.craft.pos ?? t);
    }
    this.enter(id);
    return true;
  }

  /** 敵艦のまわりを回る向きを、いま進んでいる向きに合わせる */
  private wind() {
    const { pos, vel } = this.d.player.craft, t = this.b.target!.pos;
    this.way = Math.sign((pos.x - t.x) * vel.z - (pos.z - t.z) * vel.x) || 1;
  }

  private enter(id: SeatId | null) {
    const { d, mount: m } = this;
    this.id = d.seat = id;
    this.t = this.idle = this.fresh = 0;
    // 母艦の砲座に着いている間、機体は狙われない
    d.away = id === 'turret';
    d.player.nose = id ? m : d.player.craft;
    d.player.lock = 0;
    d.aim.release();
    this.mark();
  }
  private mark() {
    this.prevPos.copy(this.mount.pos);
    this.prevQuat.copy(this.mount.quat);
  }
  interpolate(k: number) {
    this.viewPos.lerpVectors(this.prevPos, this.mount.pos, k);
    this.viewQuat.slerpQuaternions(this.prevQuat, this.mount.quat, k);
  }

  /** 席を立つ。all なら、前の席にも戻らない */
  leave(all = false) {
    const { d, back, goal, id, prey } = this, me = d.player;
    if (!id) return;
    if (me.stowed) {
      Object.assign(me, me.stowed);
      me.sight = me.gun;
      me.stowed = null;
    }
    const next = id === 'turret' && back === 'orbit' && !all && !d.outcome && me.alive ? back : null;
    this.back = this.goal = null;
    this.read = d.read = 0;
    if (next) {
      const m = this.mount, c = me.craft, t = this.b.target!.pos;
      m.tilt = TILT.orbit;
      m.ride(c.pos, c.vel, c.pos.distanceTo(t));
      m.face(goal?.alive ? goal.fighter.craft.pos : t);
    } else if (me.alive && !d.outcome) {
      if (id === 'turret') this.meet(me, prey?.fighter.craft);
      if (id === 'turret' || this.t > COVER.after) me.grace = Math.max(me.grace, COVER.time);
    }
    this.enter(next);
    const see = goal?.alive ? goal : next ? d.live.find((x) => d.fits(x) && !x.fighter.sealed) : prey ?? (this.b.target ? this.part : d.live.find((x) => !x.gear));
    if (see) d.select(see);
  }

  /** 次に追う攻撃機。母艦へ向かっているものを先にし、引き上げていくものは追わない */
  private get prey(): Foe | undefined {
    const at = this.d.player.craft.pos, due = (x: Foe) => (x.pilot as Striker).due;
    return this.d.live.filter((x) => x.pilot instanceof Striker && !x.leaving).sort((a, b) => Math.min(due(a), 40) - Math.min(due(b), 40) || a.fighter.craft.pos.distanceTo(at) - b.fighter.craft.pos.distanceTo(at))[0];
  }
  /** いちばん近い、撃てる敵艦の部位 */
  private get part(): Foe | undefined {
    const at = this.d.player.craft.pos;
    return this.b.target?.parts.filter((x) => x.alive && !x.fighter.sealed).sort((a, b) => a.fighter.craft.pos.distanceTo(at) - b.fighter.craft.pos.distanceTo(at))[0];
  }

  /**
   * 砲座から操縦へ戻るとき、機体を、次の相手が正面に見える所へ寄せる。追う攻撃機がいればその後ろ、敵艦強襲なら敵艦の手前。
   * 画面は切り替わるので、流れては見えない
   */
  private meet(me: Fighter, x: Aircraft | undefined) {
    const { d } = this, c = me.craft, ship = this.b.target?.pos;
    if (x) v.copy(x.pos).addScaledVector(w.copy(x.fwd).setY(0).normalize(), -RETURN.behind).y += 40;
    else if (ship) v.subVectors(c.pos, ship).setY(0).normalize().multiplyScalar(RETURN.off).add(ship).setY(RETURN.height);
    else return;
    v.sub(c.pos);
    const at = v.clampLength(0, RETURN.near + this.t * RETURN.pace).add(c.pos), look = x?.pos ?? ship!, h = Math.atan2(look.x - at.x, at.z - look.z);
    // 行く手の島より高い所へ置く
    const land = Math.max(...[0, 300, 600, 900].map((s) => d.terrain.heightAt(at.x + Math.sin(h) * s, at.z - Math.cos(h) * s)));
    at.y = Math.max(at.y, land + 140, 200);
    c.place(at, h, 0, clamp(x ? x.speed + 50 : 300, 240, 400));
    me.sync();
  }

  /** 1歩進める。席を立つときは true */
  step(input: ControlInput, dt: number, help: AimHelp | null, mouse: Pointer | null, out: DuelEvent[]) {
    const { d, b, mount: m } = this, me = d.player, c = me.craft, ease = smoothstep(EASE.from, EASE.to, (this.fresh += dt));
    this.t += dt;
    this.mark();
    if (this.id === 'turret') {
      this.park(c, dt);
      m.turn(input, dt, help, mouse, ease);
      // 機体に残してきた機銃は、その間に冷える
      const gun = me.stowed!, left = inbound(d);
      gun.heat = Math.max(0, gun.heat - dt / gun.gun.cool);
      if (gun.heat < 0.35) gun.overheated = false;
      // 次の的が視界の外にあるときは、そちらへ向け直す
      if (left.length && !d.focus.alive) {
        const x = this.threat ?? left[0], at = x.fighter.craft.pos;
        d.select(x);
        if (v.subVectors(at, m.pos).angleTo(m.fwd) > 0.42) {
          m.face(at);
          this.fresh = 0;
          this.mark();
          mouse?.release();
        }
      }
      this.idle = left.length ? 0 : this.idle + dt;
      return this.idle > TURRET.linger;
    }
    const t = b.target!.pos;
    this.circle(input, c, t, dt);
    m.ride(c.pos, c.vel, c.pos.distanceTo(t));
    m.turn(input, dt, help, mouse, ease);
    d.read = this.read = this.t > READ.wait ? Math.min(1, this.read + dt / b.grade.read) : 0;
    this.shedIn -= dt;
    if (input.barrel && this.shedIn <= 0) this.shed(out);
    return false;
  }

  /** ロールで、読まれた動きを外す。間合いが合えば、迫るミサイルもかわす */
  private shed(out: DuelEvent[]) {
    const { d } = this, shot = d.incoming('player');
    this.read *= 1 - READ.shed;
    this.shedIn = READ.rest;
    this.lift = this.lift > 0 ? -70 : 90;
    if (shot && shot.time < DODGE.from && shot.time > DODGE.to * 0.6) d.slip(shot.ref as Missile, out);
  }

  /** 敵艦のまわりを回る。加速と減速で、速さだけは変えられる */
  private circle(input: ControlInput, c: Aircraft, at: Vector3, dt: number) {
    const R = clamp(this.d.player.gun.range * ORBIT.reach * 0.68, 640, 1050), out = v.set(c.pos.x - at.x, 0, c.pos.z - at.z), r = out.length() || 1;
    out.divideScalar(r);
    // 輪に沿う向きに、輪からのずれを直すぶんを足す
    w.set(-out.z * this.way, 0, out.x * this.way).addScaledVector(out, -clamp((r - R) / 420, -0.8, 1.6)).normalize();
    this.head(c, w, ORBIT.height + this.lift, input.boost ? 380 : input.brake ? 190 : ORBIT.speed, dt, input.barrel);
  }

  /** 迎撃砲座に着いている間の自機。次の攻撃機の後ろへ回り込んでおく。敵艦強襲では、敵艦のまわりを回って待つ */
  private park(c: Aircraft, dt: number) {
    if (this.b.target) return this.circle(neutralInput(), c, this.b.target.pos, dt);
    const x = this.prey?.fighter.craft;
    if (x) {
      v.copy(x.pos).addScaledVector(x.fwd, -750).sub(c.pos);
      const far = v.setY(0).length();
      this.head(c, w.copy(far > 260 ? v : x.fwd).setY(0).normalize(), Math.max(380, x.pos.y), far > 500 ? 420 : x.speed, dt);
      return;
    }
    // 攻撃機がいなければ、母艦のまわりを回って待つ
    v.set(c.pos.x, 0, c.pos.z);
    const r = v.length() || 1;
    v.divideScalar(r);
    this.head(c, w.set(-v.z, 0, v.x).addScaledVector(v, -clamp((r - 1700) / 600, -1, 1.6)).normalize(), 560, 280, dt);
  }

  /** 自動操縦。dir(水平)の向きへ、height の高さで飛ぶ。行く手の地形は越える */
  private head(c: Aircraft, dir: Vector3, height: number, speed: number, dt: number, barrel = 0) {
    const input = neutralInput(), { assist } = c, land = Math.max(...[0.4, 1.2, 2.2, 3.4].map((s) => this.d.terrain.heightAt(c.pos.x + c.vel.x * s, c.pos.z + c.vel.z * s)));
    const y = Math.max(height, land + 130), off = wrap(Math.atan2(dir.x, -dir.z) - c.heading);
    input.boost = c.speed < speed - 25;
    input.brake = c.speed > speed + 30;
    input.barrel = barrel;
    this.steer.y = clamp(off * 2.4, -1.3, 1.3);
    this.steer.x = clamp((clamp((y - c.pos.y) / 420, -0.42, 0.6) - c.pitch) * 2.6, -1, 1);
    c.assist = true;
    c.step(input, dt, land, null, this.steer);
    c.assist = assist;
    // 迎撃砲座に着いている間は、機体は墜ちない。低いところで席を替えても、地面にめり込ませない
    if (this.id === 'turret') c.pos.y = Math.max(c.pos.y, this.d.terrain.heightAt(c.pos.x, c.pos.z) + 40, 40);
  }
}
