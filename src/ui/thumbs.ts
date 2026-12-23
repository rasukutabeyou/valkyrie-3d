/** 親指2本の動きの計算。画面(DOM)を知らないので、テストできる。単位は px */

export interface Pad {
  id: string;
  /** 中心と半径 */
  x: number;
  y: number;
  r: number;
  /** hub: 中心  inner: 中心から滑らせて届く内側の輪  outer: 直接押したときだけ効く外側の輪 */
  ring: 'hub' | 'inner' | 'outer';
  /** true: 押している間ずっと効く  false: 押した瞬間に1回だけ */
  hold: boolean;
}

/** 円から外れていても、ここまでは押したとみなす距離 */
const SLACK = 11;
/** 滑らせたときは、円に入ったら効き、ここまで離れたら切れる。境目で細かく切り替わらないよう、差を付ける */
const SLIDE = { enter: 2, leave: 10 };

/** 円の縁までの距離。中にいれば負 */
const gap = (p: Pad, x: number, y: number) => Math.hypot(p.x - x, p.y - y) - p.r;

/** 指に近いボタン。どれからも離れていれば null */
export function pick(pads: Pad[], x: number, y: number, slack = SLACK): Pad | null {
  let best: Pad | null = null;
  for (const p of pads) {
    const g = gap(p, x, y);
    if (g <= slack) [best, slack] = [p, g];
  }
  return best;
}

/** 右手のボタン。指ごとに、押し始めたボタンと、滑らせて乗ったボタンを覚える */
export class Buttons {
  pads: Pad[] = [];
  private readonly fingers = new Map<number, { first: Pad; over: Pad | null }>();

  /** tap は、押した瞬間だけ効くボタンが押されたときに呼ばれる。slid は、滑らせて乗ったとき */
  constructor(private readonly tap: (id: string, slid: boolean) => void) {}

  /** ボタンを押したら true */
  down(id: number, x: number, y: number) {
    const first = pick(this.pads, x, y);
    if (!first) return false;
    this.fingers.set(id, { first, over: null });
    if (!first.hold) this.tap(first.id, false);
    return true;
  }

  move(id: number, x: number, y: number) {
    const f = this.fingers.get(id);
    if (!f) return;
    if (f.over && gap(f.over, x, y) > SLIDE.leave) f.over = null;
    // 押した瞬間に効くもの(ミサイル)は、押し続けるボタンから滑らせたときだけ。ULT から指を戻す途中で撃たないように
    const next = pick(this.pads.filter((p) => p !== f.first && p.ring !== 'outer' && (p.hold || f.first.hold)), x, y, SLIDE.enter);
    if (!next || next === f.over) return;
    f.over = next;
    if (!next.hold) this.tap(next.id, true);
  }

  up(id: number) {
    this.fingers.delete(id);
  }

  clear() {
    this.fingers.clear();
  }

  /** 指が乗っているボタン */
  get touched() {
    return new Set([...this.fingers.values()].flatMap((f) => (f.over ? [f.first.id, f.over.id] : [f.first.id])));
  }
}

/** 左手の操縦桿。触れた所が中心になり、端より外へ出た指には、台が付いていく */
export class Stick {
  /** 押している指。null なら離している */
  id: number | null = null;
  /** 中心と、倒した量 -1..1(下が正) */
  cx = 0;
  cy = 0;
  x = 0;
  y = 0;

  /** reach は、倒しきるまでの距離 */
  constructor(public reach = 53) {}

  /** at を渡すと、そこを中心にする(固定式) */
  down(id: number, x: number, y: number, at: { x: number; y: number } | null = null) {
    this.id = id;
    this.cx = at?.x ?? x;
    this.cy = at?.y ?? y;
    this.lean(x, y, false);
  }

  move(id: number, x: number, y: number, follow: boolean) {
    if (id === this.id) this.lean(x, y, follow);
  }

  up(id: number) {
    if (id === this.id) this.clear();
  }

  clear() {
    this.id = null;
    this.x = this.y = 0;
  }

  private lean(x: number, y: number, follow: boolean) {
    const dx = x - this.cx, dy = y - this.cy, over = Math.max(1, Math.hypot(dx, dy) / this.reach);
    this.x = dx / this.reach / over;
    this.y = dy / this.reach / over;
    if (!follow) return;
    // 台を引きずっておくと、逆へ切り返した瞬間から効く
    this.cx = x - this.x * this.reach;
    this.cy = y - this.y * this.reach;
  }
}
