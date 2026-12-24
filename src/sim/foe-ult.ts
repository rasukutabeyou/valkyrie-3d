import { Vector3 } from 'three';
import { ENEMY_MISSILE } from '../data/missiles';
import type { FoeUltSpec, MissileSpec, UltKind } from './arms';
import type { Duel, DuelEvent } from './duel';
import type { Foe } from './foe';
import { HULL_GROW } from './fighter';
import { hullHit } from './hull';
import { clamp, damp } from './noise';
import type { Beam, UltState } from './ult';

/** 現れてから、最初に使うまで(秒)。向かい合って近づいてくるところで、まず見せる */
const FIRST = 2.4;
/** 耐久がこの割合を切ると、すぐに1回使い、そのあとも次までが早くなる */
const RAGE = { hp: 0.45, rate: 1.5 };
/** 間合いが合わないまま、これだけ過ぎたら、合わなくても使う(秒) */
const PATIENCE = 3;
/** 間合いを合わせに、まっすぐ狙い続ける長さ(秒)。合わなければ、いったん普段の動きに戻る。追い続けると、同じ輪を回り合うだけになる */
const PRESS = 5;
/** 閃光砲: 狙いが止まってから撃つまで(秒)と、機首からずれてよい角度(rad) */
const FREEZE = 0.25, NOSE = 0.45;

const a = new Vector3();
const b = new Vector3();
const c3 = new Vector3();
const UP = new Vector3(0, 1, 0);

/**
 * ボスの ULT。流れは「予告 → 効果 → 隙」で、自機の ULT(ult.ts)とは違い、避けられることを前提にしている。
 * 予告の間と照射の間に、しびれさせるか、ひるませると止められる
 */
export class FoeUlt implements UltState {
  phase: 'charge' | 'active' | null = null;
  t = 0;
  left = 0;
  uses = 0;
  hit = false;
  beam: Beam | null = null;
  readonly wave = null;
  readonly bits = [];
  /** 突進中。操縦の代わりに fly() が機体を動かす */
  flying = false;
  spec: FoeUltSpec;
  /** 全弾斉射で撃つ小型ミサイル */
  swarm: MissileSpec | null = null;
  private wait = FIRST;
  private late = 0;
  private turn = 0;
  private tick = 0;
  private burn = 0;
  private angry = false;
  /** 閃光砲の狙い。撃つ少し前に止まるので、横へ動いていれば外れる */
  readonly aim = new Vector3();

  /** foe は、この ULT を使う敵 */
  constructor(readonly specs: FoeUltSpec[], readonly foe: Foe) {
    this.spec = specs[0];
    const s = specs.find((x) => x.kind === 'barrage');
    // 1発ずつは曲がりにくいので、急旋回でまとめて外せる
    if (s) this.swarm = { ...ENEMY_MISSILE, count: 1, damage: s.power, turn: 1.5, gain: 3.5, lag: 0.33, seeker: 2.2, life: 4.6, burn: 1.2, accel: 430, top: 760, settle: 0.6, settleLag: 0.2, fuse: s.size, decoy: s.extra, look: { color: s.color, length: 7, width: 0.9, scale: 0.6 } };
  }

  get remain() {
    return this.phase === 'active' ? clamp(this.left / this.spec.time, 0, 1) : 0;
  }
  /** 予告の進み 0..1。予告中でなければ 0 */
  get omen() {
    return this.phase === 'charge' ? clamp(this.t / this.spec.charge, 0, 1) : 0;
  }
  /** ほかの武器を使わず、大技に集中しているか */
  get busy() {
    return this.phase !== null && this.spec.kind !== 'stealth' && this.spec.kind !== 'blink';
  }
  /** 舵の効きの倍率。照射中は、太い光を振り回せない */
  get heavy() {
    return this.phase === 'active' && this.spec.kind === 'laser' ? 0.3 : 1;
  }

