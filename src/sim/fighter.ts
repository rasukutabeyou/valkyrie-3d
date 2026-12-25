import { Quaternion, Vector3 } from 'three';
import type { BodyId, CombatSpec } from '../data/parts';
import type { Aircraft } from './aircraft';
import type { GunSpec, MissileSpec } from './arms';
import { HULLS, type Hull } from './hull';
import { clamp } from './noise';

/** 急旋回で外せる間合い。届くまでの残り時間(秒) */
export const DODGE = { from: 1.3, to: 0.5 };

/** 発射の瞬間に、機体の速さへ上乗せされるぶん(m/s) */
export const LAUNCH_KICK = 60;

/** 機体の形から当たり判定を広げる幅(m)。敵は当てやすく、自機は見た目のとおりにする */
export const HULL_GROW = { player: 0, enemy: 1.5 };

export type Side = 'player' | 'enemy';

/** 照準に使う、いま撃とうとしているものの性質。GunSpec から要るところだけを抜いた形 */
export type Sight = Pick<GunSpec, 'speed' | 'range' | 'size' | 'grow' | 'spread' | 'bend'>;

const rel = new Vector3();

/** 戦う機体1機ぶんの状態。飛行は Aircraft が受け持つ */
export class Fighter {
  hp: number;
  maxHp: number;
  /** 砲身の熱 0..1。1 になると冷えるまで撃てない */
  heat = 0;
  overheated = false;
  firing = false;
  lock = 0;
  missiles: number;
  maxMissiles: number;
  flares: number;
  flareCd = 0;
  missileCd = 0;
  /** 補充までに溜まった時間(秒) */
  reload = 0;
  gunCd = 0;
  /** いま狙いを合わせているもの。ふだんは機銃、閃光砲を使う間は光線 */
  sight: Sight;
  /** 照準と武器が向いている先。ふだんは機体そのもので、砲手の席に着いている間だけ、別の向きと場所になる */
  nose: Aircraft;
  /** 機銃の射程の倍率。大きくて遅い的を撃つときと、砲手の席に着いている間に伸びる */
  stretch = 1;
  /** 母艦の砲座に着いている間、機体に残してきた機銃 */
  stowed: { gun: GunSpec; heat: number; overheated: boolean } | null = null;

  // --- 状態異常と、ULT による強化 ---
  /** 舵の鈍り 0..0.35(撹乱弾) */
  jam = 0;
  /** ひるんで操縦できない残り秒数 */
  dazed = 0;
  /** しびれて、舵が鈍り武器も使えない残り秒数 */
  shocked = 0;
  /** 相手から見えない / 攻撃が当たらない */
  hidden = false;
  immune = false;
  /** 攻撃が当たらない残り秒数(ULT の直後の猶予) */
  grace = 0;
  /** 与える損害と連射の倍率、撃っても熱くならないか */
  power = 1;
  rapid = 1;
  cold = false;
  /** 旋回、推力、捕捉の速さ、受ける損害の倍率 */
  agile = 1;
  thrust = 1;
  keen = 1;
  frail = 1;
  /** 呪われている間の、動きと攻撃の強さの倍率。受ける損害は、その逆数だけ増える。1 なら呪われていない */
  weak = 1;
  /** 連戦の強化で変わる、機銃とミサイルの威力の倍率 */
  readonly might = { gun: 1, missile: 1 };
  /** 時間の進み方。1 がふつう */
  pace = 1;
  /** 空域の環境(寒さや熱)の影響を受けない */
  sheltered = false;
  /** 機銃の熱くなりやすさの倍率(寒い空域では下がる)と、太陽がまぶしくて狙いが甘くなる割合 */
  chill = 1;
  dazzle = 0;

  /** 装甲に覆われていて、撃ってもはじかれる(敵艦の艦橋) */
  sealed = false;
  /** ミサイルが爆発する距離に足す、的の太さ(m)。砲台や艦橋は、中心まで届く前に当たる */
  girth = 0;

