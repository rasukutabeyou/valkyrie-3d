import { Quaternion, Vector3 } from 'three';
import { ENEMY_GUN } from '../data/guns';
import { ENEMY_MISSILE } from '../data/missiles';
import { DRILL, type OpponentDef } from '../data/opponents';
import { BASE_STATS, partById, type BodyId, type Build, type Stats } from '../data/parts';
import { AimAssist } from './aim';
import { Aircraft, neutralInput, type ControlInput } from './aircraft';
import type { GunSpec, MissileSpec, UltKind } from './arms';
import { Fighter, flightTime, HULL_GROW, LAUNCH_KICK, leadPoint, reachTime, type Side } from './fighter';
import { HULLS, hullHit, hullTouch } from './hull';
import { clamp, rng } from './noise';
import { Pilot, type Incoming } from './pilot';
import type { Pointer } from './pointer';
import type { Terrain } from './terrain';
import { FoeUlt } from './foe-ult';
import { GAIN, Ult } from './ult';

export interface Bullet {
  side: Side;
  gun: GunSpec;
  damage: number;
  pos: Vector3;
  vel: Vector3;
  life: number;
  /** 飛んだ距離(m)。撃った直後の1歩は、ほかと時刻をそろえるため動かさない(負の値で表す) */
  flown: number;
}

export interface Missile {
  side: Side;
  spec: MissileSpec;
  pos: Vector3;
  dir: Vector3;
  speed: number;
  /** いま曲がっている速さと軸(rad/s) */
  spin: Vector3;
  age: number;
  /** 追っているもの。null は目標を失った状態 */
  chase: 'jet' | Flare | null;
  /** すでに騙されなかったフレア */
  ignored: Set<Flare>;
  /** 相手のすぐ近くまで届いた / そのまま通り過ぎた */
  close: boolean;
  passed: boolean;
  /** 迎撃されて消える / 護衛の子機が狙いを付けた */
  gone: boolean;
  marked: boolean;
  /** 防空砲に撃たれている時間(秒) */
  burnt: number;
}

export interface Flare {
  side: Side;
  pos: Vector3;
  vel: Vector3;
  life: number;
  /** もう1発を引きつけた。1つのフレアで、何発もは騙せない */
  taken: boolean;
}

/** とどめを刺したもの */
export type DownBy = 'gun' | 'missile' | 'ult' | 'ground' | 'crash';

export type DuelEvent =
  | { type: 'spawn' }
  /** 自機の攻撃が敵に当たった */
  | { type: 'hit'; pos: Vector3; by: 'gun' | 'ult' }
  | { type: 'hurt'; from: Vector3; amount: number }
  /** small は、全弾斉射の小型ミサイル */
  | { type: 'missile'; side: Side; small: boolean }
  /** 花火が分かれた */
  | { type: 'split'; pos: Vector3 }
  /** 敵のミサイルを撃ち落とした */
  | { type: 'intercept'; pos: Vector3 }
  /** 敵のミサイルをかわした */
  | { type: 'dodged' }
  | { type: 'flare'; side: Side }
  | { type: 'decoyed'; side: Side }
  | { type: 'boom'; pos: Vector3; hit: boolean }
  | { type: 'locked' }
  | { type: 'opening' }
  /** 押されたが、まだ使えない */
  | { type: 'deny'; what: 'missile' | 'flare' | 'ult' }
  /** ULT のゲージが満タンになった */
  | { type: 'ready' }
  /** hit は、終わったときに、敵へ効果があったか */
  | { type: 'ult'; kind: UltKind; phase: 'charge' | 'start' | 'end'; hit: boolean }
  /** 燕返しで跳んだ。カメラも一緒に移す */
  | { type: 'blink'; side: Side; from: Vector3; to: Vector3 }
  /** 麻痺網が敵に届いた */
  | { type: 'shock' }
  /** 神鳥が相手を貫いた */
  | { type: 'ram'; side: Side; pos: Vector3 }
  /** ボスの ULT。cut は、途中で止めた */
  | { type: 'foeUlt'; kind: UltKind; phase: 'charge' | 'start' | 'end'; hit: boolean; cut: boolean }
  | { type: 'dying'; by: DownBy }
  | { type: 'down'; pos: Vector3; by: DownBy };

/** フレアが効く間合い(届くまでの秒数)と、1つごとに騙される確率。早く出しすぎると見破られやすい */
const DECOY = { time: 1.6, near: 0.6, far: 0.1, view: 0.4 };
/** 出会う距離(m)。捕捉の射程より遠くし、操縦を渡されてから最初の攻防まで数秒の余裕を作る */
const MEET = 5000;
/** 敵が離脱するときの、アフターバーナーの強さの倍率 */
const DASH = 1.6;
/** 撹乱弾で鈍る舵の上限と、消えるまでの秒数 */
const JAM = { max: 0.35, fade: 3 };
/** 防空砲が届く距離(m)と角度(rad)、落とすまでに当て続ける秒数 */
const FLAK = { range: 750, cone: 0.4, time: 0.22 };
/** 花火が分かれる、敵までの残り時間(秒) */
const SPLIT = 0.55;

