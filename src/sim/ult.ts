import { Vector3 } from 'three';
import { RAY_GUN } from '../data/guns';
import { ENEMY_MISSILE, METEOR, STD_MISSILE } from '../data/missiles';
import { DRILL } from '../data/opponents';
import { AIM_LEVELS } from './aim';
import type { MissileSpec, UltKind, UltSpec } from './arms';
import type { DownBy, Duel, DuelEvent, Warded } from './duel';
import type { Foe } from './foe';
import { HULL_GROW, type Fighter } from './fighter';
import { hullHit } from './hull';
import { clamp, damp, lerp, smoothstep } from './noise';

/**
 * ULT ゲージのたまり方(1 で満タン)。
 * idle: 何もしなくても1秒に  chase: 敵の後ろに付いている間1秒に
 * dealt / hurt: 与えた・受けた損害1につき  dodge: 近くまで来たミサイルを外すたびに
 */
export const GAIN = { start: 0.35, idle: 1 / 45, chase: 1 / 32, dealt: 0.0032, hurt: 0.004, dodge: 0.09, opening: 1.5 };
/** 麻痺網の輪が広がる速さ(m/s) */
const WAVE_SPEED = 2600;
/** 麻痺網の輪が、対艦ミサイルに与える損害。ふつうのものは落ち、大型は半分ほど壊れる */
const FRY = 60;
/** 神鳥に当たった敵が、操縦できなくなる秒数 */
const RAM_DAZE = 1.4;
/** 二段の2回目が押せるようになるまでの秒数。続けて押してしまっても、むだにならない */
const AGAIN = 0.6;
const wardable = (by: DownBy): by is Warded => by === 'gun' || by === 'missile' || by === 'ult' || by === 'crash';
/**
 * 結界: gap 秒より間を空けずに続く攻撃は、span 秒まで、まとめて1回と数える。
 * after: 割れたあとに、攻撃が当たらない秒数  keep: 使い残した1回につき、次のゲージに回るぶん
 */
const WARD = { gap: 0.45, span: 2, after: 0.6, keep: 0.15 };
/** 施しの1回で、冷える砲身と、直る母艦の耐久 */
const ALMS = { heat: 0.6, ship: 10 };
/** 血の昂り: 威力の上がり幅に対する、連射と旋回の上がり幅 */
const RAGE = { rapid: 0.5, agile: 0.35 };

/** 閃光砲の光線(世界座標) */
export interface Beam {
  from: Vector3;
  dir: Vector3;
  len: number;
  size: number;
  /** 相手に当たっているか。on は、当たっている敵(自機の光線だけ) */
  hit: boolean;
  on: Foe[];
}
/** 麻痺網の広がる輪 */
export interface Wave {
  center: Vector3;
  r: number;
  max: number;
}
/** 子機 */
export interface Bit {
  pos: Vector3;
  vel: Vector3;
  /** 前のステップの位置と、表示用に補間した位置 */
  prev: Vector3;
  view: Vector3;
  /** 機首の向き */
  dir: Vector3;
  alive: boolean;
  /** 光線を撃っているか。撃つ先は aim */
  fire: boolean;
  aim: Vector3;
  /** 特攻を始めた */
  diving: boolean;
  /** 次に撃てるまで(秒) */
  wait: number;
}

/** 演出から読む、ULT の状態。自機(Ult)とボス(foe-ult.ts)で共通 */
export interface UltState {
  phase: 'charge' | 'active' | null;
  t: number;
  left: number;
  uses: number;
  hit: boolean;
  spec: UltSpec;
  beam: Beam | null;
  wave: Wave | null;
  bits: Bit[];
  readonly remain: number;
  /** ボスの閃光砲が、撃つ前に狙っている向き */
  readonly aim?: Vector3;
}

/** ULT 1種類ぶんの動き。start から left が尽きるまで step が呼ばれ、最後に end が呼ばれる */
interface Power {
  /** 溜めに入ったとき(溜めの無いものは start の直前) */
  charge?(u: Ult, d: Duel): void;
  start?(u: Ult, d: Duel, out: DuelEvent[]): void;
  step?(u: Ult, d: Duel, dt: number, out: DuelEvent[]): void;
  /** 効いている間に、もう一度押された */
  again?(u: Ult, d: Duel, out: DuelEvent[]): void;
  end?(u: Ult, d: Duel): void;
}

const UP = new Vector3(0, 1, 0);
const a = new Vector3();
const b = new Vector3();
const c3 = new Vector3();

