import { Matrix4, Quaternion, Vector3 } from 'three';
import { clamp, damp, lerp, smoothstep } from '../sim/noise';

export interface ChaseTarget {
  pos: Vector3;
  quat: Quaternion;
  speed: number;
  boosting: boolean;
  /** 減速板の開き 0..1 */
  brake: number;
  rolling: boolean;
  assist: boolean;
  /** 機体の大きさに合わせて、標準より引く距離(m) */
  extra?: number;
  /** 全体の大きさの倍率。大きくした母艦の甲板にいる間は、機体と同じだけ引く */
  size?: number;
}

const WORLD_UP = new Vector3(0, 1, 0);
const SUB = 1 / 120;
/** 向きのばねの固さ。大きいほど機体に密着し、小さいほど細かい動きを吸収する */
const STIFF = 6.5;
/** 続けて旋回している間に、機体の動きを先取りする割合。遅れを一定に保つ */
const LEAD = 0.6;
/** 水平線が傾く速さの上限(rad/s) */
const MAX_LEVEL = 1.1;
/** 画面が回る速さの上限(rad/s) */
const MAX_TURN = 3.4;

/**
 * 追従カメラ。画面酔いを防ぐため、機体の回転をそのままは追わない。
 * - 向き: 臨界減衰のばねで追う。すばやい当て舵は機体だけが動き、画面には伝わらない
 * - 傾き: 機体の傾きの一部(tilt)だけを、ゆっくり反映する。水平線が安定する
 */
export class ChaseRig {
  readonly pos = new Vector3();
  readonly quat = new Quaternion();
  /** 画面が回る速さ(rad/s)。周辺を暗くする強さに使う */
  turn = 0;
  tilt = 0.3;

  private readonly dir = new Vector3(0, 0, -1);
  private readonly up = new Vector3(0, 1, 0);
  private readonly w = new Vector3();
  private readonly lead = new Vector3();
  private readonly prevFwd = new Vector3(0, 0, -1);
  private readonly fwd = new Vector3();
  private readonly cUp = new Vector3();
  private readonly want = new Vector3();
  private readonly right = new Vector3();
  private readonly v = new Vector3();
  private readonly q = new Quaternion();
  private readonly m = new Matrix4();
  private back = 20;
  private size = 1;
  private side = 0;
  private rise = 0;
  private inverted = 0;
  private focused = false;

  snap(t: ChaseTarget) {
    this.fwd.set(0, 0, -1).applyQuaternion(t.quat);
    this.dir.copy(this.fwd);
    this.prevFwd.copy(this.fwd);
    this.up.set(0, 1, 0).applyQuaternion(t.quat);
    this.w.set(0, 0, 0);
    this.lead.set(0, 0, 0);
    this.back = 20 + (t.extra ?? 0);
    this.side = this.rise = this.inverted = 0;
    this.size = t.size ?? 1;
    this.place(t.pos);
  }

  /** focus を渡すと、機首ではなくその地点のほうを向く(敵の注視) */
  update(t: ChaseTarget, dt: number, lookBack = false, focus: Vector3 | null = null) {
    if (dt > 0) {
      if (focus) this.fwd.subVectors(focus, t.pos).normalize();
      else this.fwd.set(0, 0, -1).applyQuaternion(t.quat);
      if (!!focus !== this.focused || (focus && this.fwd.angleTo(this.prevFwd) > 0.3)) {
        // 向く先が切り替わった瞬間(注視の入り切りと、注視する敵の交代)の飛びを、旋回の先取りに混ぜない
        this.focused = !!focus;
        this.prevFwd.copy(this.fwd);
      }
      this.cUp.set(0, 1, 0).applyQuaternion(t.quat);
      // 機体の旋回の速さ。続けて曲がっている間は、その一部を先取りして遅れすぎを防ぐ
      this.v.copy(this.prevFwd).cross(this.fwd).multiplyScalar(1 / dt);
      this.lead.lerp(this.v, damp(3, dt));
      this.prevFwd.copy(this.fwd);
      const n = Math.ceil(dt / SUB);
      for (let i = 0; i < n; i++) this.spring(dt / n);
      this.level(t, dt);

      const speedK = smoothstep(180, 560, t.speed);
      this.back = lerp(this.back, 19 + (t.extra ?? 0) + speedK * 4 + (t.boosting ? 3 : 0) - t.brake * 3.5, damp(3, dt));
      this.right.copy(this.dir).cross(this.up);
      this.side = lerp(this.side, clamp(this.lead.dot(this.up) * 1.5, -2.6, 2.6), damp(3, dt));
      this.rise = lerp(this.rise, clamp(-this.lead.dot(this.right) * 1.1, -1.8, 1.8), damp(3, dt));
      this.turn = this.w.length();
    }
    this.size = t.size ?? 1;
    this.place(t.pos, lookBack);
  }

