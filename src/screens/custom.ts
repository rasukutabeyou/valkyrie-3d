import type { App } from '../app/app';
import { computeBuild, growthText, MAX_LEVEL, modsOf, partById, PARTS, roman, SLOTS, statsFor, upgradeCost, type Loadout, type PartDef, type PartSlot } from '../data/parts';
import { save } from '../data/save';
import { arrowFocus, fmt, foldable, h, panelScreen, statBars, tabGrid } from '../ui/dom';
import { bodyName, planeTabs } from '../ui/planes';
import { ultStats } from '../ui/ult-stats';
import { HangarBacked } from './base';
import { unlockRow } from './settings';

type Slot = Exclude<PartSlot, 'mod'>;
interface Tile { p: PartDef; el: HTMLButtonElement; state: HTMLElement }

/** 次に開くときの項目と、試着するパーツ。格納庫と備品調達は、これを決めてから開く。from は、「戦闘」の画面から開いたときの戻り先と、そこで見ていた位置 */
export const customAt: { slot: Slot; part: PartDef | null; from: { path: string; scroll: number } | null } = { slot: 'body', part: null, from: null };

/** 装備できるか。改造は、その ULT も持っていないと付けられない */
export const usable = (p: PartDef) => save.owns(p.id) && (!p.of || save.owns(p.of));

/** 名前と値段を1行に並べるもの。どれも名前が4文字まで */
const isSlim = (p: PartDef) => p.slot === 'ult' || p.slot === 'mod';

export class CustomScreen extends HangarBacked {
  readonly el: HTMLElement;
  /** 試着中の仮の構成。null なら装備どおり */
  private trial: Loadout | null = null;
  /** この項目を開いたときの構成。性能の差は、これと比べる */
  private before!: Loadout;
  private tiles: Tile[] = [];
  private mods: Tile[] = [];
  /** 機体のレベルを上げる前に、伸び方を見ているレベル。null なら、いまのレベル */
  private peek: number | null = null;
  private thanks = 0;
  private said = '';
  private readonly tabs;
  private readonly planes;
  private readonly credits;
  private readonly list = h('div', { class: 'tiles' });
  private readonly modHead = h('h2');
  private readonly modList = h('div', { class: 'tiles' });
  private readonly modBox = h('div', { class: 'mods' }, this.modHead, this.modList);
  private readonly steps = Array.from({ length: MAX_LEVEL }, (_, i) => {
    const note = h('span');
    return { note, el: h('button', { class: 'tile', onclick: () => this.look(i + 1) }, h('b', { class: 'num', text: roman(i + 1) }), note) };
  });
  private readonly levelBox = h('div', { class: 'mods' }, h('h2', {}, '機体のレベル', h('small', { text: `1つごとに ${growthText(true)}` })),
    h('div', { class: 'tiles five', attrs: { role: 'group', 'aria-label': '機体のレベル' } }, ...this.steps.map((s) => s.el)));
  private readonly detail = h('div', { class: 'detail', attrs: { 'aria-live': 'polite' } });
  private readonly action = h('button', { class: 'btn', onclick: () => this.act() });

  constructor(app: App) {
    super(app);
    this.tabs = tabGrid(SLOTS, customAt.slot, (v) => {
      app.audio.move();
      this.open(v);
    }, 'パーツの種類');
    const p = panelScreen(app, 'hangar/custom', {
      lead: '持っていないものも試着できます。買ったものは、3機とも付けられます。機体はドラッグで回せます。',
      body: [this.list, unlockRow(app, () => this.unlocked())], footer: [this.action],
    });
    p.panel.classList.add('picker');
    p.body.before(this.tabs.el);
    p.body.after(this.modBox, this.levelBox, this.detail);
    this.planes = planeTabs(app, () => this.swapped());
    p.panel.append(this.planes.el);
    arrowFocus(p.panel);
    this.credits = p.credits;
    this.el = p.el;
  }

  enter() {
    super.enter();
    const { slot, part } = customAt;
    customAt.part = null;
    this.open(slot);
    if (part) {
      this.select(part);
      this.reveal();
    }
  }

  leave() {
    clearTimeout(this.thanks);
    this.app.applyLoadout();
  }

  /** 「戦闘」の画面から来たときは、格納庫を通らずに戻る */
  onBack() {
    if (!customAt.from) return false;
    this.app.audio.back();
    void this.app.go(customAt.from.path);
    return true;
  }

  private get shown() {
    return this.trial ?? save.data.loadout;
  }

  private open(slot: Slot) {
    customAt.slot = slot;
    this.before = { ...save.data.loadout };
    this.tiles = PARTS.filter((p) => p.slot === slot).map((p) => this.tile(p));
    this.list.replaceChildren(...this.tiles.map((t) => t.el));
    this.list.parentElement!.scrollTop = 0;
    this.modBox.hidden = slot !== 'ult';
    this.levelBox.hidden = slot !== 'body';
    this.levelBox.parentElement!.classList.toggle('leveled', slot === 'body');
    this.focus(slot);
    this.show(null);
    this.reveal();
  }

