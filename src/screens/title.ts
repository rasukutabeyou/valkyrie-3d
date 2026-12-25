import type { App } from '../app/app';
import type { Screen } from '../app/screen';
import { save } from '../data/save';
import { dueText, nudge } from '../ui/backup';
import { childMenu, h } from '../ui/dom';
import { FlybyBackdrop } from './backdrop';

export class TitleScreen implements Screen {
  readonly view = 'world' as const;
  readonly inset = true;
  readonly el: HTMLElement;
  private readonly bg: FlybyBackdrop;

  constructor(app: App) {
    this.bg = new FlybyBackdrop(app);
    app.audio.engine(null);
    this.el = h('div', { class: 'screen title' },
      h('div', { class: 'title-block' }, h('h1', { text: 'VALKYRIE' }), h('p', { text: '空母から飛び立つ、3D飛行アクション' })),
      childMenu(app, '', 'menu big'),
      save.due && nudge(app, dueText()));
  }
  prepare() { this.bg.prepare(); }
  update(dt: number) { this.bg.update(dt); }
}
