import { version } from '../../package.json';
import { levelOf, PARTS } from './parts';
import { parseSave, save, TOUCH, type SaveData } from './save';

/**
 * セーブの書き出しと読み込み。ファイル、貼り付け用の文字列、入れ替える前のセーブ(1つだけ残す)は、どれも同じ中身を持つ。
 * 中身の読み方が変わるときは FORMAT を上げる。項目が増えるだけなら、parseSave が埋めるので、上げなくてよい
 */
const APP = 'valkyrie-3d', FORMAT = 1, CODE = 'VALKYRIE-SAVE:';
const PREV = 'valkyrie-3d-v2-prev';

export interface Backup {
  /** 保存した時刻(ミリ秒) */
  at: number;
  /** スマホで保存したか */
  touch: boolean;
  data: SaveData;
  /** 買ってあるのに、このゲームには無い装備の数。古い版のゲームで、新しい版のセーブを読むと出る */
  unknown: number;
}
/** 読めないわけ。別のもの / 途中で切れているか壊れている / 新しい版で書き出したもの */
export type Unreadable = 'other' | 'broken' | 'newer';

/** ファイルの中身 */
export const packed = () => JSON.stringify({ app: APP, format: FORMAT, version, savedAt: new Date().toISOString(), touch: TOUCH, data: save.data });

/** 貼り付け用の文字列。引用符や空白が、メモやメッセージのアプリで書き換わらない形にし、終わりに点を付ける */
export const coded = () => `${CODE}${btoa(String.fromCharCode(...new TextEncoder().encode(packed())))}.`;

const two = (n: number) => String(n).padStart(2, '0');
export const fileName = (d = new Date()) => `valkyrie-save-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}.json`;

/** ファイルの中身か、貼り付けた文字列を読む */
export function unpack(text: string): Backup | Unreadable {
  // 前後にほかの文が付いていても、途中で改行されていてもよい
  const code = text.split(CODE)[1]?.match(/^[\w+/=\s]*/)![0].replace(/\s/g, '');
  let o;
  try {
    o = JSON.parse(code === undefined ? text : new TextDecoder().decode(Uint8Array.from(atob(code), (c) => c.charCodeAt(0))));
  } catch {
    return code !== undefined || text.includes(`"${APP}"`) ? 'broken' : 'other';
  }
  if (o?.app !== APP) return 'other';
  if (o.format > FORMAT) return 'newer';
  const at = Date.parse(o.savedAt), { data } = o;
  if (!at || typeof data?.credits !== 'number' || !Array.isArray(data.owned)) return 'broken';
  const known = parseSave(JSON.stringify(data));
  return { at, touch: o.touch === true, data: known, unknown: Math.max(0, new Set(data.owned).size - known.owned.length) };
}

/** 確かめるために見せる中身。レベルは、持っていない機体を 0 とする。「全パーツを試す」の間は、入れる前のレベルを見せる */
export function brief(d: SaveData) {
  const levels = (d.settings.unlockAll && d.kept?.levels) || d.levels, own = (id: string) => d.owned.includes(id);
  return {
    credits: d.credits,
    bodies: PARTS.filter((p) => p.slot === 'body').map((p) => ({ name: p.name, level: own(p.id) ? levelOf(levels, p.id) : 0 })),
    parts: PARTS.filter((p) => p.price && own(p.id)).length,
  };
}

/** 読み込んだあとのセーブ。別の種類の機器で保存したものなら、操作や画質の設定は、いまのものを使う */
export function adopted({ at, touch, data }: Backup): SaveData {
  const { settings } = save.data;
  return { ...data, settings: touch === TOUCH ? data.settings : { ...settings, unlockAll: data.settings.unlockAll }, exported: at, remind: null };
}

/** 直前のセーブ。無ければ null */
export function previous(): Backup | null {
  try {
    const b = unpack(localStorage.getItem(PREV) ?? '');
    return typeof b === 'string' ? null : b;
  } catch {
    return null;
  }
}

/** いまのセーブを「直前のセーブ」として残してから、next に入れ替える。残せなければ、入れ替えずに false を返す */
export function replaceSave(next: SaveData) {
  try {
    localStorage.setItem(PREV, packed());
  } catch {
    return false;
  }
  save.swap(next);
  return true;
}
