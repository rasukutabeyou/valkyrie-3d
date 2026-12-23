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
    const { el } = this, { hangar } = this.app;
    const p = el.querySelector('.panel')!.getBoundingClientRect(), d = el.querySelector('.detail')?.getBoundingClientRect();
    if (p.width > innerWidth * 0.8) hangar.setRoom(0, 0, innerWidth, p.top);
    else hangar.setRoom(p.right, 0, innerWidth - p.right - parseFloat(getComputedStyle(el).paddingRight), d && d.left >= p.right - 1 ? d.top : innerHeight);
  }
}
