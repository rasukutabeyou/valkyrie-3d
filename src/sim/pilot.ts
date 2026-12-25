import { Vector3 } from 'three';
import type { OpponentDef, Trick } from '../data/opponents';
import { neutralInput, type ControlInput } from './aircraft';
import type { UltKind } from './arms';
import { flightTime, leadPoint, type Fighter } from './fighter';
import { clamp, noise2 } from './noise';
import type { Terrain } from './terrain';

/**
 * attack: 後ろへ回り込んで撃つ   peel: 攻めを切り上げて離れる
 * breakaway: 全速で離れ、向き直る間合いを作る   evade: ミサイルを避ける   rest: 息切れ
 * stalk: 仲間が攻めている間、遠巻きに回って番を待つ
 */
export type Mode = 'attack' | 'stalk' | 'peel' | 'breakaway' | 'evade' | 'rest' | Trick;

/** 自分に向かってくるミサイル */
export interface Incoming {
  pos: Vector3;
  dist: number;
  /** 届くまでの見込み時間(秒) */
  time: number;
  /** 避けられる曲がる向き(+1 = 右、-1 = 左) */
  turn: 1 | -1;
  /** 同じミサイルかどうかを見分けるためのもの */
  ref: object;
}

const UP = new Vector3(0, 1, 0);

/**
 * 敵の操縦士。プレイヤーと同じ操縦入力だけを返す。
 * 状況を見て「攻める・外す・仕切り直す」を選ぶ。強い旋回が続くと息切れし、攻めも長くは続かないので、必ず隙ができる。
 */
export class Pilot {
  mode: Mode = 'attack';
  /** 背後を取られていると気づいているか */
  threatened = false;
  /** 相手の後ろを取って攻めているか */
  pressing = false;
  /** ミサイルを撃とうと狙っているか */
  hunting = false;
  /** 攻めてよいか、ミサイルを撃ってよいか。敵が2機以上のとき、Duel が番を回す */
  free = true;
  armed = true;
  protected left = 0;
  protected tired = 0;
  private gunThreat = 0;
  private run = 0;
  private stale = 0;
  protected side = 1;
  private flip = 0;
  private vertical = 0;
  private barrel = 0;
  private headOn = false;
  private merging = false;
  private effort = 0;
  protected avoiding = false;
  /** 大技に集中していて、狙いを変えない残り秒数 */
  private focus = 0;
  /** 相手の大技に気づいて、避け始めるまでの残り秒数 */
  protected alarmT = 0;
  private lastAz = 0;
  private lastEl = 0;
  private rateAz = 0;
  private rateEl = 0;
  private burstT = 0;
  private pauseT = 1.5;
  private lockHold = 0;
  private missileT: number;
  protected flaresLeft = 0;
  /** いま対処しているミサイルと、その対処 */
  protected shot: { ref: object; seen: number; plan: 'flare' | 'turn' | 'early' | 'late'; done: boolean } | null = null;
  protected t = 0;
  private readonly foeFwd = new Vector3();
  protected readonly to = new Vector3();
  protected readonly want = new Vector3();
  protected readonly v = new Vector3();
  protected readonly flat = new Vector3();

  constructor(readonly def: OpponentDef, protected readonly rand: () => number, protected readonly seed = 1) {
    // 出会い頭に撃ってくるとは限らない
    this.missileT = rand() < def.opening ? 1.4 + rand() * 0.9 : 7 + rand() * 4;
  }

