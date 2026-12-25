import { save } from '../data/save';
import type { UltKind } from '../sim/arms';
import { clamp } from '../sim/noise';
import { h } from './dom';
import { icon, svg, type IconId } from './icons';
import type { Pad } from './thumbs';

/** ボタン1つぶん。x と y は、右下の角から中心までの距離、d は直径(px) */
interface Key {
  id: string;
  icon: IconId;
  name: string;
  ring: Pad['ring'];
  x: number;
  y: number;
  d: number;
  /** 押している間だけ立てる操作 */
  hold?: 'gun' | 'boost' | 'brake' | 'focus';
}
export type UltName = { kind: UltKind; name: string };

/** 機銃を中心に、親指が弧を描いて届く順に並べる */
const duelKeys = (ult: UltName): Key[] => [
  { id: 'gun', icon: 'gun', name: '機銃', ring: 'hub', x: 62, y: 70, d: 92, hold: 'gun' },
  { id: 'boost', icon: 'boost', name: '加速', ring: 'inner', x: 49, y: 161, d: 62, hold: 'boost' },
  { id: 'missile', icon: 'missile', name: 'ミサイル', ring: 'inner', x: 121, y: 141, d: 62 },
  { id: 'brake', icon: 'brake', name: '減速', ring: 'inner', x: 154, y: 73, d: 62, hold: 'brake' },
  { id: 'ult', icon: ult.kind, name: ult.name, ring: 'outer', x: 128, y: 225, d: 72 },
  { id: 'flare', icon: 'flare', name: 'フレア', ring: 'outer', x: 44, y: 237, d: 52 },
  { id: 'roll', icon: 'roll', name: 'ロール', ring: 'outer', x: 189, y: 180, d: 52 },
  { id: 'focus', icon: 'focus', name: '注視', ring: 'outer', x: 224, y: 114, d: 52, hold: 'focus' },
];
/** コース飛行では、加速が中心になる */
const COURSE_KEYS: Key[] = [
  { id: 'boost', icon: 'boost', name: '加速', ring: 'hub', x: 62, y: 70, d: 92, hold: 'boost' },
  { id: 'rollR', icon: 'roll', name: '右ロール', ring: 'inner', x: 49, y: 161, d: 62 },
  { id: 'rollL', icon: 'roll', name: '左ロール', ring: 'inner', x: 121, y: 141, d: 62 },
  { id: 'brake', icon: 'brake', name: '減速', ring: 'inner', x: 154, y: 73, d: 62, hold: 'brake' },
  { id: 'smoke', icon: 'smoke', name: '発煙', ring: 'outer', x: 128, y: 225, d: 56 },
  { id: 'refill', icon: 'refill', name: '全回復', ring: 'outer', x: 44, y: 237, d: 56 },
];
/** ボタン全体が占める幅と高さ。置き場所は変えずに太らせられる倍率(隣と触れない上限) */
const SPAN = { x: 250, y: 263, fat: 1.16 };
/** 砲手の席へ移るボタン。縦向きでは ULT の上、横向きでは ULT の左上に出す。x と y は、右下の角から中心まで */
const SEAT = { tall: { x: 86, y: 318 }, wide: { x: 224, y: 262 }, w: 128, h: 48 };
/** 操縦桿の外の輪の半径(倒しきる距離)と、中心を画面の端から離しておく幅 */
export const BASE = { r: 53, edge: 58 };

/** 値が変わったときだけ、画面に書く */
const watch = <T>(write: (v: T) => void) => {
  let last: T | undefined;
  return (v: T) => {
    if (v !== last) write((last = v));
  };
};

/** 中心のボタンと内側の3つを包む扇。指を滑らせられる範囲を、形で見せる */
function fan(keys: Key[]) {
  const [o, a, b] = [keys[0], keys[1], keys[3]].map((k) => ({ x: -k.x, y: -k.y, r: k.d / 2 + 7 }));
  const R = Math.hypot(a.x - o.x, a.y - o.y), fa = Math.atan2(a.y - o.y, a.x - o.x), fb = Math.atan2(b.y - o.y, b.x - o.x), side = Math.acos((o.r - a.r) / R);
  const at = (c: { x: number; y: number }, r: number, f: number) => `${(c.x + r * Math.cos(f)).toFixed(1)} ${(c.y + r * Math.sin(f)).toFixed(1)}`;
  const arc = (r: number, to: string) => `A${r} ${r} 0 0 0 ${to}`;
  const shape = `M${at(o, o.r, fa + side)}L${at(a, a.r, fa + side)}${arc(a.r, at(a, a.r, fa))}${arc(R + a.r, at(b, b.r, fb))}${arc(b.r, at(b, b.r, fb - side))}L${at(o, o.r, fb - side)}${arc(o.r, at(o, o.r, fa + side))}Z`;
  // 中心から3方向への矢じり。滑らせている方向だけ明るくする
  const ways = keys.slice(1, 4).map((k) => {
    const f = Math.atan2(-k.y - o.y, -k.x - o.x);
    return `<path data-to="${k.id}" transform="translate(${at(o, o.r + 0.5, f)}) rotate(${(f * 180) / Math.PI + 90})" d="M-4.5 2.2 0-2 4.5 2.2"/>`;
  });
  return svg(`<path class="plate" d="${shape}"/>${ways.join('')}`, `${-SPAN.x - 10} ${-SPAN.y - 10} ${SPAN.x + 10} ${SPAN.y + 10}`, 'fan');
}

