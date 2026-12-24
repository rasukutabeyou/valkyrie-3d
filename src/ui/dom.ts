import type { App } from '../app/app';
import { childrenOf, ROUTES, trail } from '../app/routes';
import type { Stat } from '../data/parts';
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

/** 値が変わったときだけ書く。毎フレーム呼ばれる所で、画面を無駄に書き換えないために使う */
export const watch = <T>(write: (v: T) => void) => {
  let last: T | undefined;
  return (v: T) => {
    if (v !== last) write((last = v));
  };
};

export const fmt = (n: number) => n.toLocaleString('ja-JP');
export const fmtTime = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;
/** 長い名前を、漢字とカタカナの境目で折り返せるようにする */
export const foldable = (name: string) => name.replace(/([一-龠])([ァ-ヴ])/g, '$1\n$2').split('\n').flatMap((s, i) => (i ? [h('wbr'), s] : [s]));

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

export function segmented<T extends string | number>(items: { id: T; name: string }[], value: T, onChange: (v: T) => void, label: string) {
  const el = h('div', { class: 'seg', attrs: { role: 'group', 'aria-label': label } });
  const btns = items.map((it) => h('button', { text: it.name, onclick: () => { set(it.id); onChange(it.id); } }));
  const set = (v: T) => btns.forEach((b, i) => b.setAttribute('aria-pressed', String(items[i].id === v)));
  set(value);
  el.append(...btns);
  return el;
}

/** 項目の切り替え。名前の下に、いまの中身を小さく添える */
export function tabGrid<T extends string>(items: { id: T; name: string }[], value: T, onChange: (v: T) => void, label: string) {
  const btns = items.map(({ id, name }) => {
    const note = h('span');
    return { id, note, el: h('button', { onclick: () => { set(id); onChange(id); }, attrs: id === value ? { 'data-autofocus': '' } : {} }, h('b', { text: name }), note) };
  });
  const set = (v: T) => btns.forEach((b) => b.el.setAttribute('aria-pressed', String(b.id === v)));
  set(value);
  return {
    el: h('div', { class: 'tabs', attrs: { role: 'group', 'aria-label': label } }, ...btns.map((b) => b.el)),
    /** 添え書きを書き直す */
    note: (text: (id: T) => string) => btns.forEach((b) => b.note.replaceChildren(...foldable(text(b.id)))),
  };
}

/** 矢印キーで、押した向きにいちばん近いボタンへ移る。ボタンが格子に並ぶ画面で使う */
export function arrowFocus(root: HTMLElement) {
  root.addEventListener('keydown', (e) => {
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.code];
    if (!dir) return;
    const [x, y] = dir, cur = document.activeElement!, r = cur.getBoundingClientRect(), box = cur.closest('.body');
    let best: HTMLElement | null = null, least = Infinity;
    for (const b of root.querySelectorAll<HTMLElement>('button:not(:disabled)')) {
      const q = b.getBoundingClientRect(), list = b.closest('.body'), v = list?.getBoundingClientRect();
      const ahead = x ? (x > 0 ? q.left - r.right : r.left - q.right) : y > 0 ? q.top - r.bottom : r.top - q.bottom;
      // 一覧の外からは、スクロールで隠れているものへは移らない
      if (b === cur || !q.width || ahead < -1 || (v && list !== box && (q.top < v.top - 1 || q.bottom > v.bottom + 1))) continue;
      const dx = Math.abs(q.left + q.right - r.left - r.right) / 2, dy = Math.abs(q.top + q.bottom - r.top - r.bottom) / 2;
      const off = x ? Math.max(q.top - r.bottom, r.top - q.bottom, 0) : Math.max(q.left - r.right, r.left - q.right, 0);
      // 一覧の中にいるときは、一覧を出る前に、その続きをたどる
      const cost = (x ? dx : dy) + off / 2 + Math.abs(x ? q.top - r.top : q.left - r.left) / 100 + (box && list !== box ? 1e4 : 0);
      if (cost < least) [best, least] = [b, cost];
    }
    if (!best) return;
    e.preventDefault();
    // App の、上から順に移る動きと重ねない
    e.stopPropagation();
    best.focus();
  });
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

/** 性能の棒。base との差を重ねて見せる。良くなった分は緑、悪くなった分は赤 */
export function statBars(stats: Stat[], base = stats) {
  return h('dl', { class: 'stats' }, ...stats.map((s, i) => {
    const b = base[i], diff = +(s.value - b.value).toFixed(2), cls = diff > 0 === !s.less ? 'up' : 'down';
    const bar = h('i', {}, h('u'), h('s', { class: cls }));
    bar.style.setProperty('--lo', `${Math.min(1, s.ratio, b.ratio) * 100}%`);
    bar.style.setProperty('--hi', `${Math.min(1, Math.max(s.ratio, b.ratio)) * 100}%`);
    return h('div', {}, h('dt', { text: s.name }), h('dd', {},
      h('em', { class: `num ${cls}`, text: diff ? `${diff > 0 ? '+' : '−'}${fmt(Math.abs(diff))}` : '' }), h('b', { class: 'num', text: fmt(s.value) }), h('small', { text: s.unit }), bar));
  }));
}
