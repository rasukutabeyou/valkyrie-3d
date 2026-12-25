import type { App } from '../app/app';
import { save } from '../data/save';
import { ultSpec } from '../data/ults';
import { h, row, segmented, slider } from './dom';
import { padMap } from './pads';

/** スマホの操作の設定。ゲーム設定と、飛行中の一時停止の両方に出す。変えるとすぐ効き、画面の縮図にも映る */
export function touchRows(app: App, changed?: () => void) {
  const s = save.data.settings, l = save.data.loadout, map = padMap(ultSpec(l.ult, l.mod));
  const done = () => {
    save.commit();
    map.paint();
    changed?.();
  };
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const pick = (key: 'stickFloat' | 'lefty', on: string, off: string, label: string) => segmented([{ id: 'on', name: on }, { id: 'off', name: off }], s[key] ? 'on' : 'off', (v) => {
    s[key] = v === 'on';
    app.audio.move();
    done();
  }, label);
  // 縮図は、この項目を動かしている間、上に残しておく
  return h('div', {}, h('div', { class: 'pad-peek' }, map.el),
    row('ボタンの大きさ', null, slider('ボタンの大きさ', s.padSize, 0.8, 1.25, 0.05, pct, (v) => {
      s.padSize = v;
      done();
    })),
    row('ボタンの濃さ', '薄くすると、景色と敵が見やすくなる。押しどきのボタンは、薄くしても目立つ', slider('ボタンの濃さ', s.padAlpha, 0.3, 1, 0.05, pct, (v) => {
      s.padAlpha = v;
      done();
    })),
    row('操縦桿', '「触れた所」では、触れたところが中心になる。「固定」では、いつも同じ場所にある', pick('stickFloat', '触れた所', '固定', '操縦桿')),
    row('左右の入れ替え', '操縦桿を右手、ボタンを左手で使う', pick('lefty', 'する', 'しない', '左右の入れ替え')),
  );
}