  /** mates は、一緒に飛んでいる味方(自分も含む) */
  think(me: Fighter, foe: Fighter, incoming: Incoming | null, terrain: Terrain, dt: number, mates: { fighter: Fighter }[] = []): ControlInput {
    const d = this.def, c = me.craft, f = foe.craft;
    this.t += dt;
    this.left -= dt;
    if (d.target) {
      if (this.mode === 'rest' && this.left <= 0) this.start('attack', 0);
      return this.drift(me, terrain, dt);
    }
    const to = this.to.subVectors(f.pos, c.pos);
    const dist = to.length();
    to.divideScalar(dist || 1);
    /** 自分の機首と相手の角度 / 相手の機首と自分の角度 */
    const ata = Math.acos(clamp(to.dot(c.fwd), -1, 1));
    const foeAta = Math.acos(clamp(-to.dot(f.fwd), -1, 1));
    /** 近づいている速さ(正なら接近中) */
    const closing = this.v.subVectors(c.vel, f.vel).dot(to);
    /** 相手が曲がっている速さ(rad/s) */
    const foeTurn = this.foeFwd.lengthSq() ? this.foeFwd.angleTo(f.fwd) / dt : 0;
    this.foeFwd.copy(f.fwd);
    const floor = Math.max(0, terrain.heightAt(c.pos.x, c.pos.z));
    const height = c.pos.y - floor;

    // --- 気づき。危険が続いた時間が反応時間を超えて、初めて動く ---
    const onSix = foe.alive && foeAta < 0.5 && dist < 1150 && ata > 1.3;
    this.gunThreat = onSix ? this.gunThreat + dt : Math.max(0, this.gunThreat - dt * 2);
    this.threatened = this.gunThreat > d.react;

    // --- 体力。強い旋回が続くと、しばらく動きが鈍る ---
    this.tired = clamp(this.tired + (this.effort > 0.8 ? dt : -dt * 0.6), 0, d.stamina);

    // --- 攻めの手応え。後ろを取っている時間と、膠着している時間 ---
    this.pressing = foe.alive && ata < 0.9 && foeAta > 1.35 && dist < 1400;
    this.run = this.pressing ? this.run + dt : Math.max(0, this.run - dt * 0.5);
    this.stale = this.mode === 'attack' && !this.pressing && !this.headOn && dist < 1300 ? this.stale + dt : 0;

    this.flaresLeft = me.flares;
    this.watchMissile(incoming, dt);

    // --- 行動の切り替え ---
    if (this.focus > 0) {
      this.focus -= dt;
      if (this.mode !== 'attack') this.start('attack', 0);
    } else if (this.alarmT > 0 && (this.alarmT -= dt) <= 0 && this.mode !== 'evade' && this.mode !== 'rest') this.defend(c.speed, height, c.right, dist, closing);
    else if (this.mode === 'evade') {
      if (this.left <= 0) this.start('attack', 0);
    } else if (this.tired >= d.stamina && this.mode !== 'rest') {
      this.tired = 0;
      this.start('rest', d.rest);
    } else if (this.threatened && (this.mode === 'attack' || this.mode === 'peel' || this.mode === 'stalk')) {
      this.defend(c.speed, height, c.right, dist, closing);
    } else if (this.left <= 0 && this.mode !== 'attack' && this.mode !== 'stalk') {
      if (this.threatened) this.defend(c.speed, height, c.right, dist, closing);
      // 撃たれる線から外れたら、反撃に出るか、離れて仕切り直すかを選ぶ
      else if (this.mode !== 'breakaway' && this.mode !== 'peel' && foeAta > 0.8 && this.rand() < d.reset) this.breakAway();
      else this.start('attack', 0);
    } else if (this.mode === 'attack') {
      if (this.run > d.press) {
        // 攻めは長く続かない。深追いせずに離れる
        this.run = 0;
        this.side = this.rand() < 0.5 ? 1 : -1;
        this.start('peel', 2.4 + this.rand() * 1.2);
      } else if (this.stale > d.patience) this.breakAway();
    }
    // 番が回ってくるまでは、攻めずに待つ
    if (this.mode === 'attack' && !this.free && this.focus <= 0) this.start('stalk', 0);
    else if (this.mode === 'stalk' && (this.free || this.focus > 0)) this.start('attack', 0);

    // --- 行動ごとの行き先と加減速 ---
    const input = neutralInput();
    const want = this.want;
    this.flat.set(c.fwd.x, 0, c.fwd.z).normalize();
    let limit = 1;
    switch (this.mode) {
      case 'attack':
        this.headOn = this.focus <= 0 && foeAta < 0.6 && ata < 0.6 && closing > 260 && dist < 2800;
        if (this.headOn) {
          // 正面からは撃ち合わず、横と上下にずらしてすれ違う
          if (!this.merging) {
            this.merging = true;
            this.side = this.rand() < 0.5 ? 1 : -1;
            this.vertical = this.rand() - 0.4;
          }
          const off = dist < 1500 ? clamp(190 / Math.max(dist, 1), 0, 0.5) : 0;
          want.copy(to).addScaledVector(this.v.copy(to).cross(UP).normalize(), this.side * off).addScaledVector(UP, this.vertical * off);
        } else if (this.focus > 0 || (dist < me.gun.range * 1.15 && ata < 0.9)) {
          // 射撃位置: 少し先を狙う。狙いは人間らしく揺れる
          leadPoint(me, foe, want).sub(c.pos).normalize();
          const err = (this.focus > 0 ? 0.004 : (d.aim * Math.PI) / 180) * (1 + me.dazzle);
          want.addScaledVector(c.right, noise2(this.t * 0.9, this.seed) * err).addScaledVector(c.up, noise2(this.t * 0.9, this.seed + 40) * err);
        } else {
          // 相手の後ろへ回り込む。遠いほど相手の少し後ろを目指す
          const lag = foeAta < 1.2 ? 0 : clamp(dist * 0.28, 60, 420);
          want.copy(f.pos).addScaledVector(f.fwd, -lag).sub(c.pos).normalize();
          // 近くてすれ違いそうなら、上へ逃がして追い越しを防ぐ
          if (dist < 520 && ata > 0.5) want.y += 0.35;
        }
        if (!this.headOn) this.merging = false;
        // アフターバーナーは、離脱に使うぶんを残しておく
        input.boost = c.speed < 210 || (c.ab > d.saveAb && (dist > 1300 || (closing < 15 && dist > 420) || c.speed < 260));
        input.brake = (dist < 330 && closing > 60) || (ata > 1.1 && dist < 1400 && c.speed > 300);
        // ミサイルを撃つ番なら、後ろで間合いを取って捕捉を待つ
        if (this.pressing && me.missiles > 0 && this.missileT < 1.2) {
          input.boost = dist > 1050;
          input.brake = dist < 800 && closing > -60 && c.speed > 170;
        }
        break;
      case 'stalk': {
        // 相手を中心に、少し高いところを回る。近ければ離れ、遠ければ寄る
        const side = this.seed % 2 ? 1 : -1, ring = 1250 + (this.seed % 5) * 90;
        want.copy(to).setY(0).normalize();
        this.v.set(-want.z * side, 0, want.x * side);
        want.multiplyScalar(clamp((dist - ring) / 500, -1.2, 1.6)).add(this.v);
        want.y = clamp((f.pos.y + 160 - c.pos.y) / 500, -0.4, 0.5);
        input.boost = c.speed < 240 || (dist > 2300 && c.ab > d.saveAb);
        input.brake = c.speed > 340 && dist < 1500;
        limit = 0.75;
        break;
      }
      case 'peel':
        // 攻めを切り上げる: 上へ抜けながら、横へ離れる
        want.copy(this.flat).addScaledVector(this.v.copy(c.right).setY(0), this.side * 0.6);
        want.y = 0.55;
        input.boost = true;
        limit = 0.8;
        break;
      case 'break':
        // 相手のほうへ急旋回し、撃たれる線から外れる
        want.copy(c.right).setY(0).normalize().multiplyScalar(this.side).addScaledVector(this.flat, 0.25);
        want.y = this.vertical;
        input.brake = c.speed > 270;
        input.boost = c.speed < 220;
        if (ata < 1.1) this.start('attack', 0);
        break;
      case 'scissors':
        // 左右に切り返して、追う側を前へ出させる
        this.flip -= dt;
        if (this.flip <= 0) {
          this.flip = 0.85 + this.rand() * 0.45;
          this.side = -this.side;
        }
        want.copy(c.right).setY(0).normalize().multiplyScalar(this.side).addScaledVector(this.flat, 0.7);
        want.y = 0.1;
        input.brake = c.speed > 200;
        if (ata < 1.1) this.start('attack', 0);
        break;
      case 'dive':
        want.copy(this.flat).addScaledVector(this.v.copy(c.right).setY(0), this.side * 0.45);
        want.y = height > 260 ? -0.75 : 0.05;
        input.boost = true;
        break;
      case 'climb':
        want.copy(this.flat).addScaledVector(this.v.copy(c.right).setY(0), this.side * 0.55);
        want.y = 0.95;
        input.boost = true;
        break;
      case 'overshoot':
        // 急減速とバレルロールで追い越させる
        want.copy(this.flat);
        want.y = 0.12;
        input.brake = c.speed > 130;
        input.barrel = this.barrel;
        this.barrel = 0;
        // 相手が前へ出たら、すぐ攻めに転じる
        if (ata < 1.2) this.start('attack', 0);
        break;
      case 'breakaway':
        // 低く速く離れる。まっすぐ過ぎると撃たれるので、軽く蛇行する
        want.copy(to).negate().setY(0).normalize().addScaledVector(this.flat, 1.2);
        want.addScaledVector(this.v.copy(c.right).setY(0), Math.sin(this.t * 1.7) * 0.3 * this.side);
        want.y = height > 420 ? -0.3 : 0.08;
        input.boost = true;
        limit = 0.8;
        // 十分に離れたら向き直って攻める
        if (dist > d.standoff) this.start('attack', 0);
        break;
      case 'evade':
        want.copy(c.right).setY(0).normalize().multiplyScalar(this.side).addScaledVector(this.flat, 0.05);
        want.y = 0.05;
        input.boost = true;
        break;
      case 'rest':
        want.copy(this.flat).addScaledVector(this.v.copy(c.right).setY(0), this.side * 0.35);
        want.y = 0.04;
        limit = 0.3;
        break;
    }

    if (this.shot?.plan === 'flare' && !this.shot.done && incoming && incoming.time < 1.5) {
      this.shot.done = true;
      input.flare = true;
    }
    this.avoidFoe(want, c.pos, c.vel, f.pos, f.vel);
    for (const { fighter: m } of mates) if (m !== me && m.alive) this.avoidFoe(want, c.pos, c.vel, m.craft.pos, m.craft.vel);
    this.avoidGround(want, c.pos, c.vel, height, terrain);
    this.steer(input, me, want, this.avoiding ? 1 : limit, dt);
    this.effort = Math.max(Math.abs(input.roll), Math.abs(input.pitch));
    this.weapons(input, me, foe, dist, foeTurn, dt);
    return input;
  }

