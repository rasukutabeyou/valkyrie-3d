import { HAS_MOUSE, type App } from '../app/app';
import { growthText, MAX_LEVEL, partById, PARTS, roman, SLOTS, type PartDef } from '../data/parts';
import { save } from '../data/save';
import { SUPPLIES } from '../data/supplies';
import { arrowFocus, fmt, h, panelScreen, tabGrid } from '../ui/dom';
import { planeTabs } from '../ui/planes';
import { HangarBacked } from './base';
import { customAt, swatch } from './custom';

type Tab = 'all' | 'consumable' | (typeof SLOTS)[number]['id'];
const TABS: { id: Tab; name: string }[] = [{ id: 'all', name: 'すべて' }, { id: 'consumable', name: '消耗品' }, ...SLOTS];

/** 改造は ULT の項目に入れる */
const slotOf = (p: PartDef) => (p.slot === 'mod' ? 'ult' : p.slot);
/** 買ったか。「全パーツを試す」で使えるだけのものは含めない */
const bought = (id: string) => save.data.owned.includes(id);
const missing = (tab: Tab) => PARTS.filter((p) => !bought(p.id) && (tab === 'all' || slotOf(p) === tab));

export class SupplyScreen extends HangarBacked {
  readonly el: HTMLElement;
  private tab: Tab = 'all';
  /** 並べる品物。買ったものも、項目を開き直すまでは残しておく */
  private stock: PartDef[] = [];
  private readonly tabs;
  private readonly planes;
  private readonly credits;
  private readonly list = h('div', { class: 'goods' });

  constructor(app: App) {
    super(app);
    this.tabs = tabGrid(TABS, this.tab, (v) => {
      app.audio.move();
      this.open(v);
    }, '品目');
    this.tabs.el.classList.add('ten');
    const p = panelScreen(app, 'hangar/supply', {
      body: [this.list],
      footer: [h('button', { class: 'btn', text: 'カスタムへ', onclick: () => { app.audio.confirm(); void app.go('hangar/custom'); } })],
    });
    p.panel.classList.add('picker');
    p.body.before(this.tabs.el);
    this.planes = planeTabs(app, () => this.paint());
    p.panel.append(this.planes.el);
    arrowFocus(p.panel);
    this.credits = p.credits;
    this.el = p.el;
  }

  enter() {
    super.enter();
    customAt.from = null;
    this.open(this.tab);
  }

  private open(tab: Tab) {
    this.tab = tab;
    this.stock = missing(tab);
    this.focus(tab === 'all' || tab === 'consumable' ? 'supply' : tab);
    this.paint();
    this.list.parentElement!.scrollTop = 0;
  }

  private done(ok: boolean, id: string) {
    if (ok) this.app.audio.buy();
    else this.app.audio.deny();
    this.credits.refresh();
    this.paint(id);
  }

  private paint(refocus?: string) {
    const { tab, stock } = this, rows: Node[] = [];
    if (stock.length) rows.push(h('p', { class: 'lead' }, '1つ買えば、3機とも付けられます。', h('br'), '名前を押すと、カスタムで試着できます。'));
    if (tab === 'all' || tab === 'consumable') rows.push(h('h2', { text: '消耗品' }), ...SUPPLIES.map((s) => this.supply(s)));
    for (const s of SLOTS) {
      const list = stock.filter((p) => slotOf(p) === s.id);
      if (s.id === 'body' && (tab === 'all' || tab === 'body')) {
        const up = this.levels();
        if (up.length) rows.push(h('h2', { text: '機体のレベル' }), h('p', { class: 'lead', text: `1つ上がるごとに、${growthText()}。3機のどれに付けても効きます。` }), ...up);
      }
      if (!list.length) continue;
      rows.push(h('h2', { text: s.name }));
      if (s.id !== 'ult') rows.push(...list.map((p) => this.part(p)));
      // 改造は、その ULT のすぐ下に並べる。ULT を持っていれば、見出しだけを出す
      else for (const u of PARTS.filter((p) => p.slot === 'ult')) {
        const mods = list.filter((p) => p.of === u.id);
        if (list.includes(u)) rows.push(this.part(u));
        else if (mods.length) rows.push(h('h3', { text: `${u.name}(購入済み)` }));
        rows.push(...mods.map((m) => this.part(m)));
      }
    }
    if (!rows.length) rows.push(h('p', { class: 'lead', text: 'この項目のパーツは、全部そろっています。' }));
    this.list.replaceChildren(...rows);
    this.planes.paint();
    this.tabs.note((id) => {
      if (id === 'consumable') return `${SUPPLIES.reduce((n, s) => n + save.data.supplies[s.id], 0)}個`;
      const n = missing(id).length;
      return n ? `あと${n}` : 'そろった';
    });
    if (refocus) this.list.querySelector<HTMLElement>(`[data-id="${refocus}"] .btn:not(:disabled)`)?.focus({ preventScroll: true });
  }

