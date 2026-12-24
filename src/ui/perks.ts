import type { Action } from '../app/input';
import type { Gauntlet } from '../sim/gauntlet';
import { h } from './dom';
import { icon } from './icons';

/** 出た瞬間に、操縦していた指で選んでしまわないようにする(ミリ秒) */
const GUARD = 380;

/** 連戦の強化を3つから選ぶ板。押すか、1〜3 のキー、パッドの十字と決定で選ぶ */
export function perkBoard(run: Gauntlet, choose: (i: number) => void) {
  const list = run.choices!, born = performance.now(), keys = !matchMedia('(pointer: coarse)').matches;
  const pick = (i: number) => { if (performance.now() - born > GUARD && list[i]) choose(i); };
  const cards = list.map((p, i) => {
    const had = run.taken.get(p.id) ?? 0;
    return h('button', { onclick: () => pick(i) }, icon(p.icon), h('b', { text: p.name }), h('span', { text: p.desc }), had ? h('em', { text: `${had + 1}つ目` }) : keys ? h('em', { text: `${i + 1}` }) : null);
  });
  let sel = -1;
  return {
    el: h('div', { class: 'perks', attrs: { role: 'dialog', 'aria-label': '強化を選ぶ' } },
      h('h2', { text: `${run.kills}機撃墜。強化を1つ選ぶ` }), h('p', { text: 'この連戦が終わるまで効く' }), h('div', {}, ...cards)),
    pick,
    /** ゲームパッド: 十字の左右(発煙剤と補助ブースターの割り当て)で選び、× / A で決める */
    pad(actions: Action[]) {
      for (const a of actions) {
        if (a === 'smoke' || a === 'booster') sel = (sel + (a === 'smoke' ? -1 : 1) + cards.length + (sel < 0 && a === 'smoke' ? 1 : 0)) % cards.length;
        else if (a === 'launch' && sel >= 0) pick(sel);
      }
      cards.forEach((c, i) => c.classList.toggle('sel', i === sel));
    },
  };
}
