import type { OpponentDef } from '../src/data/opponents';
import { computeBuild, DEFAULT_LOADOUT, type Levels, type Loadout } from '../src/data/parts';
import { STAGES } from '../src/data/stages';
import { neutralInput } from '../src/sim/aircraft';
import { FlightSession } from '../src/sim/session';
import { Human, type Device, type Skill } from './human';

const DT = 1 / 60;
/** これを過ぎても決まらなければ「決着なし」 */
export const LIMIT = 240;
/** ひととおり買いそろえた人の装備 */
export const GOOD: Partial<Loadout> = { engine: 'eng-high', wing: 'wing-canard', tank: 'tank-cooler', gun: 'gun-heavy', missile: 'msl-std', ult: 'ult-emp', mod: 'emp-std' };

/** どの形の機体も、同じレベルにする */
export const allAt = (level: number): Levels => ({ 'body-std': level, 'body-swallow': level, 'body-eagle': level });

export interface Bout {
  outcome: 'win' | 'lose' | 'trade' | 'none';
  cause: string;
  time: number;
  hp: number;
  /** 敵に残った耐久 0..1 */
  foeHp: number;
  modes: Record<string, number>;
  /** 相手の後ろにいた時間の割合 */
  mine: number;
  theirs: number;
  /** 有利な側が入れ替わった回数 */
  swings: number;
  fired: number;
  incoming: number;
  /** そのうち、出会い頭ではなく戦いの途中で撃たれた数 */
  later: number;
  struck: number;
  gunDamage: number;
  accuracy: number;
  /** ULT を使った回数、敵に効いた回数、それで与えた損害 */
  ults: number;
  ultHits: number;
  ultDamage: number;
  /** 倒した数 */
  kills: number;
}

export function bout(opp: OpponentDef | OpponentDef[], skill: Skill, seed: number, device: Device = 'keys', stage = STAGES[seed % STAGES.length], loadout: Partial<Loadout> = {}, level = 1): Bout {
  const s = new FlightSession(stage, computeBuild({ ...DEFAULT_LOADOUT, ...loadout }, allAt(level)), { assist: true, sensitivity: 1, aimAssist: 1 }, { smoke: 0, booster: 0 }, opp, seed);
  // 本番と同じく、カタパルトから始める
  s.launch();
  while (s.phase !== 'flight') s.update(neutralInput(), DT);
  const human = new Human(skill, seed * 13 + 5, device);
  const d = s.duel!;
  const b: Bout = { outcome: 'none', cause: '', time: LIMIT, hp: 0, foeHp: 1, modes: {}, mine: 0, theirs: 0, swings: 0, fired: 0, incoming: 0, later: 0, struck: 0, gunDamage: 0, accuracy: 0, ults: 0, ultHits: 0, ultDamage: 0, kills: 0 };
  // ULT で与えた損害だけを数える
  const hurt = d.damage.bind(d);
  d.damage = (f, amount, from, by, out, owner) => {
    const before = f.hp;
    hurt(f, amount, from, by, out, owner);
    if (by === 'ult' || (by === 'missile' && amount === d.ult.swarm.damage)) b.ultDamage += before - f.hp;
  };
  let n = 0, last = 0;
  for (let t = 0; t < LIMIT; t += DT) {
    for (const e of s.update(human.drive(s, DT), DT)) {
      if (e.type === 'crash') b.cause = e.what;
      if (e.type !== 'duel') continue;
      if (e.e.type === 'ult' && e.e.phase === 'start') b.ults++;
      if (e.e.type === 'ult' && e.e.phase === 'end' && e.e.hit) b.ultHits++;
      if (e.e.type === 'missile' && !e.e.small) {
        if (e.e.side === 'player') b.fired++;
        else {
          b.incoming++;
          if (d.time > 10) b.later++;
        }
      }
      if (e.e.type === 'hurt') e.e.amount > 20 ? b.struck++ : (b.gunDamage += e.e.amount);
      if (e.e.type === 'dying') b.cause ||= e.e.by;
    }
    if (d.outcome) {
      b.outcome = d.outcome === 'win' ? 'win' : 'lose';
      break;
    }
    if (!d.active) continue;
    n++;
    b.modes[d.pilot.mode] = (b.modes[d.pilot.mode] ?? 0) + 1;
    const p = d.player.craft, e = d.enemy.craft;
    const to = e.pos.clone().sub(p.pos);
    const near = to.length() < 1400;
    to.normalize();
    const ata = p.fwd.angleTo(to), foe = e.fwd.angleTo(to.clone().negate());
    const side = near && ata < 0.8 && foe > 1.5 ? 1 : near && foe < 0.8 && ata > 1.5 ? -1 : 0;
    if (side === 1) b.mine++;
    if (side === -1) b.theirs++;
    if (side && side !== last) {
      if (last) b.swings++;
      last = side;
    }
  }
  b.time = d.time;
  b.kills = d.foes.length - d.live.length;
  b.hp = d.player.hp;
  b.foeHp = d.enemy.hp / d.enemy.maxHp;
  b.mine /= n || 1;
  b.theirs /= n || 1;
  b.accuracy = d.shots ? d.hits / d.shots : 0;
  for (const k of Object.keys(b.modes)) b.modes[k] /= n || 1;
  return b;
}

export function summary(bs: Bout[]) {
  const N = bs.length, pct = (x: number) => `${Math.round((x / N) * 100)}%`.padStart(4);
  const mean = (f: (b: Bout) => number) => bs.reduce((a, b) => a + f(b), 0) / N;
  const count = (o: Bout['outcome']) => bs.filter((b) => b.outcome === o).length;
  const times = bs.filter((b) => b.outcome !== 'none').map((b) => b.time).sort((a, b) => a - b);
  const wins = bs.filter((b) => b.outcome === 'win');
  return {
    win: count('win') / N, lose: count('lose') / N, none: count('none') / N, median: times[times.length >> 1] ?? LIMIT,
    text: `勝${pct(count('win'))} 負${pct(count('lose'))} 決着なし${pct(count('none'))}  ${(times[times.length >> 1] ?? 0).toFixed(0).padStart(3)}秒  勝ったときの残り${(wins.reduce((a, b) => a + b.hp, 0) / (wins.length || 1)).toFixed(0).padStart(4)}`
      + `  背後 自${(mean((b) => b.mine) * 100).toFixed(0).padStart(3)}% 敵${(mean((b) => b.theirs) * 100).toFixed(0).padStart(3)}%  入れ替わり${mean((b) => b.swings).toFixed(1).padStart(5)}`
      + `  ミサイル 自${mean((b) => b.fired).toFixed(1)} 敵${mean((b) => b.incoming).toFixed(1)}(被弾${mean((b) => b.struck).toFixed(1)})  機銃の被害${mean((b) => b.gunDamage).toFixed(0).padStart(3)}  命中率${(mean((b) => b.accuracy) * 100).toFixed(0)}%  ULT ${mean((b) => b.ults).toFixed(1)}回(効いた${mean((b) => b.ultHits).toFixed(1)}) 損害${mean((b) => b.ultDamage).toFixed(0)}`,
  };
}

export const modeText = (bs: Bout[]) => {
  const all: Record<string, number> = {};
  for (const b of bs) for (const [k, v] of Object.entries(b.modes)) all[k] = (all[k] ?? 0) + v / bs.length;
  return Object.entries(all).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${(v * 100).toFixed(0)}`).join('  ');
};
