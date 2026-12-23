import type { Input } from '../app/input';
import { soft } from '../app/keyaxis';
import type { UltKind } from '../sim/arms';
import type { Duel } from '../sim/duel';
import { DODGE } from '../sim/fighter';
import { clamp } from '../sim/noise';
import type { FlightSession } from '../sim/session';
import { h } from './dom';
import { icon, svg, type IconId } from './icons';
import { missileCue, ultView } from './status';
import { Buttons, Stick, type Pad } from './thumbs';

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

/** 機銃を中心に、親指が弧を描いて届く順に並べる */
const duelKeys = (ult: { kind: UltKind; name: string }): Key[] => [
  { id: 'gun', icon: 'gun', name: '機銃', ring: 'hub', x: 62, y: 70, d: 92, hold: 'gun' },
  { id: 'boost', icon: 'boost', name: '加速', ring: 'inner', x: 49, y: 161, d: 62, hold: 'boost' },
  { id: 'missile', icon: 'missile', name: 'ミサイル', ring: 'inner', x: 121, y: 141, d: 62 },
  { id: 'brake', icon: 'brake', name: '減速', ring: 'inner', x: 154, y: 73, d: 62, hold: 'brake' },
  { id: 'ult', icon: ult.kind, name: ult.name, ring: 'outer', x: 128, y: 225, d: 72 },
  { id: 'flare', icon: 'flare', name: 'フレア', ring: 'outer', x: 44, y: 237, d: 52 },
  { id: 'roll', icon: 'roll', name: 'ロール', ring: 'outer', x: 189, y: 180, d: 52 },
  { id: 'focus', icon: 'focus', name: '注視', ring: 'outer', x: 224, y: 114, d: 52, hold: 'focus' },
];
const COURSE_KEYS: Key[] = [
  { id: 'boost', icon: 'boost', name: '加速', ring: 'hub', x: 62, y: 70, d: 92, hold: 'boost' },
  { id: 'rollR', icon: 'roll', name: '右ロール', ring: 'inner', x: 49, y: 161, d: 62 },
  { id: 'rollL', icon: 'roll', name: '左ロール', ring: 'inner', x: 121, y: 141, d: 62 },
  { id: 'brake', icon: 'brake', name: '減速', ring: 'inner', x: 154, y: 73, d: 62, hold: 'brake' },
  { id: 'smoke', icon: 'smoke', name: '発煙', ring: 'outer', x: 128, y: 225, d: 56 },
  { id: 'refill', icon: 'refill', name: '全回復', ring: 'outer', x: 44, y: 237, d: 56 },
];
/** ボタン全体が占める幅と高さ */
const SPAN = { x: 250, y: 263 };
/** 操縦桿の外の輪の半径と、画面の端から離しておく幅 */
const BASE = { r: 53, edge: 58 };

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
    /** hot: 押しどき  bad: 使えない(過熱)  off: いまは押しても効かない */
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

const LINE = '#e6fff0', MARK = '#ffd21f', HEAT = '#ff9d3c', WARN = '#ff6a4a';
const round = (v: number) => Math.round(v * 50) / 50;

