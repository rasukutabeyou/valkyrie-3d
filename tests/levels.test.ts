import { beforeEach, describe, expect, it } from 'vitest';
import { opponentById } from '../src/data/opponents';
import { computeBuild, DEFAULT_LOADOUT, GROWTH, growthText, MAX_LEVEL, partById, PARTS, roman, statsFor, upgradeCost, type Stats } from '../src/data/parts';
import { defaultSave, parseSave, save, type SaveData } from '../src/data/save';
import { STAGES } from '../src/data/stages';
import { Battle } from '../src/sim/battle';
import { FlightSession } from '../src/sim/session';

const BODIES = PARTS.filter((p) => p.slot === 'body');
const again = (d: SaveData) => parseSave(JSON.stringify(d));

describe('機体のレベルの効き目', () => {
  it('レベル1は、レベルを知らないときと同じ。上げると、決めた割合だけ伸びる', () => {
    const base = computeBuild(DEFAULT_LOADOUT).stats;
    expect(computeBuild(DEFAULT_LOADOUT, { 'body-std': 1 }).stats).toEqual(base);
    for (let n = 2; n <= MAX_LEVEL; n++) {
      const s = computeBuild(DEFAULT_LOADOUT, { 'body-std': n }).stats;
      for (const k of Object.keys(base) as (keyof Stats)[]) expect(s[k] / (base[k] || 1), `${k} ${n}`).toBeCloseTo((base[k] ? 1 : 0) + (GROWTH[k] ?? 0) * (n - 1), 5);
    }
  });
  it('付けている機体のレベルだけが効く。ほかの装備の倍率とは、掛け合わせる', () => {
    const l = { ...DEFAULT_LOADOUT, body: 'body-eagle', engine: 'eng-high' }, plain = computeBuild(l).stats, up = computeBuild(l, { 'body-std': 5, 'body-eagle': 3 }).stats;
    expect(up.abThrust / plain.abThrust).toBeCloseTo(1 + GROWTH.abThrust! * 2, 5);
    expect(up.force).toBeCloseTo(1 + GROWTH.force! * 2, 5);
    expect(computeBuild(DEFAULT_LOADOUT, { 'body-eagle': 5 }).stats.force).toBe(1);
  });
  it('最大まで上げても、性能の棒は枠に収まり、機銃とミサイルの威力にも出る', () => {
    for (const b of BODIES) for (const slot of ['body', 'engine', 'gun', 'missile'] as const) {
      const l = { ...DEFAULT_LOADOUT, body: b.id, engine: 'eng-high' };
      const [now, max] = [1, MAX_LEVEL].map((n) => statsFor(slot, computeBuild(l, { [b.id]: n })));
      for (const x of max) expect(x.ratio, `${b.name} ${x.name}`).toBeLessThanOrEqual(1.001);
      expect(max.some((x, i) => x.value > now[i].value), `${b.name} ${slot}`).toBe(true);
    }
  });
  it('機銃とミサイルの損害が、威力のぶん増える。ULT と、母艦の砲座では増えない', () => {
    const hurt = (level: number, by: 'gun' | 'missile' | 'ult', seat: 'turret' | null = null) => {
      const s = new FlightSession({ ...STAGES[0], islands: [] }, computeBuild(DEFAULT_LOADOUT, { 'body-std': level }), { assist: true, sensitivity: 1 }, { smoke: 0, booster: 0 }, opponentById('raven'), 5);
      s.skipLaunch();
      s.update({ pitch: 0, roll: 0, boost: false, brake: false, gun: false, barrel: 0, missile: false, flare: false, ult: false, next: false } as never, 1 / 60);
      const d = s.duel!, before = d.enemy.hp;
      d.seat = seat;
      d.damage(d.enemy, 10, s.craft.pos, by, []);
      return before - d.enemy.hp;
    };
    for (const by of ['gun', 'missile'] as const) expect(hurt(MAX_LEVEL, by) / hurt(1, by), by).toBeCloseTo(1 + GROWTH.force! * (MAX_LEVEL - 1), 5);
    expect(hurt(MAX_LEVEL, 'ult')).toBeCloseTo(hurt(1, 'ult'), 5);
    expect(hurt(MAX_LEVEL, 'gun', 'turret')).toBeCloseTo(hurt(1, 'gun', 'turret'), 5);
  });
  it('母艦戦では、3機それぞれに、その機体のレベルが効く', () => {
    const planes = ['body-std', 'body-swallow', 'body-eagle'].map((body) => ({ ...DEFAULT_LOADOUT, body }));
    const b = new Battle('guard', 1, planes, 0, { 'body-std': 2, 'body-eagle': 5 });
    expect(b.planes.map((p) => +p.build.stats.force.toFixed(4))).toEqual([1.05, 1, 1.2]);
  });
  it('画面に出す言葉', () => {
    expect([1, 2, 3, 4, 5].map(roman)).toEqual(['I', 'II', 'III', 'IV', 'V']);
    expect(growthText()).toBe('耐久・加速・威力・AB持続 +5%、ロール +3%、旋回 +2%');
    expect(growthText(true)).toBe('+5%(ロール +3%、旋回 +2%)');
  });
});