/** 花火の子弾 */
const shards = new Map<MissileSpec, MissileSpec>();
const shardOf = (m: MissileSpec) => {
  let c = shards.get(m);
  if (!c) shards.set(m, (c = { ...m, split: undefined, burn: 0.15, life: 1.5, turn: 3.4, gain: 4.4, lag: 0.07, settle: 0, seeker: 1.5, fuse: 11, decoy: 0.4, look: { ...m.look, length: 5, width: 0.7, scale: 0.4 } }));
  return c;
};

const other = (s: Side): Side => (s === 'player' ? 'enemy' : 'player');

/** 1対1の空中戦。描画と音は知らず、起きたことを events で返す。連戦では、敵だけを次々に入れ替える(next) */
export class Duel {
  readonly player: Fighter;
  def!: OpponentDef;
  enemy!: Fighter;
  pilot!: Pilot;
  /** ボスの ULT。ボスでなければ null */
  foeUlt: FoeUlt | null = null;
  readonly aim: AimAssist;
  readonly ult: Ult;
  readonly bullets: Bullet[] = [];
  readonly missiles: Missile[] = [];
  readonly flares: Flare[] = [];
  active = false;
  time = 0;
  shots = 0;
  hits = 0;
  taken = 0;
  /** 撃墜が決まってから墜ちるまでの残り時間 */
  dying = -1;
  down = false;
  /** 先に墜ちたほうで決まる勝敗。一度決まったら、あとの出来事では変わらない */
  outcome: 'win' | 'lose' | null = null;
  by: DownBy = 'gun';
  /** 燕返しで自機が跳んだ。出撃側(FlightSession)が、表示の補間を切ってから戻す */
  jumped = false;
  private readonly rand: () => number;
  private readonly v = new Vector3();
  private readonly w = new Vector3();
  private readonly aimAt = new Vector3();
  private foeThrust = 0;
  /** 幻影の間、敵が追いかける「最後に見た動きの続き」 */
  private phantom: Fighter | null = null;
  private bump = 0;
  /** 標的機が、最後に撃たれてからの秒数 */
  private rested = 0;
  private wasResting = false;

  /** meet: 敵と出会う距離(m) */
  constructor(def: OpponentDef, playerCraft: Aircraft, build: Build, readonly terrain: Terrain, aimAssist: number, private readonly seed = Math.floor(Math.random() * 1e9), private readonly meet = MEET) {
    this.rand = rng(seed);
    this.aim = new AimAssist(aimAssist);
    this.player = new Fighter('player', playerCraft, build.gun, build.missile, build.stats, build.body);
    this.ult = new Ult(build.ult, build.stats.charge);
    this.enter(def);
  }

  /** 敵と、その操縦士を用意する */
  private enter(def: OpponentDef) {
    this.def = def;
    const stats: Stats = { ...BASE_STATS, hp: def.hp, flares: def.flares };
    stats.thrust *= def.power;
    stats.abThrust *= def.power;
    stats.pitchRate *= def.agility;
    stats.rollRate *= 0.85 + def.agility * 0.15;
    this.foeThrust = stats.abThrust;
    const body = def.loadout.body ? (partById(def.loadout.body).look!.body as BodyId) : 'std';
    this.enemy = new Fighter('enemy', new Aircraft(stats), def.gun ? { ...ENEMY_GUN, ...def.gun } : ENEMY_GUN, { ...ENEMY_MISSILE, ...def.arms, count: def.missiles }, stats, body);
    this.foeUlt = def.ults ? new FoeUlt(def.ults) : null;
    // 静音エンジンは、敵が気づくのも捕捉するのも遅らせる
    const { quiet } = this.player.kit;
    this.pilot = new Pilot({ ...def, react: def.react * quiet, lockTime: def.lockTime * quiet }, this.rand, (this.seed % 97) + 3);
  }

  /** 倒した敵の代わりに、次の敵を出す。自機の状態はそのまま続く */
  next(def: OpponentDef, out: DuelEvent[]) {
    this.enter(def);
    this.dying = -1;
    this.down = this.wasResting = false;
    this.outcome = this.phantom = null;
    this.rested = 0;
    this.player.lock = 0;
    this.aim.release();
    this.spawn(out);
  }