  private spring(dt: number) {
    const err = this.v.copy(this.dir).cross(this.fwd);
    const s = err.length(), c = this.dir.dot(this.fwd);
    if (s > 1e-6) err.multiplyScalar(Math.atan2(s, c) / s);
    // ずれが小さいうちは弱く引く。小刻みな操作は、画面ではなく機体の動きとして見せる
    const pull = 0.3 + 0.7 * smoothstep(0.02, 0.2, s);
    this.w.addScaledVector(err, STIFF * STIFF * pull * dt);
    this.w.addScaledVector(this.w, -2 * STIFF * dt).addScaledVector(this.lead, 2 * STIFF * LEAD * dt);
    let a = this.w.length();
    if (a < 1e-7) return;
    // 注視で大きく振り向くときも、画面が回る速さには上限を付ける
    if (a > MAX_TURN) {
      this.w.multiplyScalar(MAX_TURN / a);
      a = MAX_TURN;
    }
    this.q.setFromAxisAngle(this.v.copy(this.w).divideScalar(a), a * dt);
    this.dir.applyQuaternion(this.q).normalize();
    this.up.applyQuaternion(this.q);
  }

  private level(t: ChaseTarget, dt: number) {
    let share = t.rolling ? 0 : this.tilt;
    if (!t.assist) {
      // 宙返りや背面飛行のあいだは、上下が急に入れ替わらないよう機体に合わせる
      this.inverted += ((this.cUp.y < -0.15 && !t.rolling ? 1 : 0) - this.inverted) * damp(1.6, dt);
      share = Math.max(share, this.inverted, smoothstep(0.7, 0.93, Math.abs(this.dir.y)));
    }
    this.want.copy(WORLD_UP).multiplyScalar(1 - share).addScaledVector(this.cUp, share);
    this.want.addScaledVector(this.dir, -this.want.dot(this.dir));
    this.up.addScaledVector(this.dir, -this.up.dot(this.dir)).normalize();
    if (this.want.lengthSq() < 1e-3) return;
    this.want.normalize();
    const ang = Math.atan2(this.v.copy(this.up).cross(this.want).dot(this.dir), this.up.dot(this.want));
    this.up.applyQuaternion(this.q.setFromAxisAngle(this.dir, clamp(ang * damp(2.2, dt), -MAX_LEVEL * dt, MAX_LEVEL * dt))).normalize();
  }

  private place(p: Vector3, lookBack = false) {
    const f = lookBack ? -1 : 1, z = this.size;
    this.right.copy(this.dir).cross(this.up).normalize();
    this.pos.copy(p).addScaledVector(this.dir, -this.back * f * z).addScaledVector(this.up, (4.3 + this.rise) * z).addScaledVector(this.right, this.side * z);
    this.v.copy(p).addScaledVector(this.up, (lookBack ? 1 : 2.2 + this.rise * 0.5) * z).addScaledVector(this.dir, lookBack ? 0 : 60 * z);
    this.quat.setFromRotationMatrix(this.m.lookAt(this.pos, this.v, this.up));
  }
}
