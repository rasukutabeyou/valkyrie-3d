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
    // 機体を選ぶ札は、枠が低いときだけ機体に重なるので、そのときは札の右から先を使う
    const left = tabs.bottom > bottom / 2 ? tabs.right : under ? 0 : p.right;
    this.app.hangar.setRoom(left, 0, innerWidth - left - (under ? 0 : parseFloat(getComputedStyle(el).paddingRight)), bottom);
  }
}