  /** 突進が届くまでの見込み(秒) */
  eta(d: Duel) {
    const c = this.foe.fighter.craft, me = d.player.craft, to = a.subVectors(me.pos, c.pos), far = to.length();
    return far / Math.max(120, c.vel.dot(to) / far - me.vel.dot(to) / far);
  }

  /** 避けるときに曲がる向き(+1 = 右、-1 = 左)。後ろや横にいる敵へは、そちらへ曲がると早く外れる */
  dodge(d: Duel): 1 | -1 {
    const c = d.player.craft, to = a.subVectors(this.foe.fighter.craft.pos, c.pos).normalize(), h = c.heading;
    const side = to.x * Math.cos(h) + to.z * Math.sin(h) >= 0 ? 1 : -1;
    return to.dot(c.fwd) > 0.5 ? (side === 1 ? -1 : 1) : side;
  }

  /** いま使うと、見せ場になる間合いか */
  private fits(d: Duel) {
    const foe = this.foe.fighter.craft, to = a.subVectors(d.player.craft.pos, foe.pos), dist = to.length(), off = foe.fwd.angleTo(to), { kind, reach, time, charge } = this.spec;
    /** 相手が遠ざかる速さ */
    const away = d.player.craft.vel.dot(to) / (dist || 1);
    switch (kind as UltKind) {
      case 'laser': return off < 0.8 && dist > 250 && dist < reach * 0.88;
      // 追いつける間合いからだけ撃つ
      case 'barrage': return off < 1.2 && dist > 350 && dist < Math.min(reach, (640 - away) * 3.4);
      case 'bird': return off < 1 && dist > 400 && dist < (reach - away) * (time - charge * 0.5) * 0.8;
      case 'blink': return dist > 450 && dist < 3500;
      default: return dist < 2200;
    }
  }

  step(d: Duel, dt: number, out: DuelEvent[]) {
    const foe = this.foe.fighter;
    if (!foe.alive || !d.player.alive || d.outcome) {
      if (this.phase) this.stop(d, out, false);
      return;
    }
    const stunned = foe.shocked > 0 || foe.dazed > 0;
    // 自機が発艦するまでは、大技を使わない
    if (d.away && !this.phase) return;
    if (!this.phase) {
      if (!this.angry && foe.hp < foe.maxHp * RAGE.hp) {
        this.angry = true;
        this.wait = 0;
        // 追い詰められたら、息切れからも立ち直る
        this.foe.pilot.recover();
      }
      if (stunned || (this.wait -= dt * (foe.hp < foe.maxHp * RAGE.hp ? RAGE.rate : 1)) > 0) return;
      const { mode } = this.foe.pilot;
      if (mode === 'rest') return;
      this.late += dt;
      if (!this.fits(d)) {
        // なかなか合わなければ、まっすぐ狙いに行く。どこからでも効くものは、そのまま使う
        if (this.late < PATIENCE) return;
        if (this.spec.kind !== 'stealth' && this.spec.kind !== 'blink') {
          if (this.late > PATIENCE + PRESS) this.late = 0;
          else this.foe.pilot.commit(0.3);
          return;
        }
      }
      this.phase = 'charge';
      this.t = this.late = 0;
      this.hit = false;
      if (this.busy) this.foe.pilot.commit(this.spec.charge + this.spec.time);
      // 照準を、弾の先読みではなく、相手そのものに合わせる
      if (this.spec.kind === 'laser') foe.sight = { speed: 1e6, range: this.spec.reach, size: this.spec.size, grow: 0, spread: 0, bend: 0 };
      out.push({ type: 'foeUlt', foe: this.foe, kind: this.spec.kind, phase: 'charge', hit: false, cut: false });
      return;
    }
    // 大技の最中に動きを止められると、不発になる
    if (stunned && (this.phase === 'charge' || this.busy)) {
      this.stop(d, out, true);
      return;
    }
    this.t += dt;
    if (this.phase === 'charge' && this.t < this.spec.charge - FREEZE) this.aim.subVectors(d.player.craft.pos, foe.craft.pos).normalize();
    if (this.phase === 'charge' && this.t >= this.spec.charge) {
      this.phase = 'active';
      this.t = 0;
      this.left = this.spec.time;
      this.uses = this.spec.count;
      out.push({ type: 'foeUlt', foe: this.foe, kind: this.spec.kind, phase: 'start', hit: false, cut: false });
      this.begin(d, out);
    }
    if (this.phase === 'active') {
      this.left -= dt;
      this.run(d, dt, out);
      if (this.left <= 0) this.stop(d, out, false);
    }
  }