  /** 自機の前方、少し横にずれた空に敵を置く */
  spawn(out: DuelEvent[]) {
    const p = this.player.craft;
    const a = p.heading + (this.rand() < 0.5 ? -1 : 1) * (0.2 + this.rand() * 0.2);
    this.v.set(p.pos.x + Math.sin(a) * this.meet, 0, p.pos.z - Math.cos(a) * this.meet);
    this.v.y = Math.max(p.pos.y + 60 + (this.rand() - 0.5) * 240, this.terrain.heightAt(this.v.x, this.v.z) + 300);
    // 互いに同じだけ機首をずらし、どちらも有利にならない位置から始める
    this.enemy.craft.place(this.v, a + Math.PI + (a - p.heading), 0, 310);
    // 練習用の的は、すぐ狙えるよう目の前に、同じ向きで出す
    if (this.def.target) this.enemy.craft.place(this.v.copy(p.pos).addScaledVector(p.fwd, 850).setY(p.pos.y + 30), p.heading + 0.25, 0, 290);
    this.enemy.sync();
    this.player.sync();
    this.active = true;
    out.push({ type: 'spawn' });
  }

  get ended() {
    return this.down;
  }

  /**
   * side に迫るミサイルのうち、いちばん近いもの。避け方(曲がる向き)も一緒に返す。
   * 前方斜めから来るものは、その側へ。ほかは反対側へ曲がると外せる
   */
  incoming(side: Side): Incoming | null {
    const c = this.of(side).craft;
    let near: Missile | null = null, dist = Infinity;
    for (const m of this.missiles) {
      if (m.side === side || m.chase !== 'jet') continue;
      const d = m.pos.distanceTo(c.pos);
      if (d < dist) {
        near = m;
        dist = d;
      }
    }
    if (!near) return null;
    const time = this.arrival(near, c), to = this.w.subVectors(near.pos, c.pos).normalize();
    // 機体が傾いていても、水平に見た左右で決める
    const h = c.heading;
    const from = to.x * Math.cos(h) + to.z * Math.sin(h) >= 0 ? 1 : -1, front = to.dot(c.fwd);
    return { pos: near.pos, dist, time, turn: front > 0.34 && front < 0.97 ? from : from === 1 ? -1 : 1, ref: near };
  }

  /** ミサイルが届くまでの見込み時間(秒) */
  private arrival(m: Missile, c: Aircraft) {
    const to = this.w.subVectors(m.pos, c.pos), dist = to.length(), pace = this.of(other(m.side)).pace;
    to.divideScalar(dist || 1);
    return reachTime(m.spec.accel, dist, m.speed, m.age < m.spec.burn ? m.spec.top : m.speed, -m.dir.dot(to), -c.vel.dot(to) * pace);
  }

  /** いまミサイルを撃った場合の間合い。遠いと追い切れず、近いと曲がり切れない */
  get zone(): 'ok' | 'near' | 'far' {
    const t = flightTime(this.player, this.enemy), [near, far] = this.player.missile.window;
    return t < near ? 'near' : t > far ? 'far' : 'ok';
  }

  /** ミサイルの補充の進み 0..1 */
  get reloading() {
    const me = this.player;
    return me.missiles < me.maxMissiles ? me.reload / (me.missile.reload * me.kit.reload) : 0;
  }

  /** 自機が墜落した。撃墜と同じく、ここで勝敗が決まる */
  lostPlayer() {
    this.player.hp = 0;
    this.player.firing = false;
    this.player.lock = 0;
    this.outcome ??= 'lose';
  }

  /**
   * いま撃てば当たる、照準のずれの許容(rad)。機体の大きさに、補助が弾道を寄せるぶんを足したもの。
   * 計器の丸はこの大きさで描くので、丸の中に機首が入れば当たる
   */
  tolerance(dist: number) {
    const me = this.player, s = me.sight;
    const size = HULLS[this.enemy.body].bars[0].r + HULL_GROW.enemy + s.size + s.grow * dist;
    // 散弾は、散らばる範囲のどこかに敵がいれば当たる
    return Math.atan(size / Math.max(dist, 1)) + this.aim.kind.bend * s.bend + (s === me.gun && me.gun.pellets > 1 ? s.spread * 0.5 : 0);
  }

  /** 弾や光線を撃ち出す向き。照準が敵に近ければ、補助が機首の向きからほんの少し寄せる */
  aimed(out: Vector3) {
    const a = this.player, b = this.enemy, bend = this.aim.kind.bend * a.sight.bend;
    out.copy(a.craft.fwd);
    if (bend && b.alive && !b.hidden) {
      const dist = leadPoint(a, b, this.aimAt).sub(a.craft.pos).length();
      const err = this.aimAt.divideScalar(dist || 1).angleTo(out);
      if (err > 1e-4 && err < this.tolerance(dist)) out.lerp(this.aimAt, Math.min(1, bend / err)).normalize();
    }
    return out;
  }

  /** 敵のミサイルに、自機を見失わせる */
  shakeOff() {
    for (const m of this.missiles) if (m.side === 'enemy') m.chase = null;
  }

