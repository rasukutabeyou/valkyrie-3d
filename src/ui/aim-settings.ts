import { HAS_MOUSE, type App } from '../app/app';
import { save } from '../data/save';
import { AIM_LEVELS, aimLevel } from '../sim/aim';
import { row, segmented, slider } from './dom';

/** 照準と感度の設定。ゲーム設定と、飛行中の一時停止メニューの両方に出す。変えるとすぐ効く。duel が false なら、敵を狙うための項目は出さない */
export function aimRows(app: App, duel = true) {
  const s = save.data.settings;
  const changed = () => {
    save.commit();
    app.applySettings();
  };
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  return [
    ...(HAS_MOUSE ? [
      row('マウスで操縦', 'マウスを動かした向きへ機首が向く。操縦の方式がアシストのときに使える',
        segmented([{ id: 'on', name: '使う' }, { id: 'off', name: '使わない' }], s.mouse ? 'on' : 'off', (v) => {
          s.mouse = v === 'on';
          app.audio.move();
          changed();
        }, 'マウスで操縦')),
      row('マウスの感度', '同じだけ動かしたときに、向きが変わる量',
        slider('マウスの感度', s.mouseSens, 0.1, 3, 0.05, pct, (v) => {
          s.mouseSens = v;
          changed();
        })),
    ] : []),
    ...(duel ? [row('照準の補助', '敵の近くでは、照準が敵の動きに付いていく。撃っている間は強く吸い付く',
      segmented(AIM_LEVELS.map((l) => ({ id: String(l.level), name: l.name })), String(aimLevel(s.aimAssist).level), (v) => {
        s.aimAssist = Number(v);
        app.audio.move();
        changed();
      }, '照準の補助')),
    row('狙うときの感度', '照準が敵の近くにあるときの操作の強さ。低いほど細かく合わせられる',
      slider('狙うときの感度', s.aimSens, 0.1, 1, 0.05, pct, (v) => {
        s.aimSens = v;
        changed();
      }))] : []),
    row('ふだんの感度', HAS_MOUSE ? 'キーやパッドでの操縦の強さ' : '操縦全体の強さ',
      slider('ふだんの感度', s.sensitivity, 0.5, 1.5, 0.05, pct, (v) => {
        s.sensitivity = v;
        changed();
      })),
  ];
}