/** 自機の ULT。ゲージをため、発動中の効果を進める */
export class Ult implements UltState {
  /** 0..1。1 で使える */
  gauge = GAIN.start;
  /** charge: 溜めている  active: 効いている  null: 使っていない */
  phase: 'charge' | 'active' | null = null;
  /** 今の phase に入ってからの秒数と、効果の残り秒数 */
  t = 0;
  left = 0;
  /** 残りの回数(二段、二度突き、斉射の残り) */
  uses = 0;
  /** この発動で、敵に効果があったか */
  hit = false;
  beam: Beam | null = null;
  wave: Wave | null = null;
  readonly bits: Bit[] = [];
  /** 神鳥の突進中。操縦の代わりに fly() が機体を動かす */
  flying = false;
  /** 全弾斉射で撃つ小型ミサイル */
  readonly swarm: MissileSpec;
  /** 種類ごとの細かな時計 */
  tick = 0;
  /** 二度突き: 舞い上がって敵に追い越させている、残りの秒数 */
  private soar = 0;
  /** 敵から離れていて、次に触れたら一撃になる */
  apart = true;
  /** この発動で、もう当たった敵(麻痺網と、神鳥が途中で貫いたもの) */
  readonly struck = new Set<Foe>();
  /** 魂喰いが、この発動で吸い取った損害 */
  fed = 0;
  /** 結界が受け止めている、ひとまとまりの攻撃の、始まりと最後の時刻 */
  private guard = { from: -9, last: -9 };
  /** 発動中だけ替えた武器の、もとのもの。stop で戻す */
  private kept: Pick<Fighter, 'gun' | 'missile' | 'missiles' | 'maxMissiles' | 'reload'> | null = null;

  constructor(readonly spec: UltSpec, public rate = 1) {
    this.swarm = {
      ...STD_MISSILE, count: 1, damage: spec.power, turn: 2.9, gain: 4.2, lag: 0.13, seeker: 2.6, life: 4.6, burn: 1.3, accel: 520, top: 800, settle: 0.35, settleLag: 0.3, fuse: spec.size, decoy: spec.extra,
      look: { color: spec.color, length: 6, width: 0.8, scale: 0.5 },
    };
  }

  /** 押せば発動するか。二段の2回目も含む */
  get ready() {
    return this.phase ? this.phase === 'active' && this.spec.kind === 'blink' && this.uses > 0 && this.t > AGAIN : this.gauge >= 1;
  }
  /** 途中で終わったときの使い残し 0..1。連戦では、次の相手が出る前に一部をゲージへ戻す */
  spare = 0;
  /** 効果の残り 0..1 */
  get remain() {
    return this.phase === 'active' ? clamp(this.left / this.spec.time, 0, 1) : 0;
  }
  /** この距離なら届くか */
  reaches(dist: number) {
    const { kind, reach, time } = this.spec;
    if (kind === 'laser' || kind === 'barrage') return dist < reach;
    if (kind === 'emp') return dist < reach * 0.92;
    if (kind === 'bird') return dist < reach * time * 0.8;
    if (kind === 'bits') return dist < reach * 1.4;
    if (kind === 'bless' && reach) return dist < reach * 0.95;
    return true;
  }

  gain(x: number, d: Duel, out: DuelEvent[]) {
    if (this.phase || this.gauge >= 1) return;
    this.gauge = Math.min(1, this.gauge + x * this.rate * this.spec.fill * (d.climate?.haste ?? 1) * (d.pilot.mode === 'rest' ? GAIN.opening : 1) * (d.def.target ? DRILL.fast : 1));
    if (this.gauge >= 1) out.push({ type: 'ready' });
  }

  /** 連戦で敵を倒したごほうび。種類や相手によらず、決まった量をためる */
  gift(x: number, out: DuelEvent[]) {
    if (this.gauge >= 1) return;
    this.gauge = Math.min(1, this.gauge + x);
    if (this.gauge >= 1) out.push({ type: 'ready' });
  }

