import type { App } from '../app/app';
import { TARGET } from '../data/opponents';
import { computeBuild, modsOf, partById, PARTS, SLOTS, statsFor, type Loadout, type PartDef, type PartSlot } from '../data/parts';
import { save } from '../data/save';
import { arrowFocus, fmt, foldable, h, panelScreen, statBars, tabGrid } from '../ui/dom';
import { ultStats } from '../ui/ult-stats';
import { HangarBacked } from './base';
import { unlockRow } from './settings';

type Slot = Exclude<PartSlot, 'mod'>;
interface Tile { p: PartDef; el: HTMLButtonElement; state: HTMLElement }

/** 次に開くときの項目と、試着するパーツ。格納庫と備品調達は、これを決めてから開く */
export const customAt: { slot: Slot; part: PartDef | null } = { slot: 'body', part: null };

/** 装備できるか。改造は、その ULT も持っていないと付けられない */
export const usable = (p: PartDef) => save.owns(p.id) && (!p.of || save.owns(p.of));

export class CustomScreen extends HangarBacked {
  readonly el: HTMLElement;
  /** 試着中の仮の構成。null なら装備どおり */
  private trial: Loadout | null = null;
  /** この項目を開いたときの構成。性能の差は、これと比べる */
  private before!: Loadout;
  private tiles: Tile[] = [];
  private mods: Tile[] = [];
  private thanks = 0;
  private readonly tabs;
  private readonly credits;
  private readonly list = h('div', { class: 'tiles' });
  private readonly modHead = h('h2');
  private readonly modList = h('div', { class: 'tiles' });
  private readonly modBox = h('div', { class: 'mods' }, this.modHead, this.modList);
  private readonly detail = h('div', { class: 'detail', attrs: { 'aria-live': 'polite' } });
  private readonly action = h('button', { class: 'btn', onclick: () => this.act() });

  constructor(app: App) {
    super(app);
    this.tabs = tabGrid(SLOTS, customAt.slot, (v) => {
      app.audio.move();
      this.open(v);
    }, 'パーツの種類');
    const p = panelScreen(app, 'hangar/custom', { body: [this.list, unlockRow(app, () => this.show(null))], footer: [this.action] });
    p.panel.classList.add('picker');
    p.body.before(this.tabs.el);
    p.body.after(this.modBox, this.detail);
    arrowFocus(p.panel);
    this.credits = p.credits;
    this.el = p.el;
  }

  enter() {
    super.enter();
    const { slot, part } = customAt;
    customAt.part = null;
    this.open(slot);
    if (part) this.select(part);
  }

  leave() {
    clearTimeout(this.thanks);
    this.app.applyLoadout();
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
    this.focus(slot);
    this.show(null);
  }

  /** p を付けた仮の構成。ULT と改造は、いつも組にする(ULT を替えたら、改造はその標準) */
  private with(p: PartDef): Loadout {
    return { ...this.shown, [p.slot]: p.id, ...(p.of ? { ult: p.of } : p.slot === 'ult' ? { mod: modsOf(p.id)[0].id } : {}) };
  }

