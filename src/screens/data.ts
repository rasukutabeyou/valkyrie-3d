import type { App } from '../app/app';
import { adopted, brief, coded, previous, replaceSave, unpack, type Unreadable } from '../data/backup';
import { roman } from '../data/parts';
import { defaultSave, save, TOUCH, type SaveData } from '../data/save';
import { copyText, exportFile, fmtDate, lastExport } from '../ui/backup';
import { fmt, h, panelScreen, row } from '../ui/dom';
import { FlybyBacked } from './base';

const WHY: Record<Unreadable, string> = {
  other: 'VALKYRIE のセーブではありません。書き出したファイルか、「VALKYRIE-SAVE:」で始まる文字列を使ってください。',
  broken: '途中で切れているか、壊れているので、読めません。',
  newer: '新しい版のゲームで書き出したセーブです。このページを読み込み直してから、もう一度試してください。',
};

/** セーブの書き出しと読み込み。入れ替える前には、いつも中身を見比べる */
export class DataScreen extends FlybyBacked {
  readonly el: HTMLElement;
  /** 入れ替えようとしているセーブ。null なら、いつもの画面 */
  private next: SaveData | null = null;
  private readonly when = h('p');
  /** 書き出しと読み込みの結果を伝える行 */
  private readonly told = h('p', { class: 'told', attrs: { 'aria-live': 'polite' } });
  private readonly wrong = h('p', { class: 'told bad', attrs: { 'aria-live': 'polite' } });
  /** コピーできないブラウザで、手で写すための欄 */
  private readonly raw = h('textarea', { attrs: { readonly: '', rows: '3', 'aria-label': 'セーブの文字列' } });
  private readonly paste = h('textarea', { attrs: { rows: '2', placeholder: '書き出した文字列を、ここに貼り付ける', 'aria-label': '書き出した文字列', autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false' } });
  private readonly home: HTMLElement;
  private readonly check = h('div', { attrs: { hidden: '' } });
  private readonly go = h('button', { class: 'btn', onclick: () => this.swap(), attrs: { hidden: '' } });

  constructor(app: App) {
    super(app, 'settings');
    const file = h('input', { attrs: { type: 'file', accept: '.json,application/json,text/plain', hidden: '' } });
    file.addEventListener('change', async () => {
      const f = file.files?.[0];
      if (!f) return;
      // 写真のような大きなものは、読まずに断る
      this.open(f.size < 1e6 ? await f.text() : '');
      // 同じファイルを、続けて選べるようにする
      file.value = '';
    });
    // 貼り付けたら、すぐに読む。欄は空に戻し、続けて貼り付けられるようにする
    this.paste.addEventListener('input', () => {
      const text = this.paste.value;
      this.paste.value = '';
      if (text.trim()) this.open(text);
    });
    // iPhone は、キーボードを閉じたあとに、画面がずれたままになることがある
    this.paste.addEventListener('blur', () => scrollTo(0, 0));
    this.raw.hidden = true;

    const old = previous();
    this.home = h('div', {},
      h('h2', { text: '書き出す' }), this.when,
      h('div', { class: 'pair' },
        h('button', { class: 'btn', text: 'ファイルに保存', onclick: () => void this.toFile() }),
        h('button', { class: 'btn quiet', text: '文字列をコピー', onclick: () => void this.toText() })),
      this.told, this.raw,
      h('p', { class: 'lead', text: 'ブラウザの中のセーブは、しばらく開かないと消えることがあります。ときどき書き出して、' + (TOUCH ? 'スマホの「ファイル」など、' : '') + '別の場所に残してください。' }),
      h('h2', { text: '読み込む' }),
      h('p', { class: 'lead', text: '中身を見比べてから、入れ替えます。' }),
      h('button', { class: 'btn wide', text: 'ファイルを選ぶ', onclick: () => { app.audio.confirm(); file.click(); } }), file, this.paste, this.wrong,
      h('h2', { text: 'もとに戻す' }),
      old && row('直前のセーブに戻す', `${fmtDate(old.at)} に入れ替える前のもの`, h('button', { class: 'btn quiet', text: '中身を見る', onclick: () => this.compare('直前のセーブ', old.data, old.at, old.data, 'このセーブに戻す') })),
      row('はじめからやり直す', '所持金、パーツ、レベル、記録を初期化する。設定は残る', h('button', { class: 'btn danger', text: '記録を消す', onclick: () => {
        const d = { ...defaultSave(), settings: save.data.settings };
        this.compare('はじめの状態', d, null, d, '記録を消して、やり直す');
        this.go.classList.add('danger');
      } })));
    const p = panelScreen(app, 'settings/data', { body: [this.home, this.check], footer: [this.go] });
    this.el = p.el;
    this.paint();
  }

  private paint() {
    const { exported } = save.data;
    this.when.replaceChildren(lastExport(), exported ? h('small', { text: fmtDate(exported) }) : '');
  }

  private async toFile() {
    this.app.audio.confirm();
    if (!(await exportFile())) return;
    this.told.textContent = '書き出しました。';
    this.paint();
  }

  private async toText() {
    const text = coded();
    this.app.audio.confirm();
    if (await copyText(text)) {
      this.told.textContent = 'コピーしました。メモなどに貼り付けて、残してください。';
      save.exported();
      this.paint();
      return;
    }
    this.told.textContent = 'コピーできませんでした。下の文字列を、全部選んで写してください。';
    this.raw.hidden = false;
    this.raw.value = text;
    this.raw.select();
  }

  /** ファイルの中身か、貼り付けた文字列を読む */
  private open(text: string) {
    const b = unpack(text);
    this.wrong.textContent = typeof b === 'string' ? WHY[b] : '';
    if (typeof b === 'string') return this.app.audio.deny();
    this.compare('読み込むセーブ', b.data, b.at, adopted(b), 'このセーブに入れ替える', [
      b.touch !== TOUCH && '違う種類の機器で書き出したセーブなので、操作と画質の設定は、いまのものを使います。',
      b.unknown > 0 && `このゲームに無い装備が ${b.unknown}個 あり、その分は読み込めません。`,
    ]);
  }

  /** いまのセーブと見比べて、入れ替えるかを尋ねる。at は保存した時刻 */
  private compare(name: string, data: SaveData, at: number | null, next: SaveData, label: string, notes: (string | false)[] = []) {
    const { app, check, go } = this, a = brief(data), b = brief(save.data);
    const line = (title: string, x: string, y: string) => h('tr', {}, h('th', { text: title }), h('td', { text: x }), h('td', { text: y }));
    const level = (n: number) => (n ? `レベル ${roman(n)}` : 'なし');
    app.audio.move();
    this.paste.blur();
    this.next = next;
    check.replaceChildren(
      h('table', { class: 'versus' },
        h('thead', {}, h('tr', {}, h('td'), h('th', { text: name }), h('th', { text: 'いまのセーブ' }))),
        h('tbody', {},
          line('保存日時', at ? fmtDate(at) : '—', 'いま'),
          line('所持金', `${fmt(a.credits)} Cr`, `${fmt(b.credits)} Cr`),
          ...a.bodies.map((x, i) => line(x.name, level(x.level), level(b.bodies[i].level))),
          line('買ったパーツ', `${a.parts}個`, `${b.parts}個`))),
      ...[...notes, 'いまのセーブは「直前のセーブ」として、1つだけ残します。あとから戻せます。'].filter((t) => !!t).map((t) => h('p', { class: 'lead', text: t as string })),
    );
    go.textContent = label;
    go.classList.remove('danger');
    this.show(true);
  }

  private show(checking: boolean) {
    this.home.hidden = checking;
    this.check.hidden = this.go.hidden = !checking;
    this.el.classList.toggle('comparing', checking);
    this.el.querySelector('.body')!.scrollTop = 0;
  }

  private swap() {
    const { app, next } = this, { quality } = save.data.settings;
    if (!next) return;
    if (!replaceSave(next)) {
      app.audio.deny();
      this.check.replaceChildren(h('p', { class: 'told bad', text: 'いまのセーブを残せなかったので、入れ替えませんでした。ブラウザに、保存する空きがあるかを確かめてください。' }));
      this.go.hidden = true;
      return;
    }
    app.applySettings();
    if (save.data.settings.quality !== quality) app.setQuality();
    app.applyLoadout();
    app.audio.buy();
    // 入れ替わったことが、機体と所持金で分かる画面へ
    void app.go('hangar');
  }

  /** 見比べているときは、いつもの画面に戻るだけにする */
  onBack() {
    if (!this.next) return false;
    this.next = null;
    this.app.audio.back();
    this.show(false);
    return true;
  }
}