  /** 敵のミサイルを撃ち落とす */
  shootDown(m: Missile, out: DuelEvent[]) {
    if (m.gone) return;
    m.gone = true;
    out.push({ type: 'intercept', pos: m.pos.clone() });
  }

  of(side: Side) {
    return side === 'player' ? this.player : this.enemy;
  }

  /** 自機の操縦に加える照準の補助。働かないときは null */
  assist(input: ControlInput, dt: number, at: Pointer | null = null) {
    return this.active && !this.outcome && !this.enemy.hidden ? this.aim.update(this.player, this.enemy, input, dt, at) : this.aim.release();
  }

  /** 自機の操縦が済んだあとに呼ぶ。playerPrev は自機の直前の位置 */
  step(input: ControlInput, playerPrev: Vector3, dt: number, out: DuelEvent[]) {
    if (!this.active) return;
    const me = this.player, foe = this.enemy;
    me.prevPos.copy(playerPrev);
    if (!this.down && this.dying < 0 && me.alive) this.time += dt;

    me.grace -= dt;
    this.ult.step(this, input.ult, dt, out);
    /** 敵にとっての1歩。刻止めの間は短くなる */
    const slow = dt * foe.pace;
    this.foeUlt?.step(this, slow, out);

    // --- 敵の操縦 ---
    if (!this.down) {
      foe.prevPos.copy(foe.craft.pos);
      foe.prevQuat.copy(foe.craft.quat);
      if (this.dying < 0) this.flyEnemy(slow, out);
      else this.fall(dt, out);
      foe.sense(slow);
    }

    // --- 自機の武器 ---
    if (me.alive) {
      this.lockOn(me, foe, dt, out);
      this.arm(me, foe, input, dt, out);
      this.restock(me, me.missile.reload * me.kit.reload, dt * (this.def.target ? DRILL.fast : 1));
      const { phase, spec } = this.ult, special = phase === 'active' && (spec.kind === 'laser' || spec.kind === 'frenzy');
      me.craft.turnMul = (special ? spec.extra : 1) * (1 + (me.kit.gripTurn - 1) * this.aim.grip);
      me.craft.abFree = me.hp <= me.maxHp * me.kit.lastStand;
      if (me.firing && me.gun.flak) this.flak(me, dt, out);
    } else me.firing = false;

    this.moveBullets(dt, out);
    this.moveFlares(dt);
    this.moveMissiles(dt, out);

    // 空中接触
    this.bump -= dt;
    if (foe.alive && me.alive && !me.immune && me.grace <= 0 && this.bump <= 0 && hullTouch(foe.craft, HULLS[foe.body], me.craft, HULLS[me.body])) {
      this.bump = 1.5;
      out.push({ type: 'boom', pos: this.v.lerpVectors(foe.craft.pos, me.craft.pos, 0.5).clone(), hit: true });
      this.damage(me, 45, foe.craft.pos, 'crash', out);
      this.damage(foe, 45, me.craft.pos, 'crash', out);
    }
  }

  private restock(f: Fighter, secs: number, dt: number) {
    if (f.missiles >= f.maxMissiles) return;
    f.reload += dt;
    if (f.reload < secs) return;
    f.reload = 0;
    f.missiles++;
  }

  private flyEnemy(dt: number, out: DuelEvent[]) {
    const foe = this.enemy, me = this.player, c = foe.craft;
    foe.dazed -= dt;
    foe.shocked -= dt;
    if (this.def.target && (this.rested += dt) > DRILL.healWait) foe.hp = Math.min(foe.maxHp, foe.hp + DRILL.heal * dt);
    foe.jam = Math.max(0, foe.jam - (JAM.max / JAM.fade) * dt);
    const shocked = foe.shocked > 0, helpless = shocked || foe.dazed > 0;
    const special = this.foeUlt;
    c.turnMul = (1 - foe.jam) * (shocked ? this.ult.spec.extra : 1) * (special?.heavy ?? 1);
    c.thrustMul = (1 - foe.jam * 0.7) * (shocked ? 0.6 : 1);
    // 離脱のあいだは加速を強め、追われていても仕切り直せるだけの間合いを作る
    const dash = this.pilot.mode === 'breakaway' && !helpless;
    c.spec.abThrust = this.foeThrust * (dash ? DASH : 1);
    if (dash) c.ab = Math.max(c.ab, 0.4);
    const input = foe.dazed > 0 ? neutralInput() : this.pilot.think(foe, me.hidden ? this.trace(dt) : me, this.incoming('enemy'), this.terrain, dt);
    if (!me.hidden) this.phantom = null;
    // しびれている間は、武器もフレアも加速も使えない
    if (helpless) input.gun = input.missile = input.flare = input.boost = false;
    if (special?.busy) input.gun = input.missile = false;
    const near = this.terrain.heightAt(c.pos.x + c.vel.x * 0.3, c.pos.z + c.vel.z * 0.3);
    if (special?.flying) special.fly(this, dt);
    else c.step(input, dt, Math.max(near, this.terrain.heightAt(c.pos.x + c.vel.x * 0.8, c.pos.z + c.vel.z * 0.8)));
    if (me.alive) this.lockOn(foe, me, dt, out);
    this.arm(foe, me, input, dt, out);
    this.restock(foe, this.def.reload, dt);

    const resting = this.pilot.mode === 'rest';
    if (resting && !this.wasResting) out.push({ type: 'opening' });
    this.wasResting = resting;

    if (c.pos.y < 3 || this.terrain.heightAt(c.pos.x, c.pos.z) > c.pos.y - 1.5) this.damage(foe, 9999, c.pos, 'ground', out);
  }

