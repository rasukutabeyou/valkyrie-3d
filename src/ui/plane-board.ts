import type { Action } from '../app/input';
import { PLANES } from '../data/fleet';
import { partById, type Loadout } from '../data/parts';
import { h, watch } from './dom';
import { repairView } from './fleet';
import { armsList, planeArt } from './planes';

/** 出た瞬間に、操縦していた指で選んでしまわないようにする(ミリ秒) */
const GUARD = 380;

/** 乗り換える機体を選ぶ板。飛行画面に重ねて出す。選んでいる間も時間は進むので、修理の残りは update で書き換える */
export function planeBoard(o: {
  /** 3機ぶんの装備 */
  planes: Loadout[];
  /** 見出し。「撃墜された。次の機体を選ぶ」など */
  title: string;
  choose(i: number): void;
}) {
  const born = performance.now(), keys = !matchMedia('(pointer: coarse)').matches, all = h('p');
  /** sel: パッドで指している札  picked: 直前に pick が呼ばれた  fresh: まだ update が来ていない */
  let sel = -1, picked = false, fresh = true;
  const cards = o.planes.map((l, i) => {
    const left = h('strong', { class: 'num' }), note = h('small');
    // 直っているか分からないうちは、押せないようにしておく
    const el = h('button', { onclick: () => pick(i), disabled: true },
      h('span', { class: 'name' }, h('b', { text: PLANES[i] }), h('span', { text: partById(l.body).name })),
      h('span', { class: 'shape' }, planeArt(l), h('span', { class: 'wait' }, left, '秒で直る')),
      armsList(l), note, keys && h('kbd', { text: `${i + 1}` }));
    return {
      el,
      wait: watch<boolean>((v) => {
        el.disabled = v;
        // 直った瞬間だけ光らせる。板が出たときから乗れる機体は、光らせない
        el.classList.toggle('back', !v && !fresh);
      }),
      secs: watch<number>((v) => { left.textContent = `${v}`; }),
      first: watch<boolean>((v) => el.classList.toggle('first', v)),
      note: watch<string>((v) => { note.textContent = v; }),
    };
  });
  const el = h('div', { class: 'plane-board', attrs: { role: 'dialog', 'aria-label': '乗り換える機体を選ぶ' } }, h('h2', { text: o.title }), all, h('div', {}, ...cards.map((c) => c.el)));
  const say = watch<string>((v) => { all.textContent = v; });
  const calm = () => performance.now() - born > GUARD;
  const mark = () => cards.forEach((c, i) => c.el.classList.toggle('sel', i === sel));

  function pick(i: number) {
    picked = true;
    if (!calm() || !cards[i]) return;
    if (!cards[i].el.disabled) return o.choose(i);
    // まだ直っていなければ、印だけを付ける。直ったら、パッドの決定ですぐに乗れる
    sel = i;
    mark();
  }

  // Safari は、画面の端から指を滑らせると、前のページへ戻ってしまう。触れた瞬間に断ると click が来なくなるので、指は、離した所の札で受ける
  let held = false;
  el.addEventListener('touchstart', (e) => {
    e.preventDefault();
    held = calm();
  }, { passive: false });
  el.addEventListener('touchend', (e) => {
    const { clientX, clientY } = e.changedTouches[0], at = document.elementFromPoint(clientX, clientY);
    const i = cards.findIndex((c) => !c.el.disabled && c.el.contains(at));
    if (held && i >= 0) pick(i);
  });

  return {
    el,
    /** 出られる機体なら選ぶ(数字キー 1〜3 から呼ばれる) */
    pick,
    /** ゲームパッド: 十字の左右(発煙剤と補助ブースターの割り当て)で選び、× / A で決める */
    pad(actions: Action[]) {
      // 数字キーの 1 と 2 は、発煙剤と補助ブースターとしても届く。pick で済ませたぶんを、十字の左右と取り違えない
      const list = picked ? [] : actions;
      for (const a of list) {
        if (a === 'smoke' || a === 'booster') {
          sel = (sel + (a === 'smoke' ? -1 : 1) + cards.length + (sel < 0 && a === 'smoke' ? 1 : 0)) % cards.length;
          mark();
        } else if (a === 'launch' && sel >= 0) pick(sel);
      }
      picked = false;
    },
    /** 毎フレーム呼ばれる。repair: 直るまでの秒数(0 なら出られる)  note: 「前回の損傷 40%」のような一言。なければ空 */
    update(s: { repair: number; note: string }[]) {
      const { left, first } = repairView(s.map((x) => x.repair));
      cards.forEach((c, i) => {
        c.wait(left[i] > 0);
        c.secs(left[i]);
        c.first(i === first);
        c.note(s[i].note);
      });
      say(first < 0 ? '' : `3機とも修理中。${PLANES[first]}が、いちばん早く直る`);
      fresh = false;
    },
  };
}
