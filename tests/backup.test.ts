import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adopted, brief, coded, fileName, packed, previous, replaceSave, unpack, type Backup } from '../src/data/backup';
import { PARTS } from '../src/data/parts';
import { defaultSave, parseSave, save, type SaveData } from '../src/data/save';

const read = (text: string) => {
  const b = unpack(text);
  if (typeof b === 'string') throw new Error(b);
  return b;
};
const DAY = 86_400_000, KEY = 'valkyrie-3d-v2';
const store = new Map<string, string>();
const fake = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };

/** 進んだセーブ */
const played = () => {
  save.data = defaultSave();
  Object.assign(save.data, { credits: 200_000, plane: 0 });
  save.buyPart('body-eagle');
  save.raise('body-std', 3);
  save.raise('body-eagle', 2);
  save.data.settings.quality = 'mid';
  save.data.settings.padSize = 1.2;
  save.data.runs = { archipelago: { best: 900, kills: 12, tries: 3 } };
  save.commit();
};

beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', fake);
  vi.useFakeTimers({ now: new Date(2026, 11, 25, 9, 5) });
  played();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('セーブの書き出しと読み込み', () => {
  it('ファイルの中身からも、文字列からも、同じセーブが読める', () => {
    for (const text of [packed(), coded()]) {
      const b = read(text);
      expect(b.data).toEqual(save.data);
      expect(b.data.planes[b.data.plane]).toBe(b.data.loadout);
      expect([b.at, b.touch, b.unknown]).toEqual([Date.now(), false, 0]);
    }
    expect(fileName()).toBe('valkyrie-save-2026-12-25-0905.json');
  });
  it('文字列は、メモやメッセージを通しても読める。前後の文、途中の改行、末尾の点が欠けたもの', () => {
    const c = coded();
    expect(c).toMatch(/^VALKYRIE-SAVE:[A-Za-z0-9+/=]+\.$/);
    for (const text of [`セーブです\n${c}\niPhone から送信`, `${c} Sent from my iPhone`, c.replace(/(.{60})/g, '$1\n'), ` ${c.slice(0, -1)}\u3000\n`]) expect(read(text).data).toEqual(save.data);
  });
  it('全部を買い、戦績が何十件も付いていても、文字列は1万字ほどに収まる', () => {
    save.data.owned = [...defaultSave().owned, ...PARTS.filter((p) => p.price).map((p) => p.id)];
    for (let i = 0; i < 45; i++) save.data.duels[`opponent${i}*3`] = { wins: 120, losses: 45, bestTime: 123.45678901234 };
    for (let i = 0; i < 30; i++) save.data.fleets[`guard:archipelago:${i}`] = { wins: 12, tries: 34, best: 98.7654321 };
    expect(coded().length).toBeLessThan(11_000);
    expect(read(coded()).data).toEqual(save.data);
  });
  it('読めないものは、わけを返す', () => {
    const o = JSON.parse(packed()), as = (x: object) => unpack(JSON.stringify({ ...o, ...x }));
    for (const text of ['', 'こんにちは', '{}', 'null', '[1]', '"valkyrie"', JSON.stringify(save.data)]) expect(unpack(text), text).toBe('other');
    expect(as({ app: 'other-game' })).toBe('other');
    expect(as({ format: 2 })).toBe('newer');
    for (const text of [packed().slice(0, -40), coded().slice(0, 300), 'VALKYRIE-SAVE:', 'VALKYRIE-SAVE:あいう']) expect(unpack(text), text.slice(0, 40)).toBe('broken');
    for (const x of [{ data: null }, { data: {} }, { data: { credits: 'x', owned: [] } }, { savedAt: 'きのう' }, { savedAt: undefined }]) expect(as(x), JSON.stringify(x)).toBe('broken');
  });
  it('書き換えられた中身でも、知っている値だけを拾い、ゲームが動く形にする', () => {
    const o = JSON.parse(packed());
    Object.assign(o.data, { credits: 1e400, owned: ['body-eagle', 'body-eagle', 'gun-from-future', 7, null], levels: { 'body-std': 99, 'body-swallow': 4, 'body-eagle': '5' }, records: { a: null, b: { bestTime: 'x', sorties: 3 }, c: 4 }, duels: 5, runs: null, fleets: [1] });
    o.data.settings.quality = 'ultra';
    const text = JSON.stringify(o).replace('"credits":null', '"credits":1e400'), b = read(text), d = b.data;
    expect(d.credits).toBe(1500);
    expect(d.levels).toEqual({ 'body-std': 5 });
    expect(d.records).toEqual({ b: { bestTime: null, sorties: 3, topSpeed: 0 } });
    expect([d.duels, d.runs, d.fleets]).toEqual([{}, {}, {}]);
    expect(d.settings.quality).toBe('high');
    expect(d.owned.filter((id) => !PARTS.some((p) => p.id === id))).toEqual([]);
  });
  it('このゲームに無い装備があれば、その数を伝える', () => {
    const o = JSON.parse(packed());
    o.data.owned.push('gun-x', 'ult-y', 'ult-y');
    expect(read(JSON.stringify(o)).unknown).toBe(2);
  });
  it('確かめる画面には、所持金、機体ごとのレベル、買った装備の数が出る。お試し中は、入れる前のレベルを見せる', () => {
    const want = { credits: save.data.credits, bodies: [{ name: '標準機', level: 3 }, { name: 'ツバメ', level: 0 }, { name: 'オオワシ', level: 2 }], parts: 1 };
    expect(brief(save.data)).toEqual(want);
    save.tryAll(true);
    save.raise('body-swallow', 5);
    save.raise('body-std', 1);
    expect(brief(save.data)).toEqual(want);
    expect(brief(read(packed()).data)).toEqual(want);
  });
  it('操作と画質の設定は、同じ種類の機器で書き出したものなら引き継ぎ、違えば、いまのものを残す', () => {
    const file = read(packed()), mine = { ...defaultSave().settings, fov: 75 };
    save.data = { ...defaultSave(), settings: mine };
    expect(adopted(file).settings).toEqual(file.data.settings);
    expect(adopted({ ...file, touch: true }).settings).toEqual(mine);
    // 「全パーツを試す」だけは、装備やレベルと組なので、セーブのほうに合わせる
    file.data.settings.unlockAll = true;
    expect(adopted({ ...file, touch: true }).settings).toEqual({ ...mine, unlockAll: true });
  });
});