  /** 値段のボタン。足りなければ、あといくらかを添える */
  private price(price: number, buy: () => void) {
    const lack = price - save.data.credits;
    return h('div', { class: 'deal' }, h('button', { class: 'btn', text: `${fmt(price)} Cr`, disabled: lack > 0, onclick: buy }), lack > 0 ? h('small', { text: `あと ${fmt(lack)} Cr` }) : null);
  }

  /** 持っている機体の、次のレベル。「全パーツを試す」の間は、カスタムで自由に選べるので出さない */
  private levels() {
    if (save.data.settings.unlockAll) return [];
    return PARTS.filter((p) => p.slot === 'body' && bought(p.id) && save.levelOf(p.id) < MAX_LEVEL).map((p) => {
      const n = save.levelOf(p.id), id = `level-${p.id}`;
      return h('div', { class: 'card item', attrs: { 'data-id': id } },
        h('div', {}, h('b', { text: p.name }), h('span', { text: `レベル${roman(n)} → ${roman(n + 1)}` })),
        this.price(save.raiseCost(p.id, n + 1), () => {
          const ok = save.raise(p.id, n + 1);
          this.app.applyLoadout();
          this.done(ok, id);
          this.leveled();
        }));
    });
  }

  private supply(s: (typeof SUPPLIES)[number]) {
    const n = save.data.supplies[s.id];
    return h('div', { class: 'card item', attrs: { 'data-id': s.id } },
      h('div', {}, h('b', { text: s.name }), h('span', { text: s.desc }), h('small', { text: `所持 ${n} / ${s.max}${HAS_MOUSE ? `　飛行中に [${s.key}]` : ''}` })),
      n >= s.max ? h('em', { text: '満載' }) : this.price(s.price, () => this.done(save.buySupply(s.id), s.id)));
  }

  private part(p: PartDef) {
    const { loadout } = save.data;
    const action = !bought(p.id)
      ? p.of && !bought(p.of)
        ? h('div', { class: 'deal' }, h('em', { class: 'num', text: `${fmt(p.price)} Cr` }), h('small', { text: `先に${partById(p.of).name}を買う` }))
        : this.price(p.price, () => this.done(save.buyPart(p.id), p.id))
      : loadout[p.slot] === p.id
        ? h('em', { text: '装備中' })
        : h('button', { class: 'btn quiet', text: '装備する', onclick: () => {
            save.equip(p);
            this.app.applyLoadout();
            this.app.audio.confirm();
            this.paint(p.id);
          } });
    return h('div', { class: `card item${p.of ? ' sub' : ''}`, attrs: { 'data-id': p.id } }, swatch(p),
      h('button', { class: 'look', onclick: () => {
        customAt.slot = slotOf(p);
        customAt.part = p;
        void this.app.go('hangar/custom');
      } }, h('b', { text: p.of ? `改造 ${p.name}` : p.name }), h('span', { text: p.desc })), action);
  }
}