function makeKey(k: Key) {
  const meter = svg(`<circle class="track" cx="50" cy="50" r="46"/><circle class="fill" cx="50" cy="50" r="46" pathLength="100"/>`, '0 0 100 100', 'meter');
  const fill = meter.querySelector<SVGElement>('.fill')!, name = h('b', { text: k.name }), big = h('strong'), count = h('em');
  const dash = watch<string>((v) => { fill.style.strokeDasharray = v; });
  const el = h('button', { class: `key ${k.ring} ${k.id}`, attrs: { 'aria-label': k.name } }, h('span', { class: 'face' }, icon(k.icon), big, name), meter, count);
  return {
    ...k,
    el,
    on: watch<boolean>((v) => el.classList.toggle('on', v)),
    /** hot: 押しどき  bad: 使えない(過熱)  off: いまは押しても効かない  call: 使うと助かる */
    state: watch<string>((v) => { el.dataset.state = v; }),
    /** 輪の量 0..1。n を渡すと輪を n 個に区切り、残りの数を見せる */
    level: (v: number, n = 1) => {
      const one = 100 / n, gap = n > 1 ? 4 : 0;
      dash(Array.from({ length: n }, (_, i) => {
        const len = clamp(v * n - i, 0, 1) * (one - gap);
        return `${len.toFixed(1)} ${(one - len).toFixed(1)}`;
      }).join(' '));
    },
    tint: watch<string>((v) => el.style.setProperty('--ring', v)),
    text: watch<string>((v) => { name.textContent = v; }),
    digits: watch<string>((v) => { big.textContent = v; el.classList.toggle('counting', !!v); }),
    count: watch<number>((v) => { count.textContent = `${v}`; }),
  };
}