  /** 練習用の的。空母のまわりを、ゆるく左右に曲がりながら回る */
  private drift(me: Fighter, terrain: Terrain, dt: number): ControlInput {
    const c = me.craft, input = neutralInput(), a = Math.atan2(c.pos.x, -c.pos.z) + 1.2;
    // 遠くへ行きすぎないよう、中心から2.2kmの輪に沿わせ、そこへ緩やかなうねりを足す
    const goal = this.want.set(Math.sin(a) * 2200 - c.pos.x, 0, -Math.cos(a) * 2200 - c.pos.z).normalize();
    this.flat.set(goal.z, 0, -goal.x);
    goal.addScaledVector(this.flat, Math.sin(this.t * 0.55) * 0.55);
    goal.y = clamp((900 + Math.sin(this.t * 0.31) * 160 - c.pos.y) / 700, -0.35, 0.35);
    this.avoidGround(goal, c.pos, c.vel, c.pos.y - Math.max(0, terrain.heightAt(c.pos.x, c.pos.z)), terrain);
    this.steer(input, me, goal, this.avoiding ? 1 : this.mode === 'rest' ? 0.12 : 0.4, dt);
    return input;
  }

  /** 攻撃を受けて、しばらく息切れする */
  tire(secs: number) {
    this.tired = 0;
    this.start('rest', secs);
  }