  private begin(d: Duel, out: DuelEvent[]) {
    const foe = this.foe.fighter, me = d.player;
    switch (this.spec.kind) {
      case 'laser':
        this.beam = { from: new Vector3(), dir: this.aim.clone(), len: this.spec.reach, size: this.spec.size, hit: false, on: [] };
        this.tick = 0;
        break;
      case 'stealth':
        foe.hidden = true;
        me.lock = 0;
        d.aim.release();
        for (const m of d.missiles) if (m.side === 'player') m.chase = null;
        break;
      case 'bird':
        this.flying = foe.immune = true;
        break;
      case 'blink': {
        const c = me.craft, from = foe.craft.pos.clone(), h = c.heading;
        const to = b.set(c.pos.x - Math.sin(h) * this.spec.reach, 0, c.pos.z + Math.cos(h) * this.spec.reach);
        to.y = clamp(c.pos.y + 30, Math.max(0, d.terrain.heightAt(to.x, to.z)) + 90, 2700);
        foe.craft.place(to, h, 0, clamp(c.speed + 15, 230, 420));
        foe.sync();
        foe.lock = 0;
        this.foe.pilot.pounce(this.spec.extra);
        out.push({ type: 'blink', side: 'enemy', foe: this.foe, from, to: foe.craft.pos.clone() });
        break;
      }
    }
  }

  private run(d: Duel, dt: number, out: DuelEvent[]) {
    const foe = this.foe.fighter, me = d.player, c = foe.craft, s = this.spec;
    if (s.kind === 'laser') {
      const m = this.beam!;
      // 光は、敵の正面の狭い範囲で、ゆっくりとだけ追いかけてくる
      const to = a.subVectors(me.craft.pos, c.pos).normalize(), off = m.dir.angleTo(to), k = Math.min(1, (s.extra * dt) / (off || 1));
      m.dir.lerp(to, k).normalize();
      const bent = m.dir.angleTo(c.fwd);
      if (bent > NOSE) m.dir.lerp(c.fwd, 1 - NOSE / bent).normalize();
      m.from.copy(c.pos).addScaledVector(c.fwd, 11);
      if ((this.tick -= dt) <= 0) {
        this.tick = 0.05;
        m.len = s.reach;
        for (let q = 60; q < s.reach; q += 60) {
          a.copy(m.from).addScaledVector(m.dir, q);
          if (a.y < 0 || d.terrain.heightAt(a.x, a.z) > a.y) {
            m.len = q;
            break;
          }
        }
      }
      m.hit = !me.immune && hullHit(me.hull, a.subVectors(m.from, me.craft.pos), b.copy(m.dir).multiplyScalar(m.len), me.craft.quat, m.size + HULL_GROW.player) >= 0;
      if (m.hit) {
        this.hit = true;
        // 知らせと音が細切れにならないよう、0.1秒ぶんずつまとめる
        if ((this.burn += dt) >= 0.1) {
          d.damage(me, s.power * this.burn, c.pos, 'ult', out, foe);
          this.burn = 0;
        }
      }
    } else if (s.kind === 'barrage') {
      while (this.uses > 0 && this.t >= ((s.count - this.uses) / s.count) * s.time) {
        const i = s.count - this.uses--, side = i % 2 ? 1 : -1, w = i * 2.4;
        a.copy(c.fwd).addScaledVector(c.right, side * (0.5 + 0.3 * Math.sin(w))).addScaledVector(c.up, 0.35 * Math.cos(w * 1.7) + 0.2);
        d.launch(foe, c.pos.clone().addScaledVector(c.right, side * 3), a, c.speed + 40, this.swarm!);
        out.push({ type: 'missile', side: 'enemy', small: true });
      }
    } else if (s.kind === 'bird' && this.uses > 0) {
      const move = a.subVectors(c.pos, foe.prevPos).sub(b.subVectors(me.craft.pos, me.prevPos));
      if (!me.immune && me.grace <= 0 && hullHit(me.hull, b.subVectors(foe.prevPos, me.prevPos), move, me.craft.quat, s.size) >= 0) {
        this.hit = true;
        this.uses--;
        out.push({ type: 'ram', side: 'enemy', foe: this.foe, pos: me.craft.pos.clone() });
        d.damage(me, s.power, c.pos, 'ult', out, foe);
        // 突き抜けるときの接触で、もう一度傷つかないようにする
        me.grace = 1;
        this.left = Math.min(this.left, 0.5);
      } else if (this.t > 0.5 && a.subVectors(me.craft.pos, c.pos).dot(c.fwd) < -60) this.left = Math.min(this.left, 0.35);
    }
  }