  step(d: Duel, pressed: boolean, dt: number, out: DuelEvent[]) {
    const me = d.player, p = POWERS[this.spec.kind];
    /** 狙える敵がいない。母艦戦では、次の敵が来るまでの間に起きる */
    const none = !d.enemy.alive;
    if (!me.alive || d.outcome || (none && (!d.open || this.flying))) {
      if (this.phase) this.stop(d, out);
      return;
    }
    if (!this.phase) {
      // 敵の後ろに付いて攻めているほど、早くたまる
      a.subVectors(d.enemy.craft.pos, me.craft.pos);
      const dist = a.length();
      a.divideScalar(dist || 1);
      const behind = !none && dist < 1200 && a.dot(me.craft.fwd) > 0.7 && a.dot(d.enemy.craft.fwd) > 0.2;
      this.gain((GAIN.idle + (behind ? GAIN.chase : 0) + (me.craft.boosting ? me.kit.abCharge : 0)) * dt, d, out);
      if (!pressed) return;
      if (this.gauge < 1 || none) {
        out.push({ type: 'deny', what: 'ult' });
        return;
      }
      this.gauge = 0;
      this.phase = 'charge';
      this.t = this.tick = 0;
      this.hit = false;
      this.struck.clear();
      this.fed = 0;
      this.guard = { from: -9, last: -9 };
      p.charge?.(this, d);
      if (this.spec.charge > 0) out.push({ type: 'ult', kind: this.spec.kind, phase: 'charge', hit: false });
      d.pilot.alarm(this.spec.kind);
    } else if (pressed) p.again?.(this, d, out);

    this.t += dt;
    if (this.phase === 'charge' && this.t >= this.spec.charge) {
      this.phase = 'active';
      this.t = 0;
      this.left = this.spec.time;
      this.uses = this.spec.count;
      out.push({ type: 'ult', kind: this.spec.kind, phase: 'start', hit: false });
      p.start?.(this, d, out);
    }
    if (this.phase === 'active') {
      this.left -= dt;
      p.step?.(this, d, dt, out);
      if (this.left <= 0) this.stop(d, out);
    }
  }

  /** 効果を終え、機体と敵を元の状態に戻す */
  stop(d: Duel, out: DuelEvent[]) {
    const me = d.player, active = this.phase === 'active';
    this.spare = active ? this.remain : 1;
    if (active) POWERS[this.spec.kind].end?.(this, d);
    this.phase = null;
    this.t = this.left = this.uses = 0;
    me.hidden = me.immune = me.cold = me.sheltered = this.flying = false;
    me.power = me.rapid = me.agile = me.thrust = me.keen = me.frail = me.craft.drift = 1;
    if (this.kept) {
      const { gun, ...rest } = this.kept;
      if (rest.missile !== me.missile) me.lock = 0;
      Object.assign(me, rest);
      (me.stowed ?? me).gun = gun;
      this.kept = null;
    }
    d.releaseFoes();
    me.sight = me.gun;
    d.aim.over = null;
    this.beam = this.wave = null;
    for (const x of this.bits) x.alive = x.fire = false;
    out.push({ type: 'ult', kind: this.spec.kind, phase: 'end', hit: this.hit });
  }

  /** 照り返しの結界が張られているか */
  get mirror() {
    return this.phase === 'active' && this.spec.kind === 'shield' && this.spec.power > 0 && this.uses > 0;
  }

  /** 自機への攻撃を、結界が受け止めたら true。at は攻撃が来たところ、owner は撃った相手 */
  ward(d: Duel, amount: number, at: Vector3, by: DownBy, owner: Fighter | null, out: DuelEvent[]) {
    if (this.phase !== 'active' || this.spec.kind !== 'shield' || !wardable(by)) return false;
    const { guard: g, t, mirror } = this;
    if (t - g.last > WARD.gap || t - g.from > WARD.span) {
      g.from = t;
      this.uses--;
      this.hit = true;
      out.push({ type: 'ward', pos: at.clone(), by, left: this.uses });
      if (!this.uses) {
        // 割れる。同じ攻撃の続きは、破片が受け止める
        this.left = 0;
        d.player.grace = WARD.after;
      }
    }
    g.last = t;
    if (mirror && owner?.alive) this.reflect(d, amount * this.spec.power, at, by, owner, out);
    return true;
  }
  /** 照り返し: ミサイルは向きを変えて撃った相手へ飛び、ほかの攻撃は、そのまま相手を傷つける */
  private reflect(d: Duel, damage: number, at: Vector3, by: DownBy, owner: Fighter, out: DuelEvent[]) {
    const me = d.player;
    if (by === 'missile') {
      d.launch(me, at.clone(), a.subVectors(owner.craft.pos, at), 640, {
        ...ENEMY_MISSILE, damage, burn: 1.6, accel: 700, top: 980, life: 6, turn: 2.8, gain: 4.4, lag: 0.08, seeker: 3.1, settle: 0.5, decoy: 0,
        look: { color: this.spec.color, length: 16, width: 1.4, scale: 0.85 },
      }, owner);
      out.push({ type: 'missile', side: 'player', small: true });
    } else {
      out.push({ type: 'hit', pos: owner.craft.pos.clone(), by: 'ult', foe: d.foeOf(owner) });
      d.damage(owner, damage, me.craft.pos, 'ult', out);
    }
  }

