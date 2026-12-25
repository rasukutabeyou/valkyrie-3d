import type { App } from '../app/app';
import { PLANES } from '../data/fleet';
import { partById, roman, type BodyId, type Loadout } from '../data/parts';
import { save } from '../data/save';
import { ultById } from '../data/ults';
import { h } from './dom';
import { bodyArt, icon, type IconId } from './icons';

/** 機体の絵。形と塗装で、どの機体かを見分けられる */
export function planeArt(l: Loadout) {
  const look = partById(l.livery).look!, hex = (k: string) => `#${((look[k] ?? 0) as number).toString(16).padStart(6, '0')}`;
  return bodyArt(partById(l.body).look!.body as BodyId, { top: hex('top'), accent: hex('accent'), second: hex('second'), pattern: look.pattern as string | undefined });
}

/** 機体の名前とレベル。「標準機 III」。レベル1のうちは、名前だけ */
export const bodyName = (l: Loadout) => {
  const n = save.levelOf(l.body);
  return partById(l.body).name + (n > 1 ? ` ${roman(n)}` : '');
};

/** 札に書く武器の一覧。絵は、飛行中のボタンと同じもの */
export function armsList(l: Loadout) {
  const mod = partById(l.mod), row = (id: IconId, part: string, note = '') => h('span', {}, icon(id), h('b', { text: partById(part).name }, note && h('small', { text: note })));
  return h('span', { class: 'kit' }, row('gun', l.gun), row('missile', l.missile), row(ultById(l.ult).kind, l.ult, mod.price ? mod.name : ''));
}

/** 3機の切り替え。板の縁から出た見出し札にして、3D の機体のすぐ横に置く。板の中の場所は取らない */
export function planeTabs(app: App, changed: () => void) {
  const btns = PLANES.map((_, i) => h('button', { onclick: () => {
    if (i === save.data.plane) return;
    save.choosePlane(i);
    app.applyLoadout();
    app.audio.move();
    paint();
    changed();
  } }));
  /** 形か塗装、レベルが変わったときにも呼ぶ */
  const paint = () => btns.forEach((b, i) => {
    const l = save.data.planes[i], n = save.levelOf(l.body);
    b.setAttribute('aria-pressed', String(i === save.data.plane));
    b.replaceChildren(planeArt(l), h('b', { text: PLANES[i] }), n > 1 ? h('i', { class: 'num', text: roman(n), attrs: { 'aria-label': `レベル${n}` } }) : '');
  });
  paint();
  return { el: h('div', { class: 'plane-tabs', attrs: { role: 'group', 'aria-label': '機体' } }, ...btns), paint };
}