  /** 姿を消した自機を、敵が思い描く位置。最後に見た速さと向きのまま、まっすぐ進む */
  private trace(dt: number) {
    const me = this.player;
    let g = this.phantom;
    if (!g) {
      const craft = new Aircraft({ ...me.craft.spec });
      g = this.phantom = new Fighter('player', craft, me.gun, me.missile, me.kit, me.body);
      craft.place(me.craft.pos, me.craft.heading, me.craft.pitch * 0.4, Math.max(260, me.craft.speed));
      g.sync();
    }
    g.prevPos.copy(g.craft.pos);
    g.craft.pos.addScaledVector(g.craft.vel, dt);
    g.craft.pos.y = Math.max(g.craft.pos.y, Math.max(0, this.terrain.heightAt(g.craft.pos.x, g.craft.pos.z)) + 150);
    return g;
  }

  /** 撃墜された敵は、火を噴いて墜ちてから爆発する */
  private fall(dt: number, out: DuelEvent[]) {
    const c = this.enemy.craft;
    this.dying -= dt;
    c.vel.y -= 55 * dt;
    c.pos.addScaledVector(c.vel, dt);
    c.quat.multiply(this.spin.set(0, 0, Math.sin(2.6 * dt), Math.cos(2.6 * dt)));
    c.syncAxes();
    if (this.dying <= 0 || c.pos.y < 2 || this.terrain.heightAt(c.pos.x, c.pos.z) > c.pos.y) {
      this.down = true;
      out.push({ type: 'down', pos: c.pos.clone(), by: this.by });
    }
  }
  private readonly spin = new Quaternion();

  /** 捕捉。相手の後ろからは早く、正面からは遅い。機首をぴたりと向けるほど早い */
  private lockOn(a: Fighter, b: Fighter, dt: number, out: DuelEvent[]) {
    const to = this.v.subVectors(b.craft.pos, a.craft.pos);
    const dist = to.length();
    to.divideScalar(dist || 1);
    const off = a.craft.fwd.angleTo(to), m = a.missile;
    const before = a.lock;
    if (a.side === 'enemy') {
      // 敵は、撃つ番が来たときだけ狙う。まだ機首が向ききらないうちから捕捉が進む
      const seen = b.alive && !b.hidden && a.shocked <= 0 && a.dazed <= 0 && dist < m.range && off < 1.15 && this.pilot.hunting;
      a.lock = clamp(a.lock + (seen ? dt / this.def.lockTime : -dt * 1.6), 0, 1);
      return;
    }
    // 残り火は、後ろの敵を捕捉する。手綱は、捕捉がいらない
    const miss = m.guide === 'rear' ? Math.PI - off : off;
    if (m.guide === 'nose') a.lock = b.alive && !b.hidden && dist < m.range ? 1 : 0;
    else if (b.alive && !b.hidden && dist < m.range && miss < m.cone) {
      const front = m.guide === 'rear' ? 0 : clamp(-to.dot(b.craft.fwd), 0, 1);
      // 正面に捉えているほど早い
      a.lock = Math.min(1, a.lock + dt / ((0.9 + front * 0.5) * (miss < 0.14 ? 0.55 : 1) * m.lock * a.kit.lock));
      if (before < 1 && a.lock >= 1) out.push({ type: 'locked' });
    } else a.lock = Math.max(0, a.lock - dt * 2.4);
  }

