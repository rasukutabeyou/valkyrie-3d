import { Vector3 } from 'three';
import type { Aircraft, AimHelp, ControlInput } from './aircraft';
import { clamp, damp, lerp, smoothstep } from './noise';

/** 指した向きが機首から離れられる角度(rad)。左右 / 上下 */
const LEAD = { yaw: 1.4, pitch: 0.95 };
const MAX_EL = 1.1;
/** 機首が指した向きへ寄る強さ(1/s) */
const GAIN = 34;
/** 機首が回り始める・止まるときの鋭さ(rad/s^2)。止まるのに要る角度を逆算して、行きすぎる前に減速する */
const SNAP = 42;

/** これだけ動いたら、マウスで操縦を始める(rad) */
const WAKE = 0.005;

const STILL = { x: 0, y: 0 };

const wrap = (a: number) => a - Math.round(a / (Math.PI * 2)) * Math.PI * 2;

/** 上下か左右、片方の軸 */
class Axis {
  rate = 0;
  private fast = 0;
  private slow = 0;

  reset(rate: number) {
    this.rate = rate;
    this.fast = this.slow = 0;
  }

  /** gap: 指した向きまでの角度  speed: 手が動いている速さ  drift: 補助が指した向きを動かす速さ  max: 機体が回れる速さ */
  step(gap: number, speed: number, drift: number, max: number, dt: number) {
    // 敵を追って一定の速さで動かし続けているときだけ、その速さを先取りする。
    // 素早く振って止めるときに先取りすると、行きすぎて揺れる
    this.fast += (speed - this.fast) * damp(45, dt);
    this.slow += (speed - this.slow) * damp(9, dt);
    const steady = clamp(1 - Math.abs(this.fast - this.slow) / (0.4 * Math.abs(this.slow) + 0.02), 0, 1);
    const chase = Math.sign(gap) * Math.min(Math.abs(gap) * GAIN, Math.sqrt(2 * SNAP * Math.abs(gap)));
    const want = clamp(chase + this.slow * steady + drift, -max, max);
    this.rate += clamp(want - this.rate, -SNAP * dt, SNAP * dt);
    return this.rate;
  }
}

/**
 * マウス操縦。FPS の照準と同じように、マウスを動かしたぶんだけ「指した向き」が動き、機首がそれを追いかける。
 * - マウスを動かすまでは何もしない。キーだけで遊ぶ人の操縦は変わらない
 * - キーで操縦している間は手を離し、キーを離したら、そのときの機首の向きから引き継ぐ
 * - しばらくマウスに触れずにキーを使ったら、キーだけの操縦に戻る
 */
export class Pointer {
  active = false;
  /** 指した向き(方位と仰角、rad) */
  az = 0;
  el = 0;
  readonly dir = new Vector3(0, 0, -1);
  private readonly yaw = new Axis();
  private readonly pitch = new Axis();
  private readonly steer = { x: 0, y: 0 };
  /** 最後にマウスを動かしてからの時間(秒)と、触れただけの小さな動きの合計(rad) */
  private idle = Infinity;
  private nudge = 0;

  /** この計算の1歩で、マウスが操縦するかどうかを決める。x, y はマウスを動かした量(rad) */
  engage(c: Aircraft, input: ControlInput, x: number, y: number, dt: number) {
    // 机に触れた程度の動きでは始めない
    this.nudge = this.nudge * (1 - damp(4, dt)) + Math.hypot(x, y);
    this.idle = this.nudge > WAKE ? 0 : this.idle + dt;
    // 手動操縦はロールで曲がるので、向きを指す操作とは両立しない
    if (!c.assist || !input.look) {
      this.active = false;
      this.idle = Infinity;
    } else if (Math.abs(input.roll) > 0.02 || Math.abs(input.pitch) > 0.02) {
      this.active = false;
      if (this.idle > 4) this.idle = Infinity;
    } else if (!this.active && this.idle < Infinity) {
      this.active = true;
      this.az = c.heading;
      this.el = c.pitch;
      this.yaw.reset(0);
      this.pitch.reset(0);
      this.aim();
    }
    return this.active;
  }

  /** 機体の向きが急に変わったとき。次にマウスが動いたら、そのときの機首から始める */
  release() {
    this.active = false;
  }

  /** 指した向きを動かし、機首を動かす速さ(rad/s。x: 上 y: 右)を返す。base は、載っているものの動きを打ち消すぶん(砲手の席) */
  update(c: Aircraft, help: AimHelp | null, x: number, y: number, dt: number, base = STILL) {
    const grip = help?.grip ?? 0, speed = Math.hypot(x, y) / dt;
    // 敵の近くでは細かく動かせるようにする。素早く振ったときは、離れたいということなので弱めない
    const k = help ? lerp(1, lerp(help.sens, 1, smoothstep(1.5, 3.5, speed)), grip) : 1;
    // 照準の補助は、指した向きのほうにかける
    const ax = base.y + (help ? (help.follow.y + help.pull.y) * grip : 0), ay = base.x + (help ? (help.follow.x + help.pull.x) * grip : 0);
    const h = c.heading, p = c.pitch, max = c.turnRate;
    this.az = h + clamp(wrap(this.az + x * k + ax * dt - h), -LEAD.yaw, LEAD.yaw);
    this.el = clamp(clamp(this.el + y * k + ay * dt, p - LEAD.pitch, p + LEAD.pitch), -MAX_EL, MAX_EL);
    this.aim();
    this.steer.y = this.yaw.step(wrap(this.az - h), (x * k) / dt, ax, max.yaw, dt);
    this.steer.x = this.pitch.step(this.el - p, (y * k) / dt, ay, max.pitch, dt);
    return this.steer;
  }

  private aim() {
    const ce = Math.cos(this.el);
    this.dir.set(Math.sin(this.az) * ce, Math.sin(this.el), -Math.cos(this.az) * ce);
  }
}
