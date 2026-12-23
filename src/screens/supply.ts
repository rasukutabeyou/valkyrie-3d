import type { App } from '../app/app';
import { PARTS, SLOTS, type PartSlot } from '../data/parts';
import { save } from '../data/save';
import { SUPPLIES } from '../data/supplies';
import { fmt, h, panelScreen, segmented } from '../ui/dom';
import { HangarBacked } from './base';
import { swatch } from './custom';

type Tab = 'consumable' | PartSlot;
const TABS: { id: Tab; name: string }[] = [{ id: 'consumable', name: '消耗品' }, ...SLOTS];

export class SupplyScreen extends HangarBacked {
  readonly el: HTMLElement;
  private tab: Tab;
  private readonly list = h('div', { class: 'cards' });
  private readonly refreshCredits: () => void;

  constructor(app: App) {
    super(app);
    const want = sessionStorage.getItem('supply-tab') as Tab | null;
    sessionStorage.removeItem('supply-tab');
    this.tab = TABS.some((t) => t.id === want) ? want! : 'consumable';
    const tabs = segmented(TABS, this.tab, (v) => {
      this.tab = v;
      app.audio.move();
      this.look();
      this.paint();
    }, '品目');
    const p = panelScreen(app, 'hangar/supply', { lead: '飛行で得た報酬で買えます。', body: [tabs, this.list] });
    this.el = p.el;
    this.refreshCredits = p.credits.refresh;
    this.paint();
  }

  enter() {
    super.enter();
    this.look();
  }

  private look() {
    this.focus(this.tab === 'consumable' ? 'supply' : this.tab);
  }

  private done(ok: boolean, id: string) {
    if (ok) this.app.audio.buy();
    else this.app.audio.deny();
    this.refreshCredits();
    this.paint(id);
  }

  private paint(refocus?: string) {
    const money = save.data.credits;
    const lack = (price: number) => (money < price ? `あと ${fmt(price - money)} Cr` : null);
    const item = (id: string, sw: Node | null, name: string, desc: string, state: string | null, action: Node | null) =>
      h('div', { class: 'card item', attrs: { 'data-id': id } }, sw, h('div', {}, h('b', { text: name }), h('span', { text: desc }), state ? h('small', { text: state }) : null), action);

    if (this.tab === 'consumable') {
      this.list.replaceChildren(...SUPPLIES.map((s) => {
        const n = save.data.supplies[s.id], full = n >= s.max;
        return item(s.id, null, s.name, s.desc, `所持 ${n} / ${s.max}　飛行中に [${s.key}]${!full && lack(s.price) ? `　${lack(s.price)}` : ''}`,
          h('button', { class: 'btn', text: full ? '満載' : `${fmt(s.price)} Cr`, disabled: full || money < s.price, onclick: () => this.done(save.buySupply(s.id), s.id) }));
      }));
    } else {
      this.list.replaceChildren(...PARTS.filter((p) => p.slot === this.tab && p.price > 0).map((p) => {
        const owned = save.data.owned.includes(p.id), on = save.data.loadout[p.slot] === p.id;
        const action = !owned
          ? h('button', { class: 'btn', text: `${fmt(p.price)} Cr`, disabled: money < p.price, onclick: () => this.done(save.buyPart(p.id), p.id) })
          : on ? h('em', { text: '装備中' })
          : h('button', { class: 'btn quiet', text: '装備する', onclick: () => {
              save.data.loadout[p.slot] = p.id;
              save.commit();
              this.app.applyLoadout();
              this.app.audio.confirm();
              this.paint(p.id);
            } });
        return item(p.id, swatch(p), p.name, p.desc, owned ? '購入済み' : lack(p.price), action);
      }));
    }
    if (refocus) this.list.querySelector<HTMLElement>(`[data-id="${refocus}"] button`)?.focus({ preventScroll: true });
  }
}
