import { Quaternion, Vector3 } from 'three';
import type { OpponentDef } from '../data/opponents';
import { BASE_SPEC, type FlightSpec } from '../data/parts';
import { AimAssist } from './aim';
import { Aircraft, type ControlInput } from './aircraft';
import { BULLET_REACH, BULLET_SPEED, Fighter, flightTime, LAUNCH_KICK, LOCK_CONE, LOCK_RANGE, leadPoint, MISSILE, reachTime, type Side } from './fighter';
import { HULL, hullHit, hullTouch } from './hull';
import { clamp, rng } from './noise';
import { Pilot, type Incoming } from './pilot';
import type { Pointer } from './pointer';
import type { Terrain } from './terrain';

export interface Bullet {
  side: Side;
  pos: Vector3;
  vel: Vector3;
  life: number;
  /** 飛んだ距離(m)。撃った直後の1歩は、ほかと時刻をそろえるため動かさない(負の値で表す) */
  flown: number;
}

export interface Missile {
  side: Side;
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
}

export interface Flare {
  side: Side;
  pos: Vector3;
  vel: Vector3;
  life: number;
}

export type DuelEvent =
  | { type: 'spawn' }
  | { type: 'hit'; pos: Vector3 }
  | { type: 'hurt'; from: Vector3; amount: number }
  | { type: 'missile'; side: Side }
  | { type: 'flare'; side: Side }
  | { type: 'decoyed'; side: Side }
  | { type: 'boom'; pos: Vector3; hit: boolean }
  | { type: 'locked' }
  | { type: 'opening' }
  | { type: 'dying'; by: 'gun' | 'missile' | 'ground' | 'crash' }
  | { type: 'down'; pos: Vector3; by: 'gun' | 'missile' | 'ground' | 'crash' };

/** フレアが効く間合い(届くまでの秒数)と、1つごとに騙される確率。早く出しすぎると見破られやすい */
const DECOY = { time: 1.6, near: 0.6, far: 0.1, view: 0.4 };
export const GUN_DAMAGE = { player: 2.6, enemy: 2.8 };
/** 出会う距離(m)。捕捉の射程より遠くし、操縦を渡されてから最初の攻防まで数秒の余裕を作る */
const MEET = 5000;
/** 敵が離脱するときの、アフターバーナーの強さの倍率 */
const DASH = 1.6;
/**
 * 弾の当たり判定の太さ(半径 m)と、遠くへ飛ぶほど太くなる割合。
 * 自機の弾は、かすめても当たるように太くしてある。敵の弾は見た目どおりに細い
 */
export const BULLET_SIZE = { player: { base: 2.5, spread: 0.004 }, enemy: { base: 0.6, spread: 0 } };
/** 機体の形から当たり判定を広げる幅(m)。敵は当てやすく、自機は見た目のとおりにする */
const HULL_GROW = { player: 0, enemy: 1.5 };
export const PLAYER_HP = 100;
export const PLAYER_MISSILES = 4;
export const PLAYER_FLARES = 2;
/** ミサイル1発が補充されるまでの秒数 */
export const RELOAD = 24;

const other = (s: Side): Side => (s === 'player' ? 'enemy' : 'player');

/** 1対1の空中戦。描画と音は知らず、起きたことを events で返す */
export class Duel {
  readonly player: Fighter;
  readonly enemy: Fighter;
  readonly pilot: Pilot;
  readonly aim: AimAssist;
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
  by: 'gun' | 'missile' | 'ground' | 'crash' = 'gun';
  private readonly rand: () => number;
  private readonly v = new Vector3();
  private readonly w = new Vector3();
  private readonly aimAt = new Vector3();
  private readonly foeThrust: number;
  private bump = 0;
  private wasResting = false;

