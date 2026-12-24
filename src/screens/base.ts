import type { App } from '../app/app';
import type { HangarFocus } from '../render/hangar';
import type { Screen } from '../app/screen';

/** 背景に格納庫を使う画面の共通処理。ドラッグで機体を回せる */
export abstract class HangarBacked implements Screen {
  readonly view = 'hangar' as const;
  readonly inset = true;
  abstract readonly el: HTMLElement;
  private drag: { x: number; y: number } | null = null;

  constructor(protected readonly app: App) {}

  protected focus(f: HangarFocus) {
    this.app.hangar.setFocus(f);
  }

  enter() {
    this.app.audio.engine(null);
    const el = this.el;
    el.addEventListener('pointerdown', (e) => {
      if (e.target !== el) return;
      this.drag = { x: e.clientX, y: e.clientY };
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!this.drag) return;
      this.app.hangar.orbit(e.clientX - this.drag.x, e.clientY - this.drag.y);
      this.drag = { x: e.clientX, y: e.clientY };
    });
    const end = () => (this.drag = null);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  /** 機体を見せる枠を伝える。板のほかに、機体の下へ重ねた説明の欄と、右端の切り欠き(横向きのスマホ)も除く */
  update(_dt: number) {
    const { el } = this, box = (q: string) => el.querySelector(q)?.getBoundingClientRect();
    const p = box('.panel')!, d = box('.detail'), tabs = box('.plane-tabs')!, under = p.width > innerWidth * 0.8;
    const bottom = under ? p.top : d && d.left >= p.right - 1 ? d.top : innerHeight;
    // 機体を選ぶ札に隠れないよう、低い枠では札の右に、横向きのスマホの高い枠では札の下に収める。PC では札が小さいので、そのまま
    const low = tabs.bottom > bottom / 2, left = low ? tabs.right : under ? 0 : p.right, top = !low && tabs.bottom > bottom / 3 ? tabs.bottom : 0;
    this.app.hangar.setRoom(left, top, innerWidth - left - (under ? 0 : parseFloat(getComputedStyle(el).paddingRight)), bottom - top);
  }
}
