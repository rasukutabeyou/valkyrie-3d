import type { SupplyId } from '../data/supplies';
import { neutralInput, type ControlInput } from '../sim/aircraft';
import { clamp } from '../sim/noise';
import { KeyAxis } from './keyaxis';

export type Action = 'launch' | 'pause' | 'view' | 'return' | 'seat' | SupplyId;

const ACTIONS: Record<string, Action> = {
  Space: 'launch', KeyP: 'pause', KeyV: 'view', Enter: 'return', KeyG: 'seat', Digit1: 'smoke', Digit2: 'booster', Numpad1: 'smoke', Numpad2: 'booster',
};
const PAD_ACTIONS: Record<number, Action> = { 0: 'launch', 3: 'view', 8: 'return', 9: 'pause', 13: 'seat', 14: 'smoke', 15: 'booster' };

/** 注視を押して、これより早く離したら、狙う敵の切り替えとみなす(秒) */
export const TAP = 0.2;

/** キーボード、ゲームパッド、タッチをひとつの操縦入力にまとめる */
export class Input {
  readonly touch = { x: 0, y: 0, boost: false, brake: false, gun: false, focus: false };
  private readonly keys = new Set<string>();
  private readonly actions: Action[] = [];
  private barrel = 0;
  private missile = false;
  private flare = false;
  private ult = false;
  private next = false;
  /** 注視を押し続けている秒数と、次にホイールが効くまで(秒) */
  focusFor = 0;
  private wheelT = 0;
  /** 押しているマウスのボタン(PointerEvent.buttons と同じ並び。1: 左 2: 右 4: 中) */
  private mouse = 0;
  private padPrev: boolean[] = [];
  private readonly ax = new KeyAxis(0.24);
  private readonly ay = new KeyAxis(0.32);
  invert = false;
  /** マウスを画面に固定しているか。固定している間だけ、動きを操縦に使う */
  captured = false;
  /** マウスを1画素動かしたときに、狙う向きが動く角度(rad) */
  mouseGain = 0;
  private readonly moved = { x: 0, y: 0 };
  /** A/D だけで旋回するときの上限 0..1。Space か C を足すと 1 になる */
  rollCap = 0.47;