  constructor(readonly def: OpponentDef, playerCraft: Aircraft, private readonly terrain: Terrain, aimAssist: number, seed = Math.floor(Math.random() * 1e9)) {
    this.rand = rng(seed);
    this.aim = new AimAssist(aimAssist);
    this.player = new Fighter('player', playerCraft, PLAYER_HP, PLAYER_MISSILES, PLAYER_FLARES);
    const spec: FlightSpec = { ...BASE_SPEC };
    spec.thrust *= def.power;
    spec.abThrust *= def.power;
    spec.pitchRate *= def.agility;
    spec.rollRate *= 0.85 + def.agility * 0.15;
    this.foeThrust = spec.abThrust;
    this.enemy = new Fighter('enemy', new Aircraft(spec), def.hp, def.missiles, def.flares);
    this.pilot = new Pilot(def, this.rand, (seed % 97) + 3);
  }

  /** 自機の前方、少し横にずれた空に敵を置く */
  spawn(out: DuelEvent[]) {
    const p = this.player.craft;
    const a = p.heading + (this.rand() < 0.5 ? -1 : 1) * (0.2 + this.rand() * 0.2);
    this.v.set(p.pos.x + Math.sin(a) * MEET, 0, p.pos.z - Math.cos(a) * MEET);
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
    const to = this.w.subVectors(m.pos, c.pos), dist = to.length();
    to.divideScalar(dist || 1);
    return reachTime(dist, m.speed, m.age < MISSILE.burn ? MISSILE.top[m.side] : m.speed, -m.dir.dot(to), -c.vel.dot(to));
  }

  /** いまミサイルを撃った場合の間合い。遠いと追い切れず、近いと曲がり切れない */
  get zone(): 'ok' | 'near' | 'far' {
    const t = flightTime(this.player, this.enemy.craft);
    return t < 0.8 ? 'near' : t > 2.8 ? 'far' : 'ok';
  }

  /** ミサイルの補充の進み 0..1 */
  get reloading() {
    return this.player.missiles < PLAYER_MISSILES ? this.player.reload / RELOAD : 0;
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
    const size = HULL[0].r + HULL_GROW.enemy + BULLET_SIZE.player.base + BULLET_SIZE.player.spread * dist;
    return Math.atan(size / Math.max(dist, 1)) + this.aim.kind.bend;
  }

  of(side: Side) {
    return side === 'player' ? this.player : this.enemy;
  }

  /** 自機の操縦に加える照準の補助。働かないときは null */
  assist(input: ControlInput, dt: number, at: Pointer | null = null) {
    return this.active && !this.outcome ? this.aim.update(this.player, this.enemy, input, dt, at) : this.aim.release();
  }

  /** 自機の操縦が済んだあとに呼ぶ。playerPrev は自機の直前の位置 */
  step(input: ControlInput, playerPrev: Vector3, dt: number, out: DuelEvent[]) {
    if (!this.active) return;
    const me = this.player, foe = this.enemy;
    me.prevPos.copy(playerPrev);
    if (!this.down && this.dying < 0 && me.alive) this.time += dt;

    // --- 敵の操縦 ---
    if (!this.down) {
      foe.prevPos.copy(foe.craft.pos);
      foe.prevQuat.copy(foe.craft.quat);
      if (this.dying < 0) this.flyEnemy(dt, out);
      else this.fall(dt, out);
      foe.sense(dt);
    }

    // --- 自機の武器 ---
    if (me.alive) {
      this.lockOn(me, foe, dt, out);
      this.arm(me, foe, input, dt, out);
      this.restock(me, PLAYER_MISSILES, RELOAD, dt);
    } else me.firing = false;

    this.moveBullets(dt, out);
    this.moveFlares(dt);
    this.moveMissiles(dt, out);

    // 空中接触
    this.bump -= dt;
    if (foe.alive && me.alive && this.bump <= 0 && hullTouch(foe.craft, me.craft)) {
      this.bump = 1.5;
      out.push({ type: 'boom', pos: this.v.lerpVectors(foe.craft.pos, me.craft.pos, 0.5).clone(), hit: true });
      this.damage(me, 45, foe.craft.pos, 'crash', out);
      this.damage(foe, 45, me.craft.pos, 'crash', out);
    }
  }

