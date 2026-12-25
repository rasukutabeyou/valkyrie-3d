import type { App } from '../app/app';
import { childMenu, panelScreen } from '../ui/dom';
import { FlybyBacked } from './base';

export class ExtrasScreen extends FlybyBacked {
  readonly el: HTMLElement;
  constructor(app: App) {
    super(app, 'extras');
    this.el = panelScreen(app, 'extras', { body: [childMenu(app, 'extras')] }).el;
  }
}
