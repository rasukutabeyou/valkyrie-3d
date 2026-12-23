import type { App } from '../app/app';
import { computeBuild, partById, SLOTS, statsFor } from '../data/parts';
import { save } from '../data/save';
import { childMenu, h, panelScreen, statBars } from '../ui/dom';
import { HangarBacked } from './base';

export class HangarMenuScreen extends HangarBacked {
  readonly el: HTMLElement;
  constructor(app: App) {
    super(app);
    const l = save.data.loadout;
    this.el = panelScreen(app, 'hangar', {
      body: [
        childMenu(app, 'hangar'),
        h('h2', { text: '現在の構成' }),
        h('ul', { class: 'spec' }, ...SLOTS.map((s) => h('li', {}, h('span', { text: s.name }), h('b', { text: partById(l[s.id]).name })))),
        statBars(statsFor('body', computeBuild(l))),
      ],
      footer: [h('button', { class: 'btn', text: '戦闘準備へ', onclick: () => { app.audio.confirm(); void app.go('sortie'); } })],
    }).el;
  }
  enter() {
    super.enter();
    this.app.applyLoadout();
    this.focus('overview');
  }
}
