import type { App } from '../app/app';
import { PLANES } from '../data/fleet';
import { computeBuild, partById, SLOTS, statsFor, type PartSlot } from '../data/parts';
import { save } from '../data/save';
import { arrowFocus, childMenu, foldable, h, panelScreen, statBars } from '../ui/dom';
import { bodyName, planeTabs } from '../ui/planes';
import { ultStats } from '../ui/ult-stats';
import { HangarBacked } from './base';
import { customAt } from './custom';

export class HangarMenuScreen extends HangarBacked {
  readonly el: HTMLElement;
  constructor(app: App) {
    super(app);
    const menu = childMenu(app, 'hangar', 'menu two');
    const p = panelScreen(app, 'hangar', {
      body: [menu],
      footer: [h('button', { class: 'btn', text: '戦闘へ', onclick: () => { app.audio.confirm(); void app.go('sortie'); } })],
    });
    /** 選んでいる機体の構成を書く */
    const paint = () => p.body.replaceChildren(menu, ...this.build());
    p.panel.append(planeTabs(app, paint).el);
    paint();
    arrowFocus(p.panel);
    this.el = p.el;
  }

  private build() {
    const { loadout: l, plane } = save.data, b = computeBuild(l, save.data.levels);
    const name = (s: PartSlot) => (s === 'body' ? bodyName(l) : partById(l[s]).name);
    /** 押すと、その項目のカスタムを開く */
    const tile = (id: PartSlot, label: string) => h('button', { class: 'tile', onclick: () => {
      customAt.slot = id === 'mod' ? 'ult' : id;
      this.app.audio.confirm();
      void this.app.go('hangar/custom');
    } }, h('span', { text: label }), h('b', {}, ...foldable(name(id))));
    const group = (label: string, stats: ReturnType<typeof statsFor>) => [h('h2', { text: label }), statBars(stats)];
    return [
      h('h2', { text: `${PLANES[plane]}の構成(押すと付け替え)` }),
      h('div', { class: 'tiles' }, ...SLOTS.flatMap((s) => [tile(s.id, s.name), ...(s.id === 'ult' ? [tile('mod', 'ULT の改造')] : [])])),
      h('p', { class: 'lead', text: 'パーツは、1つ買えば3機とも付けられます。' }),
      ...group('飛行', statsFor('engine', b)),
      ...group(`機関銃: ${name('gun')}`, statsFor('gun', b)),
      ...group(`ミサイル: ${name('missile')}`, statsFor('missile', b)),
      ...group(`ULT: ${name('ult')}(${name('mod')})`, ultStats(l.ult, l.mod)),
    ];
  }

  enter() {
    super.enter();
    customAt.from = null;
    this.app.applyLoadout();
    this.focus('overview');
  }
}