  private restock(f: Fighter, max: number, secs: number, dt: number) {
    if (f.missiles >= max) return;
    f.reload += dt;
    if (f.reload < secs) return;
    f.reload = 0;
    f.missiles++;
  }

  private flyEnemy(dt: number, out: DuelEvent[]) {
    const foe = this.enemy, c = foe.craft;
    // 離脱のあいだは加速を強め、追われていても仕切り直せるだけの間合いを作る
    const dash = this.pilot.mode === 'breakaway';
    c.spec.abThrust = this.foeThrust * (dash ? DASH : 1);
    if (dash) c.ab = Math.max(c.ab, 0.4);
    const input = this.pilot.think(foe, this.player, this.incoming('enemy'), this.terrain, dt);
    const near = this.terrain.heightAt(c.pos.x + c.vel.x * 0.3, c.pos.z + c.vel.z * 0.3);
    c.step(input, dt, Math.max(near, this.terrain.heightAt(c.pos.x + c.vel.x * 0.8, c.pos.z + c.vel.z * 0.8)));
    if (this.player.alive) this.lockOn(foe, this.player, dt, out);
    this.arm(foe, this.player, input, dt, out);
    this.restock(foe, this.def.missiles, this.def.reload, dt);

    const resting = this.pilot.mode === 'rest';
    if (resting && !this.wasResting) out.push({ type: 'opening' });
    this.wasResting = resting;

    if (c.pos.y < 3 || this.terrain.heightAt(c.pos.x, c.pos.z) > c.pos.y - 1.5) this.damage(foe, 999, c.pos, 'ground', out);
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
    const off = a.craft.fwd.angleTo(to);
    const before = a.lock;
    if (a.side === 'enemy') {
      // 敵は、撃つ番が来たときだけ狙う。まだ機首が向ききらないうちから捕捉が進む
      const seen = b.alive && dist < LOCK_RANGE && off < 1.15 && this.pilot.hunting;
      a.lock = clamp(a.lock + (seen ? dt / this.def.lockTime : -dt * 1.6), 0, 1);
      return;
    }
    if (b.alive && dist < LOCK_RANGE && off < LOCK_CONE) {
      const front = clamp(-to.dot(b.craft.fwd), 0, 1);
      // 正面に捉えているほど早い
      a.lock = Math.min(1, a.lock + dt / ((0.9 + front * 0.5) * (off < 0.14 ? 0.55 : 1)));
      if (before < 1 && a.lock >= 1) out.push({ type: 'locked' });
    } else a.lock = Math.max(0, a.lock - dt * 2.4);
  }

  private arm(a: Fighter, b: Fighter, input: ControlInput, dt: number, out: DuelEvent[]) {
    const c = a.craft;
    if (a.trigger(input.gun, dt)) {
      const dir = this.v.copy(c.fwd);
      if (a.side === 'player') {
        this.shots++;
        // 補助: 照準が近ければ、弾道をほんの少し寄せる
        const bend = this.aim.kind.bend;
        if (bend && b.alive) {
          const dist = leadPoint(a, b, this.aimAt).sub(c.pos).length();
          const err = this.aimAt.divideScalar(dist || 1).angleTo(dir);
          if (err > 1e-4 && err < this.tolerance(dist)) dir.lerp(this.aimAt, Math.min(1, bend / err)).normalize();
        }
      }
      const s = 0.0035;
      dir.x += (this.rand() - 0.5) * s;
      dir.y += (this.rand() - 0.5) * s;
      dir.z += (this.rand() - 0.5) * s;
      this.bullets.push({ side: a.side, pos: c.pos.clone().addScaledVector(c.fwd, 9), vel: c.vel.clone().addScaledVector(dir, BULLET_SPEED[a.side]), life: BULLET_REACH / BULLET_SPEED[a.side], flown: -1 });
    }
    if (input.missile && a.missiles > 0 && a.missileCd <= 0 && a.lock >= 1 && b.alive) {
      a.missiles--;
      a.missileCd = 1.6;
      this.launch(a.side, c.pos.clone().addScaledVector(c.up, -1.6), c.fwd, c.speed + LAUNCH_KICK);
      out.push({ type: 'missile', side: a.side });
    }
    if (input.flare && a.flares > 0 && a.flareCd <= 0) {
      a.flares--;
      a.flareCd = 0.9;
      for (let i = 0; i < 5; i++) {
        this.flares.push({
          side: a.side,
          pos: c.pos.clone().addScaledVector(c.fwd, -7),
          vel: c.vel.clone().multiplyScalar(0.55).addScaledVector(c.right, (i - 2) * 16 + (this.rand() - 0.5) * 8).addScaledVector(c.up, -14 - this.rand() * 12),
          life: 2 + this.rand() * 0.6,
        });
      }
      out.push({ type: 'flare', side: a.side });
    }
  }

