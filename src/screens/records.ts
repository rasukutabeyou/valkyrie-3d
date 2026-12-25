import type { App } from '../app/app';
import { duelKey, save } from '../data/save';
import { OPPONENTS } from '../data/opponents';
import { STAGES } from '../data/stages';
import { fmt, fmtTime, h, panelScreen } from '../ui/dom';
import { bestText, fleetRows } from '../ui/fleet';
import { FlybyBacked } from './base';

export class RecordsScreen extends FlybyBacked {
  readonly el: HTMLElement;
  constructor(app: App) {
    super(app, 'extras');
    const fleets = fleetRows(save.data.fleets);
    this.el = panelScreen(app, 'extras/records', {
      body: [
        h('h2', { text: '空中戦' }),
        // 2機以上は、戦ったことのあるものだけを並べる
        h('div', { class: 'cards' }, ...OPPONENTS.flatMap((o) => [1, 2, 3].map((n) => ({ o, n }))).filter(({ o, n }) => n === 1 || save.data.duels[duelKey(o.id, n)]).map(({ o, n }) => {
          const r = save.data.duels[duelKey(o.id, n)];
          return h('div', { class: 'card item record' }, h('div', {}, h('b', { text: n > 1 ? `${o.name} ×${n}` : `${o.name}(${o.rank})` }),
            h('span', { text: r ? `${r.wins}勝 ${r.losses}敗` : 'まだ戦っていません' })),
          h('em', { class: 'num', text: r?.bestTime ? fmtTime(r.bestTime) : '—' }));
        })),
        h('h2', { text: '連戦' }),
        h('div', { class: 'cards' }, ...STAGES.map((s) => {
          const r = save.data.runs[s.id];
          return h('div', { class: 'card item record' }, h('div', {}, h('b', { text: s.name }), h('span', { text: r ? `最多 ${r.kills}機　挑戦 ${r.tries}回` : 'まだ挑戦していません' })),
            h('em', { class: 'num', text: r ? fmt(r.best) : '—' }));
        })),
        h('h2', { text: '母艦戦' }),
        h('div', { class: 'cards' }, ...(fleets.length ? fleets.map(({ title, stage, op, r }) => h('div', { class: 'card item record' }, h('div', {}, h('b', { text: title }), h('span', { text: `${stage}　成功 ${r.wins} / ${r.tries}回` })),
          h('em', { class: 'num', text: bestText(op, r.best) ?? '—' }))) : [h('div', { class: 'card item record' }, h('div', {}, h('span', { text: 'まだ挑戦していません' })))])),
        h('h2', { text: 'コース飛行' }),
        h('div', { class: 'cards' }, ...STAGES.map((s) => {
        const r = save.data.records[s.id];
        return h('div', { class: 'card item record' }, h('div', {}, h('b', { text: s.name }),
          h('span', { text: r ? `出撃 ${r.sorties}回　最高 ${Math.round(r.topSpeed * 1.944)} kt` : 'まだ出撃していません' })),
        h('em', { class: 'num', text: r?.bestTime ? fmtTime(r.bestTime) : '—' }));
      }))],
    }).el;
  }
}
