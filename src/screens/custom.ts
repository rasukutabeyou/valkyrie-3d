import type { App } from '../app/app';
import { computeSpec, displayStats, PARTS, SLOTS, type PartDef, type PartSlot } from '../data/parts';
import { save } from '../data/save';
import { fmt, h, panelScreen, segmented, statBars } from '../ui/dom';
import { HangarBacked } from './base';

export class CustomScreen extends HangarBacked {
  readonly el: HTMLElement;
  private slot: PartSlot = 'engine';
  /** 試着中の未購入パーツ */
  private preview: PartDef | null = null;
  private readonly list = h('div', { class: 'cards' });
  private readonly stats = h('div');

  constructor(app: App) {
    super(app);
    const tabs = segmented(SLOTS, this.slot, (v) => {
      this.slot = v;
      this.preview = null;
      app.audio.move();
      app.applyLoadout();
      this.focus(v);
      this.paint();
    }, 'パーツの種類');
    this.el = panelScreen(app, 'hangar/custom', { lead: '選ぶとその場で付け替わります。機体はドラッグで回せます。', body: [tabs, this.list, this.stats] }).el;
    this.paint();
  }

  enter() {
    super.enter();
    this.focus(this.slot);
  }

  leave() {
    this.app.applyLoadout();
  }

  private select(p: PartDef) {
    const { app } = this;
    if (save.data.owned.includes(p.id)) {
      save.data.loadout[p.slot] = p.id;
      save.commit();
      this.preview = null;
      app.audio.confirm();
      app.applyLoadout();
    } else {
      this.preview = this.preview === p ? null : p;
      app.audio.move();
      app.applyLoadout(this.preview ? { ...save.data.loadout, [p.slot]: p.id } : save.data.loadout);
    }
    this.paint(p.id);
  }

  private paint(refocus?: string) {
    const l = save.data.loadout;
    this.list.replaceChildren(...PARTS.filter((p) => p.slot === this.slot).map((p) => {
      const owned = save.data.owned.includes(p.id), on = l[p.slot] === p.id && !this.preview, trying = this.preview === p;
      const b = h('button', { class: `card${owned ? '' : ' locked'}`, onclick: () => this.select(p), attrs: { 'aria-pressed': String(on || trying), 'data-id': p.id } },
        swatch(p),
        h('div', {}, h('b', { text: p.name }), h('span', { text: p.desc })),
        h('em', { text: on ? '装備中' : trying ? '試着中' : owned ? '所持' : `${fmt(p.price)} Cr` }));
      return b;
    }));
    if (this.preview) {
      this.list.append(h('button', { class: 'btn wide', text: `「${this.preview.name}」を備品調達で見る`, onclick: () => {
        this.app.audio.confirm();
        sessionStorage.setItem('supply-tab', this.slot);
        void this.app.go('hangar/supply');
      } }));
    }
    const now = displayStats(computeSpec(l));
    this.stats.replaceChildren(statBars(this.preview ? displayStats(computeSpec({ ...l, [this.slot]: this.preview.id })) : now, now));
    if (refocus) this.list.querySelector<HTMLElement>(`[data-id="${refocus}"]`)?.focus({ preventScroll: true });
  }
}

/** 塗装だけは色見本を付ける */
export function swatch(p: PartDef) {
  if (p.slot !== 'livery') return null;
  const s = h('i', { class: 'swatch' });
  const hex = (k: string) => `#${(p.look![k] as number).toString(16).padStart(6, '0')}`;
  s.style.background = `linear-gradient(135deg, ${hex('top')} 0 45%, ${hex('accent')} 45% 58%, ${hex('bottom')} 58%)`;
  return s;
}
