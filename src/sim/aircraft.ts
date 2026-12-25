import { Quaternion, Vector3 } from 'three';
import type { FlightSpec } from '../data/parts';
import { clamp, damp, lerp, smoothstep } from './noise';

/** 操縦入力。pitch は +1 で機首上げ、roll は +1 で右 */
export interface ControlInput {
  pitch: number;
  roll: number;
  boost: boolean;
  brake: boolean;
  /** -1 / 0 / +1。押した瞬間だけ立てる */
  barrel: number;
  /** 機銃は押している間、ミサイルとフレアは押した瞬間だけ */
  gun: boolean;
  missile: boolean;
  flare: boolean;
  /** ULT。押した瞬間だけ */
  ult: boolean;
  /** 狙う敵を切り替える。押した瞬間だけ */
  next: boolean;
  /** マウスを動かした量(rad)。x: 右 y: 上。マウスで操縦していなければ null */
  look: { x: number; y: number } | null;
}

/**
 * 照準の補助が操縦に加えるもの。速さはどれも rad/s で、x が上、y が右。
 * アシスト操縦では世界の上下左右、手動操縦では機体から見た上下左右で表す
 */
export interface AimHelp {
  /** 効き 0..1。機首が照準の先に近いほど強い */
  grip: number;
  /** 照準の先が動く速さのうち、機首が自動で追うぶん */
  follow: { x: number; y: number };
  /** ずれを詰める速さ */
  pull: { x: number; y: number };
  /** 敵を狙っているあいだの、操作の強さ 0..1 */
  sens: number;
  /** 照準の先の動きのうち、補助が追う割合 0..1 */
  share: number;
}

/**
 * 操作を「狙っている相手に対する動き」へ読み替える。input は操作の強さ、max はその全力で曲がる速さ。
 * - 相手と同じ向きへの操作は、追うのに要るぶんを補助が受け持ち、残りだけが照準を動かす
 * - 感度を下げるのは軽い操作だけ。全力の操作(Space や C)は、急旋回や回避なのでそのまま通す
 */
const relative = (input: number, max: number, follow: number, sens: number) => {
  const cmd = input * max, hard = smoothstep(0.6, 0.95, Math.abs(input));
  const same = cmd * follow > 0, track = same ? follow : follow * (1 - hard);
  const extra = same ? Math.sign(cmd) * Math.max(Math.abs(cmd) - Math.abs(follow), Math.abs(cmd) * 0.35) : cmd;
  return track + extra * lerp(sens, 1, hard);
};

export const neutralInput = (): ControlInput => ({ pitch: 0, roll: 0, boost: false, brake: false, barrel: 0, gun: false, missile: false, flare: false, ult: false, next: false, look: null });

const GRAVITY = 20; // 速度と高度の交換が体感できるよう、実際より強め
const BARREL_TIME = 0.62;
/** 海や地面への引き起こし。clear: 残しておく高さ(m)  effort: 使う旋回性能の割合  lag: 舵が効くまでの遅れ(秒)  gain: 効きの強さ(1/s) */
const PULL = { clear: 16, effort: 0.7, lag: 0.3, gain: 10 };
/** 瞬発ブースター: 上乗せが続く時間と、次に効くまで AB を休ませる時間(秒) */
const DASH = { time: 0.7, rest: 1.2 };
/** アシスト操縦で全力旋回したときの傾き(rad) */
export const MAX_BANK = 1.3;
/** 音速(m/s) */
export const MACH = 340;
const CEILING = 3200;

/**
 * 飛行モデル。向きは機首 -Z、右 +X、上 +Y。
 * 速度の向きは機首に少し遅れて付いてくるので、急旋回では機体が流れる。
 */
export class Aircraft {
  readonly pos = new Vector3();
  readonly quat = new Quaternion();
  readonly vel = new Vector3();
  readonly fwd = new Vector3(0, 0, -1);
  readonly right = new Vector3(1, 0, 0);
  readonly up = new Vector3(0, 1, 0);

  speed = 320;
  throttle = 0.7;
  /** 0..1 */
  ab = 1;
  boosting = false;
  g = 1;
  assist = true;
  sensitivity = 1;
  /** いまの速度で、機首を回せる速さの上限(rad/s) */
  readonly turnRate = { yaw: 1.4, pitch: 1.5 };
  /** 戦闘の状況で変わる、旋回と推力の倍率。毎ステップ、戦闘側(Duel)が決める */
  turnMul = 1;
  thrustMul = 1;
  /** 進む速さの倍率。刻止めの間、向きや射撃の速さはそのままに、移動だけを遅くする */
  drift = 1;
  /** AB が減らない状態(背水タンク) */
  abFree = false;
  /** AB の回復の速さの倍率(空域の環境) */
  abRate = 1;
  /** 舵の見た目用 -1..1 */
  readonly surf = { pitch: 0, roll: 0, brake: 0 };