  /** 敵に与えた損害を受け取る(魂喰い) */
  feed(d: Duel, dealt: number, foe: Foe, out: DuelEvent[]) {
    const me = d.player, { kind, power, size, extra } = this.spec;
    if (kind !== 'leech' || this.phase !== 'active' || !me.alive || dealt <= 0) return;
    this.hit = true;
    this.fed += dealt;
    me.hp = Math.min(me.maxHp, me.hp + dealt * power);
    me.heat = Math.max(0, me.heat - dealt * extra);
    me.craft.ab = Math.min(1, me.craft.ab + dealt * extra);
    if (size > 1) {
      const up = (size - 1) * this.surge;
      me.power = 1 + up;
      me.rapid = 1 + up * RAGE.rapid;
      me.agile = 1 + up * RAGE.agile;
    }
    out.push({ type: 'drain', foe, amount: dealt });
  }
  /** 発動中だけ替わっている武器(超化) */
  get rearmed(): 'gun' | 'missile' | null {
    return this.kept && (this.spec.size === 1 ? 'gun' : 'missile');
  }
  /** 血の昂りの、昂り具合 0..1 */
  get surge() {
    return this.spec.kind === 'leech' && this.spec.reach ? Math.min(1, this.fed / this.spec.reach) : 0;
  }

  /** 発動中だけ、武器を替える(超化)。替える前の弾数と補充の進みは、終わったら戻る */
  rearm(me: Fighter) {
    const { gun, missile, missiles, maxMissiles, reload } = me, { size, count } = this.spec;
    this.kept = { gun, missile, missiles, maxMissiles, reload };
    if (size === 1) {
      me.gun = me.sight = RAY_GUN;
      me.heat = 0;
      me.overheated = false;
    } else {
      me.missile = METEOR;
      me.missiles = me.maxMissiles = count;
      me.reload = me.missileCd = 0;
    }
  }

  /** 貫いたあとの次の一撃。舞い上がって敵を先に行かせ、上から襲い直す(引き返すより画面が回らない) */
  rise() {
    this.soar = 2.6;
  }

  /** 神鳥の突進。敵の行く先へ向かって、曲がりながら突っ込む */
  fly(d: Duel, dt: number) {
    const c = d.player.craft, foe = d.enemy.craft, s = this.spec;
    const to = a.subVectors(foe.pos, c.pos), far = to.length();
    this.tick -= dt;
    this.soar -= dt;
    if (far > 130) this.apart = true;
    if (this.soar > 0 && (far < 190 || to.dot(foe.fwd) < far * 0.45)) {
      to.copy(foe.fwd).setY(0).normalize().multiplyScalar(0.45).setY(0.9).normalize();
    } else {
      this.soar = 0;
      to.addScaledVector(foe.vel, Math.min(0.6, far / s.reach)).normalize();
    }
    const angle = c.fwd.angleTo(to), turn = this.tick > 0 ? 0 : Math.min(angle, s.extra * dt);
    const fwd = b.copy(c.fwd);
    if (angle > 1e-4 && turn > 0) fwd.applyAxisAngle(c3.crossVectors(fwd, to).normalize().lengthSq() > 0.5 ? c3 : UP, turn).normalize();
    // 避けるのは島だけ。船の甲板まで避けると、砲台に届かない
    const ground = Math.max(0, d.terrain.land(c.pos.x, c.pos.z), d.terrain.land(c.pos.x + c.vel.x * 0.35, c.pos.z + c.vel.z * 0.35)) + (d.open ? 22 : 30);
    if (c.pos.y < ground) {
      c.pos.y += (ground - c.pos.y) * damp(6, dt);
      fwd.y = Math.max(fwd.y, 0.12);
      fwd.normalize();
    }
    // 向きが合うまでは遅く飛び、小さく回る
    const want = this.soar > 0 ? 230 : s.reach * lerp(0.5, 1, 1 - smoothstep(0.35, 1.2, angle));
    c.speed += (want - c.speed) * damp(this.soar > 0 ? 7 : 5, dt);
    // 翼を、曲がる側へ傾ける
    const lean = clamp(Math.atan2(to.x * fwd.z - to.z * fwd.x, to.x * fwd.x + to.z * fwd.z) * -1.6, -1, 1);
    c.steerTo(fwd, lean, dt);
  }
}