  private arm(a: Fighter, b: Fighter, input: ControlInput, dt: number, out: DuelEvent[]) {
    const c = a.craft, g = a.gun, m = a.missile, mine = a.side === 'player';
    // 突進の間と、照準が光線に替わっている間は、機銃は止まる(撃っても外れるだけなので)
    if (a.trigger(input.gun && !(mine && (this.ult.flying || a.sight !== g)), dt)) {
      // 補助: 照準が近ければ、弾道をほんの少し寄せる
      const dir = mine ? this.aimed(this.v) : this.v.copy(c.fwd);
      const damage = g.damage * a.temper;
      for (let i = 0; i < g.pellets; i++) {
        const vel = dir.clone();
        vel.x += (this.rand() - 0.5) * g.spread;
        vel.y += (this.rand() - 0.5) * g.spread;
        vel.z += (this.rand() - 0.5) * g.spread;
        this.shoot(a.side, c.pos.clone().addScaledVector(c.fwd, 9), vel.multiplyScalar(g.speed).add(c.vel), damage);
      }
      if (mine) this.shots += g.pellets;
    }
    if (input.missile) {
      if (a.missiles > 0 && a.missileCd <= 0 && a.lock >= 1 && b.alive) {
        const n = Math.min(m.salvo, a.missiles), rear = m.guide === 'rear';
        a.missiles -= n;
        a.missileCd = 1.6;
        for (let i = 0; i < n; i++) {
          const pos = c.pos.clone().addScaledVector(c.up, -1.6).addScaledVector(c.right, (i - (n - 1) / 2) * 7);
          // 残り火は後ろへ落とし、そこから敵へ向かう
          if (rear) this.launch(a.side, pos.addScaledVector(c.fwd, -10), c.fwd.clone().negate(), 300);
          else this.launch(a.side, pos, c.fwd, c.speed + LAUNCH_KICK);
        }
        out.push({ type: 'missile', side: a.side, small: false });
      } else if (mine && a.missileCd <= 0) out.push({ type: 'deny', what: 'missile' });
    }
    if (input.flare) {
      if (a.flares > 0 && a.flareCd <= 0) {
        a.flares--;
        a.flareCd = 0.9;
        for (let i = 0; i < 5; i++) {
          this.flares.push({
            side: a.side,
            pos: c.pos.clone().addScaledVector(c.fwd, -7),
            vel: c.vel.clone().multiplyScalar(0.55).addScaledVector(c.right, (i - 2) * 16 + (this.rand() - 0.5) * 8).addScaledVector(c.up, -14 - this.rand() * 12),
            life: 2 + this.rand() * 0.6,
            taken: false,
          });
        }
        out.push({ type: 'flare', side: a.side });
      } else if (mine && a.flares <= 0) out.push({ type: 'deny', what: 'flare' });
    }
  }

  /** 弾を1発、空中に出す。flown を -1 にすると、次の1歩は動かさない(撃った瞬間) */
  shoot(side: Side, pos: Vector3, vel: Vector3, damage = this.of(side).gun.damage, flown = -1) {
    const gun = this.of(side).gun;
    this.bullets.push({ side, gun, damage, pos, vel, life: (gun.range * 1.2) / gun.speed, flown });
  }

  launch(side: Side, pos: Vector3, dir: Vector3, speed: number, spec = this.of(side).missile) {
    const m: Missile = { side, spec, pos, dir: dir.clone().normalize(), speed, spin: new Vector3(), age: 0, chase: 'jet', ignored: new Set(), close: false, passed: false, gone: false, marked: false, burnt: 0 };
    this.missiles.push(m);
    return m;
  }

  /** 防空砲: 撃っている間、前から来るミサイルを落とす */
  private flak(me: Fighter, dt: number, out: DuelEvent[]) {
    for (const m of this.missiles) {
      if (m.side !== 'enemy' || m.gone) continue;
      const to = this.w.subVectors(m.pos, me.craft.pos);
      if (to.length() < FLAK.range && to.angleTo(me.craft.fwd) < FLAK.cone) m.burnt += dt;
      if (m.burnt >= FLAK.time) this.shootDown(m, out);
    }
  }

  private moveBullets(step: number, out: DuelEvent[]) {
    let n = 0;
    for (const b of this.bullets) {
      if (b.flown < 0) {
        b.flown = 0;
        this.bullets[n++] = b;
        continue;
      }
      const dt = step * this.of(b.side).pace, target = this.of(other(b.side));
      b.life -= dt;
      let dead = b.life <= 0 || b.pos.y < 0;
      if (!dead && target.alive && !target.immune) {
        // 相手の移動を差し引いた線分で調べるので、速い弾でもすり抜けない
        const move = this.v.copy(b.vel).multiplyScalar(dt).sub(this.w.subVectors(target.craft.pos, target.prevPos));
        const from = this.w.subVectors(b.pos, target.prevPos);
        const at = hullHit(HULLS[target.body], from, move, target.craft.quat, b.gun.size + b.gun.grow * b.flown + HULL_GROW[target.side]);
        if (at >= 0) {
          dead = true;
          if (b.side === 'player') {
            this.hits++;
            // 火花は、弾の道筋のうち機体にいちばん近いところに出す
            out.push({ type: 'hit', pos: from.addScaledVector(move, at).multiplyScalar(0.6).add(target.craft.pos).clone(), by: 'gun' });
            const me = this.player;
            if (b.gun.jam) target.jam = Math.min(JAM.max, target.jam + b.gun.jam);
            // 攻勢タンク: 与えた損害に応じて戻す(弾の数が多い銃だけが得をしないように)
            if (me.kit.abOnHit) me.craft.ab = Math.min(1, me.craft.ab + (me.kit.abOnHit * b.damage) / 2.6);
          }
          this.damage(target, b.damage, this.of(b.side).craft.pos, 'gun', out);
        }
      }
      if (dead) continue;
      b.pos.addScaledVector(b.vel, dt);
      b.flown += b.gun.speed * dt;
      this.bullets[n++] = b;
    }
    this.bullets.length = n;
  }