  /** 直前ステップの位置(当たり判定と補間に使う) */
  readonly prevPos = new Vector3();
  readonly prevQuat = new Quaternion();
  readonly viewPos = new Vector3();
  readonly viewQuat = new Quaternion();
  /** 速度の変わり方(m/s^2)。曲がっている機体の先を読むのに使う */
  readonly accel = new Vector3();
  private readonly lastVel = new Vector3();

  constructor(readonly side: Side, readonly craft: Aircraft, public gun: GunSpec, public missile: MissileSpec, readonly kit: CombatSpec, readonly body: BodyId = 'std', readonly hull: Hull = HULLS[body]) {
    this.hp = this.maxHp = kit.hp;
    this.missiles = this.maxMissiles = missile.count > 0 ? Math.max(1, missile.count + kit.missiles) : 0;
    this.flares = kit.flares;
    this.sight = gun;
    this.nose = craft;
    this.sync();
  }

  get alive() {
    return this.hp > 0;
  }
  /** いま狙って当てられる距離(m) */
  get reach() {
    return this.sight.range * (this.sight === this.gun ? this.stretch : 1);
  }

  /** 計器に出す砲身の熱さ 0..1。狂い咲きの間は過熱しないが、熱いほど強い焼入れ弾だけは、いちばん熱いままになる */
  get glow() {
    return this.cold && this.gun.temper ? 1 : this.heat;
  }
  /** 熱さで変わる、1発の威力の倍率(焼入れ弾だけ) */
  get temper() {
    return this.gun.temper ? 1 + (this.gun.temper - 1) * this.glow : 1;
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
    const g = this.gun, cool = 1 / g.cool + (this.craft.boosting ? this.kit.abCool : 0);
    this.heat = this.cold ? Math.max(0, this.heat - dt * 2) : clamp(this.heat + dt * (this.firing ? (this.kit.heat * this.chill) / g.hold - (this.craft.boosting ? this.kit.abCool : 0) : -cool), 0, 1);
    if (!this.firing || this.gunCd > 1e-9) return false;
    // 端数を次へ持ち越し、平均の連射速度を性能どおりにする
    this.gunCd = Math.max(this.gunCd, -dt) + 1 / (g.rate * this.rapid);
    return true;
  }
}

/**
 * 弾が届くころに相手がいる場所。自分の速度ぶんも差し引く。
 * 自機の照準では、相手が曲がっているぶんも読む(読まないと、丸に合わせても旋回する敵には当たらない)
 */
export function leadPoint(from: Fighter, target: Fighter, out: Vector3) {
  const speed = from.sight.speed, bend = from.side === 'player' ? 0.5 : 0, k = target.pace / from.pace, { nose } = from;
  rel.subVectors(target.craft.pos, nose.pos);
  let t = rel.length() / speed;
  for (let i = 0; i < 2; i++) {
    out.copy(rel).addScaledVector(target.craft.vel, t * k).addScaledVector(target.accel, bend * t * t * k * k).addScaledVector(nose.vel, -t);
    t = out.length() / speed;
  }
  return out.add(nose.pos);
}

/**
 * ミサイルが dist を詰めるまでの時間(秒)。speed から top まで加速するぶんも見込む。
 * k: 進む向きがどれだけ目標へ向いているか(1 で真っすぐ)  away: 目標が遠ざかる速さ
 */
export function reachTime(accel: number, dist: number, speed: number, top: number, k: number, away: number) {
  const burn = Math.max(0, (top - speed) / accel), now = speed * k - away;
  const half = 0.5 * accel * k, gained = (now + half * burn) * burn;
  if (burn > 0 && k > 0 && dist < gained) return (Math.sqrt(now * now + 4 * half * dist) - now) / (2 * half);
  return burn + (dist - gained) / Math.max(60, top * k - away);
}

/** いまミサイルを撃った場合に、届くまでの見込み時間(秒) */
export function flightTime(from: Fighter, target: Fighter) {
  rel.subVectors(target.craft.pos, from.nose.pos);
  const dist = rel.length() || 1, m = from.missile, k = target.pace / from.pace;
  return reachTime(m.accel, dist, m.guide === 'rear' ? 300 : from.nose.speed + LAUNCH_KICK, m.top, 1, (target.craft.vel.dot(rel) / dist) * k);
}