/** 操縦桿とボタンの見た目。実際の操作(touch.ts)と、画面の縮図(padMap)で使う。空中戦なら、ULT を渡す */
export function padView(ult: UltName | null) {
  const keys = (ult ? duelKeys(ult) : COURSE_KEYS).map(makeKey), plate = fan(keys);
  const lean = `M${BASE.r * Math.cos(0.55)} ${-BASE.r * Math.sin(0.55)}A${BASE.r} ${BASE.r} 0 0 1 ${BASE.r * Math.cos(0.55)} ${BASE.r * Math.sin(0.55)}`;
  const base = svg(`<circle class="rim" r="${BASE.r}"/><circle class="half" r="${BASE.r / 2}"/><path class="ticks" d="M0-49V-42M0 49V42M-49 0H-42M49 0H42"/><path class="lean" d="${lean}"/>`, '-60 -60 120 120', 'base');
  const knob = h('i'), stick = h('div', { class: 'stick', attrs: { 'aria-label': '操縦桿' } }, base, knob);
  const seat = h('button', { class: 'seat', attrs: { hidden: '' } }, h('span'), h('b'));
  const el = h('div', { class: 'touch' }, plate, stick, ...keys.map((k) => k.el), seat);
  const geo = { w: 0, h: 0, scale: 1, lefty: false, pads: [] as Pad[], home: { x: 0, y: 0 } };
  let laid = '';

  /** 画面の大きさ、切り欠き、設定に合わせて並べる。並べ直したら true */
  const place = () => {
    const css = getComputedStyle(el), inset = (side: string) => parseFloat(css.getPropertyValue(`--${side}`)) || 0;
    const { padSize, padAlpha, lefty } = save.data.settings, w = innerWidth, H = innerHeight;
    const l = inset('left'), r = inset('right'), b = Math.max(0, inset('bottom') - 14), now = [w, H, l, r, b, padSize, padAlpha, lefty].join();
    if (now === laid) return false;
    laid = now;
    // 幅が狭いときは操縦桿に、高さが足りないときは上のボタンに、重ならないところまで寄せる
    const want = padSize * (Math.min(w, H) > 700 ? 1.2 : 1), scale = Math.min(want, Math.max(0.7, Math.min((w - l - r - 142) / SPAN.x, (H - b - 72) / SPAN.y)));
    // 設定で大きくしても並びを広げられないときは、隣に触れない範囲で、ボタンだけを太らせる
    const fat = padSize > 1 ? Math.min(want / scale, SPAN.fat) : 1;
    el.style.setProperty('--s', `${scale * fat}`);
    el.style.setProperty('--alpha', `${padAlpha}`);
    el.classList.toggle('lefty', lefty);
    const put = (e: HTMLElement | SVGElement, x: number, y: number, width: number, height: number) => Object.assign(e.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
    geo.pads = keys.map((k) => {
      const p = { id: k.id, ring: k.ring, hold: !!k.hold, x: lefty ? l + k.x * scale : w - r - k.x * scale, y: H - b - k.y * scale, r: (k.d * scale * fat) / 2 };
      put(k.el, p.x - p.r, p.y - p.r, p.r * 2, p.r * 2);
      return p;
    });
    const fw = (SPAN.x + 10) * scale, fh = (SPAN.y + 10) * scale;
    put(plate, lefty ? l : w - r - fw, H - b - fh, fw, fh);
    const at = SEAT[w > H ? 'wide' : 'tall'], sw = SEAT.w * scale, sh = SEAT.h * scale, sx = lefty ? l + at.x * scale : w - r - at.x * scale;
    put(seat, sx - sw / 2, H - b - at.y * scale - sh / 2, sw, sh);
    const side = 58 * scale;
    Object.assign(geo, { w, h: H, scale, lefty, home: { x: lefty ? w - Math.max(16, r) - side : Math.max(16, l) + side, y: H - Math.max(24, b + 14) - side } });
    stick.style.setProperty('--s', `${scale}`);
    // 並べ直したときは、滑らせずに一度で置く。画面の隅から飛んでくるように見えるため
    stick.style.transition = 'none';
    stick.style.transform = `translate(${geo.home.x}px, ${geo.home.y}px)`;
    stick.getBoundingClientRect();
    stick.style.transition = '';
    return true;
  };
  return {
    el, stick, knob, seat, geo, place, keys, key: Object.fromEntries(keys.map((k) => [k.id, k])),
    lean: base.querySelector<SVGElement>('.lean')!,
    ways: [...plate.querySelectorAll<SVGElement>('[data-to]')],
  };
}

/**
 * ボタンの文字を、出撃前の暗転の間に一度置いておく。
 * 砲手の席のボタンは、戦いの途中で初めて出る。文字の大きさがほかと違うので、WebKit では書体の用意に数十ミリ秒かかり、止まって見える
 */
export function warmPad(ult: UltName) {
  const { el, seat, place } = padView(ult);
  el.style.visibility = 'hidden';
  seat.removeAttribute('hidden');
  seat.lastElementChild!.textContent = '迎撃砲座旋回射撃操縦へ戻る';
  document.getElementById('ui')?.append(el);
  place();
  seat.getBoundingClientRect();
  el.remove();
}

/** 画面の縮図。いまの画面の大きさと設定での並びを、板の幅に縮めて見せる。設定を変えたら paint を呼ぶ */
export function padMap(ult: UltName) {
  const v = padView(ult), el = h('div', { class: 'pad-map', attrs: { 'aria-hidden': 'true' } }, v.el);
  v.el.style.transformOrigin = '0 0';
  v.key.missile.count(4);
  v.key.flare.count(2);
  for (const id of ['boost', 'missile', 'flare']) v.key[id].level(1, { missile: 4, flare: 2 }[id]);
  v.key.ult.level(0.7);
  const paint = () => {
    if (!el.clientWidth) return;
    v.place();
    const { w, h: H, scale } = v.geo, k = el.clientWidth / w, show = Math.min(H, SPAN.y * scale + 40);
    el.style.height = `${show * k}px`;
    Object.assign(v.el.style, { width: `${w}px`, height: `${H}px`, transform: `translateY(${(show - H) * k}px) scale(${k})` });
  };
  // 見張っている最中に高さを変えると、Safari がエラーを出すので、次のコマで描く
  new ResizeObserver(() => requestAnimationFrame(paint)).observe(el);
  return { el, paint };
}
