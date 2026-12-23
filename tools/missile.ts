import { Vector3 } from 'three';
import { BASE_SPEC } from '../src/data/parts';
import { OPPONENTS } from '../src/data/opponents';
import { STAGES } from '../src/data/stages';
import { neutralInput, type ControlInput } from '../src/sim/aircraft';
import { DODGE, MISSILE } from '../src/sim/fighter';
import { FlightSession } from '../src/sim/session';
const DT = 1 / 120;
type Resp = (time: number, dist: number, t: number) => Partial<ControlInput>;
export function shot(o: { range: number; aspect: number; speed: number; off?: number; dy?: number; seed?: number }, resp: () => Resp) {
  const s = new FlightSession({ ...STAGES[0], islands: [] }, { ...BASE_SPEC }, { assist: true, sensitivity: 1, aimAssist: 0 }, { smoke: 0, booster: 0 }, { ...OPPONENTS[0], missiles: 0 }, o.seed ?? 1);
  s.skipLaunch(); s.craft.place(new Vector3(0, 1500, 0), 0, 0, o.speed); s.craft.throttle = 0.7; s.update(neutralInput(), DT);
  const d = s.duel!; d.enemy.craft.place(new Vector3(0, 2600, 9000), Math.PI, 0, 300);
  // aspect 0 = 真後ろ, 90 = 右真横, 180 = 正面
  const a = (o.aspect * Math.PI) / 180; const from = new Vector3(Math.sin(a) * o.range, o.dy ?? 60, Math.cos(a) * o.range);
  const pos = s.craft.pos.clone().add(from); const dir = from.clone().negate().normalize().applyAxisAngle(new Vector3(0, 1, 0), o.off ?? 0);
  d.launch('enemy', pos, dir, 360);
  const r = resp();
  for (let t = 0; t < 8 && d.missiles.length; t += DT) { const i = d.incoming('player'); s.update({ ...neutralInput(), ...r(i?.time ?? 99, i?.dist ?? 9e9, t) }, DT); }
  return d.player.hp < 100;
}
const ASP = [0, 45, 90, 135, 180], RNG = [800, 1100, 1500, 2000];
/** time が T 秒を切ってから react 秒後に、曲がり続ける */
const turnAt = (T: number, react: number, side: number, extra: Partial<ControlInput>) => (): Resp => { let seen = -1; return (time, _d, t) => { if (seen < 0 && time < T) seen = t; return seen >= 0 && t - seen >= react ? { roll: side, ...extra } : {}; }; };
const none = (): Resp => () => ({});
export function table(label: string, extra: Partial<ControlInput>, speeds: number[], Ts: number[], react = 0) {
  for (const v of speeds) { const row: string[] = []; for (const T of Ts) { const per = ASP.map((a) => { let h = 0, n = 0; for (const r of RNG) for (const sd of [1, -1]) { n++; if (shot({ range: r, aspect: a, speed: v, off: 0.08 * sd }, turnAt(T, react, sd, extra))) h++; } return Math.round((h / n) * 100); }); row.push(`T${T}: ${per.map((x) => String(x).padStart(3)).join(' ')}`); } console.log(label, 'v' + v, row.join('  |  ')); }
}
if (process.argv[2] === 'base') {
  console.log('被弾率% 方向 0/45/90/135/180');
  for (const v of [240, 320, 420]) console.log('無操作 v' + v, ASP.map((a) => { let h = 0; for (const r of RNG) if (shot({ range: r, aspect: a, speed: v }, none)) h++; return h / RNG.length * 100; }).join(' '));
  table('Space      ', {}, [240, 320, 420], [2, 1.6, 1.3, 1, 0.8, 0.6, 0.4]);
  table('Space+Shift', { boost: true }, [240, 320, 420], [2, 1.6, 1.3, 1, 0.8, 0.6, 0.4]);
}
const TOF = [1.5, 1.9, 2.4, 3];
const closing = (v: number, a: number) => 740 - v * Math.cos((a * Math.PI) / 180);
const rate = (v: number, a: number, mk: () => Resp) => { let h = 0, n = 0; for (const T of TOF) for (const off of [0.12, -0.12]) for (const dy of [90, -60]) { n++; if (shot({ range: T * closing(v, a), aspect: a, speed: v, off, dy }, mk)) h++; } return Math.round((h / n) * 100).toString().padStart(3); };
const line = (v: number, mk: () => Resp) => ASP.map((a) => rate(v, a, mk)).join(' ');
if (process.argv[2] === 'sweep') {
  for (const x of process.argv.slice(3)) { const [gain, lag, turn, fuse, settle] = x.split(',').map(Number); Object.assign(MISSILE, { fuse, settle }); MISSILE.gain.enemy = gain; MISSILE.turn.enemy = turn; MISSILE.lag.enemy = lag; console.log(`--- gain ${gain} lag ${lag} turn ${turn} fuse ${fuse} settle ${settle}   方向 0/45/90/135/180(右から)`);
    for (const v of [240, 320, 400]) { console.log(` v${v} 無操作 ${line(v, none)}   右に回り続け ${line(v, () => () => ({ roll: 1, boost: true }))}   左に回り続け ${line(v, () => () => ({ roll: -1, boost: true }))}`);
      for (const [n, sd] of [['ミサイル側へ', 1], ['反対側へ  ', -1]] as const) console.log('   ' + n + ' ' + [2.2, 1.8, 1.5, 1.2, 1, 0.8, 0.6, 0.45, 0.3].map((T) => `T${T}: ${line(v, turnAt(T, 0, sd, {}))}`).join(' | ')); } }
}

if (process.argv[2] === 'guide') {
  // 画面の指示どおりの向き: 前方斜め(110度超)からはミサイル側へ、それ以外は反対側へ
  const best = (a: number) => (a > 110 && a < 180 ? 1 : -1);
  const run = (name: string, mk: (a: number) => () => Resp) => { for (const v of [240, 320, 400]) console.log(name.padEnd(16), 'v' + v, ASP.map((a) => rate(v, a, mk(a))).join(' ')); };
  console.log('方向 0/45/90/135/180');
  const from = Number(process.argv[3] ?? DODGE.from);
  console.log(`「今」の表示が出る時間 ${from}秒前`);
  for (const re of [0.1, 0.2, 0.3, 0.4, 0.6, 0.8]) run(`指示どおり 反応${re}`, (a) => turnAt(from, re, best(a), {}));
  run('+Shift 反応0.4', (a) => turnAt(from, 0.4, best(a), { boost: true }));
  run('C併用 反応0.4', (a) => turnAt(from, 0.4, best(a), { brake: true }));
  run('A/Dだけ 反応0.4', (a) => turnAt(from, 0.4, best(a) * 0.47, {}));
  run('向きが逆 反応0.4', (a) => turnAt(from, 0.4, -best(a), {}));
  for (const T of [1.2, 0.8, 0.5, 0.35]) run(`ロール T${T}`, () => () => { let done = false; return (time) => { if (!done && time < T) { done = true; return { barrel: 1 }; } return {}; }; });
  for (const T of [2.6, 2, 1.55, 1, 0.6, 0.35]) run(`フレア T${T}`, () => () => { let done = false; return (time) => { if (!done && time < T) { done = true; return { flare: true }; } return {}; }; });
}