  /** secs 秒のあいだ、ほかのことをせずに相手へ機首を向け続ける */
  commit(secs: number) {
    this.focus = secs;
  }

  /** 息切れをやめて、すぐ動けるようにする */
  recover() {
    if (this.mode === 'rest') this.start('attack', 0);
    this.tired = 0;
  }

  /** 相手の真後ろへ跳んだ。すぐに攻めに移るが、hold 秒は撃たない */
  pounce(hold: number) {
    this.tired = this.run = this.burstT = 0;
    this.pauseT = hold;
    this.missileT = Math.max(this.missileT, hold + 2);
    this.start('attack', 0);
  }

  /** 相手が、避けられる大技を構えた。腕のよい敵ほど、気づいて避けようとする */
  alarm(kind: UltKind) {
    if ((kind === 'laser' || kind === 'bird') && this.rand() < this.def.evasion * 0.75) this.alarmT = this.def.react + 0.15;
  }

  protected start(m: Mode, secs: number) {
    this.mode = m;
    this.left = secs;
    this.stale = 0;
    this.headOn = false;
  }

  private breakAway() {
    this.side = this.rand() < 0.5 ? 1 : -1;
    this.start('breakaway', 7 + this.rand() * 2);
  }

  /** ミサイルへの対処。プレイヤーと同じ避け方しかできず、腕が悪いと早すぎたり遅すぎたりする */
  protected watchMissile(m: Incoming | null, dt: number) {
    if (!m) {
      this.shot = null;
      return;
    }
    if (this.shot?.ref !== m.ref) {
      const good = this.rand() < this.def.evasion;
      this.shot = { ref: m.ref, seen: 0, done: false, plan: good ? (this.flaresLeft > 0 ? 'flare' : 'turn') : this.rand() < 0.5 ? 'early' : 'late' };
    }
    const s = this.shot;
    s.seen += dt;
    if (s.seen < this.def.react * 0.6 || s.done || s.plan === 'flare') return;
    if (m.time < { turn: 1.25, early: 2.6, late: 0.32 }[s.plan]) {
      s.done = true;
      this.side = m.turn;
      this.start('evade', 1.4);
    }
  }

