import { HAS_MOUSE, type App } from '../app/app';
import type { Screen } from '../app/screen';
import { save, type Quality } from '../data/save';
import { aimRows } from '../ui/aim-settings';
import { h, panelScreen, row, segmented, slider } from '../ui/dom';
import { touchRows } from '../ui/touch-settings';
import { FlybyBackdrop } from './backdrop';

/** 買っていないパーツも全部使えるようにする切り替え。カスタム画面にも出す */
export function unlockRow(app: App, changed?: () => void) {
  const s = save.data.settings;
  return row('全パーツを試す\u200b(テスト用)', '買っていないパーツも全部使える。所持金は減らない',
    segmented([{ id: 'on', name: '入' }, { id: 'off', name: '切' }], s.unlockAll ? 'on' : 'off', (v) => {
      s.unlockAll = v === 'on';
      // 切ったら、買っていない装備は標準へ戻る
      if (s.unlockAll) save.commit();
      else save.dropUnowned();
      app.applyLoadout();
      app.audio.move();
      changed?.();
    }, '全パーツを試す'));
}

export class SettingsScreen implements Screen {
  readonly view = 'world' as const;
  readonly inset = true;
  readonly el: HTMLElement;
  private readonly bg: FlybyBackdrop;

  constructor(app: App) {
    this.bg = new FlybyBackdrop(app);
    app.audio.engine(null);
    const s = save.data.settings;
    const changed = () => { save.commit(); app.applySettings(); };
    const onoff = (on: string, off: string, key: 'assist' | 'invertPitch', label: string) =>
      segmented([{ id: 'on', name: on }, { id: 'off', name: off }], s[key] ? 'on' : 'off', (v) => { s[key] = v === 'on'; app.audio.move(); changed(); }, label);
    const vol = (label: string, key: 'master' | 'engine' | 'effects') =>
      slider(label, s[key], 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`, (v) => { s[key] = v; changed(); if (key !== 'engine') app.audio.move(); });

    const reset = h('button', { class: 'btn danger', text: '記録を消す' });
    let armed = false;
    reset.addEventListener('click', () => {
      if (!armed) {
        armed = true;
        reset.textContent = '本当に消す(元に戻せません)';
        return;
      }
      save.reset();
      app.applyLoadout();
      app.audio.buy();
      reset.textContent = '消しました';
      reset.disabled = true;
      p.credits.refresh();
    });

    const p = panelScreen(app, 'settings', {
      body: [
        unlockRow(app),
        h('h2', { text: '操縦' }),
        row('操縦の方式', 'アシストは左右入力で旋回し、離すと水平に戻る。手動は宙返りもできる', onoff('アシスト', '手動', 'assist', '操縦の方式')),
        row('上下の反転', '反転すると、上入力で機首が下がる', onoff('反転', '標準', 'invertPitch', '上下の反転')),
        row('ふだんの傾き', 'A/D だけで曲がるときの最大の傾き。Space を足すと、これを超えて深く傾く', slider('ふだんの傾き', s.bank, 15, 70, 5, (v) => `${v}°`, (v) => { s.bank = v; changed(); })),
        h('h2', { text: '感度と照準' }),
        ...aimRows(app),
        ...(HAS_MOUSE ? [] : [h('h2', { text: '操作ボタン' }), touchRows(app)]),
        h('h2', { text: '画面' }),
        row('画質', '動きが重いときは下げる', segmented<Quality>([{ id: 'low', name: '軽い' }, { id: 'mid', name: '標準' }, { id: 'high', name: '高い' }], s.quality, (v) => {
          s.quality = v;
          app.audio.move();
          changed();
          app.setQuality();
        }, '画質')),
        row('視野の広さ', '広いほど速く感じる', slider('視野の広さ', s.fov, 50, 80, 1, (v) => `${v}°`, (v) => { s.fov = v; changed(); })),
        row('画面の傾き', '旋回のとき、画面を機体と一緒に傾ける割合。小さいほど酔いにくい', slider('画面の傾き', s.tilt, 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`, (v) => { s.tilt = v; changed(); })),
        row('速度の演出', '周辺のぼかし、流れる水滴、画角の変化。酔うときは下げる', slider('速度の演出', s.speedFx, 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`, (v) => { s.speedFx = v; changed(); })),
        h('h2', { text: '音量' }),
        row('全体', null, vol('全体の音量', 'master')),
        row('エンジン', null, vol('エンジンの音量', 'engine')),
        row('効果音', null, vol('効果音の音量', 'effects')),
        h('h2', { text: 'データ' }),
        row('はじめからやり直す', '所持金、パーツ、記録を初期化する。設定は残る', reset),
      ],
    });
    this.el = p.el;
  }
  prepare() { this.bg.prepare(); }
  update(dt: number) { this.bg.update(dt); }
}
