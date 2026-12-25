import { Vector3 } from 'three';
import type { AimHelp, ControlInput } from './aircraft';
import { leadPoint, type Fighter } from './fighter';
import { clamp, damp, lerp, smoothstep } from './noise';
import type { Pointer } from './pointer';

/** 照準の補助の強さ。FPS のエイムアシストと同じように、近くの敵にだけ働く */
export interface AimLevel {
  /** 設定に保存する値 */
  level: number;
  name: string;
  /** 効く範囲(rad)。照準の先がこの角度より外にあるときは何もしない */
  cone: number;
  /** 敵の動きを機首が自動で追う割合。[撃っていないとき, 撃っているとき] */
  follow: [number, number];
  /** ずれを詰める速さの上限(rad/s)。[撃っていないとき, 撃っているとき] */
  pull: [number, number];
  /** 弾道を寄せる角度(rad) */
  bend: number;
}

export const AIM_LEVELS: AimLevel[] = [
  // なし でも、敵の近くで操作を細かくする設定(狙うときの感度)だけは効かせる
  { level: 0, name: 'なし', cone: 0.15, follow: [0, 0], pull: [0, 0], bend: 0 },
  { level: 0.5, name: '弱い', cone: 0.13, follow: [0.3, 0.6], pull: [0.04, 0.25], bend: 0.02 },
  { level: 1, name: '標準', cone: 0.19, follow: [0.5, 0.88], pull: [0.09, 0.6], bend: 0.036 },
  { level: 1.5, name: '強い', cone: 0.26, follow: [0.85, 1], pull: [0.25, 0.9], bend: 0.05 },
];

export const aimLevel = (v: number) => AIM_LEVELS.reduce((a, b) => (Math.abs(b.level - v) < Math.abs(a.level - v) ? b : a));

/** 機銃の照準を助ける。操縦そのものは Aircraft が行い、ここは「どれだけ助けるか」だけを決める */
export class AimAssist {
  /** 設定で選んだ強さと、ULT で一時的に置き換わる強さ */
  base: AimLevel;
  over: AimLevel | null = null;
  /** 敵を狙っているときの操作の強さ 0..1 */
  sens = 0.4;
  private readonly help: AimHelp = { grip: 0, follow: { x: 0, y: 0 }, pull: { x: 0, y: 0 }, sens: 1, share: 0 };
  private readonly dir = new Vector3();
  private readonly last = new Vector3();
  /** 照準の先が見える方向の、回る速さ(世界座標、rad/s) */
  private readonly spin = new Vector3();
  private readonly v = new Vector3();
  private seen = false;
  private fire = 0;

  constructor(level: number) {
    this.base = aimLevel(level);
  }

  get kind() {
    return this.over ?? this.base;
  }

  /** いまの効き 0..1 */
  get grip() {
    return this.help.grip;
  }

  release() {
    this.seen = false;
    this.help.grip = 0;
    return null;
  }

  /** at を渡すと、機首ではなくマウスで指した向きを、敵へ寄せる */
  update(me: Fighter, foe: Fighter, input: ControlInput, dt: number, at: Pointer | null = null): AimHelp | null {
    const k = this.kind, c = me.nose, o = this.help, range = me.reach;
    if (!foe.alive) return this.release();
    leadPoint(me, foe, this.dir).sub(c.pos);
    const dist = this.dir.length();
    if (dist > range * 1.2) return this.release();
    this.dir.divideScalar(dist || 1);

    // 見える方向が回る速さ。細かな揺れはならす
    if (this.seen) {
      this.v.crossVectors(this.last, this.dir).divideScalar(dt);
      this.spin.lerp(this.v, damp(16, dt));
    } else this.spin.set(0, 0, 0);
    this.last.copy(this.dir);
    this.seen = true;

    this.fire += ((input.gun || me.sight !== me.gun ? 1 : 0) - this.fire) * damp(12, dt);
    const off = this.dir.angleTo(at ? at.dir : c.fwd);
    // 撃っている間は、少し外れたところからでも捕まえる
    const cone = k.cone * me.kit.cone * (1 + 0.35 * this.fire);
    const near = (1 - smoothstep(cone * 0.5, cone, off)) * (1 - smoothstep(range * 0.95, range * 1.2, dist));
    o.grip += (near - o.grip) * damp(14, dt);
    if (o.grip < 0.01 && near <= 0) {
      o.grip = 0;
      return null;
    }
    o.sens = this.sens;

    // ずれと速さを、操縦の軸で測る
    let ex: number, ey: number, rx: number, ry: number;
    if (c.assist) {
      const h = at ? at.az : c.heading, cs = Math.cos(h), sn = Math.sin(h), flat = Math.max(0.2, 1 - this.dir.y * this.dir.y);
      ey = Math.atan2(this.dir.x * cs + this.dir.z * sn, this.dir.x * sn - this.dir.z * cs);
      ex = Math.asin(clamp(this.dir.y, -1, 1)) - (at ? at.el : c.pitch);
      ry = -this.spin.y / flat;
      rx = this.spin.x * cs + this.spin.z * sn;
    } else {
      const ahead = this.dir.dot(c.fwd);
      ex = Math.atan2(this.dir.dot(c.up), ahead);
      ey = Math.atan2(this.dir.dot(c.right), ahead);
      rx = this.spin.dot(c.right);
      ry = -this.spin.dot(c.up);
    }
    const share = (o.share = lerp(k.follow[0], k.follow[1], this.fire));
    o.follow.x = clamp(rx, -1.4, 1.4) * share;
    o.follow.y = clamp(ry, -1.4, 1.4) * share;

    const gap = Math.hypot(ex, ey), rate = Math.min(lerp(k.pull[0], k.pull[1], this.fire), gap * 4) / (gap || 1);
    // 敵から離れようとする操作には逆らわない
    const yields = (pull: number, cmd: number) => (pull * cmd < 0 ? pull * (1 - Math.min(1, Math.abs(cmd) * 1.8)) : pull);
    // マウスは、毎秒1.2ラジアンで振ったときを全力とみなす
    const mx = at && input.look ? input.look.x / dt / 1.2 : input.roll, my = at && input.look ? input.look.y / dt / 1.2 : input.pitch;
    o.pull.x = yields(ex * rate, my);
    o.pull.y = yields(ey * rate, mx);
    return o;
  }
}