  constructor() {
    addEventListener('keydown', (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      this.keys.add(e.code);
      if (e.code === 'KeyQ') this.barrel = -1;
      if (e.code === 'KeyE') this.barrel = 1;
      if (e.code === 'KeyK') this.missile = true;
      if (e.code === 'KeyF' || e.code === 'KeyL') this.flare = true;
      if (e.code === 'KeyX') this.ult = true;
      const a = ACTIONS[e.code];
      if (a) this.actions.push(a);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => { this.keys.clear(); this.mouse = 0; });
    // ホイールで、狙う敵を替える。1回の操作で何度も届くので、間を空ける
    addEventListener('wheel', () => {
      if (!this.captured || this.wheelT > 0) return;
      this.next = true;
      this.wheelT = 0.25;
    }, { passive: true });
    // 2つ押したうちの1つを離したときは、pointerup ではなく pointermove で届く
    const release = (e: PointerEvent) => { if (e.pointerType === 'mouse') this.mouse &= e.buttons; };
    addEventListener('pointerup', release);
    addEventListener('pointermove', release);
  }

  press(a: Action) {
    this.actions.push(a);
  }
  roll(dir: number) {
    this.barrel = dir;
  }
  /** 飛行画面の上でマウスのボタンが変わった。bits は PointerEvent.buttons */
  mouseButtons(bits: number) {
    if (bits & 2 && !(this.mouse & 2)) this.missile = true;
    this.mouse = bits;
  }
  /** マウスを動かした。まれに届く、とびぬけて大きな値(ブラウザの不具合)は抑える */
  mouseMove(dx: number, dy: number) {
    if (!this.captured) return;
    this.moved.x += clamp(dx, -250, 250);
    this.moved.y += clamp(dy, -250, 250);
  }
  fireMissile() {
    this.missile = true;
  }
  dropFlare() {
    this.flare = true;
  }
  fireUlt() {
    this.ult = true;
  }
  /** 溜まった単発操作を取り出す */
  take(): Action[] {
    return this.actions.splice(0);
  }
  /** 画面が変わったときに、前の画面の入力を持ち越さない */
  reset() {
    this.actions.length = 0;
    this.barrel = 0;
    this.missile = this.flare = this.ult = this.next = false;
    this.focusFor = 0;
    this.mouse = 0;
    this.moved.x = this.moved.y = 0;
    this.ax.reset();
    this.ay.reset();
    Object.assign(this.touch, { x: 0, y: 0, boost: false, brake: false, gun: false, focus: false });
  }
  get lookBack() {
    return this.keys.has('KeyB') || (this.pad()?.buttons[11]?.pressed ?? false);
  }

  /** 敵の注視。押している間だけ */
  get focus() {
    return this.keys.has('KeyR') || !!(this.mouse & 4) || this.touch.focus || (this.pad()?.buttons[10]?.pressed ?? false);
  }

  private pad() {
    return navigator.getGamepads?.().find((p) => p?.connected && p.mapping === 'standard') ?? null;
  }

  poll(dt: number): ControlInput {
    const on = (...c: string[]) => c.some((k) => this.keys.has(k));
    let x = (on('KeyD', 'ArrowRight') ? 1 : 0) - (on('KeyA', 'ArrowLeft') ? 1 : 0);
    let y = (on('KeyW', 'ArrowUp') ? 1 : 0) - (on('KeyS', 'ArrowDown') ? 1 : 0);
    const full = on('Space', 'KeyC');
    x = this.ax.update(x, dt, this.rollCap, full) + this.touch.x;
    y = this.ay.update(y, dt, 1, full) + this.touch.y;

    const out = neutralInput();
    out.boost = on('ShiftLeft', 'ShiftRight') || this.touch.boost;
    out.brake = on('KeyC') || this.touch.brake;
    out.barrel = this.barrel;
    this.barrel = 0;
    out.gun = on('KeyJ') || !!(this.mouse & 1) || this.touch.gun;
    out.missile = this.missile;
    out.flare = this.flare;
    out.ult = this.ult;
    this.missile = this.flare = this.ult = false;
    this.wheelT -= dt;
    // 注視: 押し続けると敵を見る。すぐ離すと、狙う敵を替える
    if (this.focus) this.focusFor += dt;
    else {
      if (this.focusFor > 0 && this.focusFor < TAP) this.next = true;
      this.focusFor = 0;
    }
    out.next = this.next;
    this.next = false;
    if (this.captured) out.look = { x: this.moved.x * this.mouseGain, y: -this.moved.y * this.mouseGain * (this.invert ? -1 : 1) };
    this.moved.x = this.moved.y = 0;

    const p = this.pad();
    if (p) {
      const dz = (v: number) => (Math.abs(v) < 0.14 ? 0 : (v - Math.sign(v) * 0.14) / 0.86);
      const curve = (v: number) => v * Math.abs(v) * 0.5 + v * 0.5;
      x += curve(dz(p.axes[0]));
      y -= curve(dz(p.axes[1]));
      out.boost ||= p.buttons[7].value > 0.3;
      out.brake ||= p.buttons[6].value > 0.3;
      out.gun ||= p.buttons[0].pressed;
      p.buttons.forEach((b, i) => {
        if (b.pressed && !this.padPrev[i]) {
          if (i === 4) out.barrel = -1;
          else if (i === 5) out.barrel = 1;
          else if (i === 1) out.missile = true;
          else if (i === 2) out.flare = true;
          else if (i === 12) out.ult = true;
          if (PAD_ACTIONS[i]) this.actions.push(PAD_ACTIONS[i]);
        }
        this.padPrev[i] = b.pressed;
      });
    }
    out.roll = clamp(x, -1, 1);
    out.pitch = clamp(this.invert ? -y : y, -1, 1);
    return out;
  }
}
