import type { Input } from '../app/input';
import { soft } from '../app/keyaxis';
import type { Duel } from '../sim/duel';
import { h } from './dom';
import { missileCue, ultView } from './status';

/** 値が変わったときだけ、画面に書く */
const watch = <T>(write: (v: T) => void) => {
  let last: T | undefined;
  return (v: T) => {
    if (v !== last) write((last = v));
  };
};

const rects = (...list: HTMLElement[]) => list.map((e) => e.getBoundingClientRect());

/** スマホ用の操縦桿とボタン。空中戦なら、装備の名前を渡す */
export function touchControls(input: Input, arms: { gun: string; missile: string; ult: string } | null) {
  const knob = h('i');
  const stick = h('div', { class: 'stick', attrs: { 'aria-label': '操縦桿' } }, knob);
  let id: number | null = null;
  const move = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    const r = stick.getBoundingClientRect(), R = r.width / 2;
    let x = (e.clientX - r.left - R) / (R * 0.72), y = (e.clientY - r.top - R) / (R * 0.72);
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    knob.style.transform = `translate(${x * R * 0.6}px, ${y * R * 0.6}px)`;
    input.touch.x = soft(x);
    input.touch.y = -soft(y);
  };
  const end = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    id = null;
    knob.style.transform = '';
    input.touch.x = input.touch.y = 0;
  };
  stick.addEventListener('pointerdown', (e) => {
    id = e.pointerId;
    stick.setPointerCapture(id);
    move(e);
  });
  stick.addEventListener('pointermove', move);
  stick.addEventListener('pointerup', end);
  stick.addEventListener('pointercancel', end);

  const hold = (text: string, key: 'boost' | 'brake' | 'gun' | 'focus') => {
    const b = h('button', { text });
    const set = (on: boolean) => () => { input.touch[key] = on; b.classList.toggle('on', on); };
    b.addEventListener('pointerdown', (e) => { b.setPointerCapture(e.pointerId); set(true)(); });
    b.addEventListener('pointerup', set(false));
    b.addEventListener('pointercancel', set(false));
    return b;
  };
  const tap = (text: string, fn: () => void) => {
    const b = h('button', { text });
    b.addEventListener('pointerdown', fn);
    return b;
  };
  /** 名前の下に、残りの数を出すボタン */
  const stock = (text: string, fn: () => void) => {
    const b = tap('', fn), n = h('span');
    b.className = 'stock';
    b.append(h('b', { text }), n);
    return {
      b,
      show: watch<number>((v) => { n.textContent = `×${v}`; b.classList.toggle('out', !v); }),
      fill: watch<number>((v) => b.style.setProperty('--k', `${v}`)),
    };
  };
  const top = h('div', { class: 'top' }, tap('視点', () => input.press('view')), tap('メニュー', () => input.press('pause')));
  if (!arms) {
    const pads = h('div', { class: 'pads' }, tap('左ロール', () => input.roll(-1)), tap('右ロール', () => input.roll(1)), hold('減速', 'brake'), hold('加速', 'boost'),
      tap('発煙', () => input.press('smoke')), tap('全回復', () => input.press('booster')));
    return { el: h('div', { class: 'touch' }, stick, pads, top), sync: null, rects: () => rects(stick, pads) };
  }

  const flare = stock('フレア', () => input.dropFlare()), missile = stock(arms.missile, () => input.fireMissile());
  const gun = hold(arms.gun, 'gun');
  const pads = h('div', { class: 'pads duel' }, flare.b,
    // ロールは、操縦桿を倒している側へ回る
    tap('ロール', () => input.roll(input.touch.x < 0 ? -1 : 1)), hold('注視', 'focus'), hold('減速', 'brake'), missile.b, hold('加速', 'boost'), gun);
  const note = h('span'), ult = tap('', () => input.fireUlt());
  ult.className = 'ult';
  ult.append(note, h('b', { text: arms.ult }));

  const state = watch<string>((v) => { ult.dataset.state = v; });
  const ring = watch<number>((v) => ult.style.setProperty('--k', `${v}`));
  const say = watch<string>((v) => { note.textContent = v; });
  const hot = watch<boolean>((v) => missile.b.classList.toggle('hot', v));
  const cooling = watch<boolean>((v) => { gun.classList.toggle('cooling', v); gun.textContent = v ? '冷却中' : arms.gun; });
  /** 残りの数と補充の進み、過熱、ミサイルの撃ちどき、ULT のたまり具合を、ボタンに映す */
  const sync = (d: Duel) => {
    const u = ultView(d);
    state(u.state);
    ring(Math.round(u.k * 100) / 100);
    say(u.left && u.state === 'busy' ? `${u.left}` : u.note);
    cooling(d.player.overheated);
    missile.show(d.player.missiles);
    missile.fill(Math.round(d.reloading * 25) / 25);
    flare.show(d.player.flares);
    hot(missileCue(d) === 'ok');
  };
  return { el: h('div', { class: 'touch' }, stick, ult, pads, top), sync, rects: () => rects(stick, ult, pads) };
}