  private moveFlares(step: number) {
    let n = 0;
    for (const f of this.flares) {
      const dt = step * this.of(f.side).pace;
      f.life -= dt;
      if (f.life <= 0) continue;
      f.vel.multiplyScalar(Math.exp(-1.1 * dt));
      f.vel.y -= 12 * dt;
      f.pos.addScaledVector(f.vel, dt);
      this.flares[n++] = f;
    }
    this.flares.length = n;
  }

  private moveMissiles(step: number, out: DuelEvent[]) {
    // 飛んでいる間に増える子弾は、次の1歩から動かす
    const list = this.missiles.slice();
    this.missiles.length = 0;
    for (const m of list) {
      if (m.gone || !this.moveMissile(m, step * this.of(m.side).pace, out)) continue;
      this.missiles.push(m);
    }
    if (this.outcome === 'win') this.disarm();
  }

  /** 撃った敵が墜ちたら、残ったミサイルは誘導を失う */
  private disarm() {
    for (const m of this.missiles) if (m.side === 'enemy') m.chase = null;
  }

  /** ミサイル1発を進める。消えたら false */
  private moveMissile(m: Missile, dt: number, out: DuelEvent[]): boolean {
    const s = m.spec, me = this.player, target = this.of(other(m.side));
    m.age += dt;
    m.speed = m.age < s.burn ? Math.min(s.top, m.speed + s.accel * dt) : m.speed - s.drag * dt;

    // 追っている機体の近くにフレアが出たら、熱源を見間違える
    if (m.chase === 'jet' && s.decoy > 0) {
      const chance = (this.arrival(m, target.craft) < DECOY.time ? DECOY.near : DECOY.far) * s.decoy;
      const line = this.w.subVectors(target.craft.pos, m.pos);
      for (const f of this.flares) {
        if (f.side === m.side || f.taken || m.ignored.has(f)) continue;
        if (this.v.subVectors(f.pos, m.pos).angleTo(line) > DECOY.view) continue;
        if (this.rand() < chance) {
          f.taken = true;
          m.chase = f;
          out.push({ type: 'decoyed', side: m.side });
          break;
        }
        m.ignored.add(f);
      }
    } else if (m.chase && m.chase !== 'jet' && m.chase.life <= 0) {
      // 燃え尽きたら、まだ視野にいる相手を捕らえ直すことがある
      const seen = target.alive && !target.hidden && this.v.subVectors(target.craft.pos, m.pos).angleTo(m.dir) < 0.35;
      m.chase = seen && m.age < 3.2 ? 'jet' : null;
    }

    const lost = () => {
      this.dodged(m, out);
      return false;
    };
    if (m.close && this.v.subVectors(target.craft.pos, m.pos).dot(m.dir) < 0) this.dodged(m, out);
    let steered = false;
    if (m.chase) {
      const jet = m.chase === 'jet', goal = jet ? target.craft.pos : (m.chase as Flare).pos;
      const to = this.v.subVectors(goal, m.pos), d = to.length();
      if (jet && d < 380) m.close = true;
      if (jet && !target.immune && d < s.fuse) {
        out.push({ type: 'boom', pos: m.pos.clone(), hit: true });
        // 全弾斉射の小型ミサイルは、ULT の損害として数える(とどめの記録、報酬、ゲージのたまり方)
        this.damage(target, s.damage, m.pos, s === this.ult.swarm ? 'ult' : 'missile', out);
        if (s.shake && target.alive && target.side === 'enemy') this.pilot.tire(s.shake);
        return false;
      }
      if (!jet && d < 14) {
        out.push({ type: 'boom', pos: m.pos.clone(), hit: false });
        return lost();
      }
      if (jet && s.split && m.age > 0.3 && this.arrival(m, target.craft) < SPLIT) {
        this.scatter(m, s.split, out);
        return false;
      }
      const reined = jet && s.guide === 'nose' && m.side === 'player' && (d > 420 || to.angleTo(m.dir) > 0.6);
      if (jet && (!target.alive || (!reined && to.angleTo(m.dir) > s.seeker))) m.chase = null;
      const spin = this.w;
      if (reined) {
        // 手綱: 機首の先の線に乗り、その上を飛んでいく。敵のそばまで来たら、自分で食いつく
        const along = Math.max(0, this.aimAt.subVectors(m.pos, me.craft.pos).dot(me.craft.fwd)) + 240;
        this.aimAt.copy(me.craft.pos).addScaledVector(me.craft.fwd, along).sub(m.pos).normalize();
        spin.crossVectors(m.dir, this.aimAt).multiplyScalar(6);
      } else {
        // 比例航法: 目標の見える方向が変わる速さに比例して曲がる。舵は遅れて効く
        // 燃焼中はまだ遅いので、これから出る速さで見積もる(そのまま計算すると曲がりすぎる)
        const speed = m.age < s.burn ? Math.max(m.speed, s.top * 0.85) : m.speed;
        const goalVel = jet ? target.craft.vel : (m.chase as Flare | null)?.vel ?? target.craft.vel;
        spin.copy(goalVel).multiplyScalar(jet ? target.pace / this.of(m.side).pace : 1).addScaledVector(m.dir, -speed);
        spin.crossVectors(to, spin).multiplyScalar(s.gain / Math.max(d * d, 1));
        // 横や後ろへ撃ち出したものは、まず敵のほうへ機首を回す
        const off = m.dir.angleTo(to);
        if (m.side === 'player' && m.age < 1.6 && off > 0.5) spin.addScaledVector(this.aimAt.crossVectors(m.dir, to).normalize(), Math.min(1, off) * s.turn);
        spin.addScaledVector(m.dir, -spin.dot(m.dir));
      }
      if (spin.length() > s.turn) spin.setLength(s.turn);
      if (m.age < 0.18) spin.set(0, 0, 0);
      m.spin.lerp(spin, Math.min(1, dt / (m.age < s.settle ? s.settleLag : s.lag)));
      steered = true;
    }
    if (m.age > s.life || m.speed < 260) return lost();
    if (!steered) m.spin.multiplyScalar(Math.max(0, 1 - dt / s.lag));
    const w = m.spin.length();
    if (w > 1e-5) m.dir.applyAxisAngle(this.w.copy(m.spin).divideScalar(w), w * dt).normalize();
    m.pos.addScaledVector(m.dir, m.speed * dt);
    if (m.pos.y < 0 || this.terrain.heightAt(m.pos.x, m.pos.z) > m.pos.y) {
      out.push({ type: 'boom', pos: m.pos.clone(), hit: false });
      return lost();
    }
    return true;
  }

