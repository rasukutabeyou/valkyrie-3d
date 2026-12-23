import { Quaternion, Vector3 } from 'three';
import type { Aircraft } from './aircraft';
import { clamp } from './noise';

/**
 * 弾の速さ(m/s)。自機の弾は、敵のすぐ近くを狙えば当たるように速くしてある。
 * 敵の弾は、見てから旋回すれば外せる速さにしてある
 */
export const BULLET_SPEED = { player: 3000, enemy: 1050 };
/** 弾が届く距離(m)と、狙って当てられる距離(m) */
export const BULLET_REACH = 1200;
export const GUN_RANGE = 1000;
const GUN_INTERVAL = 1 / 20;

/** 捕捉できる円すいの半角(rad)と射程(m) */
export const LOCK_CONE = 0.38;
export const LOCK_RANGE = 3400;

/**
 * ミサイルの性能。
 * 敵のものは、よい間合いの急旋回で外せる(早すぎても遅すぎても当たる)値。
 * 自機のものは、当たる間合いで捕捉していれば旋回する相手にも当たりやすく、外されるのは主にフレア
 */
export const MISSILE = {
  life: 5.6,
  /** 燃焼時間(秒)、加速、最高速、燃え尽きたあとの減速 */
  burn: 0.95,
  accel: 620,
  top: { player: 900, enemy: 830 },
  drag: 58,
  /** 曲がれる速さの上限(rad/s)と、目標を見失う角度(rad) */
  turn: { player: 1.9, enemy: 1.2 },
  seeker: 1.15,
  /** 比例航法の係数と、舵が効くまでの遅れ(秒)。遅れが長いほど、直前の急な動きに付いてこられない */
  gain: { player: 3.8, enemy: 3 },
  lag: { player: 0.12, enemy: 0.45 },
  /** 発射直後だけは素早く相手へ向き直る(秒) */
  settle: 0.8,
  settleLag: 0.12,
  fuse: 12,
  damage: { player: 50, enemy: 32 },
};
/** 急旋回で外せる間合い。届くまでの残り時間(秒) */
export const DODGE = { from: 1.3, to: 0.5 };

/** 発射の瞬間に、機体の速さへ上乗せされるぶん(m/s) */
export const LAUNCH_KICK = 60;

export type Side = 'player' | 'enemy';

const rel = new Vector3();

/** 戦う機体1機ぶんの状態。飛行は Aircraft が受け持つ */
export class Fighter {
  hp: number;
  /** 砲身の熱 0..1。1 になると冷えるまで撃てない */
  heat = 0;
  overheated = false;
  firing = false;
  lock = 0;
  missiles: number;
  flares: number;
  flareCd = 0;
  missileCd = 0;
  /** 補充までに溜まった時間(秒) */
  reload = 0;
  gunCd = 0;
  /** 直前ステップの位置(当たり判定と補間に使う) */
  readonly prevPos = new Vector3();
  readonly prevQuat = new Quaternion();
  readonly viewPos = new Vector3();
  readonly viewQuat = new Quaternion();
  /** 速度の変わり方(m/s^2)。曲がっている機体の先を読むのに使う */
  readonly accel = new Vector3();
  private readonly lastVel = new Vector3();

  constructor(readonly side: Side, readonly craft: Aircraft, readonly maxHp: number, missiles: number, flares: number) {
    this.hp = maxHp;
    this.missiles = missiles;
    this.flares = flares;
    this.sync();
  }

  get alive() {
    return this.hp > 0;
  }

  sync() {
    this.prevPos.copy(this.craft.pos);
    this.prevQuat.copy(this.craft.quat);
    this.accel.set(0, 0, 0);
    this.lastVel.copy(this.craft.vel);
    this.interpolate(1);
  }

  /** 操縦が済んだあとに呼び、速度の変わり方を測る。細かな揺れはならす */
  sense(dt: number) {
    rel.subVectors(this.craft.vel, this.lastVel).divideScalar(dt);
    this.lastVel.copy(this.craft.vel);
    this.accel.lerp(rel, 1 - Math.exp(-dt / 0.07));
  }

  interpolate(k: number) {
    this.viewPos.lerpVectors(this.prevPos, this.craft.pos, k);
    this.viewQuat.slerpQuaternions(this.prevQuat, this.craft.quat, k);
  }

  /** 引き金の処理。このステップで弾が出るなら true */
  trigger(pull: boolean, dt: number): boolean {
    this.gunCd -= dt;
    this.flareCd -= dt;
    this.missileCd -= dt;
    if (this.heat >= 1) this.overheated = true;
    if (this.overheated && this.heat < 0.35) this.overheated = false;
    this.firing = pull && !this.overheated && this.alive;
    this.heat = clamp(this.heat + (this.firing ? dt / 2.8 : -dt / 2.2), 0, 1);
    if (!this.firing || this.gunCd > 0) return false;
    this.gunCd = GUN_INTERVAL;
    return true;
  }
}

/**
 * 弾が届くころに相手がいる場所。自分の速度ぶんも差し引く。
 * 自機の照準では、相手が曲がっているぶんも読む(読まないと、丸に合わせても旋回する敵には当たらない)
 */
export function leadPoint(from: Fighter, target: Fighter, out: Vector3) {
  const speed = BULLET_SPEED[from.side], bend = from.side === 'player' ? 0.5 : 0;
  rel.subVectors(target.craft.pos, from.craft.pos);
  let t = rel.length() / speed;
  for (let i = 0; i < 2; i++) {
    out.copy(rel).addScaledVector(target.craft.vel, t).addScaledVector(target.accel, bend * t * t).addScaledVector(from.craft.vel, -t);
    t = out.length() / speed;
  }
  return out.add(from.craft.pos);
}

/**
 * ミサイルが dist を詰めるまでの時間(秒)。speed から top まで加速するぶんも見込む。
 * k: 進む向きがどれだけ目標へ向いているか(1 で真っすぐ)  away: 目標が遠ざかる速さ
 */
export function reachTime(dist: number, speed: number, top: number, k: number, away: number) {
  const burn = Math.max(0, (top - speed) / MISSILE.accel), now = speed * k - away;
  const half = 0.5 * MISSILE.accel * k, gained = (now + half * burn) * burn;
  if (burn > 0 && k > 0 && dist < gained) return (Math.sqrt(now * now + 4 * half * dist) - now) / (2 * half);
  return burn + (dist - gained) / Math.max(60, top * k - away);
}

/** いまミサイルを撃った場合に、届くまでの見込み時間(秒) */
export function flightTime(from: Fighter, target: Aircraft) {
  rel.subVectors(target.pos, from.craft.pos);
  const dist = rel.length() || 1;
  return reachTime(dist, from.craft.speed + LAUNCH_KICK, MISSILE.top[from.side], 1, target.vel.dot(rel) / dist);
}