  /** 突進。相手の行く先へ向かうが、急には曲がれない */
  fly(d: Duel, dt: number) {
    const c = this.foe.fighter.craft, me = d.player.craft, s = this.spec, to = a.subVectors(me.pos, c.pos), far = to.length();
    const past = to.dot(c.fwd) < 0, closing = Math.max(220, c.speed - me.vel.dot(to) / (far || 1));
    to.addScaledVector(me.vel, Math.min(2.5, far / closing)).normalize();
    const angle = c.fwd.angleTo(to), turn = past ? 0 : Math.min(angle, s.extra * dt), fwd = b.copy(c.fwd);
    if (angle > 1e-4 && turn > 0) fwd.applyAxisAngle(c3.crossVectors(fwd, to).normalize().lengthSq() > 0.5 ? c3 : UP, turn).normalize();
    const ground = Math.max(0, d.terrain.heightAt(c.pos.x, c.pos.z), d.terrain.heightAt(c.pos.x + c.vel.x * 0.35, c.pos.z + c.vel.z * 0.35)) + 30;
    if (c.pos.y < ground) {
      c.pos.y += (ground - c.pos.y) * damp(6, dt);
      fwd.y = Math.max(fwd.y, 0.12);
      fwd.normalize();
    }
    c.speed += (s.reach - c.speed) * damp(3, dt);
    c.steerTo(fwd, 0, dt);
  }

  /** cut: 途中で止められた */
  private stop(d: Duel, out: DuelEvent[], cut: boolean) {
    const foe = this.foe.fighter, { spec } = this, used = this.phase === 'active';
    this.phase = null;
    this.t = this.left = this.uses = 0;
    this.beam = null;
    foe.sight = foe.gun;
    foe.hidden = foe.immune = false;
    if (this.flying) {
      this.flying = false;
      foe.craft.speed = Math.min(foe.craft.speed, 300);
      foe.craft.vel.copy(foe.craft.fwd).multiplyScalar(foe.craft.speed);
    }
    this.foe.pilot.commit(0);
    this.wait = spec.gap;
    this.turn = (this.turn + 1) % this.specs.length;
    out.push({ type: 'foeUlt', foe: this.foe, kind: spec.kind, phase: 'end', hit: this.hit, cut });
    this.spec = this.specs[this.turn];
    if (foe.alive && (used || cut) && spec.rest) this.foe.pilot.tire(spec.rest);
  }
}
