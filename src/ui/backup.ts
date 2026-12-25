import type { App } from '../app/app';
import { fileName, packed } from '../data/backup';
import { save, TOUCH } from '../data/save';
import { h } from './dom';

/** 日付と時刻。今年のものは、年を省く */
export const fmtDate = (ms: number) =>
  new Date(ms).toLocaleString('ja-JP', { year: new Date(ms).getFullYear() === new Date().getFullYear() ? undefined : 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** 最後の書き出しからの日数。日付が変わった回数で数える。まだなら null */
export function daysSince(at = save.data.exported) {
  if (at === null) return null;
  const noon = (d: Date) => d.setHours(12, 0, 0, 0);
  return Math.max(0, Math.round((noon(new Date()) - noon(new Date(at))) / 86_400_000));
}

/** 最後の書き出しがいつだったか。書き出しどきなら、目立たせる */
export function lastExport() {
  const n = daysSince(), late = save.due;
  return h('span', { class: late ? 'last late' : 'last' }, ...(n ? ['最後の書き出しから\u200b ', h('b', { class: 'num', text: String(n) }), '日'] : [n === null ? 'まだ書き出していません' : late ? dueText() : 'きょう書き出しました']));
}

/** 書き出しを勧めるときの文。\u200b は、折り返してよい所 */
export function dueText() {
  const n = daysSince();
  return n === null ? 'セーブを、まだ\u200b書き出していません' : n ? `最後の書き出しから\u200b${n}日たちました` : '書き出したあとに、\u200b機体のレベルが\u200b上がっています';
}

/** 共有メニューからファイルとして保存する。使えなければダウンロードにする。途中でやめたら false */
export async function exportFile() {
  const file = new File([packed()], fileName(), { type: 'application/json' });
  let done = false;
  if (TOUCH && navigator.canShare?.({ files: [file] })) {
    try {
      // 題名や本文を添えると、iPhone の「ファイル」に、それだけのファイルが余分にできる
      await navigator.share({ files: [file] });
      done = true;
    } catch (e) {
      // やめたか、共有メニューをもう開いている。JSON を渡せないブラウザ(Android の Chrome など)では、ダウンロードに進む
      if (['AbortError', 'InvalidStateError'].includes((e as DOMException).name)) return false;
    }
  }
  if (!done) {
    const a = h('a', { attrs: { href: URL.createObjectURL(file), download: file.name } });
    document.body.append(a);
    a.click();
    a.remove();
    // すぐに捨てると、保存するかを尋ねるブラウザで失敗する
    setTimeout(() => URL.revokeObjectURL(a.href), 120_000);
  }
  save.exported();
  return true;
}

/** 文字列をコピーする。できなければ false */
export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // https でないページでは上が使えないので、見えない欄に入れて写す
    const t = h('textarea', { class: 'offscreen', attrs: { readonly: '' } });
    t.value = text;
    document.body.append(t);
    t.select();
    t.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    t.remove();
    return ok;
  }
}

/** 書き出しを勧める帯。答えるまで残る */
export function nudge(app: App, text: string) {
  const say = h('p', { text }), el = h('div', { class: 'nudge', attrs: { role: 'status' } }, say,
    h('button', { class: 'btn', text: '書き出す', onclick: async () => {
      app.audio.confirm();
      if (!(await exportFile())) return;
      say.textContent = 'セーブを書き出しました';
      el.replaceChildren(say);
      setTimeout(() => el.remove(), 2500);
    } }),
    h('button', { class: 'btn quiet', text: 'あとで', onclick: () => {
      app.audio.back();
      save.later();
      el.remove();
    } }));
  return el;
}