  /** 自機のすぐ近くまで来たミサイルが、通り過ぎるか消えた */
  private dodged(m: Missile, out: DuelEvent[]) {
    if (m.side !== 'enemy' || !m.close || m.passed || !this.player.alive || this.outcome) return;
    m.passed = true;
    this.ult.gain(GAIN.dodge, this, out);
    out.push({ type: 'dodged' });
  }

  /** 花火: 敵の手前で、円く開くように子弾へ分かれる */
  private scatter(m: Missile, n: number, out: DuelEvent[]) {
    const side = this.aimAt.set(0, 1, 0).cross(m.dir).normalize(), up = new Vector3().crossVectors(m.dir, side), child = shardOf(m.spec);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + this.rand() * 0.5;
      const dir = m.dir.clone().addScaledVector(side, Math.cos(a) * 0.16).addScaledVector(up, Math.sin(a) * 0.16);
      this.launch(m.side, m.pos.clone(), dir, m.speed, child);
    }
    out.push({ type: 'split', pos: m.pos.clone() });
  }

  damage(f: Fighter, amount: number, from: Vector3, by: DownBy, out: DuelEvent[]) {
    // 勝ったあとに残り弾が届いても、結果は変えない
    if (!f.alive || f.immune || f.grace > 0 || (f.side === 'player' && this.outcome === 'win')) return;
    amount *= f.kit.armor;
    if (f.side === 'enemy') {
      this.rested = 0;
      if (by === 'gun' || by === 'missile') amount *= this.player.power * this.player.might[by];
    }
    f.hp = Math.max(0, f.hp - amount);
    // 決着がついた一撃では、ULT はたまらない
    if (f.alive && f.side === 'player') this.ult.gain(amount * GAIN.hurt, this, out);
    else if (f.alive && by !== 'ult' && by !== 'ground') this.ult.gain(amount * GAIN.dealt, this, out);
    if (f.hp <= 0) f.firing = false;
    if (f.side === 'player') {
      this.taken += amount;
      out.push({ type: 'hurt', from: from.clone(), amount });
      if (f.hp <= 0) this.lostPlayer();
    } else if (f.hp <= 0) {
      this.outcome ??= 'win';
      f.lock = 0;
      this.disarm();
      this.by = by;
      this.dying = by === 'ground' ? 0 : 1.5;
      out.push({ type: 'dying', by });
    }
  }

  interpolate(k: number) {
    this.enemy.interpolate(k);
    for (const x of this.ult.bits) x.view.lerpVectors(x.prev, x.pos, k);
  }
}