  /** 選んでいるものが、一覧の下に隠れていたら、見えるところまで送る */
  private reveal() {
    const box = this.list.parentElement!, on = this.tiles.find((t) => t.p.id === this.shown[customAt.slot]);
    if (on) box.scrollTop += Math.max(0, on.el.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom + 12);
  }

  /** 機体を切り替えたとき。試着はやめて、その機体の装備を見せる(3D は planeTabs が替えている) */
  private swapped() {
    clearTimeout(this.thanks);
    this.thanks = 0;
    this.before = { ...save.data.loadout };
    this.trial = this.peek = null;
    this.paint();
  }

  /** p を付けた仮の構成。ULT と改造は、いつも組にする(ULT を替えたら、改造はその標準) */
  private with(p: PartDef): Loadout {
    return { ...this.shown, [p.slot]: p.id, ...(p.of ? { ult: p.of } : p.slot === 'ult' ? { mod: modsOf(p.id)[0].id } : {}) };
  }

  /** 機体に付けて見せる。null なら装備どおり */
  private show(trial: Loadout | null) {
    this.trial = trial;
    this.peek = null;
    this.app.applyLoadout(this.shown);
    this.paint();
  }

  private select(p: PartDef) {
    if (usable(p)) {
      save.equip(p);
      this.app.audio.confirm();
      this.show(null);
    } else {
      this.app.audio.move();
      this.show(this.with(p));
    }
  }

  /** 機体のレベルを押した。次より先のレベルも見比べられる。「全パーツを試す」の間は、そのままそのレベルになる */
  private look(n: number) {
    const { body } = this.shown, now = save.levelOf(body);
    if (save.data.settings.unlockAll) save.raise(body, n);
    else if (n < now || this.wanted) return this.app.audio.deny();
    else this.peek = n === now ? null : n;
    this.app.audio.move();
    this.app.applyLoadout(this.shown);
    this.paint();
  }

  /** 「全パーツを試す」を切り替えたとき。試着中のものは、使えるようになればそのまま装備する */
  private unlocked() {
    const p = this.trial && partById(this.trial[customAt.slot === 'ult' ? 'mod' : customAt.slot]);
    if (p && usable(p)) return this.select(p);
    this.before = { ...save.data.loadout };
    this.show(null);
  }

  /** 試着しているもののうち、次に買うもの。ULT の改造は、ULT を買ってから */
  private get wanted() {
    if (!this.trial) return null;
    const slots: PartSlot[] = customAt.slot === 'ult' ? ['ult', 'mod'] : [customAt.slot];
    return slots.map((s) => partById(this.trial![s])).find((p) => !usable(p)) ?? null;
  }

  /** 買ったあと、続けて押したときに射撃訓練が始まらないよう、少しの間は押せなくする */
  private bought(said: string) {
    this.app.audio.buy();
    this.credits.refresh();
    this.said = said;
    this.thanks = window.setTimeout(() => {
      this.thanks = 0;
      this.paint();
    }, 1100);
  }

  /** 右下のボタン。試着中なら買い、レベルを見比べているなら上げ、そうでなければ射撃訓練へ */
  private act() {
    const p = this.wanted, { app, peek } = this;
    if (peek) {
      const { body } = save.data.loadout;
      if (!save.raise(body, peek)) return;
      this.bought(`レベル${roman(peek)}になりました`);
      this.leveled();
      this.show(null);
      this.steps[peek - 1].el.focus({ preventScroll: true });
      return;
    }
    if (!p) {
      app.training = true;
      app.audio.confirm();
      void app.go('sortie/launch');
      return;
    }
    if (!save.buyPart(p.id)) return;
    save.equip(p);
    this.bought('買って装備しました');
    // ULT を買ったあとも、試していた改造はそのまま見せる
    const { mod } = this.trial!;
    this.show(usable(partById(mod)) ? null : { ...save.data.loadout, mod });
    [...this.tiles, ...this.mods].find((t) => t.p === p)?.el.focus({ preventScroll: true });
  }

  /** パーツ1つぶんのボタン。選ぶたびに作り直さず、状態だけを書き換える(焦点とスクロールの位置が変わらない) */
  private tile(p: PartDef): Tile {
    const state = h('span');
    return { p, state, el: h('button', { class: `tile${isSlim(p) ? ' slim' : ''}`, onclick: () => this.select(p) }, swatch(p), h('b', {}, ...foldable(p.name)), state) };
  }

  /** 値段。1行に収める ULT と改造では、単位を省く */
  private cost(p: PartDef) {
    return fmt(p.price) + (isSlim(p) ? '' : ' Cr');
  }