  launch(side: Side, pos: Vector3, dir: Vector3, speed: number) {
    const m: Missile = { side, pos, dir: dir.clone().normalize(), speed, spin: new Vector3(), age: 0, chase: 'jet', ignored: new Set() };
    this.missiles.push(m);
    return m;
  }

  private moveBullets(dt: number, out: DuelEvent[]) {
    let n = 0;
    for (const b of this.bullets) {
      if (b.flown < 0) {
        b.flown = 0;
        this.bullets[n++] = b;
        continue;
      }
      b.life -= dt;
      const target = this.of(other(b.side));
      let dead = b.life <= 0 || b.pos.y < 0;
      if (!dead && target.alive) {
        // 相手の移動を差し引いた線分で調べるので、速い弾でもすり抜けない
        const size = BULLET_SIZE[b.side];
        const move = this.v.copy(b.vel).multiplyScalar(dt).sub(this.w.subVectors(target.craft.pos, target.prevPos));
        const from = this.w.subVectors(b.pos, target.prevPos);
        const at = hullHit(from, move, target.craft.quat, size.base + size.spread * b.flown + HULL_GROW[target.side]);
        if (at >= 0) {
          dead = true;
          if (b.side === 'player') {
            this.hits++;
            // 火花は、弾の道筋のうち機体にいちばん近いところに出す
            out.push({ type: 'hit', pos: from.addScaledVector(move, at).multiplyScalar(0.6).add(target.craft.pos).clone() });
          }
          this.damage(target, GUN_DAMAGE[b.side], this.of(b.side).craft.pos, 'gun', out);
        }
      }
      if (dead) continue;
      b.pos.addScaledVector(b.vel, dt);
      b.flown += BULLET_SPEED[b.side] * dt;
      this.bullets[n++] = b;
    }
    this.bullets.length = n;
  }

  private moveFlares(dt: number) {
    let n = 0;
    for (const f of this.flares) {
      f.life -= dt;
      if (f.life <= 0) continue;
      f.vel.multiplyScalar(Math.exp(-1.1 * dt));
      f.vel.y -= 12 * dt;
      f.pos.addScaledVector(f.vel, dt);
      this.flares[n++] = f;
    }
    this.flares.length = n;
  }