describe('機体のレベルを上げる', () => {
  beforeEach(() => { save.data = defaultSave(); });

  it('値段は、元の機体の値段から倍ずつ上がる。無料の標準機も、値段がつく', () => {
    for (const b of BODIES) {
      const cost = [1, 2, 3, 4].map((n) => upgradeCost(b, n));
      if (b.price) expect(cost[0], b.name).toBe(b.price * 2);
      expect(cost[0], b.name).toBeGreaterThan(0);
      for (let i = 1; i < 4; i++) expect(cost[i], b.name).toBe(cost[i - 1] * 2);
    }
  });
  it('お金を払うと上がる。足りなければ上がらず、下げることもできない', () => {
    const std = partById('body-std');
    save.data.credits = upgradeCost(std, 1) + 5;
    expect([save.raise('body-std', 3), save.levelOf('body-std')]).toEqual([false, 1]);
    expect([save.raise('body-std', 2), save.levelOf('body-std'), save.data.credits]).toEqual([true, 2, 5]);
    save.data.credits = 1e7;
    expect([save.raise('body-std', 1), save.raise('body-std', 2), save.raise('body-std', 6), save.raise('body-std', 2.5), save.levelOf('body-std')]).toEqual([false, false, false, false, 2]);
    // 間を飛ばして上げると、途中のぶんもまとめて払う
    const sum = upgradeCost(std, 2) + upgradeCost(std, 3) + upgradeCost(std, 4);
    expect(save.raiseCost('body-std', 5)).toBe(sum);
    expect([save.raise('body-std', 5), save.data.credits]).toEqual([true, 1e7 - sum]);
  });
  it('持っていない機体は上げられない', () => {
    save.data.credits = 1e7;
    expect(save.raise('body-eagle', 2)).toBe(false);
    save.buyPart('body-eagle');
    expect(save.raise('body-eagle', 2)).toBe(true);
  });
  it('「全パーツを試す」の間は、ただで上げ下げでき、切ると元のレベルに戻る。途中で読み込み直しても同じ', () => {
    save.data.credits = 1e6;
    save.raise('body-std', 3);
    const { credits } = save.data;
    save.tryAll(true);
    for (const [body, n] of [['body-std', 1], ['body-eagle', 5], ['body-swallow', 4]] as const) expect(save.raise(body, n), body).toBe(true);
    expect([save.levelOf('body-std'), save.levelOf('body-eagle'), save.data.credits]).toEqual([1, 5, credits]);
    save.data = again(save.data);
    expect([save.levelOf('body-std'), save.levelOf('body-eagle')]).toEqual([1, 5]);
    save.tryAll(false);
    expect(save.data.levels).toEqual({ 'body-std': 3 });
    expect(again(save.data).levels).toEqual({ 'body-std': 3 });
  });
  it('レベルの無い前の版のセーブは、すべてレベル1になる。おかしな値は読まない', () => {
    expect(parseSave(JSON.stringify({ version: 2, credits: 100, owned: ['body-eagle'] })).levels).toEqual({});
    const read = (levels: unknown) => parseSave(JSON.stringify({ version: 2, owned: ['body-eagle'], levels })).levels;
    expect(read({ 'body-std': 4, 'body-eagle': 9, 'body-swallow': 3, 'eng-high': 2 })).toEqual({ 'body-std': 4, 'body-eagle': 5 });
    for (const bad of [null, 5, 'x', { 'body-std': 0 }, { 'body-std': 2.5 }, { 'body-std': 'III' }, { 'body-std': 1 }, { 'body-std': -3 }]) expect(read(bad), JSON.stringify(bad)).toEqual({});
  });
  it('はじめからやり直すと、レベルも消える', () => {
    save.data.credits = 1e6;
    save.raise('body-std', 2);
    save.reset();
    expect(save.data.levels).toEqual({});
  });
});