  private readonly omega = new Vector3(); // x: 機首上げ, y: 右旋回(世界軸), z: 右ロール
  private barrelT = 0;
  private barrelDir = 0;
  private abLock = false;
  private dashT = 0;
  private rested = DASH.rest;
  private snapT = 0;
  /** 補助で曲がるときの、見た目の傾き -1..1 */
  private lean = 0;
  private readonly tmp = new Vector3();
  protected readonly dq = new Quaternion();

  constructor(public spec: FlightSpec) {}

  get heading() {
    return Math.atan2(this.fwd.x, -this.fwd.z);
  }
  get pitch() {
    return Math.asin(clamp(this.fwd.y, -1, 1));
  }
  get bank() {
    return Math.atan2(-this.right.y, this.up.y);
  }
  get rolling() {
    return this.barrelT > 0;
  }

  place(pos: Vector3, heading: number, pitch: number, speed: number) {
    this.pos.copy(pos);
    this.quat.setFromAxisAngle(this.tmp.set(0, 1, 0), -heading);
    this.dq.setFromAxisAngle(this.tmp.set(1, 0, 0), pitch);
    this.quat.multiply(this.dq);
    this.speed = speed;
    this.omega.set(0, 0, 0);
    this.barrelT = this.dashT = this.snapT = 0;
    this.syncAxes();
    this.vel.copy(this.fwd).multiplyScalar(speed);
  }

