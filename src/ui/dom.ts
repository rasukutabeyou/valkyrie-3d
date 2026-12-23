import type { App } from '../app/app';
import { childrenOf, ROUTES, trail } from '../app/routes';
import { save } from '../data/save';

type Child = Node | string | null | undefined | false;
type Props = { class?: string; text?: string; onclick?: (e: MouseEvent) => void; attrs?: Record<string, string>; disabled?: boolean };

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (props.class) e.className = props.class;
  if (props.text !== undefined) e.textContent = props.text;
  if (props.onclick) e.addEventListener('click', props.onclick as EventListener);
  if (props.attrs) for (const [k, v] of Object.entries(props.attrs)) e.setAttribute(k, v);
  if (props.disabled && 'disabled' in e) (e as HTMLButtonElement).disabled = true;
  if (e instanceof HTMLButtonElement) e.type = 'button';
  e.append(...children.filter((c): c is Node | string => !!c));
  return e;
}

export const fmt = (n: number) => n.toLocaleString('ja-JP');
export const fmtTime = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;

/** 所持金の表示。買い物のあとに refresh を呼ぶ */
export function creditsBadge() {
  const num = h('b', { class: 'num' });
  const el = h('div', { class: 'credits' }, h('span', { text: '所持金' }), num, h('span', { text: 'Cr' }));
  const refresh = () => (num.textContent = fmt(save.data.credits));
  refresh();
  return { el, refresh };
}

/** 左の板。パンくず、見出し、本文、足元のボタン列を持つ */
export function panelScreen(app: App, path: string, opts: { lead?: string; body: Child[]; footer?: Child[] }) {
  const crumbs = h('nav', { class: 'crumbs', attrs: { 'aria-label': '現在位置' } });
  trail(path).forEach((p, i, all) => {
    if (i) crumbs.append(h('span', { class: 'sep', text: '/' }));
    crumbs.append(i === all.length - 1
      ? h('span', { text: ROUTES[p].title, attrs: { 'aria-current': 'page' } })
      : h('button', { text: ROUTES[p].title, onclick: () => { app.audio.back(); void app.go(p); } }));
  });
  const credits = creditsBadge();
  const body = h('div', { class: 'body' }, ...opts.body);
  const panel = h('section', { class: 'panel' },
    h('header', {}, crumbs, credits.el),
    h('h1', { text: ROUTES[path].title }),
    opts.lead ? h('p', { class: 'lead', text: opts.lead }) : null,
    body,
    h('footer', {}, h('button', { class: 'btn quiet', text: '戻る', onclick: () => app.back() }), ...(opts.footer ?? [])),
  );
  return { el: h('div', { class: 'screen with-panel' }, panel), panel, body, credits };
}

/** 子画面へのメニュー。routes.ts の階層から自動で作る */
export function childMenu(app: App, path: string, cls = 'menu') {
  const nav = h('nav', { class: cls });
  childrenOf(path).forEach((c, i) => {
    const b = h('button', { onclick: () => { app.audio.confirm(); void app.go(c.path); }, attrs: i === 0 ? { 'data-autofocus': '' } : {} },
      h('b', { text: c.title }), c.desc ? h('span', { text: c.desc }) : null);
    b.addEventListener('pointerenter', () => app.audio.move());
    nav.append(b);
  });
  return nav;
}

export function segmented<T extends string>(items: { id: T; name: string }[], value: T, onChange: (v: T) => void, label: string) {
  const el = h('div', { class: 'seg', attrs: { role: 'group', 'aria-label': label } });
  const btns = items.map((it) => h('button', { text: it.name, onclick: () => { set(it.id); onChange(it.id); } }));
  const set = (v: T) => btns.forEach((b, i) => b.setAttribute('aria-pressed', String(items[i].id === v)));
  set(value);
  el.append(...btns);
  return el;
}

export function slider(label: string, value: number, min: number, max: number, step: number, show: (v: number) => string, onInput: (v: number) => void) {
  const out = h('output', { class: 'num', text: show(value) });
  const inp = h('input', { attrs: { type: 'range', min: String(min), max: String(max), step: String(step), 'aria-label': label } });
  inp.value = String(value);
  const paint = () => inp.style.setProperty('--fill', `${((+inp.value - min) / (max - min)) * 100}%`);
  paint();
  inp.addEventListener('input', () => { out.textContent = show(+inp.value); paint(); onInput(+inp.value); });
  return h('div', { class: 'slider' }, inp, out);
}

export const row = (name: string, note: string | null, control: Node) =>
  h('div', { class: 'row' }, h('div', { class: 'row-name' }, h('b', { text: name }), note ? h('span', { text: note }) : null), control);

export interface Stat { name: string; value: number; unit: string; ratio: number }
/** 性能の棒。base との差を重ねて見せる */
export function statBars(stats: Stat[], base?: Stat[]) {
  return h('dl', { class: 'stats' }, ...stats.flatMap((s, i) => {
    const b = base?.[i] ?? s;
    const diff = Math.round((s.value - b.value) * 10) / 10;
    const lo = Math.min(s.ratio, b.ratio), hi = Math.max(s.ratio, b.ratio);
    const bar = h('i', {}, h('u'), h('s', { class: diff >= 0 ? 'up' : 'down' }));
    bar.style.setProperty('--lo', `${Math.min(1, lo) * 100}%`);
    bar.style.setProperty('--hi', `${Math.min(1, hi) * 100}%`);
    return [h('dt', { text: s.name }), h('dd', {}, bar, h('span', { class: 'num', text: String(s.value) }), h('small', { text: s.unit }),
      h('em', { class: diff > 0 ? 'up num' : diff < 0 ? 'down num' : 'num', text: diff ? `${diff > 0 ? '+' : '−'}${Math.abs(diff)}` : '' }))];
  }));
}
