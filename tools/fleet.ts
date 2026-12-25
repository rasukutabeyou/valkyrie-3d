/**
 * 母艦戦を自動で遊び、守りきれる割合や、沈めるまでの時間を測る。
 *   npx vite-node tools/fleet.ts guard 20 [難しさ 1〜3、省くと全部] [thumb / keys / mouse]
 *   npx vite-node tools/fleet.ts raid 20
 *   npx vite-node tools/fleet.ts guard 16 2 parts  装備を1つだけ替えたときの成績(3機とも同じ装備。数分かかる)
 */
import { LEVELS, OPS, type LevelId, type OpId } from '../src/data/fleet';
import { DEFAULT_LOADOUT, modsOf, PARTS, type Loadout } from '../src/data/parts';
import { STAGES } from '../src/data/stages';
import { Battle } from '../src/sim/battle';
import { computeBuild } from '../src/data/parts';
import { neutralInput } from '../src/sim/aircraft';
import { FlightSession } from '../src/sim/session';
import { allAt, GOOD } from './bout';
import { Human, SKILLS, type Device, type Skill } from './human';

const DT = 1 / 60;
const SETS: Record<string, Partial<Loadout>[]> = {
  初期装備: [{}, {}, {}],
  // 1対1で強い装備のまま出る人と、母艦戦に向いたものを選んだ人
  決闘の装備: [{ ...GOOD }, { ...GOOD, gun: 'gun-rapid', ult: 'ult-laser', mod: 'laser-std' }, { ...GOOD, missile: 'msl-flower' }],
  向いた装備: [
    { engine: 'eng-high', wing: 'wing-canard', tank: 'tank-cooler', gun: 'gun-long', missile: 'msl-bee', ult: 'ult-barrage', mod: 'barrage-std' },
    { engine: 'eng-high', wing: 'wing-canard', tank: 'tank-cooler', gun: 'gun-long', ult: 'ult-bits', mod: 'bits-std' },
    { engine: 'eng-high', wing: 'wing-canard', tank: 'tank-cooler', gun: 'gun-flak', missile: 'msl-bee', ult: 'ult-chrono', mod: 'chrono-std' },
  ],
};

export interface War {
  won: boolean;
  ship: number;
  time: number;
  kills: number;
  stopped: number;
  lost: number;
  parts: number;
  /** 対艦ミサイルが母艦に当たった数 */
  impacts: number;
  /** 自機を失った原因 */
  causes: string[];
}

/** jets: 機体のレベル。skill に null を渡すと、何もせずに飛び続ける(敵の攻撃の、素の強さが分かる) */
export function war(op: OpId, level: LevelId, skill: Skill | null, seed: number, sets: Partial<Loadout>[], device: Device = 'thumb', limit = 480, stage = STAGES[seed % STAGES.length], jets = 1): War {
  const planes = sets.map((l) => ({ ...DEFAULT_LOADOUT, ...l })), b = new Battle(op, level, planes, 0, allAt(jets));
  const s = new FlightSession(stage, computeBuild(planes[0], allAt(jets)), { assist: true, sensitivity: 1, aimAssist: 1 }, { smoke: 0, booster: 0 }, null, seed, null, b);
  s.skipLaunch();
  const h = skill && new Human(skill, seed * 13 + 5, device), causes: string[] = [];
  let impacts = 0, idle = 0;
  for (let t = 0; t < limit && !b.outcome; t += DT) {
    for (const e of s.update(h ? h.drive(s, DT) : { ...neutralInput(), roll: 0.3 }, DT)) {
      if (e.type === 'crash') causes.push(e.what);
      if (e.type === 'duel' && e.e.type === 'impact') impacts++;
    }
    // 墜とされたら、少し迷ってから、出られる機体を選ぶ
    if (s.phase === 'crashed' || s.phase === 'aboard') {
      const i = b.planes.findIndex((p) => p.repair <= 0);
      if (i >= 0 && (idle += DT) > 2.4) s.sortie(i);
    } else idle = 0;
  }
  return { won: b.outcome === 'win', ship: b.hp, time: b.time, kills: b.kills, stopped: b.stopped, lost: b.lost, parts: b.target ? b.target.parts.filter((x) => !x.alive).length : 0, impacts, causes };
}

const [op, n, a3, a4] = process.argv.slice(2);
if (OPS.some((o) => o.id === op) && a4 === 'parts') {
  const N = Number(n), level = Number(a3) as LevelId, rows: [string, number, number][] = [];
  for (const p of [null, ...PARTS.filter((x) => x.slot !== 'livery' && x.slot !== 'mod' && !/-std$/.test(x.id))]) {
    const l: Partial<Loadout> = p ? { [p.slot]: p.id, ...(p.slot === 'ult' ? { mod: modsOf(p.id)[0].id } : {}) } : {};
    const r = Array.from({ length: N }, (_, i) => war(op as OpId, level, SKILLS.average, 700 + i * 7, [l, l, l]));
    rows.push([p?.name ?? '初期装備', r.filter((x) => x.won).length / N, r.reduce((a, x) => a + x.ship, 0) / N]);
  }
  for (const [name, won, ship] of rows.sort((a, b) => b[2] - a[2])) console.log(name.padEnd(12, '　'), `成功${`${Math.round(won * 100)}%`.padStart(5)} 母艦${`${Math.round(ship * 100)}%`.padStart(5)}`);
} else if (OPS.some((o) => o.id === op)) {
  const N = Number(n ?? 20), levels = LEVELS.filter((l) => !Number(a3) || l.id === Number(a3)), device = (a4 ?? 'thumb') as Device;
  for (const l of levels) for (const [name, sets] of Object.entries(SETS)) {
    const row = [null, ...Object.values(SKILLS)].filter((k) => k || name === '初期装備').map((k) => {
      const r = Array.from({ length: N }, (_, i) => war(op as OpId, l.id, k, 700 + i * 7, sets, device)), mean = (f: (x: War) => number) => r.reduce((x, y) => x + f(y), 0) / N;
      const shot = r.flatMap((x) => x.causes), why = (w: string) => shot.filter((x) => x === w).length;
      return `${(k?.name ?? '放置').padEnd(3, '　')} 成功${`${Math.round((r.filter((x) => x.won).length / N) * 100)}%`.padStart(4)} 母艦${`${Math.round(mean((x) => x.ship) * 100)}%`.padStart(4)} ${mean((x) => x.time).toFixed(0).padStart(3)}秒 撃墜${mean((x) => x.kills).toFixed(1)} 迎撃${mean((x) => x.stopped).toFixed(1)} 被弾${mean((x) => x.impacts).toFixed(1)} 喪失${mean((x) => x.lost).toFixed(1)}(撃${why('shot')} 他${shot.length - why('shot')})${op === 'raid' ? ` 部位${mean((x) => x.parts).toFixed(1)}` : ''}`;
    });
    console.log(`${l.name} ${name}\n  ${row.join('\n  ')}`);
  }
}
