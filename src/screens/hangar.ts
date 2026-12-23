import type { App } from '../app/app';
import { computeBuild, partById, SLOTS, statsFor, type PartSlot } from '../data/parts';
import { save } from '../data/save';
import { arrowFocus, childMenu, foldable, h, panelScreen, statBars } from '../ui/dom';
import { ultStats } from '../ui/ult-stats';
import { HangarBacked } from './base';
import { customAt } from './custom';

export class HangarMenuScreen extends HangarBacked {
  readonly el: HTMLElement;
  constructor(app: App) {
    super(app);
    const l = save.data.loadout, b = computeBuild(l);
    const name = (s: PartSlot) => partById(l[s]).name;
    /** 押すと、その項目のカスタムを開く */
    const tile = (id: PartSlot, label: string) => h('button', { class: 'tile', onclick: () => {
      customAt.slot = id === 'mod' ? 'ult' : id;
      app.audio.confirm();
      void app.go('hangar/custom');
    } }, h('span', { text: label }), h('b', {}, ...foldable(name(id))));
    const group = (label: string, stats: ReturnType<typeof statsFor>) => [h('h2', { text: label }), statBars(stats)];
    const p = panelScreen(app, 'hangar', {
      body: [
        childMenu(app, 'hangar', 'menu two'),
        h('h2', { text: '現在の構成(押すと付け替え)' }),
        h('div', { class: 'tiles' }, ...SLOTS.flatMap((s) => [tile(s.id, s.name), ...(s.id === 'ult' ? [tile('mod', 'ULT の改造')] : [])])),
        ...group('飛行', statsFor('body', b)),
        ...group(`機関銃: ${name('gun')}`, statsFor('gun', b)),
        ...group(`ミサイル: ${name('missile')}`, statsFor('missile', b)),
        ...group(`ULT: ${name('ult')}(${name('mod')})`, ultStats(l.ult, l.mod)),
      ],
      footer: [h('button', { class: 'btn', text: '戦闘準備へ', onclick: () => { app.audio.confirm(); void app.go('sortie'); } })],
    });
    arrowFocus(p.panel);
    this.el = p.el;
  }
  enter() {
    super.enter();
    this.app.applyLoadout();
    this.focus('overview');
  }
}
