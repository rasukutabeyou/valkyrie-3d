import type { Input } from '../app/input';
import { soft } from '../app/keyaxis';
import { h } from './dom';

/** スマホ用の操縦桿とボタン */
export function touchControls(input: Input, duel: boolean) {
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
  return h('div', { class: 'touch' }, stick,
    h('div', { class: `pads${duel ? ' duel' : ''}` }, ...(duel
      // ロールは、操縦桿を倒している側へ回る
      ? [tap('フレア', () => input.dropFlare()), tap('ロール', () => input.roll(input.touch.x < 0 ? -1 : 1)), hold('注視', 'focus'),
        hold('減速', 'brake'), tap('ミサイル', () => input.fireMissile()), hold('加速', 'boost'), hold('機銃', 'gun')]
      : [tap('左ロール', () => input.roll(-1)), tap('右ロール', () => input.roll(1)), hold('減速', 'brake'), hold('加速', 'boost'),
        tap('発煙', () => input.press('smoke')), tap('全回復', () => input.press('booster'))])),
    h('div', { class: 'top' }, tap('視点', () => input.press('view')), tap('メニュー', () => input.press('pause'))));
}