  private paint() {
    const l = this.shown, on = save.data.loadout, { slot } = customAt;
    if (slot === 'ult' && this.mods[0]?.p.of !== l.ult) {
      this.mods = modsOf(l.ult).map((p) => this.tile(p));
      this.modList.replaceChildren(...this.mods.map((t) => t.el));
    }
    this.modHead.textContent = save.owns(l.ult) ? '改造' : `改造(先に${partById(l.ult).name}を買う)`;
    for (const { p, el, state } of [...this.tiles, ...this.mods]) {
      const ok = usable(p), worn = on[p.slot] === p.id, seen = l[p.slot] === p.id;
      el.setAttribute('aria-pressed', String(seen));
      el.classList.toggle('locked', !ok);
      el.classList.toggle('on', worn);
      state.className = ok || seen || !p.price ? '' : 'num';
      const lv = p.slot === 'body' && ok ? save.levelOf(p.id) : 1;
      state.textContent = (worn ? '装備中' : seen ? '試着中' : ok ? (save.data.owned.includes(p.id) ? '所持' : 'お試し') : p.price ? this.cost(p) : '付属') + (lv > 1 ? `　${roman(lv)}` : '');
    }
    this.tabs.note((id) => {
      const mod = partById(on.mod);
      return id === 'body' ? bodyName(on) : partById(on[id]).name + (id === 'ult' && mod.price ? ` ${mod.name}` : '');
    });
    if (slot === 'body') this.paintLevels(l.body);
    this.planes.paint();
    this.paintDetail(slot, l);
    this.paintAction();
  }

  private paintLevels(body: string) {
    const now = save.levelOf(body), free = save.data.settings.unlockAll, own = save.owns(body);
    this.steps.forEach(({ el, note }, i) => {
      const n = i + 1, seen = n === (this.peek ?? now);
      el.setAttribute('aria-pressed', String(own && seen));
      el.classList.toggle('locked', !own || (!free && n > now));
      el.classList.toggle('on', own && n === now);
      el.classList.toggle('past', own && n < now);
      note.className = own && n > now && !free ? 'num' : '';
      note.textContent = !own ? '—' : n === now ? 'いま' : n < now ? '済み' : free ? 'お試し' : fmt(upgradeCost(partById(body), n - 1));
    });
  }

  private paintDetail(slot: Slot, l: Loadout) {
    const p = partById(l[slot]), mod = slot === 'ult' ? partById(l.mod) : null;
    // ULT は種類ごとに数値の意味が違うので、同じ ULT の標準と比べる
    const base = mod ? modsOf(l.ult)[0] : partById(this.before[slot]), { levels } = save.data, { peek } = this;
    const stats = mod ? ultStats(l.ult, l.mod) : slot === 'livery' ? null : statsFor(slot, computeBuild(l, peek ? { ...levels, [l.body]: peek } : levels));
    const title = slot === 'body' ? (peek ? `${p.name} ${roman(peek)}` : bodyName(l)) : p.name, versus = peek ? `レベル${roman(save.levelOf(l.body))}との差` : stats && base !== (mod ?? p) ? `${base.name}との差` : '';
    this.detail.replaceChildren(
      h('div', { class: 'name' }, h('b', { text: title }), versus && h('span', { text: versus })),
      h('p', { text: p.desc }),
      ...(mod ? [h('p', {}, h('b', { text: mod.name }), mod.desc)] : []),
      ...(stats ? [statBars(stats, mod ? ultStats(l.ult, base.id) : statsFor(slot, computeBuild(peek ? l : this.before, levels)))] : []),
    );
  }

  private paintAction() {
    const { action, thanks, peek } = this, p = this.wanted, cost = peek ? save.raiseCost(save.data.loadout.body, peek) : p?.price ?? 0, lack = cost - save.data.credits;
    action.classList.toggle('go', !p && !peek && !thanks);
    action.disabled = !!thanks || lack > 0;
    if (thanks) action.textContent = this.said;
    else if (!p && !peek) action.textContent = '射撃訓練で試す';
    else if (lack > 0) action.textContent = `あと ${fmt(lack)} Cr 足りない`;
    else action.replaceChildren(h('span', {}, ...foldable(p ? `${p.name}を買う` : `レベル${roman(peek!)}に上げる`)), h('span', { class: 'num', text: `${fmt(cost)} Cr` }));
  }
}

/** 模様のある塗装の、色見本での描き方(a: 上面の色、b: 2色目) */
const PATTERNS: Record<string, (a: string, b: string) => string> = {
  fade: (a, b) => `linear-gradient(${a}, ${b})`,
  camo: (a, b) => `repeating-linear-gradient(60deg, ${a} 0 7px, ${b} 7px 12px)`,
  petal: (a, b) => `radial-gradient(circle at 3px 3px, ${b} 0 2px, transparent 2.5px) 0 0 / 9px 8px, ${a}`,
};

/** 塗装だけは色見本を付ける */
export function swatch(p: PartDef) {
  if (p.slot !== 'livery') return null;
  const s = h('i', { class: 'swatch' }), look = p.look!;
  const hex = (k: string) => `#${(look[k] as number).toString(16).padStart(6, '0')}`;
  const top = PATTERNS[look.pattern]?.(hex('top'), hex('second')) ?? hex('top');
  s.style.background = `linear-gradient(135deg, transparent 45%, ${hex('accent')} 45% 58%, ${hex('bottom')} 58%), ${top}`;
  return s;
}