  private defend(speed: number, height: number, right: Vector3, dist: number, closing: number) {
    const w = { ...this.def.tricks };
    if (height < 420) w.dive = 0;
    if (speed < 200) w.climb = 0;
    // 追い越させる手は、相手が近いか、勢いよく迫っているときにだけ効く
    w.overshoot *= speed > 210 && (dist < 330 || closing > 45) ? 4 : 0;
    w.scissors *= dist < 650 ? 1.5 : 0.3;
    let r = this.rand() * Object.values(w).reduce((a, b) => a + b, 0);
    let pick: Trick = 'break';
    for (const k of Object.keys(w) as Trick[]) {
      r -= w[k];
      if (r <= 0 && w[k] > 0) {
        pick = k;
        break;
      }
    }
    // 基本は追ってくる相手のほうへ回る。たまに逆へ振って読みを外す
    this.side = (Math.sign(this.to.dot(right)) || 1) * (this.rand() < 0.8 ? 1 : -1);
    this.vertical = (this.rand() - 0.45) * 0.7;
    this.flip = 0;
    this.barrel = this.side;
    this.start(pick, { break: 1.9, scissors: 3.6, dive: 2.6, climb: 2.2, overshoot: 2.3 }[pick] + this.rand() * 0.8);
  }

  /** このまま進むとぶつかりそうなら、すれ違う側へ逃げる */
  protected avoidFoe(want: Vector3, p: Vector3, vel: Vector3, q: Vector3, qv: Vector3) {
    const r = this.v.subVectors(q, p), v = this.miss.subVectors(qv, vel);
    const vv = v.lengthSq();
    if (vv < 1) return;
    const t = -r.dot(v) / vv;
    if (t < 0 || t > 1.5) return;
    const near = this.miss.multiplyScalar(t).add(r).length();
    if (near > 55) return;
    const away = near > 4 ? this.miss.multiplyScalar(-1 / near) : this.miss.copy(UP);
    want.normalize().addScaledVector(away, 1.3 * (1 - near / 70)).addScaledVector(UP, 0.35);
  }
  private readonly miss = new Vector3();