/** 敵のすぐ後ろへ跳ぶ */
function jump(u: Ult, d: Duel, out: DuelEvent[]) {
  const me = d.player, c = me.craft, foe = d.enemy.craft, from = c.pos.clone();
  const back = a.set(foe.fwd.x, foe.fwd.y * 0.3, foe.fwd.z).normalize();
  const to = b.copy(foe.pos).addScaledVector(back, -u.spec.reach);
  to.y = clamp(to.y + 10, Math.max(0, d.terrain.heightAt(to.x, to.z)) + 80, 3000);
  const dir = c3.copy(foe.pos).addScaledVector(foe.vel, 0.1).sub(to).normalize();
  c.place(to, Math.atan2(dir.x, -dir.z), clamp(Math.asin(clamp(dir.y, -1, 1)), -0.5, 0.5), clamp(foe.speed + 25, 260, 520));
  me.sync();
  me.heat = 0;
  me.overheated = false;
  if (me.missile.guide !== 'rear') me.lock = 1;
  me.grace = 0.6;
  d.enemy.dazed = Math.max(d.enemy.dazed, u.spec.extra);
  for (const x of d.foes) x.fighter.lock = 0;
  d.shakeOff();
  d.aim.release();
  d.jumped = true;
  u.uses--;
  u.hit = true;
  // 跳び終えて、損害も増えない改造なら、敵のひるみが解けたところで終える(何も起きない待ち時間を作らない)
  if (u.uses <= 0 && u.spec.power <= 1) u.left = Math.min(u.left, u.spec.extra);
  out.push({ type: 'blink', side: 'player', foe: d.focus, from, to: c.pos.clone() });
}

