import type { App } from '../app/app';
import { PLANES } from '../data/fleet';
import { DEFAULT_LOADOUT, partById, SLOTS, type BodyId, type Loadout } from '../data/parts';
import { save } from '../data/save';
import { ultById } from '../data/ults';
import { h } from './dom';
import { bodyArt, icon } from './icons';

/** 機体の絵。形と塗装で、どの機体かを見分けられる */
export function planeArt(l: Loadout) {
  const look = partById(l.livery).look!, hex = (k: string) => `#${((look[k] ?? 0) as number).toString(16).padStart(6, '0')}`;
  return bodyArt(partById(l.body).look!.body as BodyId, { top: hex('top'), accent: hex('accent'), second: hex('second'), pattern: look.pattern as string | undefined });
}

/** 札に書く武器の一覧。絵は、飛行中のボタンと同じもの */
export function armsList(l: Loadout) {
  const mod = partById(l.mod), line = (...c: Parameters<typeof h>[2][]) => h('li', {}, ...c);
  return h('ul', { class: 'kit' },
    line(icon('gun'), h('span', { text: partById(l.gun).name })),
    line(icon('missile'), h('span', { text: partById(l.missile).name })),
    line(icon(ultById(l.ult).kind), h('span', {}, h('b', { text: partById(l.ult).name }), mod.price ? h('small', { text: mod.name }) : null)));
}

/** 3機の装備について、出撃の前に気づいてほしいこと。なければ null */
export function gearNote(planes: Loadout[]): string | null {
  const kit = (l: Loadout) => [...SLOTS.filter((s) => s.id !== 'livery').map((s) => l[s.id]), l.mod].join();
  const plain = PLANES.filter((_, i) => kit(planes[i]) === kit(DEFAULT_LOADOUT));
  if (plain.length) return `${plain.length < 3 ? `${plain.join('と')}は` : 'いまは、3機とも'}標準の装備のままです。`;
  return new Set(planes.map(kit)).size === 1 ? 'いまは、3機とも同じ装備です。違う装備にしておくと、戦況に合わせて選べます。' : null;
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
  /** 形か塗装が変わったときにも呼ぶ */
  const paint = () => btns.forEach((b, i) => {
    b.setAttribute('aria-pressed', String(i === save.data.plane));
    b.replaceChildren(planeArt(save.data.planes[i]), h('b', { text: PLANES[i] }));
  });
  paint();
  return { el: h('div', { class: 'plane-tabs', attrs: { role: 'group', 'aria-label': '機体' } }, ...btns), paint };
}
