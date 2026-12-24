import type { Stat } from '../data/parts';
import { ultById, ultSpec } from '../data/ults';
import type { UltKind, UltSpec } from '../sim/arms';

type Row = [name: string, value: (u: UltSpec) => number, unit: string, less?: boolean];
const time = (name: string): Row => [name, (u) => u.time, '秒'];

/** 種類ごとの見どころ。数値の意味は data/ults.ts の説明のとおり */
const ROWS: Record<UltKind, Row[]> = {
  laser: [['総威力', (u) => u.power * u.time, ''], time('照射'), ['溜め', (u) => u.charge, '秒', true]],
  stealth: [time('消える'), ['攻撃力', (u) => u.power, '倍'], ['旋回と推力', (u) => u.extra, '倍']],
  bird: [['威力', (u) => u.power, ''], ['突進', (u) => u.count, '回'], ['当たる幅', (u) => u.size, 'm']],
  emp: [time('しびれ'), ['半径', (u) => u.reach, 'm'], ['損害', (u) => u.power, '/秒']],
  bits: [time('持続'), ['機数', (u) => u.count, '機'], ['総威力', (u) => u.power * u.count * (u.extra === 2 ? 1 : u.time), '']],
  blink: [['跳べる', (u) => u.count, '回'], ['攻撃力', (u) => u.power, '倍'], ['ひるみ', (u) => u.extra, '秒']],
  barrage: [['総威力', (u) => u.power * u.count, ''], ['発数', (u) => u.count, '発'], ['1発', (u) => u.power, '']],
  frenzy: [time('持続'), ['連射', (u) => u.size, '倍'], ['威力', (u) => u.power, '倍']],
  chrono: [time('持続'), ['敵の速さ', (u) => u.extra * 100, '%', true]],
  shield: [['防ぐ', (u) => u.count, '回'], time('持続'), ['返す損害', (u) => u.power, '倍']],
  bless: [['戻る耐久', (u) => u.power * u.count, ''], ['敵の強さ', (u) => u.extra * 100, '%', true], ['補給', (u) => (u.size ? Math.floor(u.count / u.size) : 0), '回']],
  leech: [['戻る割合', (u) => u.power * 100, '%'], time('持続'), ['最大の威力', (u) => u.size, '倍']],
  over: [time('持続'), ['力', (u) => u.power, '倍'], ['旋回', (u) => u.extra, '倍']],
};

/** ULT の性能。棒の長さは、その ULT の改造どうしで比べる */
export function ultStats(ultId: string, modId: string): Stat[] {
  const { kind, mods } = ultById(ultId), u = ultSpec(ultId, modId);
  return ROWS[kind].map(([name, value, unit, less]) => {
    const max = Math.max(...mods.map((m) => value(ultSpec(ultId, m.id)))) || 1;
    return { name, value: +value(u).toFixed(2), unit, ratio: value(u) / max, less };
  });
}