const POWERS: Record<UltKind, Power> = {
  // 閃光砲: 機首の先へ光の柱。照準の補助は、機銃と同じように効く
  laser: {
    charge(u, d) {
      d.player.sight = { speed: 1e6, range: u.spec.reach, size: u.spec.size, grow: 0, spread: 0, bend: 1 };
    },
    start(u, d) {
      u.beam = { from: new Vector3(), dir: new Vector3(0, 0, -1), len: u.spec.reach, size: u.spec.size, hit: false, on: [] };
      d.player.agile = u.spec.extra;
      u.tick = 0;
    },
    step(u, d, dt, out) {
      const me = d.player, m = u.beam!;
      d.aimed(m.dir);
      m.from.copy(me.nose.pos).addScaledVector(me.nose.fwd, 9);
      // 島に当たったところで止まる。細かく調べると重いので、ときどき測り直す
      const beat = (u.tick -= dt) <= 0;
      if (beat) {
        u.tick = 0.05;
        m.len = u.spec.reach;
        for (let s = 60; s < u.spec.reach; s += 60) {
          a.copy(m.from).addScaledVector(m.dir, s);
          if (a.y < 0 || d.terrain.heightAt(a.x, a.z) > a.y) {
            m.len = s;
            break;
          }
        }
        // 火花は、直前の1歩で当たっていた敵に出す
        for (const x of m.on) out.push({ type: 'hit', pos: x.fighter.craft.pos.clone(), by: 'ult', foe: x });
      }
      // 光は突き抜けるので、並んだ敵にまとめて当たる
      m.on = d.live.filter(({ fighter: f }) => hullHit(f.hull, a.subVectors(m.from, f.craft.pos), b.copy(m.dir).multiplyScalar(m.len), f.craft.quat, m.size + HULL_GROW.enemy) >= 0);
      m.hit = m.on.length > 0;
      for (const x of m.on) {
        u.hit = true;
        d.damage(x.fighter, u.spec.power * dt, me.craft.pos, 'ult', out);
      }
      // 通り道のミサイルも焼き落とす
      for (const x of d.missiles) {
        if (x.side !== 'enemy') continue;
        const along = a.subVectors(x.pos, m.from).dot(m.dir);
        if (along > 0 && along < m.len && a.addScaledVector(m.dir, -along).length() < m.size + 8) d.shootDown(x, out);
      }
    },
  },

  // 幻影: 姿を消す。敵は、最後に見た動きの続きを追い続ける(Duel が受け持つ)
  stealth: {
    start(u, d) {
      const me = d.player;
      me.hidden = me.immune = true;
      me.power = u.spec.power;
      me.agile = me.thrust = u.spec.extra;
      for (const x of d.foes) x.fighter.lock = 0;
      d.shakeOff();
      u.hit = true;
    },
    end(_u, d) {
      d.player.grace = 0.4;
    },
  },

  // 神鳥: 体当たり。機体は fly() が動かす
  bird: {
    start(u, d) {
      u.flying = u.apart = true;
      u.tick = 0;
      d.player.immune = true;
      d.shakeOff();
    },
    step(u, d, _dt, out) {
      const me = d.player, foe = d.enemy;
      const touch = (f: Fighter) => {
        const move = a.subVectors(me.craft.pos, me.prevPos).sub(b.subVectors(f.craft.pos, f.prevPos));
        return hullHit(f.hull, b.subVectors(me.prevPos, f.prevPos), move, f.craft.quat, u.spec.size) >= 0;
      };
      const ram = (x: Foe) => {
        u.hit = true;
        u.struck.add(x);
        x.fighter.dazed = Math.max(x.fighter.dazed, RAM_DAZE);
        out.push({ type: 'ram', side: 'player', foe: x, pos: x.fighter.craft.pos.clone() });
        d.damage(x.fighter, u.spec.power, me.craft.pos, 'ult', out);
      };
      // 途中にいた敵も、1回ずつ貫く
      if (d.foes.length > 1) for (const x of d.live) if (x !== d.focus && !u.struck.has(x) && touch(x.fighter)) ram(x);
      if (!u.apart || u.uses <= 0 || !touch(foe)) return;
      u.uses--;
      u.apart = false;
      u.tick = 0.12;
      ram(d.focus);
      u.left = u.uses > 0 ? 2.6 + u.spec.time * 0.6 : 0.25;
      if (u.uses > 0) u.rise();
    },
    end(u, d) {
      const c = d.player.craft;
      d.player.grace = 0.8;
      // 外すと、勢いを失って隙ができる
      c.speed = u.hit ? 340 : 150;
      if (!u.hit) c.ab = 0;
      c.vel.copy(c.fwd).multiplyScalar(c.speed);
      c.pos.y = Math.max(c.pos.y, Math.max(0, d.terrain.land(c.pos.x, c.pos.z)) + 25);
    },
  },

  // 麻痺網: 広がる輪が届いた敵をしびれさせる
  emp: {
    start(u, d) {
      u.wave = { center: d.player.craft.pos.clone(), r: 0, max: u.spec.reach };
      u.left = u.spec.reach / WAVE_SPEED + 0.05;
    },
    step(u, d, dt, out) {
      const w = u.wave;
      if (w) {
        w.r += WAVE_SPEED * dt;
        for (const x of d.missiles) if (x.side === 'enemy' && x.pos.distanceTo(w.center) < w.r) d.shootDown(x, out);
        for (const x of d.live) {
          const foe = x.fighter;
          if (u.struck.has(x) || foe.craft.pos.distanceTo(w.center) >= Math.min(w.r, w.max)) continue;
          // 効き目が切れるのは、最初にしびれた敵に合わせる
          if (!u.hit) u.left = u.spec.time;
          u.hit = true;
          u.struck.add(x);
          foe.shocked = u.left;
          foe.lock = 0;
          out.push({ type: 'shock', foe: x });
          if (x.def.role === 'torpedo') d.damage(foe, FRY, d.player.craft.pos, 'ult', out);
        }
        if (w.r >= w.max) u.wave = null;
      }
      if (u.spec.power > 0) for (const x of u.struck) d.damage(x.fighter, u.spec.power * dt, d.player.craft.pos, 'ult', out);
    },
  },

  // 子機: 0 攻撃 敵のまわりを飛んで撃つ / 1 護衛 自機のそばでミサイルを落とす / 2 特攻 次々に体当たり
  bits: {
    start(u, d) {
      const c = d.player.craft;
      u.bits.length = 0;
      for (let i = 0; i < u.spec.count; i++) {
        const side = i % 2 ? 1 : -1, pos = c.pos.clone().addScaledVector(c.right, side * (5 + i)).addScaledVector(c.up, 2);
        u.bits.push({
          pos, prev: pos.clone(), view: pos.clone(), vel: c.vel.clone().addScaledVector(c.right, side * 60).addScaledVector(c.up, 30), dir: c.fwd.clone(),
          alive: true, fire: false, aim: new Vector3(), diving: false, wait: 0.4 + i * 0.07,
        });
      }
    },
    step(u, d, dt, out) {
      const me = d.player, foe = d.enemy, n = u.bits.length, here = foe.alive, mode = u.spec.extra;
      u.tick -= dt;
      u.bits.forEach((x, i) => {
        if (!x.alive) return;
        x.prev.copy(x.pos);
        x.wait -= dt;
        x.fire = false;
        const side = i % 2 ? 1 : -1, home = here && (mode === 0 || x.diving) ? foe.craft : me.craft, pace = home === foe.craft ? foe.pace : 1;
        const goal = a.copy(home.pos);
        if (mode === 0) {
          // 互い違いの向きと高さで、敵のまわりを回る
          const w = u.t * 1.7 * side + (i / n) * Math.PI * 2, r = 62 + 16 * Math.sin(u.t * 1.1 + i);
          goal.x += Math.cos(w) * r;
          goal.z += Math.sin(w) * r;
          goal.y += Math.sin(u.t * 1.4 + i * 1.9) * 34;
        } else if (!x.diving) {
          const row = Math.floor(i / 2);
          goal.addScaledVector(home.right, side * (12 + row * 4)).addScaledVector(home.up, 3 - row * 3.4 + Math.sin(u.t * 2 + i)).addScaledVector(home.fwd, 4 - row * 3);
        }
        // 相手と一緒に動きながら、行き先へ寄る
        const want = b.subVectors(goal, x.pos), gap = want.length();
        want.multiplyScalar(Math.min(x.diving ? 9 : 5, (x.diving ? 720 : 620) / (gap || 1))).addScaledVector(home.vel, pace);
        x.vel.lerp(want, damp(x.diving ? 14 : 8, dt));
        x.pos.addScaledVector(x.vel, dt);
        x.pos.y = Math.max(x.pos.y, Math.max(0, x.diving ? d.terrain.land(x.pos.x, x.pos.z) : d.terrain.heightAt(x.pos.x, x.pos.z)) + 6);

        const toFoe = c3.subVectors(foe.craft.pos, x.pos), dist = toFoe.length();
        if (mode === 2) {
          // 間を置いて、1機ずつ飛び込む
          if (!x.diving && here && x.wait <= 0 && u.tick <= 0) {
            x.diving = true;
            u.tick = (u.spec.time * 0.55) / n;
          }
          x.dir.copy(x.vel).normalize();
          if (x.diving && here && dist < 14) {
            x.alive = false;
            u.hit = true;
            out.push({ type: 'boom', pos: x.pos.clone(), hit: true });
            d.damage(foe, u.spec.power, x.pos, 'ult', out);
          }
          return;
        }
        // 護衛: 近づくミサイルを優先して落とす
        const threat = mode === 1 && x.wait <= 0 ? d.missiles.find((m) => m.side === 'enemy' && !m.gone && !m.marked && m.chase === 'jet' && m.pos.distanceTo(me.craft.pos) < 620) : undefined;
        if (threat) {
          threat.marked = true;
          x.wait = 0.9;
          x.aim.copy(threat.pos);
          x.fire = true;
          x.dir.subVectors(threat.pos, x.pos).normalize();
          d.shootDown(threat, out);
          return;
        }
        x.dir.lerp(toFoe.divideScalar(dist || 1), damp(12, dt)).normalize();
        const near = here && (mode === 0 ? dist < 190 : dist < 900 && toFoe.dot(me.nose.fwd) > 0.86);
        // 半分の時間だけ、互い違いに撃つ
        if (near && x.wait <= 0 && (u.t * 1.25 + i / n) % 1 < 0.5) {
          x.fire = true;
          x.aim.copy(foe.craft.pos);
          u.hit = true;
          d.damage(foe, u.spec.power * 2 * dt, x.pos, 'ult', out);
        }
      });
      // 当たっている火花は、まとめて間引いて出す
      if (mode !== 2 && u.tick <= 0) {
        u.tick = 0.09;
        if (u.bits.some((x) => x.alive && x.fire)) out.push({ type: 'hit', pos: foe.craft.pos.clone(), by: 'ult', foe: d.focus });
      }
      if (n && u.bits.every((x) => !x.alive)) u.left = 0;
    },
  },

  // 燕返し: 敵の背後へ跳ぶ
  blink: {
    start(u, d, out) {
      d.player.power = u.spec.power;
      jump(u, d, out);
    },
    again(u, d, out) {
      if (u.ready && d.enemy.alive) jump(u, d, out);
    },
  },

  // 全弾斉射: 外へ開くように撃ち、弧を描いて集まる
  barrage: {
    step(u, d, _dt, out) {
      const c = d.player.nose, n = u.spec.count;
      // 届く敵が何機もいれば、狙っている敵から順に振り分ける
      const prey = d.foes.length > 1 ? d.live.filter((x) => x !== d.focus && !x.fighter.hidden && !x.fighter.sealed && x.fighter.craft.pos.distanceTo(c.pos) < u.spec.reach) : [];
      while (u.uses > 0 && u.t >= ((n - u.uses) / n) * u.spec.time) {
        const i = n - u.uses--, side = i % 2 ? 1 : -1, w = i * 2.4;
        a.copy(c.fwd).addScaledVector(c.right, side * (0.45 + 0.3 * Math.sin(w))).addScaledVector(c.up, 0.35 * Math.cos(w * 1.7) + 0.15);
        d.launch('player', c.pos.clone().addScaledVector(c.right, side * 2.6).addScaledVector(c.up, -0.6), a, c.speed + 40, u.swarm, (prey.length && i % (prey.length + 1) ? prey[(i % (prey.length + 1)) - 1] : d.focus).fighter);
        out.push({ type: 'missile', side: 'player', small: true });
      }
    },
  },

  // 狂い咲き: 過熱しない連射。終わると過熱する
  frenzy: {
    start(u, d) {
      const me = d.player;
      me.cold = true;
      me.heat = 0;
      me.overheated = false;
      me.rapid = u.spec.size;
      me.power = u.spec.power;
      me.agile = u.spec.extra;
      // 補助を切っている人には、付けない
      if (d.aim.base.level > 0) d.aim.over = AIM_LEVELS[AIM_LEVELS.length - 1];
      u.hit = true;
    },
    end(_u, d) {
      (d.player.stowed ?? d.player).heat = 1;
    },
  },

  // 刻止め: 敵と、敵の撃ったものが遅くなる。自機も進む速さは落ちるが、向き・射撃・捕捉の速さは変わらない
  // (敵だけを遅くすると、あっという間に追い越してしまう)
  chrono: {
    step(u, d) {
      const k = clamp(Math.min(u.t / 0.25, u.left / 0.35), 0, 1);
      d.slowFoes(1 - (1 - u.spec.extra) * k);
      d.player.craft.drift = 1 - (1 - u.spec.extra) * 0.8 * k;
      u.hit = true;
    },
  },

  // 結界: 攻撃を受け止める(ward)。残りの回数は uses
  shield: {
    start(u, d) {
      d.player.sheltered = u.spec.extra > 0;
    },
    end(u) {
      u.gauge = u.uses * WARD.keep;
      u.spare = 0;
    },
  },

  // 祝福: 鐘の間隔で治る。呪いは、発動中に届く範囲へ入った敵すべてにかかり、終わるまで解けない
  bless: {
    start(u) {
      u.hit = !u.spec.reach;
    },
    step(u, d, _dt, out) {
      const me = d.player, { power, count, time, size, reach, extra } = u.spec;
      while (u.uses > 0 && u.t >= ((count - u.uses) / count) * time) {
        const n = count - u.uses-- + 1, gift = size > 0 && n % size === 0, before = me.hp;
        me.hp = Math.min(me.maxHp, me.hp + power);
        if (gift) {
          me.missiles = Math.min(me.maxMissiles, me.missiles + 1);
          me.flares = Math.min(me.kit.flares, me.flares + 1);
          me.heat = Math.max(0, me.heat - ALMS.heat);
          if (d.ship) d.ship.hp = Math.min(d.ship.maxHp, d.ship.hp + ALMS.ship);
        }
        out.push({ type: 'bell', healed: me.hp - before, gift });
      }
      if (!reach) return;
      for (const x of d.live) {
        const f = x.fighter;
        if (f.weak < 1 || f.craft.pos.distanceTo(me.craft.pos) > reach) continue;
        f.weak = extra;
        u.hit = true;
        out.push({ type: 'curse', foe: x });
      }
    },
  },

  // 魂喰い: 与えた損害は、そのつど Duel から feed に届く
  leech: {},

  // 超化: 力を少しずつ全部上げる。改造では、機銃かミサイルも替える
  over: {
    start(u, d) {
      const me = d.player, { power, extra, size } = u.spec;
      me.power = me.rapid = me.thrust = me.keen = power;
      me.frail = 1 / power;
      me.agile = extra;
      if (size) u.rearm(me);
      u.hit = true;
    },
  },
};