/** スマホの操作。左の親指は操縦桿、右の親指は機銃を中心にしたボタン。空中戦なら、ULT を渡す */
export function touchControls(input: Input, ult: { kind: UltKind; name: string } | null) {
  const keys = (ult ? duelKeys(ult) : COURSE_KEYS).map(makeKey), key = Object.fromEntries(keys.map((k) => [k.id, k]));
  const plate = fan(keys), ways = [...plate.querySelectorAll<SVGElement>('[data-to]')];
  const ring = svg(`<circle class="rim" r="${BASE.r}"/><circle class="half" r="${BASE.r / 2}"/><path class="ticks" d="M0-49V-42M0 49V42M-49 0H-42M49 0H42"/><path class="lean" d="M${BASE.r * Math.cos(0.55)} ${-BASE.r * Math.sin(0.55)}A${BASE.r} ${BASE.r} 0 0 1 ${BASE.r * Math.cos(0.55)} ${BASE.r * Math.sin(0.55)}"/>`, '-60 -60 120 120', 'base');
  const lean = ring.querySelector<SVGElement>('.lean')!, knob = h('i'), stickEl = h('div', { class: 'stick', attrs: { 'aria-label': '操縦桿' } }, ring, knob);
  const tool = (id: IconId, label: string, a: 'view' | 'pause') => {
    const b = h('button', { attrs: { 'aria-label': label } }, icon(id));
    b.addEventListener('pointerdown', () => input.press(a));
    return b;
  };
  const el = h('div', { class: 'touch' }, plate, stickEl, ...keys.map((k) => k.el), h('div', { class: 'top' }, tool('view', '視点を切り替える', 'view'), tool('menu', '一時停止', 'pause')));

  /** いまの空中戦。滑らせてミサイルに乗ったとき、撃てるかを見る */
  let duel: Duel | null = null;
  const tap = (id: string, slid: boolean) => {
    const me = duel?.player;
    if (id === 'missile' && (!slid || (me && me.lock >= 1 && me.missiles > 0 && me.missileCd <= 0))) input.fireMissile();
    else if (id === 'ult') input.fireUlt();
    else if (id === 'flare') input.dropFlare();
    // ロールは、操縦桿を倒している側へ回る
    else if (id === 'roll') input.roll(input.touch.x < 0 ? -1 : 1);
    else if (id === 'rollL' || id === 'rollR') input.roll(id === 'rollL' ? -1 : 1);
    else if (id === 'smoke') input.press('smoke');
    else if (id === 'refill') input.press('booster');
  };
  const buttons = new Buttons(tap), stick = new Stick();
  let w = 0, H = 0, scale = 1, laid = '';
  const home = { x: 0, y: 0 };

  const press = () => {
    const on = buttons.touched;
    for (const k of keys) {
      k.on(on.has(k.id));
      if (k.hold) input.touch[k.hold] = on.has(k.id);
    }
    const hub = on.has(keys[0].id);
    for (const p of ways) p.classList.toggle('on', hub && on.has(p.dataset.to!));
  };
  const steer = () => {
    const held = stick.id !== null, m = BASE.edge * scale, tilt = Math.hypot(stick.x, stick.y);
    const x = held ? clamp(stick.cx, m, w - m) : home.x, y = held ? clamp(stick.cy, m, H - m) : home.y;
    stickEl.style.transform = `translate(${x}px, ${y}px)`;
    knob.style.transform = `translate(${stick.x * stick.reach}px, ${stick.y * stick.reach}px)`;
    lean.style.transform = `rotate(${Math.atan2(stick.y, stick.x)}rad)`;
    lean.style.opacity = `${tilt}`;
    stickEl.classList.toggle('on', held);
    stickEl.classList.toggle('full', tilt > 0.97);
    input.touch.x = soft(stick.x);
    input.touch.y = -soft(stick.y);
  };
  /** 押しているものを、すべて離す */
  const release = () => {
    buttons.clear();
    stick.clear();
    press();
    steer();
  };

  /** 画面の大きさと切り欠きに合わせて並べる。変わっていなければ何もしない */
  const layout = () => {
    const css = getComputedStyle(el), inset = (side: string) => parseFloat(css.getPropertyValue(`--${side}`)) || 0;
    const l = inset('left'), r = inset('right'), b = Math.max(0, inset('bottom') - 14), now = [innerWidth, innerHeight, l, r, b].join();
    if (now === laid) return;
    [laid, w, H] = [now, innerWidth, innerHeight];
    // 幅が狭いときは操縦桿に、高さが足りないときは上のボタンに、重ならない大きさまで縮める
    scale = clamp(Math.min((w - l - r - 142) / SPAN.x, (H - b - 72) / SPAN.y), 0.7, Math.min(w, H) > 700 ? 1.25 : 1);
    el.style.setProperty('--s', `${scale}`);
    const put = (e: HTMLElement | SVGElement, x: number, y: number, width: number, height = width) => Object.assign(e.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
    buttons.pads = keys.map((k) => {
      const p = { id: k.id, ring: k.ring, hold: !!k.hold, x: w - r - k.x * scale, y: H - b - k.y * scale, r: (k.d * scale) / 2 };
      put(k.el, p.x - p.r, p.y - p.r, p.r * 2);
      return p;
    });
    put(plate, w - r - (SPAN.x + 10) * scale, H - b - (SPAN.y + 10) * scale, (SPAN.x + 10) * scale, (SPAN.y + 10) * scale);
    home.x = Math.max(16, l) + 58 * scale;
    home.y = H - Math.max(24, b + 14) - 58 * scale;
    stick.reach = BASE.r * scale;
    release();
  };

  el.addEventListener('pointerdown', (e) => {
    if ((e.target as Element).closest('.top')) return;
    const { pointerId: id, clientX: x, clientY: y } = e;
    layout();
    if (buttons.down(id, x, y)) press();
    else if (stick.id === null && x < w * 0.45 && y > H * 0.35) {
      // 画面の端では、反対側へも倒しきれるだけ中心をずらす
      const m = stick.reach - 8;
      stick.down(id, x, y, { x: Math.max(x, m), y: Math.min(y, H - m) });
      steer();
    } else return;
    el.setPointerCapture(id);
  });
  el.addEventListener('pointermove', (e) => {
    if (e.pointerId === stick.id) {
      stick.move(e.pointerId, e.clientX, e.clientY, true);
      steer();
    } else {
      buttons.move(e.pointerId, e.clientX, e.clientY);
      press();
    }
  });
  const end = (e: PointerEvent) => {
    buttons.up(e.pointerId);
    stick.up(e.pointerId);
    press();
    steer();
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);

  let frame = 0, empty = false;
  /** 残り、熱、押しどきを、ボタンに映す。seen は、敵が画面に見えているか */
  const sync = (s: FlightSession, seen: boolean) => {
    // 向きを変えた直後は、切り欠きの値が遅れて決まることがあるので、ときどき測り直す
    if (innerWidth !== w || innerHeight !== H || ++frame % 60 === 0) layout();
    const c = s.craft;
    duel = s.duel;
    // 使い切ると、15%まで戻るまで効かない(sim/aircraft.ts)
    empty = c.ab <= 0 || (empty && c.ab <= 0.15);
    key.boost.level(round(c.ab));
    key.boost.tint(c.boosting ? HEAT : c.ab < 0.2 ? WARN : LINE);
    key.boost.state(empty ? 'off' : '');
    if (!duel) {
      key.smoke.count(s.supplies.smoke);
      key.refill.count(s.supplies.booster);
      return;
    }
    const me = duel.player, u = ultView(duel), blocked = me.sight !== me.gun || duel.ult.flying, shot = duel.incoming('player');
    key.gun.level(round(me.heat));
    key.gun.tint(me.overheated ? WARN : me.gun.temper ? (me.heat > 0.6 ? MARK : LINE) : me.heat > 0.75 ? WARN : me.heat > 0.4 ? HEAT : LINE);
    key.gun.state(me.overheated ? 'bad' : blocked ? 'off' : '');
    key.gun.text(me.overheated ? '冷却中' : '機銃');
    key.missile.level(round((me.missiles + duel.reloading) / me.maxMissiles), me.maxMissiles);
    key.missile.count(me.missiles);
    key.missile.state(missileCue(duel) === 'ok' ? 'hot' : me.missiles ? '' : 'off');
    key.flare.level(me.flares / me.kit.flares, me.kit.flares);
    key.flare.count(me.flares);
    key.flare.state(!me.flares ? 'off' : shot && shot.time < DODGE.from ? 'hot' : '');
    key.roll.el.classList.toggle('left', input.touch.x < 0);
    key.focus.state(seen ? '' : 'call');
    key.ult.state(u.state === 'ready' ? 'hot' : u.state);
    key.ult.level(round(u.k));
    key.ult.tint(u.state === 'wait' ? LINE : MARK);
    key.ult.digits(u.state === 'busy' && u.left ? `${u.left}` : '');
    key.ult.text(u.note === 'ULT' || (u.state === 'busy' && u.left) ? key.ult.name : u.note);
  };
  /** ボタンと操縦桿が占めるところ。計器の矢印を重ねないために使う */
  const spots = () => [...buttons.pads.map(({ x, y, r }) => ({ x, y, r })), { ...home, r: BASE.edge * scale }];
  return { el, sync, release, spots };
}
