import type { App } from '../app/app';
import type { Screen } from '../app/screen';
import { childMenu, panelScreen } from '../ui/dom';
import { FlybyBackdrop } from './backdrop';

/** 「その他」以下で共通の背景。子画面へ移っても映像が途切れないよう、使い回す */
let shared: { app: App; bg: FlybyBackdrop } | null = null;

export abstract class ExtrasBase implements Screen {
  readonly view = 'world' as const;
  readonly inset = true;
  abstract readonly el: HTMLElement;
  readonly prepare?: () => void;
  constructor(protected readonly app: App) {
    app.audio.engine(null);
    const keep = shared?.app === app && app.path.startsWith('extras');
    if (!keep) {
      shared = { app, bg: new FlybyBackdrop(app) };
      this.prepare = () => shared!.bg.prepare();
    }
  }
  update(dt: number) { shared!.bg.update(dt); }
}

export class ExtrasScreen extends ExtrasBase {
  readonly el: HTMLElement;
  constructor(app: App) {
    super(app);
    this.el = panelScreen(app, 'extras', { body: [childMenu(app, 'extras')] }).el;
  }
}