  private moveMissiles(dt: number, out: DuelEvent[]) {
    let n = 0;
    for (const m of this.missiles) {
      m.age += dt;
      m.speed = m.age < MISSILE.burn ? Math.min(MISSILE.top[m.side], m.speed + MISSILE.accel * dt) : m.speed - MISSILE.drag * dt;
      const target = this.of(other(m.side));

      // 追っている機体の近くにフレアが出たら、熱源を見間違える
      if (m.chase === 'jet') {
        const chance = this.arrival(m, target.craft) < DECOY.time ? DECOY.near : DECOY.far;
        const line = this.w.subVectors(target.craft.pos, m.pos);
        for (const f of this.flares) {
          if (f.side === m.side || m.ignored.has(f)) continue;
          if (this.v.subVectors(f.pos, m.pos).angleTo(line) > DECOY.view) continue;
          if (this.rand() < chance) {
            m.chase = f;
            out.push({ type: 'decoyed', side: m.side });
            break;
          }
          m.ignored.add(f);
        }
      } else if (m.chase && m.chase.life <= 0) {
        // 燃え尽きたら、まだ視野にいる相手を捕らえ直すことがある
        const seen = target.alive && this.v.subVectors(target.craft.pos, m.pos).angleTo(m.dir) < 0.35;
        m.chase = seen && m.age < 3.2 ? 'jet' : null;
      }

      const goal = m.chase === 'jet' ? target.craft.pos : m.chase ? m.chase.pos : null;
      let gone = m.age > MISSILE.life || m.speed < 260;
      if (goal) {
        const to = this.v.subVectors(goal, m.pos);
        const d = to.length();
        const goalVel = m.chase === 'jet' ? target.craft.vel : (m.chase as Flare).vel;
        if (m.chase === 'jet' && (!target.alive || to.angleTo(m.dir) > MISSILE.seeker)) m.chase = null;
        // 比例航法: 目標の見える方向が変わる速さに比例して曲がる。舵は遅れて効く
        // 燃焼中はまだ遅いので、これから出る速さで見積もる(そのまま計算すると曲がりすぎる)
        const speed = m.age < MISSILE.burn ? Math.max(m.speed, MISSILE.top[m.side] * 0.85) : m.speed;
        const spin = this.w.copy(goalVel).addScaledVector(m.dir, -speed);
        spin.crossVectors(to, spin).multiplyScalar(MISSILE.gain[m.side] / Math.max(d * d, 1));
        spin.addScaledVector(m.dir, -spin.dot(m.dir));
        if (spin.length() > MISSILE.turn[m.side]) spin.setLength(MISSILE.turn[m.side]);
        if (m.age < 0.18) spin.set(0, 0, 0);
        m.spin.lerp(spin, Math.min(1, dt / (m.age < MISSILE.settle ? MISSILE.settleLag : MISSILE.lag[m.side])));
        if (m.chase === 'jet' && d < MISSILE.fuse) {
          gone = true;
          out.push({ type: 'boom', pos: m.pos.clone(), hit: true });
          this.damage(target, MISSILE.damage[m.side], m.pos, 'missile', out);
        } else if (m.chase && m.chase !== 'jet' && d < 14) {
          gone = true;
          out.push({ type: 'boom', pos: m.pos.clone(), hit: false });
        }
      }
      if (!gone) {
        if (!goal) m.spin.multiplyScalar(Math.max(0, 1 - dt / MISSILE.lag[m.side]));
        const w = m.spin.length();
        if (w > 1e-5) m.dir.applyAxisAngle(this.w.copy(m.spin).divideScalar(w), w * dt).normalize();
        m.pos.addScaledVector(m.dir, m.speed * dt);
        if (m.pos.y < 0 || this.terrain.heightAt(m.pos.x, m.pos.z) > m.pos.y) {
          gone = true;
          out.push({ type: 'boom', pos: m.pos.clone(), hit: false });
        }
      }
      if (!gone) this.missiles[n++] = m;
    }
    this.missiles.length = n;
  }

  private damage(f: Fighter, amount: number, from: Vector3, by: Duel['by'], out: DuelEvent[]) {
    // 勝ったあとに残り弾が届いても、結果は変えない
    if (!f.alive || (f.side === 'player' && this.outcome === 'win')) return;
    f.hp = Math.max(0, f.hp - amount);
    if (f.hp <= 0) f.firing = false;
    if (f.side === 'player') {
      this.taken += amount;
      out.push({ type: 'hurt', from: from.clone(), amount });
      if (f.hp <= 0) this.lostPlayer();
    } else if (f.hp <= 0) {
      this.outcome ??= 'win';
      f.lock = 0;
      // 撃った機体が墜ちたら、残ったミサイルは誘導を失う
      for (const m of this.missiles) if (m.side === 'enemy') m.chase = null;
      this.by = by;
      this.dying = by === 'ground' ? 0 : 1.5;
      out.push({ type: 'dying', by });
    }
  }

  interpolate(k: number) {
    this.enemy.interpolate(k);
  }
}