describe('直前のセーブ', () => {
  const other = (credits: number): Backup => ({ at: Date.now() - 3 * DAY, touch: false, unknown: 0, data: { ...defaultSave(), credits } });

  it('入れ替えると、前のものが1つだけ残り、何度でも行き来できる', () => {
    expect(previous()).toBeNull();
    const old = structuredClone(save.data), file = other(77);
    expect(replaceSave(adopted(file))).toBe(true);
    expect([save.data.credits, save.data.exported, save.data.remind]).toEqual([77, file.at, null]);
    expect(parseSave(store.get(KEY)!)).toEqual(save.data);
    expect(previous()).toMatchObject({ at: Date.now(), data: old });
    replaceSave(previous()!.data);
    expect(save.data).toEqual(old);
    expect(previous()!.data.credits).toBe(77);
    replaceSave(adopted(other(88)));
    expect(previous()!.data).toEqual(old);
  });
  it('はじめからやり直しても、直前のセーブから戻せる', () => {
    const old = structuredClone(save.data);
    replaceSave({ ...defaultSave(), settings: save.data.settings });
    expect([save.data.credits, save.data.levels, save.data.settings.padSize]).toEqual([1500, {}, 1.2]);
    replaceSave(previous()!.data);
    expect(save.data).toEqual(old);
  });
  it('残せないときは、入れ替えない。残したものが壊れていれば、無いものとして扱う', () => {
    const old = save.data;
    vi.stubGlobal('localStorage', { ...fake, setItem: () => { throw new Error('いっぱい'); } });
    expect(replaceSave(other(77).data)).toBe(false);
    expect(save.data).toBe(old);
    store.set(`${KEY}-prev`, '{');
    expect(previous()).toBeNull();
  });
});

describe('書き出しを勧める時期', () => {
  const at = (days: number) => vi.setSystemTime(new Date(2026, 11, 25, 9, 5).getTime() + days * DAY);
  const fresh = (d: Partial<SaveData> = {}) => (save.data = { ...defaultSave(), credits: 90_000, ...d });

  it('何もしていなければ勧めない。はじめて進んだ日の7日後から勧める', () => {
    fresh();
    expect(save.due).toBe(false);
    save.earn(500);
    at(6.9);
    save.earn(500);
    expect(save.due).toBe(false);
    at(7);
    expect(save.due).toBe(true);
  });
  it('機体のレベルを上げたら、すぐに勧める。お試しで上げたときは勧めない', () => {
    fresh();
    save.tryAll(true);
    save.raise('body-std', 4);
    expect(save.due).toBe(false);
    save.tryAll(false);
    save.raise('body-std', 2);
    expect(save.due).toBe(true);
  });
  it('書き出すと止み、次に進むまで勧めない。「あとで」なら7日待つ', () => {
    fresh();
    save.raise('body-std', 2);
    save.later();
    expect(save.due).toBe(false);
    at(7);
    expect(save.due).toBe(true);
    save.exported();
    expect([save.due, save.data.exported]).toEqual([false, Date.now()]);
    at(60);
    expect(save.due).toBe(false);
    save.earn(0);
    expect(save.data.remind).toBeNull();
    save.buyPart('body-eagle');
    at(66);
    expect(save.due).toBe(false);
    at(67);
    expect(save.due).toBe(true);
  });
  it('時刻は、セーブに残る。前の版のセーブには無い', () => {
    save.exported();
    save.earn(10);
    expect(parseSave(JSON.stringify(save.data))).toMatchObject({ exported: Date.now(), remind: Date.now() + 7 * DAY });
    expect(parseSave('{"version":2,"credits":5}')).toMatchObject({ credits: 5, exported: null, remind: null });
  });
});
