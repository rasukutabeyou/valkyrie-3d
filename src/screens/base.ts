import type { App } from '../app/app';
import type { HangarFocus } from '../render/hangar';
import type { Screen } from '../app/screen';
import { save } from '../data/save';
import { nudge } from '../ui/backup';
import { FlybyBackdrop } from './backdrop';

let shared: { app: App; bg: FlybyBackdrop } | null = null;

/** 背景に飛行の映像を使う画面の共通処理。root は一番上の画面(その他、ゲーム設定)で、その中を移る間は、映像を途切れさせない */
export abstract class FlybyBacked implements Screen {
  readonly view = 'world' as const;
  readonly inset = true;
  abstract readonly el: HTMLElement;
  readonly prepare?: () => void;

  constructor(protected readonly app: App, root: string) {
    app.audio.engine(null);
    if (shared?.app === app && app.path.split('/')[0] === root) return;
    shared = { app, bg: new FlybyBackdrop(app) };
    this.prepare = () => shared!.bg.prepare();
  }
  update(dt: number) { shared!.bg.update(dt); }
}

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

  /** 機体のレベルを上げたあとに呼ぶ。セーブの書き出しを勧める帯を、機体の上に出す */
  protected leveled() {
    if (!save.due) return;
    this.el.querySelector('.nudge')?.remove();
    this.el.querySelector('.panel')!.append(nudge(this.app, 'セーブを\u200b書き出して\u200bおきましょう'));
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
