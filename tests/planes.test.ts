import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_LOADOUT, partById, type Loadout } from '../src/data/parts';
import { defaultSave, fleetKey, parseSave, save, type SaveData } from '../src/data/save';

const load = (s: object) => parseSave(JSON.stringify({ version: 2, ...s }));
const again = (d: SaveData) => parseSave(JSON.stringify(d));

describe('3機ぶんの装備の保存', () => {
  it('前の版のセーブでは、選んでいた装備が3機とも付く', () => {
    const d = load({ owned: ['eng-high', 'gun-heavy'], loadout: { ...DEFAULT_LOADOUT, engine: 'eng-high', gun: 'gun-heavy' } });
    expect(d.planes).toHaveLength(3);
    for (const p of d.planes) expect([p.engine, p.gun]).toEqual(['eng-high', 'gun-heavy']);
    // 1機を変えても、ほかの機体は変わらない
    d.loadout.gun = 'gun-std';
    expect(d.planes.map((p) => p.gun)).toEqual(['gun-std', 'gun-heavy', 'gun-heavy']);
  });
  it('いま選んでいる機体の装備は、読み込んだあとも同じ1つのもの', () => {
    const d = defaultSave();
    expect(d.loadout).toBe(d.planes[0]);
    d.owned.push('eng-high', 'gun-long');
    d.plane = 2;
    d.loadout = d.planes[2];
    d.loadout.engine = 'eng-high';
    d.planes[1].gun = 'gun-long';
    const r = again(d);
    expect(r.plane).toBe(2);
    expect(r.loadout).toBe(r.planes[2]);
    expect(r.planes.map((p) => [p.engine, p.gun])).toEqual([['eng-std', 'gun-std'], ['eng-std', 'gun-long'], ['eng-high', 'gun-std']]);
  });
  it('同じ ULT に、機体ごとに違う改造を付けられる', () => {
    const d = defaultSave();
    d.owned.push('laser-sweep', 'laser-flash');
    d.planes[0].mod = 'laser-sweep';
    d.planes[1].mod = 'laser-flash';
    expect(again(d).planes.map((p) => p.mod)).toEqual(['laser-sweep', 'laser-flash', 'laser-std']);
  });
  it('持っていない装備や、おかしな値は、標準に戻る', () => {
    const d = load({ planes: [{ engine: 'eng-high' }, null, { gun: 'wing-std', missile: 7 }], plane: 5 });
    expect(d.plane).toBe(0);
    for (const p of d.planes) expect(p).toEqual(DEFAULT_LOADOUT);
    expect(load({ planes: 'x', plane: -1 }).planes).toHaveLength(3);
  });
  it('母艦戦の選択と戦績が残る', () => {
    const key = fleetKey('guard', 'stacks', 2), d = load({ lastMission: 'fleet', lastOp: 'raid', fleetLevel: 3, fleets: { [key]: { wins: 1, tries: 2, best: 64 } } });
    expect([d.lastMission, d.lastOp, d.fleetLevel, d.fleets[key].best]).toEqual(['fleet', 'raid', 3, 64]);
    const bad = load({ lastOp: 'x', fleetLevel: 9 });
    expect([bad.lastOp, bad.fleetLevel, bad.fleets]).toEqual(['guard', 1, {}]);
  });
});

describe('乗る機体を選ぶ', () => {
  beforeEach(() => save.reset());
  const own = (l: Loadout) => Object.values(l).every((id) => save.data.owned.includes(id));

  it('選んだ機体だけに、付け替えが効く', () => {
    save.data.owned.push('gun-heavy', 'ult-emp');
    save.choosePlane(1);
    save.equip(partById('gun-heavy'));
    save.equip(partById('ult-emp'));
    expect(save.data.planes.map((p) => [p.gun, p.ult, p.mod])).toEqual([['gun-std', 'ult-laser', 'laser-std'], ['gun-heavy', 'ult-emp', 'emp-std'], ['gun-std', 'ult-laser', 'laser-std']]);
    save.choosePlane(0);
    expect(save.data.loadout.gun).toBe('gun-std');
  });
  it('「全パーツを試す」を切ると、3機とも、買っていない装備だけが元に戻る', () => {
    save.data.owned.push('gun-heavy', 'laser-sweep');
    save.data.planes[2].gun = 'gun-heavy';
    save.data.planes[2].mod = 'laser-sweep';
    save.tryAll(true);
    for (const i of [0, 1, 2]) {
      save.choosePlane(i);
      for (const id of ['gun-long', 'eng-dash', 'ult-bird', 'bird-twin']) save.equip(partById(id));
    }
    save.equip(partById('gun-heavy'));
    save.tryAll(false);
    for (const p of save.data.planes) expect(own(p)).toBe(true);
    expect(save.data.planes.map((p) => [p.gun, p.ult, p.mod])).toEqual([['gun-std', 'ult-laser', 'laser-std'], ['gun-std', 'ult-laser', 'laser-std'], ['gun-heavy', 'ult-laser', 'laser-sweep']]);
    expect(save.data.loadout).toBe(save.data.planes[2]);
    expect(save.data.kept).toBeNull();
  });
});