  /**
   * groundAhead: 進行方向の少し先の地面の高さ。アシストの引き起こしに使う
   * steer: マウス操縦で機首を動かす速さ(rad/s。x: 上 y: 右)。渡すと、左右と上下の入力の代わりになる
   */
  step(input: ControlInput, dt: number, groundAhead = -60, aim: AimHelp | null = null, steer: { x: number; y: number } | null = null) {
    const s = this.spec;
    const inPitch = clamp(input.pitch * this.sensitivity, -1, 1);
    const inRoll = clamp(input.roll * this.sensitivity, -1, 1);

    // --- 推力と速度 ---
    if (this.ab <= 0) this.abLock = true;
    if (this.ab > 0.15) this.abLock = false;
    const cruising = !this.boosting;
    this.boosting = input.boost && !this.abLock && this.ab > 0;
    if (this.boosting && cruising && this.rested >= DASH.rest) this.dashT = DASH.time;
    this.rested = this.boosting ? 0 : this.rested + dt;
    this.dashT = Math.max(0, this.dashT - dt);
    this.ab = clamp(this.ab + (this.boosting ? (this.abFree ? 0 : -dt / s.abSeconds) : (dt * this.abRate) / s.abRecover), 0, 1);
    this.throttle += ((input.brake ? 0.12 : input.boost ? 1 : 0.7) - this.throttle) * damp(7, dt);
    /** 遅いとき・速いときにだけ効くパーツの、効き 0..1 */
    const slow = 1 - smoothstep(220, 330, this.speed), fast = smoothstep(370, 470, this.speed);
    const push = this.boosting ? s.abThrust * (1 + s.dash * smoothstep(0, 0.35, this.dashT)) : s.thrust * this.throttle;
    const accel = push * lerp(1, s.slowThrust, slow) * this.thrustMul;
    const turn = Math.hypot(this.omega.x, this.omega.y);
    const drag = s.drag * lerp(1, s.fastDrag, fast) * this.speed * this.speed * (input.brake ? 1 + 2.6 * s.brake : 1) + turn * turn * 11;
    this.speed += (accel - drag - GRAVITY * this.fwd.y) * dt;
    this.speed = clamp(this.speed, 90, 680);

    // --- 機動性: 遅すぎても速すぎても曲がりにくい。減速中は小回りが利く ---
    const low = smoothstep(80, 265, this.speed);
    const high = 1 - 0.34 * smoothstep(380, 620, this.speed);
    const agility = lerp(0.5, 1, low) * high * (input.brake ? 1.3 : 1) * lerp(1, s.slowTurn, slow) * (1 + s.snap * smoothstep(0, 0.25, this.snapT)) * this.turnMul;
    this.snapT -= dt;

    if (input.barrel && this.barrelT <= 0) {
      this.barrelT = BARREL_TIME;
      this.barrelDir = Math.sign(input.barrel);
    }

    let wPitch: number, wYaw: number, wRoll: number;
    const flipped = this.up.y < 0.05;
    const grip = aim?.grip ?? 0;

    if (this.assist) {
      // 左右入力 = その方向へ旋回。傾きは自動で付き、離すと水平に戻る
      const yawMax = this.turnRate.yaw = s.pitchRate * 0.95 * agility * (1 - 0.35 * Math.abs(this.fwd.y)), pitchMax = this.turnRate.pitch = s.pitchRate * agility;
      const limit = 1.25;
      const p = this.pitch;
      wYaw = inRoll * yawMax;
      wPitch = Math.abs(inPitch) < 0.05 ? -p * 0.7 : inPitch * pitchMax;
      if (steer) {
        wYaw = clamp(steer.y, -yawMax, yawMax);
        wPitch = clamp(steer.x, -pitchMax, pitchMax);
      } else if (aim && grip > 0) {
        // 狙っているあいだは水平に戻さず、照準の先を基準に動かす。機体の性能を超えては曲がらない
        wYaw = lerp(wYaw, clamp(relative(inRoll, yawMax, aim.follow.y, aim.sens) + aim.pull.y, -yawMax, yawMax), grip);
        wPitch = lerp(wPitch, clamp(relative(inPitch, pitchMax, aim.follow.x, aim.sens) + aim.pull.x, -pitchMax, pitchMax), grip);
      }
      const auto = steer ? 1 : grip;
      this.lean += (lerp(inRoll, clamp(wYaw / yawMax, -1, 1), auto) - this.lean) * (auto > 0 ? damp(10, dt) : 1);
      if (wPitch > 0) wPitch *= smoothstep(0, 0.35, limit - p);
      else wPitch *= smoothstep(0, 0.35, limit + p);

      // 地面が迫ったら、下げられる機首の角度を狭めていく。境目で急に効くと、低い的を狙うあいだ機首が上下に暴れる
      wPitch = Math.max(wPitch, (this.lowest(groundAhead, pitchMax) - p) * PULL.gain);
      wRoll = clamp((this.lean * MAX_BANK - this.bank) * 9, -s.rollRate, s.rollRate);
      if (flipped && this.barrelT <= 0) wRoll = s.rollRate * (this.bank > 0 ? -1 : 1);
    } else {
      // 手動: 左右 = ロール、上下 = 機首上げ下げ。宙返りも背面飛行もできる
      wPitch = inPitch * s.pitchRate * 1.12 * agility;
      wRoll = inRoll * s.rollRate * lerp(0.6, 1, low);
      wYaw = 0;
      if (aim && grip > 0) {
        const max = s.pitchRate * agility;
        wPitch = lerp(wPitch, clamp(relative(inPitch, max * 1.12, aim.follow.x, aim.sens) + aim.pull.x, -max * 1.12, max * 1.12), grip);
        wYaw = clamp(aim.follow.y + aim.pull.y, -max * 0.6, max * 0.6) * grip;
        wRoll *= lerp(1, lerp(aim.sens, 1, smoothstep(0.6, 0.95, Math.abs(inRoll))), grip);
      }
    }

    if (this.barrelT > 0) {
      this.barrelT -= dt;
      if (this.barrelT <= 0 && s.snap > 0) {
        // 機動フラップ: 回り終えたところから、速度と引き換えに鋭く曲がる
        this.snapT = 1;
        this.speed *= 0.87;
      }
      wRoll = (this.barrelDir * Math.PI * 2) / BARREL_TIME;
    }

    // マウス操縦では、加減速まで Pointer が決めているので、そのまま回す
    this.omega.x += (wPitch - this.omega.x) * (steer ? 1 : damp(15, dt));
    // 戻すときは速く止める。離したあとに流れると、狙った向きに合わせられない
    this.omega.y += (wYaw - this.omega.y) * (steer ? 1 : damp(Math.abs(wYaw) < Math.abs(this.omega.y) ? 20 : 12, dt));
    this.omega.z += (wRoll - this.omega.z) * damp(this.barrelT > 0 ? 40 : 22, dt);

    if (this.assist) {
      // 世界の上方向まわりに旋回し、水平な右軸まわりに機首を上げ下げする
      this.rotateWorld(this.tmp.set(0, 1, 0), -this.omega.y * dt);
      const h = this.heading;
      this.rotateWorld(this.tmp.set(Math.cos(h), 0, Math.sin(h)), this.omega.x * dt);
    } else {
      this.rotateWorld(this.right, this.omega.x * dt);
      // 手動に左右の操舵はないが、照準の補助が機体の軸まわりに少しだけ振る
      this.rotateWorld(this.up, -this.omega.y * dt);
    }
    this.syncAxes();
    this.rotateWorld(this.fwd, this.omega.z * dt);

    if (this.pos.y > CEILING && this.fwd.y > 0) {
      const h = this.heading;
      // 越えるほど強く押し戻す。一定だと、機首を上げ続ければどこまでも昇れてしまう
      this.rotateWorld(this.tmp.set(Math.cos(h), 0, Math.sin(h)), -0.9 * (1 + (this.pos.y - CEILING) / 150) * dt);
    }
    this.quat.normalize();
    this.syncAxes();

    // --- 速度の向きは機首に遅れて追従する ---
    this.tmp.copy(this.vel).normalize().lerp(this.fwd, damp(7.5, dt)).normalize();
    this.vel.copy(this.tmp).multiplyScalar(this.speed);
    this.pos.addScaledVector(this.vel, dt * this.drift);
    if (this.barrelT > 0) {
      const k = Math.sin((1 - this.barrelT / BARREL_TIME) * Math.PI);
      const h = this.heading;
      this.pos.x += Math.cos(h) * this.barrelDir * 115 * k * dt;
      this.pos.z += Math.sin(h) * this.barrelDir * 115 * k * dt;
    }

    const load = 1 + (Math.hypot(this.omega.x, this.omega.y) * this.speed) / 9.8 * 0.155;
    this.g += (clamp(load, 0, 9.9) - this.g) * damp(9, dt);

    this.surf.pitch += (inPitch - this.surf.pitch) * damp(20, dt);
    this.surf.roll += (clamp(wRoll / s.rollRate, -1, 1) - this.surf.roll) * damp(20, dt);
    this.surf.brake += ((input.brake ? 1 : 0) - this.surf.brake) * damp(6, dt);
  }

