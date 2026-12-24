/**
 * 連戦を自動で遊び、何機目まで進めるか、どの相手で墜ちるかを測る。
 *   npx vite-node tools/gauntlet.ts 20 [操作(thumb / keys / mouse)] [std / good]
 *   npx vite-node tools/gauntlet.ts boss    ボスの ULT の強さ(何もしない / 避ける)
 */
import { BOSSES, ROSTER, type OpponentDef } from '../src/data/opponents';
import { computeBuild, DEFAULT_LOADOUT, type Loadout } from '../src/data/parts';
import { STAGES } from '../src/data/stages';
import { neutralInput } from '../src/sim/aircraft';
import { Gauntlet } from '../src/sim/gauntlet';
import { FlightSession } from '../src/sim/session';
import { Human, SKILLS, type Device, type Skill } from './human';

const DT = 1 / 60;
export const GOOD: Partial<Loadout> = { engine: 'eng-high', wing: 'wing-canard', tank: 'tank-cooler', gun: 'gun-heavy', missile: 'msl-std', ult: 'ult-emp', mod: 'emp-std' };

export interface Run {
  kills: number;
  score: number;
  time: number;
  mult: number;
  last: string;
  cause: string;
  /** 相手ごとの、戦った時間と受けた損害 */
  bouts: { id: string; n: number; time: number; hurt: number; won: boolean; ults: number }[];
}

export function gauntlet(skill: Skill, seed: number, device: Device = 'thumb', loadout: Partial<Loadout> = {}, limit = 900): Run {
  const run = new Gauntlet(seed), s = new FlightSession(STAGES[seed % 3], computeBuild({ ...DEFAULT_LOADOUT, ...loadout }), { assist: true, sensitivity: 1, aimAssist: 1 }, { smoke: 0, booster: 0 }, run.first, seed, run);
  s.skipLaunch();
  const h = new Human(skill, seed * 13 + 5, device), d = s.duel!, bouts: Run['bouts'] = [];
  let cause = '', ults = 0, at = { t: 0, hurt: 0, n: 1, id: run.first.id }, think = 0;
  const close = (won: boolean) => bouts.push({ id: at.id, n: at.n, time: d.time - at.t, hurt: d.taken - at.hurt, won, ults });
  for (let t = 0; t < limit && s.phase !== 'crashed'; t += DT) {
    for (const e of s.update(h.drive(s, DT), DT)) {
      if (e.type === 'crash') cause = e.what;
      if (e.type === 'duel' && e.e.type === 'foeUlt' && e.e.phase === 'start') ults++;
      if (e.type !== 'run') continue;
      if (e.e.type === 'kill') close(true);
      if (e.e.type === 'next') ults = 0, at = { t: d.time, hurt: d.taken, n: e.e.n, id: d.def.id };
    }
    if (run.choices && (think += DT) > 1) {
      // 傷ついていれば直し、そうでなければ並びの先頭を選ぶ
      const fix = run.choices.findIndex((p) => p.id === 'repair');
      run.choose(d.player.hp < 60 && fix >= 0 ? fix : 0, d);
      think = 0;
    }
  }
  if (s.phase === 'crashed') close(false);
  return { kills: run.kills, score: run.score, time: d.time, mult: run.mult, last: d.def.id, cause, bouts };
}

/** ボス1機との戦い。act に何もしない操作を渡すと、ULT の素の強さが分かる */
export function bossFight(o: OpponentDef, seed: number, act: 'idle' | keyof typeof SKILLS, secs = 60) {
  const s = new FlightSession({ ...STAGES[0], islands: [] }, computeBuild(DEFAULT_LOADOUT), { assist: true, sensitivity: 1, aimAssist: 1 }, { smoke: 0, booster: 0 }, { ...o, hp: 1e6, missiles: 0, gun: { damage: 0 } }, seed);
  s.skipLaunch();
  const h = act === 'idle' ? null : new Human(SKILLS[act], seed * 7 + 1, 'thumb'), d = s.duel!;
  d.player.maxHp = d.player.hp = 1e6;
  let uses = 0;
  for (let t = 0; t < secs; t += DT) for (const e of s.update(h ? h.drive(s, DT) : neutralInput(), DT)) if (e.type === 'duel' && e.e.type === 'foeUlt' && e.e.phase === 'start') uses++;
  return { uses, hurt: d.taken };
}

// 引数を付けて呼んだときだけ測る(テストからは、上の関数だけを使う)
const arg = process.argv[2] ?? '';
if (/^(boss|\d+)$/.test(arg)) {
  if (arg === 'boss') {
    for (const b of BOSSES) {
      const row = (['idle', 'beginner', 'average', 'skilled'] as const).map((a) => {
        const r = Array.from({ length: 12 }, (_, i) => bossFight(b, 50 + i, a)), uses = r.reduce((x, y) => x + y.uses, 0);
        return `${a} ${(r.reduce((x, y) => x + y.hurt, 0) / Math.max(1, uses)).toFixed(0).padStart(3)}(${(uses / 12).toFixed(1)}回)`;
      });
      console.log(b.name.padEnd(8, '　'), b.ults!.map((u) => u.name).join(' '), ' 1回の損害:', row.join('  '));
    }
  } else {
    const N = Number(arg), device = (process.argv[3] ?? 'thumb') as Device, load = process.argv[4] === 'good' ? GOOD : {};
    const all: Run['bouts'] = [];
    for (const k of ['beginner', 'average', 'skilled'] as const) {
      const r = Array.from({ length: N }, (_, i) => gauntlet(SKILLS[k], 300 + i * 11, device, load)), sort = (f: (x: Run) => number) => r.map(f).sort((a, b) => a - b), mid = (f: (x: Run) => number) => sort(f)[N >> 1];
      const why: Record<string, number> = {};
      for (const x of r) why[x.cause || '時間切れ'] = (why[x.cause || '時間切れ'] ?? 0) + 1;
      console.log(`${SKILLS[k].name.padEnd(4, '　')} 撃墜 中央${mid((x) => x.kills)} (${sort((x) => x.kills)[0]}〜${sort((x) => x.kills)[N - 1]})  得点 ${mid((x) => x.score)}  時間 ${mid((x) => x.time).toFixed(0)}秒  倍率 ${mid((x) => x.mult).toFixed(1)}  終わり方 ${JSON.stringify(why)}`);
      if (k !== 'beginner') all.push(...r.flatMap((x) => x.bouts));
    }
    console.log('相手ごと(普通と上手)');
    for (const o of [...ROSTER, ...BOSSES]) {
      const b = all.filter((x) => x.id === o.id);
      if (b.length) console.log(' ', o.name.padEnd(8, '　'), `${b.length}戦`.padStart(5), `勝 ${((b.filter((x) => x.won).length / b.length) * 100).toFixed(0).padStart(3)}%  ${(b.reduce((a, x) => a + x.time, 0) / b.length).toFixed(0).padStart(3)}秒  受けた損害 ${(b.reduce((a, x) => a + x.hurt, 0) / b.length).toFixed(0).padStart(3)}`, o.ults ? ` ULT ${(b.reduce((a, x) => a + x.ults, 0) / b.length).toFixed(1)}回(使わずじまい ${b.filter((x) => !x.ults).length}戦)` : '');
    }
  }
}