  /** 進む先に地面があれば上へ、崖なら低いほうへ避ける */
  protected avoidGround(want: Vector3, p: Vector3, vel: Vector3, height: number, terrain: Terrain) {
    this.avoiding = false;
    want.normalize();
    let worst = 0;
    for (const t of [0.5, 1.1, 1.9]) {
      const h = Math.max(0, terrain.heightAt(p.x + vel.x * t, p.z + vel.z * t));
      worst = Math.max(worst, h + 90 - (p.y + vel.y * t * 0.7));
    }
    if (worst > 0 || height < 90) {
      this.avoiding = true;
      const s = 700 / Math.max(1, Math.hypot(vel.x, vel.z)), c = 0.77, n = 0.64;
      const l = terrain.heightAt(p.x + (vel.x * c + vel.z * n) * s, p.z + (vel.z * c - vel.x * n) * s);
      const r = terrain.heightAt(p.x + (vel.x * c - vel.z * n) * s, p.z + (vel.z * c + vel.x * n) * s);
      if (Math.abs(l - r) > 30) {
        const side = l < r ? 1 : -1;
        want.set(vel.x * c + side * vel.z * n, 0, vel.z * c - side * vel.x * n).normalize();
      }
      want.y = Math.max(want.y, 0.35 + clamp(worst / 160, 0, 1.6));
      want.normalize();
    }
    if (p.y > 2700) want.y = Math.min(want.y, -0.1);
  }

  protected steer(input: ControlInput, me: Fighter, want: Vector3, limit: number, dt: number) {
    const c = me.craft, h = c.heading;
    const right = want.x * Math.cos(h) + want.z * Math.sin(h);
    const ahead = want.x * Math.sin(h) - want.z * Math.cos(h);
    const yaw = Math.atan2(right, ahead);
    const fine = this.mode === 'attack' ? 3.6 : 2.6;
    const el = Math.asin(clamp(want.y / (want.length() || 1), -1, 1));

    // 狙う方向が動く速さを読んで、先回りして曲がる。これが無いと、旋回する相手にはいつまでも照準が追いつかない
    const az = Math.atan2(want.x, -want.z);
    let dAz = az - this.lastAz;
    dAz -= Math.round(dAz / (Math.PI * 2)) * Math.PI * 2;
    const k = 1 - Math.exp(-dt * 7);
    this.rateAz += (clamp(dAz / dt, -2.5, 2.5) - this.rateAz) * k;
    this.rateEl += (clamp((el - this.lastEl) / dt, -2, 2) - this.rateEl) * k;
    this.lastAz = az;
    this.lastEl = el;
    const track = this.mode === 'attack' && Math.abs(yaw) < 0.9 ? this.def.track / c.spec.pitchRate : 0;

    input.roll = clamp(yaw * fine + this.rateAz * track, -limit, limit);
    input.pitch = clamp((el - c.pitch) * fine + this.rateEl * track, -limit, limit);
  }

  private weapons(input: ControlInput, me: Fighter, foe: Fighter, dist: number, foeTurn: number, dt: number) {
    this.missileT -= dt;
    this.hunting = foe.alive && this.mode === 'attack' && me.missiles > 0 && this.missileT < 0.8 && this.armed;
    // 番を待っている間は、向き合っても撃たない
    if (!foe.alive || this.mode === 'evade' || this.mode === 'rest' || !this.free) return;
    const d = this.def, c = me.craft;
    // 機銃は区切って撃つ。正面からは撃たない
    this.pauseT -= dt;
    if (!this.headOn) {
      const err = leadPoint(me, foe, this.v).sub(c.pos).angleTo(c.fwd);
      if (this.burstT > 0) {
        this.burstT -= dt;
        input.gun = err < 0.12;
        if (this.burstT <= 0) this.pauseT = d.pause * (0.7 + this.rand() * 0.6);
      } else if (this.pauseT <= 0 && dist < me.gun.range * 0.85 && err < 0.075) this.burstT = d.burst;
    }

    // ミサイルは、避ける余裕が残る間合いからだけ撃つ。相手がまっすぐ飛んでいるときを狙う
    const seeing = me.lock >= 1 && c.fwd.angleTo(this.to) < me.missile.cone;
    this.lockHold = seeing ? this.lockHold + dt : 0;
    const flight = flightTime(me, foe);
    const steady = foeTurn < 1.1 || this.lockHold > 1.2;
    if (this.missileT <= 0 && this.lockHold > d.react * 0.25 && steady && flight > 1.3 && flight < 3.8 && me.missiles > 0 && this.armed) {
      input.missile = true;
      this.missileT = d.missileGap * (0.8 + this.rand() * 0.5);
      this.lockHold = 0;
    }
  }
}
