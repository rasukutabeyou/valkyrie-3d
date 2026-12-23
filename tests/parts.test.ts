import { beforeEach, describe, expect, it } from 'vitest';
import { GUNS } from '../src/data/guns';
import { MISSILES } from '../src/data/missiles';
import { computeBuild, DEFAULT_LOADOUT, modsOf, partById, PARTS, SLOTS, statsFor, type Loadout } from '../src/data/parts';
import { defaultSave, parseSave, save } from '../src/data/save';
import { ULTS } from '../src/data/ults';

const of = (slot: string) => PARTS.filter((p) => p.slot === slot);
/** そのパーツだけを付けた構成。改造なら、その ULT も一緒に付ける */
const only = (id: string): Loadout => {
  const p = partById(id);
  return { ...DEFAULT_LOADOUT, [p.slot]: id, ...(p.slot === 'ult' ? { mod: modsOf(id)[0].id } : {}), ...(p.of ? { ult: p.of } : {}) };
};

describe('装備の一覧', () => {
  it('どの項目にも、前より5つ以上多い品がそろい、先頭は無料の標準品', () => {
    const want = { body: 3, engine: 8, wing: 8, tank: 8, gun: 9, missile: 9, ult: 9, livery: 10 };
    for (const s of SLOTS) {
      expect(of(s.id).length, s.name).toBeGreaterThanOrEqual(want[s.id]);
      expect([of(s.id)[0].id, of(s.id)[0].price], s.name).toEqual([DEFAULT_LOADOUT[s.id], 0]);
    }
  });
  it('名前と説明があり、同じ項目に同じ名前の品がない', () => {
    for (const p of PARTS) {
      expect(p.name.length, p.id).toBeGreaterThan(0);
      expect(p.name.length, p.id).toBeLessThanOrEqual(11);
      expect(p.desc.length, p.id).toBeGreaterThan(5);
      expect(p.desc.length, p.id).toBeLessThanOrEqual(62);
    }
    for (const s of SLOTS) expect(new Set(of(s.id).map((p) => p.name)).size, s.name).toBe(of(s.id).length);
  });
  it('機関銃とミサイルの一覧は、性能表と過不足なく対応する', () => {
    expect(of('gun').map((p) => p.id).sort()).toEqual(Object.keys(GUNS).sort());
    expect(of('missile').map((p) => p.id).sort()).toEqual(Object.keys(MISSILES).sort());
  });
  it('ULT には、無料の標準と、有料の改造が2つずつある', () => {
    for (const u of ULTS) {
      const m = modsOf(u.id);
      expect(m.map((x) => x.price > 0), u.name).toEqual([false, true, true]);
      expect(new Set(m.map((x) => x.name)).size, u.name).toBe(3);
    }
  });
  it.each(PARTS.filter((p) => p.slot !== 'livery').map((p) => [p.name, p] as const))('%s: 性能がまともな数になり、標準とは違いが出る', (_, p) => {
    const b = computeBuild(only(p.id)), base = computeBuild(DEFAULT_LOADOUT);
    const nums = (o: object): number[] => Object.values(o).flatMap((v) => (typeof v === 'number' ? [v] : v && typeof v === 'object' ? nums(v) : []));
    for (const n of nums(b)) expect(Number.isFinite(n)).toBe(true);
    expect(b.stats.hp).toBeGreaterThan(50);
    expect(b.missile.count + b.stats.missiles).toBeGreaterThan(0);
    if (!Object.values(DEFAULT_LOADOUT).includes(p.id)) expect(b).not.toEqual(base);
    for (const s of SLOTS) for (const x of statsFor(s.id, b)) {
      expect(Number.isFinite(x.value), x.name).toBe(true);
      expect(x.ratio, `${s.name} ${x.name}`).toBeGreaterThanOrEqual(0);
      expect(x.ratio, `${s.name} ${x.name}`).toBeLessThanOrEqual(1.001);
    }
  });
  it('改造は、選んだ ULT のものでなければ標準に戻る', () => {
    expect(computeBuild({ ...DEFAULT_LOADOUT, ult: 'ult-emp', mod: 'laser-sweep' }).ult.mod).toBe('emp-std');
  });
});

