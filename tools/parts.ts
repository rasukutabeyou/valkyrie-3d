/**
 * 装備を1つだけ替えて自動対戦し、標準の装備と比べてどれだけ有利になるかを測る。
 *   npx vite-node tools/parts.ts gun [回数] [操作(thumb / keys / mouse)]
 *   npx vite-node tools/parts.ts ult     ULT と改造
 * 差は「勝ったときの自機の残り耐久 − 負けたときの敵の残り耐久」(-100〜+100)の平均で見る。勝率より細かな違いが出る
 */
import { OPPONENTS } from '../src/data/opponents';
import { modsOf, PARTS, type Loadout, type PartSlot } from '../src/data/parts';
import { bout, type Bout } from './bout';
import { SKILLS, type Device } from './human';

const slot = (process.argv[2] ?? 'gun') as PartSlot, N = Number(process.argv[3] ?? 60), device = (process.argv[4] ?? 'thumb') as Device;
const foes = OPPONENTS.slice(1);
const margin = (b: Bout) => (b.outcome === 'win' ? b.hp : b.outcome === 'none' ? 0 : -b.foeHp * 100);
const run = (l: Partial<Loadout>) => {
  const all = foes.flatMap((o) => Array.from({ length: N }, (_, i) => bout(o, SKILLS.average, 2000 + i * 7, device, undefined, l)));
  const mean = (f: (b: Bout) => number) => all.reduce((a, b) => a + f(b), 0) / all.length, times = all.map((b) => b.time).sort((a, b) => a - b);
  return { win: mean((b) => (b.outcome === 'win' ? 100 : 0)), margin: mean(margin), time: times[times.length >> 1], acc: mean((b) => b.accuracy) * 100, ults: mean((b) => b.ults), hits: mean((b) => b.ultHits), ult: mean((b) => b.ultDamage), fired: mean((b) => b.fired) };
};
const base = run({});
const show = (name: string, r: ReturnType<typeof run>) =>
  console.log(`${name.padEnd(12, '　')} 差${(r.margin - base.margin >= 0 ? '+' : '') + (r.margin - base.margin).toFixed(0)}`.padEnd(20) + `  勝率${r.win.toFixed(0).padStart(4)}%  ${r.time.toFixed(0).padStart(3)}秒  命中${r.acc.toFixed(0).padStart(3)}%  ULT${r.ults.toFixed(1)}回(効いた${r.hits.toFixed(1)}) 損害${r.ult.toFixed(0).padStart(4)}  ミサイル${r.fired.toFixed(1)}`);
show('(標準の装備)', base);
for (const p of PARTS.filter((x) => x.slot === slot)) {
  if (slot === 'ult') for (const m of modsOf(p.id)) show(`${p.name} ${m.name}`, run({ ult: p.id, mod: m.id }));
  else if (p.price > 0) show(p.name, run({ [slot]: p.id }));
}