  /** 機体に付けて見せる。null なら装備どおり */
  private show(trial: Loadout | null) {
    this.trial = trial;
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

  /** 試着しているもののうち、次に買うもの。ULT の改造は、ULT を買ってから */
  private get wanted() {
    if (!this.trial) return null;
    const slots: PartSlot[] = customAt.slot === 'ult' ? ['ult', 'mod'] : [customAt.slot];
    return slots.map((s) => partById(this.trial![s])).find((p) => !usable(p)) ?? null;
  }

  /** 右下のボタン。試着中なら買い、そうでなければ射撃訓練へ */
  private act() {
    const p = this.wanted, { app } = this;
    if (!p) {
      Object.assign(save.data, { lastMission: 'duel', lastOpponent: TARGET.id });
      save.commit();
      app.audio.confirm();
      void app.go('sortie/launch');
      return;
    }
    if (!save.buyPart(p.id)) return;
    save.equip(p);
    app.audio.buy();
    this.credits.refresh();
    // 続けて押したときに射撃訓練が始まらないよう、少しの間は押せなくする
    this.thanks = window.setTimeout(() => {
      this.thanks = 0;
      this.paint();
    }, 1100);
    // ULT を買ったあとも、試していた改造はそのまま見せる
    const { mod } = this.trial!;
    this.show(usable(partById(mod)) ? null : { ...save.data.loadout, mod });
    [...this.tiles, ...this.mods].find((t) => t.p === p)?.el.focus({ preventScroll: true });
  }

  /** パーツ1つぶんのボタン。選ぶたびに作り直さず、状態だけを書き換える(焦点とスクロールの位置が変わらない) */
  private tile(p: PartDef): Tile {
    const state = h('span');
    return { p, state, el: h('button', { class: p.slot === 'ult' || p.of ? 'tile slim' : 'tile', onclick: () => this.select(p) }, swatch(p), h('b', {}, ...foldable(p.name)), state) };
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
      const cost = !ok && !seen && p.price > 0;
      state.className = cost ? 'num' : '';
      state.textContent = worn ? '装備中' : seen ? '試着中' : cost ? fmt(p.price) + (el.classList.contains('slim') ? '' : ' Cr') : !ok ? '付属' : save.data.owned.includes(p.id) ? '所持' : 'お試し';
    }
    this.tabs.note((id) => {
      const mod = partById(on.mod);
      return partById(on[id]).name + (id === 'ult' && mod.price ? ` ${mod.name}` : '');
    });
    this.paintDetail(slot, l);
    this.paintAction();
  }

  private paintDetail(slot: Slot, l: Loadout) {
    const p = partById(l[slot]), mod = slot === 'ult' ? partById(l.mod) : null;
    // ULT は種類ごとに数値の意味が違うので、同じ ULT の標準と比べる
    const base = mod ? modsOf(l.ult)[0] : partById(this.before[slot]);
    const stats = mod ? ultStats(l.ult, l.mod) : slot === 'livery' ? null : statsFor(slot, computeBuild(l));
    this.detail.classList.toggle('ult', !!mod);
    this.detail.replaceChildren(
      h('div', { class: 'name' }, h('b', { text: p.name }), stats && base !== (mod ?? p) ? h('span', { text: `${base.name}との差` }) : ''),
      h('p', { text: p.desc }),
      ...(mod ? [h('p', {}, h('b', { text: mod.name }), mod.desc)] : []),
      ...(stats ? [statBars(stats, mod ? ultStats(l.ult, base.id) : statsFor(slot, computeBuild(this.before)))] : []),
    );
  }

  private paintAction() {
    const { action } = this, p = this.wanted, lack = p ? p.price - save.data.credits : 0;
    action.classList.toggle('go', !p && !this.thanks);
    action.disabled = !!this.thanks || lack > 0;
    action.replaceChildren(...(this.thanks ? ['買って装備しました'] : !p ? ['射撃訓練で試す'] : lack > 0 ? [`あと ${fmt(lack)} Cr 足りない`] : [h('span', {}, ...foldable(`${p.name}を買う`)), h('span', { class: 'num', text: `${fmt(p.price)} Cr` })]));
  }
}

/** 塗装だけは色見本を付ける。模様のある塗装は、2色目も見せる */
export function swatch(p: PartDef) {
  if (p.slot !== 'livery') return null;
  const s = h('i', { class: 'swatch' }), look = p.look!;
  const hex = (k: string) => `#${(look[k] as number).toString(16).padStart(6, '0')}`;
  const top = look.pattern === 'fade' ? `linear-gradient(${hex('top')}, ${hex('second')})`
    : look.pattern === 'camo' ? `repeating-linear-gradient(60deg, ${hex('top')} 0 7px, ${hex('second')} 7px 12px)`
    : look.pattern === 'petal' ? `radial-gradient(circle at 3px 3px, ${hex('second')} 0 2px, transparent 2.5px) 0 0 / 9px 8px, linear-gradient(${hex('top')} 0 0)`
    : `linear-gradient(${hex('top')} 0 0)`;
  s.style.background = `linear-gradient(135deg, transparent 45%, ${hex('accent')} 45% 58%, ${hex('bottom')} 58%), ${top}`;
  return s;
}