  /**
   * いまの高さで下げてよい、機首の角度の下限(rad)。ここから rate(rad/s)で引き起こせば、地面に触れずに済む。
   * 引き起こしに入るまでの遅れで下がるぶん(v sinθ T)と、弧を描いて下がるぶん(v(1-cosθ)/ω)から逆算する
   */
  private lowest(ground: number, rate: number) {
    const room = this.pos.y - Math.max(ground, 0) - PULL.clear;
    if (room <= 0) return 0.04 + clamp(-room / 80, 0, 1) * 0.8;
    const a = this.speed / Math.max(0.2, rate * PULL.effort), b = this.speed * PULL.lag, r = Math.hypot(a, b);
    return -(Math.atan2(a, b) + Math.asin(clamp((room - a) / r, -1, 1)));
  }

  /** 向きを直接決めて進む(神鳥の突進)。fwd は単位ベクトル、lean は翼の傾き -1..1 */
  steerTo(fwd: Vector3, lean: number, dt: number) {
    const from = this.tmp.copy(this.fwd).angleTo(fwd);
    this.lean += (lean - this.lean) * damp(8, dt);
    const h = Math.atan2(fwd.x, -fwd.z), p = Math.asin(clamp(fwd.y, -1, 1));
    this.quat.setFromAxisAngle(this.tmp.set(0, 1, 0), -h);
    this.quat.multiply(this.dq.setFromAxisAngle(this.tmp.set(1, 0, 0), p));
    this.quat.multiply(this.dq.setFromAxisAngle(this.tmp.set(0, 0, 1), -this.lean * MAX_BANK));
    this.syncAxes();
    this.omega.set(0, 0, 0);
    this.barrelT = 0;
    this.boosting = true;
    this.vel.copy(this.fwd).multiplyScalar(this.speed);
    this.pos.addScaledVector(this.vel, dt);
    this.g += (clamp(1 + ((from / dt) * this.speed) / 9.8 * 0.155, 0, 9.9) - this.g) * damp(9, dt);
  }

  syncAxes() {
    this.fwd.set(0, 0, -1).applyQuaternion(this.quat);
    this.right.set(1, 0, 0).applyQuaternion(this.quat);
    this.up.set(0, 1, 0).applyQuaternion(this.quat);
  }

  private rotateWorld(axis: Vector3, angle: number) {
    this.dq.setFromAxisAngle(axis, angle);
    this.quat.premultiply(this.dq);
  }
}