describe('セーブ', () => {
  beforeEach(() => { save.data = defaultSave(); });

  it('項目が増える前のセーブも読め、増えた項目は標準になる', () => {
    const s = parseSave(JSON.stringify({
      version: 2, credits: 3200, owned: ['eng-std', 'eng-high', 'wing-canard'], loadout: { engine: 'eng-high', wing: 'wing-canard', tank: 'tank-std', livery: 'liv-navy' },
      supplies: { smoke: 1, booster: 2 }, settings: { assist: true, aimAssist: 1.5 }, duels: { lark: { wins: 3, losses: 1, bestTime: 20 } },
    }));
    expect(s.credits).toBe(3200);
    expect(s.loadout).toEqual({ ...DEFAULT_LOADOUT, engine: 'eng-high', wing: 'wing-canard' });
    expect([s.settings.aimAssist, s.settings.unlockAll, s.duels.lark.wins]).toEqual([1.5, false, 3]);
    expect(s.owned).toContain('gun-std');
  });
  it('持っていない品や、項目の違う品は、装備として読み込まない', () => {
    const s = parseSave(JSON.stringify({ owned: ['gun-shot'], loadout: { gun: 'gun-shot', missile: 'gun-shot', engine: 'eng-high', ult: 'x', body: 5 }, mods: { 'ult-laser': 'laser-sweep' } }));
    expect(s.loadout).toEqual({ ...DEFAULT_LOADOUT, gun: 'gun-shot' });
  });
  it('買っていないものは装備できない。買えば装備でき、お金が減る', () => {
    const p = partById('gun-heavy');
    save.data.credits = p.price + 10;
    expect([save.equip(p), save.data.loadout.gun]).toEqual([false, 'gun-std']);
    expect([save.buyPart(p.id), save.data.credits, save.equip(p), save.data.loadout.gun]).toEqual([true, 10, true, 'gun-heavy']);
    expect(save.buyPart(p.id)).toBe(false);
  });
  it('持っていない ULT は、無料の改造からでも装備できず、その改造も買えない', () => {
    save.data.credits = 99999;
    expect([save.equip(partById('emp-std')), save.data.loadout.ult]).toEqual([false, 'ult-laser']);
    expect(save.buyPart('emp-wide')).toBe(false);
    expect([save.buyPart('ult-emp'), save.buyPart('emp-wide'), save.equip(partById('emp-wide')), save.data.loadout.mod]).toEqual([true, true, true, 'emp-wide']);
  });
  it('ULT を替えると、その ULT で最後に選んだ改造に戻る', () => {
    save.data.settings.unlockAll = true;
    save.equip(partById('laser-sweep'));
    save.equip(partById('ult-emp'));
    expect([save.data.loadout.ult, save.data.loadout.mod]).toEqual(['ult-emp', 'emp-std']);
    save.equip(partById('emp-over'));
    save.equip(partById('ult-laser'));
    expect(save.data.loadout.mod).toBe('laser-sweep');
    // 改造だけを選んでも、その ULT が付く
    save.equip(partById('bits-ram'));
    expect([save.data.loadout.ult, save.data.loadout.mod]).toEqual(['ult-bits', 'bits-ram']);
    // 保存して読み直しても同じ
    expect(parseSave(JSON.stringify(save.data)).loadout).toEqual(save.data.loadout);
    expect(parseSave(JSON.stringify(save.data)).mods).toEqual(save.data.mods);
  });
  it('「全パーツを試す」を切ると、買っていない装備だけが、入れる前のものに戻る', () => {
    save.data.owned.push('eng-high', 'eng-dash', 'gun-heavy', 'laser-sweep', 'ult-emp', 'emp-wide');
    for (const id of ['emp-wide', 'eng-high', 'gun-heavy', 'laser-sweep']) save.equip(partById(id));
    const mine = { ...save.data.loadout };
    save.tryAll(true);
    for (const id of ['body-eagle', 'gun-long', 'emp-over', 'laser-flash', 'liv-neon']) save.equip(partById(id));
    // 途中で読み込み直しても、戻す先を覚えている
    save.data = parseSave(JSON.stringify(save.data));
    save.tryAll(false);
    expect(save.data.loadout).toEqual(mine);
    expect(save.data.mods).toEqual({ 'ult-laser': 'laser-sweep', 'ult-emp': 'emp-wide' });
    // 試している間に選んだ、持っている装備は残る
    save.tryAll(true);
    for (const id of ['body-eagle', 'eng-dash']) save.equip(partById(id));
    save.tryAll(false);
    expect(save.data.loadout).toEqual({ ...mine, engine: 'eng-dash' });
  });
  it('「全パーツを試す」を入れる前の記録がなければ、買っていない装備は標準に戻る', () => {
    save.data.owned.push('eng-dash', 'ult-emp');
    save.data.settings.unlockAll = true;
    for (const id of ['body-eagle', 'eng-dash', 'gun-long', 'msl-bee', 'emp-over', 'liv-neon']) save.equip(partById(id));
    save.tryAll(false);
    expect(save.data.loadout).toEqual({ ...DEFAULT_LOADOUT, engine: 'eng-dash', ult: 'ult-emp', mod: 'emp-std' });
    // そのあと ULT を選び直しても、買っていない改造は付かない
    save.equip(partById('ult-laser'));
    save.equip(partById('ult-emp'));
    expect(save.data.loadout.mod).toBe('emp-std');
  });
});
